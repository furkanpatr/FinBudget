# FinBudget

FinBudget, gelir ve giderlerini, taksitlerini ve yaklaşan ödemelerini tek bir panelde takip edebileceğin açık kaynaklı bir kişisel bütçe uygulamasıdır. Telefon ve bilgisayar tarayıcısında çalışır. Verilerini kendi PostgreSQL sunucunda tutabilirsin.

[Kurulum](docs/setup.md) · [Gizlilik](PRIVACY.md) · [API](docs/api.md) · [Katkı](CONTRIBUTING.md) · [MIT lisansı](LICENSE)

## İlk deneme

1. [Yerel kurulum veya Docker rehberini](docs/setup.md) izle. Proje ASP.NET Core 10 ve PostgreSQL 18 kullanır. Web paneli API ile birlikte sunulur.
2. Kurulumuna göre [yerel paneli](http://localhost:5099/) veya [Docker panelini](http://localhost:8080/) aç.
3. **Örnek paneli incele** düğmesiyle kayıt olmadan dene. Demoda yaptığın değişiklikler sayfayı yenileyince silinir.
4. Kendi kayıtlarını saklamak için bir hesap oluştur. İlk girişte Ayarlar bölümünden bir kurtarma kodu üret ve güvenli bir yerde sakla.

Bu depo kendi kurulumunu çalıştırmak içindir. Hazır bir ortak sunucuya veya ücretli bir analiz hizmetine bağlanmaz. Barındırma maliyeti seçtiğin altyapıya bağlıdır.

## Neler yapabilirsin?

| İhtiyaç | FinBudget’ta yapabileceklerin |
| --- | --- |
| Aylık bütçe | Gelir ve giderleri kaydet, kategori sınırları ve birikim hedefi belirle. |
| Ödeme takvimi | Tek seferlik ve düzenli ödemeleri planla, ertele, ödenmiş olarak işaretle ve geçmişi incele. |
| Taksitler | [Hesap ve kartlarına](docs/installments.md) ad ver, alışverişi aylara dağıt. Kart numarası girmen gerekmez. |
| Belge aktarımı | [Fiş veya ekstreyi](docs/expense-imports.md) önizle, satırları düzelt ve seçtiklerini gider olarak kaydet. |
| Hesap yönetimi | Verilerini JSON, gelir ve giderlerini CSV olarak indir veya hesabını sil. |

FinBudget banka hesabına bağlanmaz. Bir ödemeyi tamamlandı olarak işaretlemek para transferi başlatmaz.

## Ana ekrandan kullanım

HTTPS üzerinden açtığın panelde **Ana ekrana ekle** seçeneğini kullan. iPhone’da Safari’nin Paylaş menüsünü, Android’de Chrome menüsünü de kullanabilirsin. Uygulamayı simgesinden açtığında **Bu cihazda 30 gün açık kal** seçeneği işaretlidir. Paylaşılan cihazlarda kapat. Bütçeyi görüntülemek için internet bağlantısı gerekir.

## Gizlilik ve kullanım sayıları

Hesap bilgilerin ve bütçe kayıtların kurulumu işleten sunucuda saklanır. [Gizlilik metni](PRIVACY.md) cihazda kalan verileri, belge aktarımını, bildirimleri ve silme kapsamını açıklar.

Kullanım istatistikleri varsayılan olarak açıktır. Sayaçlar gün, özellik ve kullanım sayısı tutar. **Ayarlar → Gizlilik** bölümünden bu tarayıcı için kapatabilirsin. Sunucu yöneticisi tüm sayaçları `Analytics__Enabled=false` ile kapatabilir. [Yerel kullanım raporu](docs/feature-usage.md) tekil kullanıcı takibi yapmaz.

## Geliştirme ve işletim

- [Kurulum, testler ve HTTPS](docs/setup.md)
- [Veritabanı rolleri](docs/database-roles.md) ve [şema geçişleri](docs/database-migrations.md)
- [Yönetilen PostgreSQL](docs/managed-postgresql.md) ve [anahtarlar, yedekleme, geri yükleme](docs/secret-management.md)
- [API kullanımı](docs/api.md) ve [katkı rehberi](CONTRIBUTING.md)
- [Güvenlik açığı bildirme](SECURITY.md)
- [Üçüncü taraf paketleri ve lisansları](THIRD-PARTY-NOTICES.md)
- [Yayın öncesi kontrol listesi](docs/release-checklist.md)

Entegrasyon testlerini yalnızca ayrılmış bir PostgreSQL ortamında, sentetik kayıtlarla çalıştır. Mevcut bir veritabanını yükseltmeden önce yedeğini ayrı ortamda geri yükleyerek doğrula.

## Lisans

FinBudget kaynak kodu [MIT lisansı](LICENSE) ile sunulur. Ticari kullanım, değiştirme ve dağıtım serbesttir. Kopyalarda veya yazılımın önemli bölümlerinde telif ve izin bildirimlerini koru. Üçüncü taraf bağımlılıkların kendi lisansları geçerlidir.
