# Fiş ve kart ekstresinden gider ekleme

[Cihaz sürümünde ekstre, fiş ve fatura okuma](device.md#ekstre-fiş-ve-fatura) tamamen tarayıcıda çalışır. Aşağıdaki adımlar sunuculu sürüm içindir.

Belgeyi yükleyin, önizlemedeki satırları kontrol edin ve yalnızca kaydetmek istediğiniz işlemleri onaylayın. API dosyayı harici bir hizmete göndermez. Veritabanında belgenin kendisi yerine SHA-256 özeti, satır numarası, kullanıcı ve ilgili kayıtların kimlikleri tutulur.

## Panelden aktarma

1. Giriş yapın ve “İşlem ekle” menüsünde “Fiş veya ekstre yükle” üzerinden dosyayı seçip “Önizle”ye basın.
2. Satırları belgenizle karşılaştırın. Yanlış okunan satırda “Düzelt” ve “Yeniden incele” ile eşleşmeleri güncelleyin. Düzeltilen satırı yeniden seçin.
3. Aktaracağınız satırları işaretleyin. Kategoriyi ve ödeme yöntemini kontrol edin. Benzer gider varsa önceki kaydı seçin veya ayrı bir alışveriş olduğunu belirtin. Planlı ödemeyi kapatmak istiyorsanız ilgili planı seçin.
4. “Seçilenleri onayla” ile kaydedin. Birden fazla ay seçildiğinde panel en son işlem ayına geçer. Taksitli alışverişlerde seçim toplamı alışverişin tamamını, panel ise ayın payını gösterir.

## Desteklenen belgeler

| Belge | Beklenen içerik |
| --- | --- |
| JPG veya PNG | Tek fiş. İş yeri üst satırlarda, tarih dört basamaklı yılla, toplam ayrı satırda olmalı. Örneğin `TOPLAM *125,50`. |
| Metin içeren PDF | Her işlem tek satırda, önce tarih, sonra açıklama ve en sonda tutar. Örneğin `16.12.2026 Örnek Market 125,50 TL`. |
| UTF-8 CSV | Başlık satırı ve noktalı virgül, virgül veya sekme ile ayrılmış sütunlar. Virgülle ayrılmış dosyalarda ondalık virgül içeren değerleri tırnak içine alın. |

```csv
Tarih;Açıklama;Tutar;Para Birimi;Borç/Alacak
16.12.2026;Örnek Market;125,50;TL;Borç
17.12.2026;Örnek Kafe;80,00;TL;Borç
```

Yalnızca TL harcamalarını yükleyin. CSV’de son iki sütun isteğe bağlıdır. Eksi işaretli kart harcamaları pozitif gider olarak gösterilir. CSV’de varsa işlem türü ve borç/alacak sütunları da kontrol edilir. “Gelen EFT” ve “Gelen FAST” gibi kayıtlar gider olarak önerilmez. Yönü belirsiz havaleler incelemeye ayrılır. Yalnızca işaret içeren ve yön bilgisi olmayan ekstrelerde bankanın kullandığı işareti kontrol edin. İade, gelen para, kart borcu ödemesi ve yabancı para satırlarını onaylamayın. Okuyucu bazılarını ayıklayabilir ancak tüm banka düzenlerini tanımaz. Taranmış PDF, birden fazla tutar sütunu içeren PDF ve şifreli ekstreler için bankadan CSV alın.

Fotoğraf veya PDF en fazla 8 MB, CSV en fazla 512 KB olabilir. Bir seferde en fazla 500 işlem gönderin. Tarihler `16.12.2026`, `16/12/2026`, `16-12-2026` veya `2026-12-16` biçiminde olabilir. PDF ve CSV ekstrelerinde iki basamaklı yıllar 2000–2099 aralığında yorumlanır. Örneğin `17.12.26`, 17 Aralık 2026 olur.

Ekstredeki `500 TL 1/6 taksit` ifadesi [3.000 TL’lik alışveriş](installments.md) olarak yorumlanır. CSV’de `Taksit` sütunu veya açıklama ve tutardaki `1/6` işareti kullanılabilir. Düzeltme isteğinde `amount` tüm alışverişin tutarı, `date` ilk taksit tarihi, isteğe bağlı `installmentCount` toplam taksit sayısıdır.

## 1. Önizleme

[Giriş yaptıktan](api.md) sonra tüm isteklerde aynı kullanıcının oturum belirtecini gönderin. PowerShell örneğinde `$token` giriş yanıtındaki `token` alanıdır.

```powershell
$base = "http://localhost:5099/api/expense-imports"
$headers = @{ Authorization = "Bearer $token" }
$preview = Invoke-RestMethod -Method Post -Uri "$base/preview" -Headers $headers -Form @{ file = Get-Item "./ekstre.csv" }
$preview.categories
$preview.rows | Select-Object row, date, amount, place, categorySuggestion, suggestedExpenseId, alreadyImported, futurePayments, existingExpenses
$preview.reviewLines
```

Bu adım gider oluşturmaz. `reviewLines` gider önerilmeyen satırların numaralarını gösterir. PDF’den çıkarılan metindeki başlıklar dahil her dolu satır ya önerilir ya da incelemeye ayrılır. Metne hiç dönüşmeyen görseller algılanamaz. Sonuçları belgenizle karşılaştırın.

- `futurePayments` aynı tutardaki, işlem tarihinden en fazla üç gün önce veya sonra planlanmış bekleyen ödemeleri gösterir. Kapatmak istediğiniz kaydın kimliğini açıkça seçin.
- `categorySuggestion` aynı iş yerindeki harcamalarınıza göre kategori önerir. Örneğin bir kafedeki üç harcamanızın ikisini Yemek olarak kaydettiyseniz Yemek önerilir. İş yeri bilgisi bulunan son 1.000 gider içinde en az iki kayıt ve üçte iki çoğunluk gerekir. `supportingCount` öneriyi destekleyen kayıt sayısını, `historyCount` o iş yerindeki toplam kayıt sayısını gösterir. İsterseniz `categories` listesinden başka bir kategori seçebilirsiniz.
- `existingExpenses` aynı tarih ve tutardaki giderleri gösterir. Taksitli işlemlerde ilk taksit ayı veya ekstre tarihi de kontrol edilir. İş yeri eşleşenler önce gelir. Her kaydın neden listelendiğini `matchReason` alanından görebilirsiniz.
- `suggestedExpenseId` iş yeri ve taksit sayısı eşleşen tek bir aday varsa o giderin kimliğini gösterir. Ekstrelerde adayın kartla ödenmiş olması da gerekir. Gideri kontrol edin ve bağlamak istiyorsanız onayda `existingExpenseId` olarak gönderin. Öneriler kendiliğinden kaydedilmez.
- `alreadyImported` doğruysa bu dosyanın ilgili satırı daha önce kaydedilmiştir. Aynı satır için yeniden onay anahtarı üretilmez. Gider sonradan silinse bile aktarım kaydı korunur.

## 2. Gerekirse satırı düzeltin

Tutar, tarih veya iş yeri yanlış okunduysa `POST /api/expense-imports/revise` isteği gönderin. Satırın önizleme anahtarı, doğru tarih ve tutar gereklidir. İş yeri isteğe bağlıdır.

```json
{
  "token": "ONIZLEME_SATIRININ_TOKEN_DEGERI",
  "date": "2026-12-16",
  "amount": 125.50,
  "place": "Örnek Market"
}
```

Yanıttaki `rows[0]` düzeltilen satırı ve yeniden hesaplanan eşleşmeleri içerir. Onayda bu satırın **yeni anahtarını** kullanın. Eski anahtar, süresi dolana kadar eski değerleri temsil eder. Aynı belge satırı, hangi anahtarla onaylanırsa onaylansın yalnızca bir kez kaydedilir.

## 3. Onay

`POST /api/expense-imports/confirm` isteğinde seçtiğiniz satırların 15 dakika geçerli önizleme anahtarlarını kullanın. Örnekteki kimlikleri kendi kayıtlarınıza göre değiştirin.

```json
{
  "rows": [
    {
      "token": "ONIZLEME_SATIRININ_TOKEN_DEGERI",
      "categoryId": 1,
      "paymentMethodId": 3,
      "futurePaymentId": 42
    }
  ]
}
```

Kategori gereklidir. Ekstrelerde ve taksitlerde ödeme yöntemi varsayılan olarak kredi kartıdır. Diğer fişlerde yöntem veya ödeme kaynağı seçin. İlk kurulumda ödeme yöntemleri 1 nakit, 2 banka transferi ve 3 kredi kartıdır. Diğer alanlar isteğe bağlıdır.

| Alan | Kullanım |
| --- | --- |
| `cardId` veya `accountId` | [Adıyla seçtiğiniz kart veya hesap](installments.md) için tek bir kimlik gönderin. |
| `installmentCount` | Taksit bilgisi belgede yoksa toplam tutarın kaç aya bölüneceğini belirtin. Mevcut taksit sayısını değiştirmek için önizlemeyi düzeltin. |
| `place` | Yanlış okunan iş yeri adını düzeltir. |
| `futurePaymentId` | Seçilen planı ödendi olarak işaretler ve ödeme geçmişine ekler. Boş bırakılırsa plan değişmez. |
| `existingExpenseId` | Yeni gider oluşturmadan önceki kaydı kullanır. Kayıt ve varsa plan, seçtiğiniz kategori ve ödeme yöntemiyle eşleşmelidir. |
| `separatePurchase` | Aynı tarih ve tutarda gerçekten farklı bir alışveriş varsa `true` gönderin. Aynı dosya satırının ikinci kez kaydına izin vermez. |

Başarılı yanıtta her satır için `expenseId`, `futurePaymentId` ve yeni gider oluşturulup oluşturulmadığını gösteren `created` döner. Seçilen satırlar birlikte kaydedilir. Birinde hata olursa tamamı geri alınır. Çakışmada (409) önizlemeyi yenileyin. Okunabilir gider yoksa 422, belge okuyucu kullanılamıyorsa 503 döner.

## Kurulum

[Veritabanı güncellemesini](database-migrations.md) ve [yetki adımlarını](database-roles.md) uygulayın. Docker imajı Poppler ve Tesseract içerir. Yerel kurulumda PDF için Poppler `pdftotext`, fiş için Türkçe ve İngilizce dil paketleriyle `tesseract` gerekir. Araçları PATH’e ekleyin veya `Imports__PdfToText` ve `Imports__Tesseract` ortam değişkenlerine çalıştırılabilir dosyaların tam yollarını verin. CSV ek araç gerektirmez.
