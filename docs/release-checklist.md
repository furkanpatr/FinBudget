# Yayın öncesi kontrol listesi

## Cihaz sürümü

Bu sürümde aşağıdaki adımları ve GitHub kaynak kodu bölümünü uygula. PostgreSQL, sunucu ve Oracle adımları yalnızca API sürümüne aittir.

1. Node.js 24, Git, Gitleaks 8.30 ve Chrome kurulu bir ortamda [başvuru kanalını](device.md#başvuru-kanalı) ayarla. Depo kökünden `node tools/check-device.mjs --release` çalıştır. Gerekirse Chrome yolunu son argüman olarak ver. Bu komut yayın yapmaz. Çalışma ağacındaki değişiklikler varsa yayımlanacak commit üzerinde kontrolü tekrarla.
2. [Cloudflare yerel denemesini](device.md#cloudflare-yerel-denemesi) yap. Yalnızca `artifacts/local` dizini statik dosya olarak sunulmalı. Özel alan adı, Worker kodu, API ve veritabanı gerekmez. Uygulama adresini sabit tut.
3. Gerçek Android Chrome ve iPhone Safari üzerinde ayrı ayrı, güvenilir HTTPS test adresiyle dene. Gerçek finansal veri kullanma. Ana ekrana ekle, simgeden aç, örnek üyelik oluştur. 345,67 TL gelir ve üç taksitli 100,01 TL gider gir. Uçak modunda tamamen kapatıp aç. Tutarları, taksitlerin toplamını, otomatik girişi ve bu seçeneği kapattıktan sonra yeniden açılışta parola istendiğini doğrula.
4. Şifreli yedeği telefona indir. Bozuk yedeğin kayıtları değiştirmediğini, sağlam yedeğin başka bir deneme profilinde açıldığını kontrol et. Aynı test adresinde yeni paketle güncelleme sonrasında eski kayıtları kontrol et. Cihaz, sürüm, commit ve sonucu not et.
5. Üretim yayını için ayrı onay al. Yayın sonrasında ilk kurulum, çevrimdışı açılış ve gizlilik bağlantılarını üretim adresinde yeniden doğrula. Geri dönüş gerekirse aynı adreste önceki doğrulanmış paketi kullan. Site verilerini silme.

Mobil ve masaüstü panel testleri yerel yayın kontrolünde ve GitHub Actions cihaz işinde çalışır. İki test de geçmeden paketi yükleme. Cloudflare panelindeki manuel yükleme CI sonucunu otomatik denetlemez. Sürüm 3 kasası kullanıldıysa geri dönüş paketi de bu biçimi desteklemelidir.

## GitHub kaynak kodu

- Telif sahipliğini, katkı izinlerini ve MIT seçimini doğrula. Paketlerin, görsellerin ve dağıtılacak üçüncü taraf bileşenlerin lisanslarını ayrıca incele.
- Yayına girecek dosyaları ve Git geçmişini ayrı ayrı kontrol et. Yazar e-postaları, silinmiş dosyalar, eski dallar, etiketler, eski iş akışı çıktıları ve tartışmalar da görünür olabilir.
- Sır taramasına ek olarak gerçek veri, kişisel yollar, iç notlar, dışa aktarımlar, veritabanı yedekleri ve sertifikalar için elle inceleme yap. Örnek ayarlarda yer tutucu kullan.
- Yeni dosyaların, geçişlerin ve testlerin seçilen sürümde bulunduğunu kontrol et. Belgelerin bağlantılarını ve gizlilik sayfası eşleşmesini doğrula.
- GitHub’da özel güvenlik bildirimini etkinleştir veya [SECURITY.md](../SECURITY.md) içine doğrulanmış özel bir iletişim yolu ekle. CI sonuçlarını yayımlanacak sürüm için kontrol et.

## Kullanıcı kabul edecek sunucu

- [Veri koruma ve başvuru kontrollerini](privacy-operations.md) tamamlayın. Genel metinler ve sentetik testler tek başına yayın onayı sağlamaz.

- İşletmeci kimliğini ve özel başvuru kanalını belirle. Gerçek sağlayıcıları, işleme amaçlarını, hukuki sebepleri, aktarım koşullarını, kullanıcı haklarını, günlük ve yedek saklama sürelerini [gizlilik metnine](../PRIVACY.md) işle. [KVKK aydınlatma rehberini](https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-) ve kuruluma uygulanacak kuralları değerlendir.
- Alan adı, HTTPS, vekil başlıkları, veritabanı yetkileri ve kota sınırlarını ayrı test ortamında doğrula. Yedekten geri dönüşü dene.
- Hesap açma, kurtarma, çıkış, veri indirme, silme ve ödeme tekrarlarını sentetik verilerle dene. Ana ekran kurulumunu gerçek iPhone ve Android cihazlarda kontrol et.
- Uygulama görüntüsü veya paket dağıtılıyorsa içindeki bağımlılıkların bildirim ve kaynak kodu yükümlülüklerini ayrıca yerine getir.
