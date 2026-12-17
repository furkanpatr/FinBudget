using System.Diagnostics;
using System.Text;

namespace FinBudget.Api.Imports;

public sealed class DocumentReader(IConfiguration config)
{
    private static readonly SemaphoreSlim Slots = new(2);
    public const int MaxBytes = 8 * 1024 * 1024;
    private const int TextLimit = 512 * 1024;

    public async Task<ParsedDocument> ReadAsync(byte[] data, string extension, CancellationToken ct)
    {
        if (extension == ".csv")
        {
            if (data.Length > TextLimit || data.Contains((byte)0))
                throw new ImportFormatException("CSV en fazla 512 KB ve UTF-8 olmalı.");
            return DocumentParser.Csv(new UTF8Encoding(false, true).GetString(data));
        }

        var pdf = extension == ".pdf" && data.AsSpan().StartsWith("%PDF-"u8);
        var png = extension == ".png" && data.AsSpan().StartsWith(new byte[] {137,80,78,71,13,10,26,10});
        var jpeg = extension is ".jpg" or ".jpeg" && data.AsSpan().StartsWith(new byte[] {255,216,255});
        if (!pdf && !png && !jpeg)
            throw new ImportFormatException("JPG, PNG, metin içeren PDF veya CSV yükleyin.");
        if (!await Slots.WaitAsync(0, ct))
            throw new InvalidOperationException("Belge okuyucu meşgul.");
        try
        {
            var text = pdf
                ? await RunAsync(config["Imports:PdfToText"] ?? "pdftotext",
                    ["-layout", "-enc", "UTF-8", "-", "-"], data, ct)
                : await RunAsync(config["Imports:Tesseract"] ?? "tesseract",
                    ["stdin", "stdout", "-l", "tur+eng", "--psm", "6"], data, ct);
            return pdf ? DocumentParser.Pdf(text) : DocumentParser.Receipt(text);
        }
        finally { Slots.Release(); }
    }

    private static async Task<string> RunAsync(string tool, string[] args, byte[] input, CancellationToken ct)
    {
        var info = new ProcessStartInfo(tool)
        {
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, UseShellExecute = false, CreateNoWindow = true
        };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        // Okuyucu süreçlerine uygulamanın bağlantı bilgilerini aktarmıyoruz.
        foreach (var key in info.Environment.Keys.ToArray())
            if (key.ToUpperInvariant() is not ("PATH" or "SYSTEMROOT" or "TEMP" or "TMP" or "TESSDATA_PREFIX" or "LANG"))
                info.Environment.Remove(key);
        info.Environment["OMP_THREAD_LIMIT"] = "1";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        using var process = Process.Start(info) ?? throw new InvalidOperationException();
        var token = timeout.Token;
        using var registration = token.Register(() => Stop(process));
        try
        {
            var errors = process.StandardError.BaseStream.CopyToAsync(Stream.Null, token);
            var send = SendAsync();
            var buffer = new char[TextLimit + 1];
            var length = await process.StandardOutput.ReadBlockAsync(buffer.AsMemory(), token);
            if (length > TextLimit) throw new ImportFormatException("Belge metni çok uzun.");
            await Task.WhenAll(send, errors, process.WaitForExitAsync(token));
            if (process.ExitCode != 0) throw new ImportFormatException("Dosya açılamadı. Biçimini ve parola korumasını kontrol edin.");
            return new string(buffer, 0, length);
        }
        finally { Stop(process); }

        async Task SendAsync()
        {
            await using var stream = process.StandardInput.BaseStream;
            await stream.WriteAsync(input, token);
        }
        static void Stop(Process child)
        {
            try { if (!child.HasExited) child.Kill(true); }
            catch (InvalidOperationException) { }
        }
    }
}
