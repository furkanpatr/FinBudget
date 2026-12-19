# Yayın öncesi kontrol listesi

## GitHub kaynak kodu

- Telif sahipliğini, katkı izinlerini ve MIT seçimini doğrula. Paketlerin, görsellerin ve dağıtılacak üçüncü taraf bileşenlerin lisanslarını ayrıca incele.
- Yayına girecek dosyaları ve Git geçmişini ayrı ayrı kontrol et. Yazar e-postaları, silinmiş dosyalar, eski dallar, etiketler, eski iş akışı çıktıları ve tartışmalar da görünür olabilir.
- Sır taramasına ek olarak gerçek veri, kişisel yollar, iç notlar, dışa aktarımlar, veritabanı yedekleri ve sertifikalar için elle inceleme yap. Örnek ayarlarda yer tutucu kullan.
- Yeni dosyaların, geçişlerin ve testlerin seçilen sürümde bulunduğunu kontrol et. Belgelerin bağlantılarını ve gizlilik sayfası eşleşmesini doğrula.
- GitHub’da özel güvenlik bildirimini etkinleştir veya [SECURITY.md](../SECURITY.md) içine doğrulanmış özel bir iletişim yolu ekle. CI sonuçlarını yayımlanacak sürüm için kontrol et.

## Kullanıcı kabul edecek sunucu

- İşletmeci kimliğini ve özel başvuru kanalını belirle. Gerçek sağlayıcıları, işleme amaçlarını, hukuki sebepleri, aktarım koşullarını, kullanıcı haklarını, günlük ve yedek saklama sürelerini [gizlilik metnine](../PRIVACY.md) işle. [KVKK aydınlatma rehberini](https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-) ve kuruluma uygulanacak kuralları değerlendir.
- Alan adı, HTTPS, vekil başlıkları, veritabanı yetkileri ve kota sınırlarını ayrı test ortamında doğrula. Yedekten geri dönüşü dene.
- Hesap açma, kurtarma, çıkış, veri indirme, silme, istatistik tercihi ve ödeme tekrarlarını sentetik verilerle dene. Ana ekran kurulumunu gerçek iPhone ve Android cihazlarda kontrol et.
- Uygulama görüntüsü veya paket dağıtılıyorsa içindeki bağımlılıkların bildirim ve kaynak kodu yükümlülüklerini ayrıca yerine getir.
