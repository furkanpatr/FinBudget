# FinBudget’a katkı

Hata bildiriminde kullandığın sürümü, beklediğin sonucu, gerçekleşen sonucu ve tekrar adımlarını paylaş. Örneği sahte bir hesap ve sentetik işlemlerle hazırla. Gerçek fiş, kart ekstresi, bağlantı dizesi, çerez, erişim belirteci veya kişisel ekran görüntüsü ekleme. Güvenlik sorunları için [özel bildirim yolunu](SECURITY.md) kullan.

## Değişiklik hazırlama

1. [Kurulum rehberini](docs/setup.md) izle. Değişikliği ayrı bir dalda ve tek bir konuya odaklanarak hazırla.
2. Hata düzeltirken hatayı yeniden üreten bir test ekle. Ödeme değişikliklerinde kuruş hassasiyetini, aynı isteğin tekrarını, kullanıcılar arası erişimi ve hata halinde geri almayı kontrol et.
3. Uygulanmış SQL geçişlerini değiştirme. Yeni bir numaralı geçiş ekle. Yetki denetimlerini, yükseltme testlerini ve [geri dönüş notlarını](docs/database-migrations.md) güncelle.
4. Değişen davranışı ve doğruladığın ortamları birleştirme isteğinde belirt. Yalnızca paylaşım hakkına sahip olduğun kod ve dosyaları gönder. Katkılar [MIT lisansı](LICENSE) kapsamında paylaşılır.

## Yerel kontroller

Depo kökünde derleme ve dosya kontrollerini çalıştır. Tarayıcı yardımcıları için Node.js 24 ve Chrome kullanabilirsin.

```powershell
dotnet build FinBudget.Api.csproj --configuration Release
node tools/sync-privacy.mjs --check
node tools/test-push-worker.mjs
git diff --check
```

Entegrasyon testlerini yalnızca [ayrılmış test ortamını](docs/setup.md#testler) hazırladıktan sonra çalıştır. Tarayıcı senaryoları için `node tools/test-panel.mjs` kullan. Chrome farklı bir yerdeyse çalıştırılabilir dosyanın yolunu ilk argüman, pencere boyutunu ikinci argüman olarak ver. Mobil oturum testi `node tools/test-mobile-session.mjs` Chrome ve OpenSSL gerektirir.

Gizlilik metninin kaynağı [PRIVACY.md](PRIVACY.md) dosyasıdır. Başlık ve düz metin paragrafları kullan. Değişiklikten sonra `node tools/sync-privacy.mjs` çalıştırıp oluşan `wwwroot/privacy.html` dosyasını da değişikliğe ekle.
