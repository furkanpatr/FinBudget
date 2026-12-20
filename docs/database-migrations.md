# Veritabanı güncellemeleri

## 019 ve 020 için bakım planı

019, profil verisi ve e-posta arama özeti için iki alan ekler. 020, daha önce 018 ile kurulmuş olan kullanım tablosunu ve işlevini kaldırır. Eski toplamlar silinir. Finansal tablolar bu silme işlemine dahil değildir. Uygulanan geçiş dosyalarını değiştirmeyin.

1. API’yi durdurun. Veritabanını, anahtar birimini ve PFX dosyasını yedekleyip ayrı ortamda geri yükleyin. Eski yedeklerin açık kimlik bilgisi içerebileceğini dikkate alın. Yedekleri şifreleyin.
2. Yeni kurulumda yalnızca bir kez üretilen 32 baytlık rastgele profil anahtarını 64 onaltılık karakter biçiminde güvenli bir kasada saklayın. Geçiş aracına ve API’ye aynı `FINBUDGET_PROFILE_KEY` değerini sağlayın. Bu değer JWT veya sertifika parolası değildir. Kaybolursa profil ve e-posta araması kurtarılamaz. Rastgele yenilemeyin.
3. Önce eski kayıtların kopyasında deneyin. Eski açık profiller varsa yalnızca dönüşüm çalıştırması için `FINBUDGET_CONVERT_PROFILES=YES` ayarlayın. Geçiş aracını şema sahibiyle çalıştırın ve bayrağı kaldırın. Bu yetki API’ye verilmez. SQL adımları profil dönüşümünden önce tamamlanır. Dönüşüm izni yoksa eski profiller değişmez, ancak 020 uygulanmış olabilir.
4. Dönüşüm kullanıcı tablosuna yazmayı kilitler. Kayıtlar 200 satırlık gruplarda okunur. Profil şifrelenir, çözülerek doğrulanır ve aynı işlem içinde açık alanlar temizlenir. Sonunda iki yeni sütun zorunlu hale gelir. Hata halinde profil işlemi geri alınır. SQL geçiş günlüğü ayrı tutulur. Sorunu düzeltip aynı anahtarla yeniden çalıştırın.
5. Yetkileri doğrulayın. Açık ad, soyad, telefon veya korumasız profil kalmadığını kontrol edin. Giriş, cihaz oturumu, kurtarma ve veri indirme denemesi yapın. Eski uygulama sürümüne dönüş gerekiyorsa yazmayı kesip doğrulanan geçiş öncesi yedeği ayrı bir veritabanına geri yükleyin.

Fiziksel disk, WAL, geçici belge dosyaları ve yedekler için ayrıca şifreli depolama gerekir. Profil dönüşümü önceki disk sayfalarını ya da yedekleri fiziksel olarak silmez.

DbUp, [SQL dosyalarını](../Database/Migrations) sırayla çalıştırır. Daha önce uyguladığı dosyaları tekrar çalıştırmaz. İlk üç dosya tabloları, başlangıç verilerini ve düzenli ödeme gününü hazırlar.

- **004** öncesinde [gelir kontrol sorgusunu](../tools/check-income-amounts.sql) çalıştırın. Geçersiz tutar varsa güncelleme bu kayıtları değiştirmeden durur. Önceki adımlar geri alınmaz. Kayıtları veri sahibiyle inceleyin. Daha önce yuvarlanmış tutarların ilk değeri kayıttan bulunamaz.
- **005** ödeme geçmişinde aramayı hızlandıran bir indeks ekler. Kilit almak için en fazla beş saniye bekler. İndeks oluşturulurken geçmişe kayıt eklemek bekleyebilir. Bu işlemleri bakım saatinde yapın.

- **006** [belge aktarımı](expense-imports.md) için `expense_imports` tablosunu oluşturur. Eski giderleri değiştirmez. Geçişten sonra [yetkileri](database-roles.md) yeniden uygulayın.

- **007** `payment_expenses` tablosunu oluşturur. 006 ile kaydedilmiş ve gideri hâlâ mevcut olan ödeme bağlantılarını taşır. Bağlantısı bilinmeyen eski ödemeler için yeni gider üretmez. Güncellemeden önce eski yazıcıları durdurun. API’yi başlatmadan önce [yetkileri uygulayıp doğrulayın](database-roles.md).

- **008** hesap ve kart adlarını, isteğe bağlı gelir ve gider bağlantılarını ve taksit sayısını ekler. Önceki giderler tek çekim kalır. Eski kayıtlara otomatik hesap veya kart atanmaz. Geçişten sonra [yetkileri uygulayıp doğrulayın](database-roles.md). Taksitli kayıtlar varken eski sürüm raporları tutarın tamamını ilk ayda gösterir.

- **009** düzenli planlara varsayılanı kapalı `automatic` alanı ve aktif abonelikler için vade indeksi ekler. Eski planlar manuel kalır. Dağıtımda önce şemayı güncelleyin. Eski API sürümüne dönmek arka plan üretimini durdurur. Abonelik seçimlerini ve oluşturulan ödemeleri korumak için sütunu silmeyin.

- **010** ödeme geçmişine `reverses_id`, tekil geri alma indeksi ve `reversed` eylemi ekler. Mevcut satırlar korunur. API rolünün geçmişi güncelleme veya silme yetkisine ihtiyacı yoktur. Önce geçişi, sonra API’yi dağıtın. Düzeltme kaydedildikten sonra önceki API puanı yanlış hesaplayabilir. Geri dönüş için düzeltme kayıtlarını anlayan sürümü kullanın. Geçmişi veya sütunu silmeyin.

- **011** mevcut kullanıcılar için boş başlayan `recovery_hash` alanını ekler. Yalnızca kurtarma kodunun SHA-256 özeti saklanır. Ayrı rollü kurulumlarda geçişten sonra `Database/Roles/grants.sql` ve `verify.sql` çalıştırın. Kullanıcı tablosundaki güncelleme yetkisi yalnızca `password_hash` ve `recovery_hash` sütunlarına verilir. Yeni oturum denetimi nedeniyle ilk dağıtımda yeniden giriş gerekir. Sürüm geri alınırsa eski oturumların yeniden kullanılmaması için JWT imza anahtarını değiştirin. Kurtarma sütununu koruyun.
- **012** yalnızca kimliği ve parola özeti eşleşen hesabı temizleyen `public.delete_finbudget_account(integer,text)` işlevini kurar. Geçiş işlevi çağırmaz. Geçmiş tablolarına genel silme yetkisi vermez. Ayrı rollerde geçişlerden sonra grants.sql ve verify.sql çalıştırılır. Uygulamayı geri alırken yürütme yetkisini kaldırın. Kullanıcının onaylayarak sildiği veriler sürüm değişikliğiyle geri gelmez.
- **013** kullanıcı ve ay başına tek hedef saklayan `savings_goals` tablosunu ekler. Hesap silindiğinde hedefler de silinir. Eski API sürümüne dönülürse tablo ve geçiş geçmişi korunur.
- **014** gelir, gider ve manuel ödeme planı oluşturma istekleri için tekrar denetimi ekler. Eski istemciler işlem anahtarı göndermiyorsa bu koruma uygulanmaz.
- **015** yönetilen kurulumdaki şifreli bildirim kayıtlarını ve veri koruma anahtarlarını saklar. Yerel cihaz dosyalarını otomatik taşımaz. Sertifika ve parolasını ayrı yedekleyin.
- **016** tarih sorguları için beş indeks ekler. Kilit bekleme sınırı beş saniyedir. Yazmaları bekletebileceği için bakım aralığı planlayın.
- **017** isteğe bağlı 30 günlük cihaz oturumlarını ve iki indeksi ekler. Eski sürüme dönerken etkin oturumların nasıl iptal edileceğini önceden planlayın.
- **018** eski kurulumlarda uygulandığı için geçmişte korunur. **020** bu adımın oluşturduğu işlevi ve tabloyu tüm satırlarıyla kaldırır.

Her yükseltmeden önce [yedek ve geri yükleme denemesi](secret-management.md) yapın. Geçiş sonrasında [rol yetkilerini](database-roles.md) yeniden uygulayıp doğrulayın. Geri dönüş gerekirse yazmaları durdurun, uyumlu uygulamayı ve yedeği önce ayrı bir ortamda sınayın. Uygulanmış SQL dosyalarını veya geçiş günlüğünü elle değiştirmeyin.

Eski API sürümüne dönerseniz tutar kontrolünü ve indeksi koruyun. Ödeme geçmişini korumayan sürümlerde PUT ve DELETE işlemlerini önceden kısıtlayın.

Ana veritabanında güncelleme için `FINBUDGET_ALLOW_MAIN_DB=YES` gerekir. Compose içindeki veritabanına bağlanırken ayrıca `FINBUDGET_ALLOW_DOCKER_DB=YES` gerekir.

## Eski sürümlerle uyumluluk

Projenin adı `612e180` sürümünde değişti. İlk üç SQL dosyasının içeriği aynı kaldı. Kaynak adlarında `PersonalFinanceTracker.Migrations.` yerine `FinBudget.Migrations.` kullanılıyor.

DbUp, `public.schemaversions` tablosunda betik adlarını tutar. İçerik özeti saklamaz. **Uygulanmış betikleri yeniden adlandırmayın veya değiştirmeyin.** Yeni değişiklikler için sıradaki numarayla yeni dosya ekleyin.

Geçiş aracı kayıtları uygulama sırasıyla okur. Başta eski adlar, ardından yeni adlar gelebilir. Eksik, yinelenen, tanınmayan veya yeni addan eski ada dönen kayıtlar işlemi durdurur. Geçmişteki adlar korunur. Her betik ayrı bir işlemde çalışır.

Araç geçiş günlüğü olmayan dolu şemaları reddeder. Temel tabloları, birincil anahtarları, düzenli ödeme indeksinin sütun sırasını ve koşulunu, ayrıca 003 ile eklenen gün alanını denetler. Bu kontrol tüm şemayı kapsamaz. Özel indeksler aynı sonucu verse bile inceleme gerektirebilir.

Denetim ve güncelleme boyunca PostgreSQL oturum kilidi tutulur. Kilidi tanımayan eski araçları aynı anda çalıştırmayın.

## Geçiş testleri

Yalnızca bu testlere ayrılmış geçici bir PostgreSQL sunucusu kullanın. `FINBUDGET_TEST_CONNECTION` yerel sunucudaki `finbudget_automated_test` veritabanını göstermeli. Bu özel test için veritabanı oluşturabilen bir yönetici hesabı gerekir. API hesabına bu yetkiyi vermeyin.

```powershell
$env:FINBUDGET_MIGRATION_FIXTURES = "YES"
dotnet run --project tools/FinBudget.Migrations.Tests/FinBudget.Migrations.Tests.csproj
```

Araç her senaryo için ayrı bir veritabanı oluşturur. Bağlantıda adı geçen veritabanını değiştirmez. Oluşturduğu veritabanlarını silmez. Bağlantıların birikmemesi için havuz kapalıdır.

Testler boş kurulumu, ikinci çalıştırmayı, eski 002 ve 003 kayıtlarını, örnek verilerin korunmasını ve 004 öncesi geçersiz gelirleri kapsar. Ayrıca hatalı betiklerin geri alınması, tutarsız geçmiş, yanlış indeks ve eşzamanlı geçiş denemeleri sınanır.
