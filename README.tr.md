# FinBudget

[English](README.md) · **Türkçe**

![C#](https://img.shields.io/badge/C%23-68217A?style=flat) ![.NET 10](https://img.shields.io/badge/.NET%2010-512BD4?style=flat&logo=dotnet&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-336791?style=flat&logo=postgresql&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-086DD7?style=flat&logo=docker&logoColor=white) ![xUnit](https://img.shields.io/badge/xUnit-38516B?style=flat)

Gelir ve giderlerini kaydet, taksitlerin aylık bütçene etkisini gör ve yaklaşan ödemelerini tek panelden takip et. FinBudget, telefon ve bilgisayar tarayıcılarında çalışan açık kaynaklı bir kişisel bütçe uygulamasıdır.

[Cihaz sürümü](docs/device.md) · [Sunucu kurulumu](docs/setup.md) · [API](docs/api.md) · [Gizlilik](PRIVACY.md) · [Katkı](CONTRIBUTING.md) · [MIT lisansı](LICENSE)

![FinBudget demo panelinde aylık bütçe özeti, işlemler ve taksit bilgileri](assets/finbudget-dashboard.jpg)

## Hangi sürümü seçmelisin?

| Özellik | Cihaz sürümü | Sunuculu sürüm |
| --- | --- | --- |
| Kullanım | Tek cihazda çevrimdışı çalışmak için | Aynı hesaba farklı cihazlardan erişmek için |
| Kayıt yeri | Tarayıcı profilindeki şifreli kasa | Kendi sunucundaki PostgreSQL veritabanı |
| Gereksinimler | İlk yüklemede HTTPS veya localhost | ASP.NET Core 10 ve PostgreSQL 18 |
| Erişim | İlk yüklemeden sonra çevrimdışı | Paneli kullanırken sunucu bağlantısı gerekir |

## Neler yapabilirsin?

| İhtiyaç | FinBudget’ta yapabileceklerin |
| --- | --- |
| Aylık bütçe | Gelir ve giderleri kaydet, kategori sınırları ve birikim hedefi belirle. |
| Ödeme takvimi | Tek seferlik ve düzenli ödemeleri planla, ertele, ödenmiş olarak işaretle ve geçmişi incele. |
| Taksitler | [Hesap ve kartlarına](docs/installments.md) ad ver, alışverişi aylara dağıt. Kart numarası girmen gerekmez. |
| Belge aktarımı | Fiş, fatura ve ekstrelerini [cihazında oku](docs/device.md#ekstre-fiş-ve-fatura). Giderleri kontrol edip seçtiklerini kaydet. [Sunuculu sürüm](docs/expense-imports.md) CSV de destekler. |
| Hesap yönetimi | Verilerini JSON, gelir ve giderlerini CSV olarak indir veya hesabını sil. |

FinBudget banka hesabına bağlanmaz. Bir ödemeyi tamamlandı olarak işaretlemek para transferi başlatmaz.

## Cihaz sürümünü bilgisayarda dene

Node.js 24 ve Python 3 kuruluysa depo kökünde şu komutları çalıştır.

```sh
npm ci --prefix tools/document-libs --ignore-scripts --omit=optional
node tools/build-local.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory artifacts/local
```

[Paneli aç](http://127.0.0.1:4173/), çevrimdışı kullanıma hazır mesajını bekle ve kasanı oluştur. Yalnızca `artifacts/local/` klasörünü sun. HTML dosyasını doğrudan açma.

**Kasanı yedekle.** Merkezi parola sıfırlama yoktur. Tarayıcı verilerini silmeden veya cihaz değiştirmeden önce yedeğini indir. [Cihaz rehberi](docs/device.md) mobil kurulumu ve yedekleme adımlarını açıklar.

## Sunuculu sürümde ilk deneme

1. [Yerel kurulum veya Docker rehberini](docs/setup.md) izle. Proje ASP.NET Core 10 ve PostgreSQL 18 kullanır. Web paneli API ile birlikte sunulur.
2. Kurulumuna göre [yerel paneli](http://localhost:5099/) veya [Docker panelini](http://localhost:8080/) aç.
3. **Örnek paneli incele** düğmesiyle kayıt olmadan dene. Demoda yaptığın değişiklikler sayfayı yenileyince silinir.
4. Kendi kayıtlarını saklamak için bir hesap oluştur. İlk girişte Ayarlar bölümünden bir kurtarma kodu üret ve güvenli bir yerde sakla.

Bu depo kendi kurulumunu çalıştırmak içindir. Barındırma maliyeti seçtiğin altyapıya bağlıdır.

### Sunuculu paneli ana ekrana ekle

HTTPS üzerinden açtığın panelde **Ana ekrana ekle** seçeneğini kullan. iPhone’da Safari’nin Paylaş menüsünü, Android’de Chrome menüsünü de kullanabilirsin. Uygulamayı simgesinden açtığında **Bu cihazda 30 gün açık kal** seçeneği işaretlidir. Paylaşılan cihazlarda kapat.

### Sunucuda saklanan veriler

Hesap bilgilerin ve bütçe kayıtların kurulumu işleten sunucuda saklanır. [Gizlilik metni](PRIVACY.md) cihazda kalan verileri, belge aktarımını, bildirimleri ve silme kapsamını açıklar.

## Geliştirme ve işletim

**Cihaz sürümünü yayımlarken** [başvuru adresini ayarla](docs/device.md#başvuru-kanalı) ve `node tools/check-device.mjs --release` çalıştır. Ardından [telefon ve Cloudflare kontrollerini](docs/release-checklist.md#cihaz-sürümü) tamamla.

- [Kurulum, testler ve HTTPS](docs/setup.md)
- [Oracle ARM64, PostgreSQL ve DuckDNS kurulumu](docs/oracle.md)
- [Veritabanı rolleri](docs/database-roles.md) ve [şema geçişleri](docs/database-migrations.md)
- [Yönetilen PostgreSQL](docs/managed-postgresql.md) ve [anahtarlar, yedekleme, geri yükleme](docs/secret-management.md)
- [API kullanımı](docs/api.md) ve [katkı rehberi](CONTRIBUTING.md)
- [Güvenlik açığı bildirme](SECURITY.md)
- [Kullanım koşulları](wwwroot/terms.html) ve [kişisel veri kontrolleri](docs/privacy-operations.md)
- [Üçüncü taraf paketleri ve lisansları](THIRD-PARTY-NOTICES.md)
- [Yayın öncesi kontrol listesi](docs/release-checklist.md)

Entegrasyon testlerini yalnızca ayrılmış bir PostgreSQL ortamında, sentetik kayıtlarla çalıştır. Mevcut bir veritabanını yükseltmeden önce yedeğini ayrı ortamda geri yükleyerek doğrula.

## Lisans

FinBudget kaynak kodu [MIT lisansı](LICENSE) ile sunulur. Ticari kullanım, değiştirme ve dağıtım serbesttir. Kopyalarda veya yazılımın önemli bölümlerinde telif ve izin bildirimlerini koru. Üçüncü taraf bağımlılıkların kendi lisansları geçerlidir.
