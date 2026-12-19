# Yönetilen PostgreSQL kurulumu

Yalnızca FinBudget için ayrılmış yeni ve boş bir PostgreSQL 17+ veritabanında uygulanır. CI yerel PostgreSQL 18 kullanır. Sağlayıcıda ücretsiz kota, uyku, saklama ve yedek koşullarını ayrıca doğrulayın. Mevcut kişisel verileri bu örneğe taşımayın.

## Önkoşullar

- Veritabanı adı `finbudget` olmalı. Yönetici bu veritabanının sahibi olmalı ve `CREATEROLE` yetkisine sahip olmalı. Süper kullanıcı gerekmiyor. Sağlayıcı ayrı roller oluşturmayı, geçici rol üyeliğini ve `public` şeması sahiplik devrini desteklemeli. Sağlayıcıya ait ek şemalar bulunan ortak veritabanını kullanmayın.
- Doğrudan bağlantı adresini kullanın. Geçiş kilidi aynı oturumda tutulur. İşlem bazlı bağlantı havuzu uygun değildir.
- psql 17+ için `PGHOST`, `PGPORT`, `PGDATABASE=finbudget`, `PGSSLMODE=verify-full` ve `PGSSLROOTCERT` (güvenilen kök sertifika yolu) tanımlayın. Her adımda `PGUSER` ile `PGPASSWORD` yalnız ilgili role ait olmalı. Hizmet sırlarını komut satırına veya depoya yazmayın.

## Sıra

1. Yöneticinin ortamına birbirinden ve yönetici parolasından farklı, rastgele ve en az 24 karakterlik `FINBUDGET_RUNTIME_PASSWORD` ile `FINBUDGET_MIGRATOR_PASSWORD` sırlarını ekleyin. Depo kökünde bir kez `psql -X -v managed_fresh=true -f Database/Roles/bootstrap.sql` çalıştırın. Bu işlem veritabanının genel erişimini kaldırır. Kurulum işlemi hata verirse transaction geri alınır. Yönetici ortamını kapatın.
2. Yalnız geçiş işlemi için `FINBUDGET_MANAGED_HOST=<doğrudan DNS adı>`, `FINBUDGET_ALLOW_MAIN_DB=YES`, `FINBUDGET_MIGRATIONS_CONNECTION=Host=<aynı DNS adı>;Port=<port>;Database=finbudget;Username=finbudget_migrator;SSL Mode=VerifyFull;Root Certificate=<CA yolu>` ve `FINBUDGET_DB_PASSWORD=<geçiş rolü sırrı>` tanımlayın. `dotnet run --project tools/FinBudget.Migrations --configuration Release` çalıştırın. Ana veritabanı iznini işlemden sonra kaldırın.
3. `finbudget_migrator` olarak `psql -X -f Database/Roles/grants.sql`, ardından `finbudget_runtime` olarak `psql -X -f Database/Roles/verify.sql` çalıştırın. Her yükseltmede bu adımı yineleyin. Hata halinde yayını durdurun. API'ye yalnızca `finbudget_runtime` bağlantısını ve doğrulanan TLS ayarlarını verin.
4. Önce sentetik veriyle kayıt, tekrar gönderim, yeniden başlatma sonrası oturum, anahtar ve bildirim kontrollerini yapın. Sağlayıcının kota uyarılarını ve ayrı bir ortama geri yüklemeyi sınayın.

## Düşük tüketimli API

API için `FINBUDGET_MANAGED_HOST=<doğrudan DNS adı>`, `ConnectionStrings__DefaultConnection=Host=<aynı DNS adı>;Port=<port>;Database=finbudget;Username=finbudget_runtime;SSL Mode=VerifyFull;Root Certificate=<CA yolu>` ve `FINBUDGET_DB_PASSWORD=<uygulama rolü sırrı>` kullanın. API ortamına yönetici veya geçiş parolası vermeyin. JWT sırrı ayrıca gereklidir. API ve panel aynı kaynaktan sunulur. Mevcut güvenilir HTTPS vekil denetimini devre dışı bırakmayın. Sağlayıcının adres ve başlık davranışını önce sınayın.

Bu ayar bağlantı havuzunu en fazla 10 bağlantıyla sınırlar. Dakikalık abonelik taraması durur. Panel oturum açarken ve güncel aya dönerken kullanıcının vadesi gelen otomatik planlarını işler. Hatırlatıcı kontrolü API çalışırken gündüz saatlerinde yaklaşık saatte bir yapılır. Uyuyan sunucuda zamanında teslim garantisi yoktur.

Tek API örneği kullanın. PFX ve parolasını sırasıyla `/run/secrets/dataprotection.pfx` ve `/run/secrets/dp_cert_password` olarak bağlayın. Anahtar halkası sertifikayla, cihaz kayıtları anahtar halkasıyla şifrelenerek PostgreSQL'de saklanır. Sertifikayı yeniden dağıtımda değiştirmeyin. Yeni kurulum yerel cihaz dosyalarını içeri almaz.

## Yedekleme

Yukarıdaki psql ortamını geçiş rolüyle kullanarak PowerShell 7.4+ üzerinde `./tools/Backup-ManagedPostgres.ps1 -Destination <şifreli-dizin>` çalıştırın. Sunucu sürümüyle uyumlu PostgreSQL araçları gerekir. Arşiv finansal veri içerir. Sıkıştırma gizlilik sağlamaz. Arşivi depoya veya herkese açık CI çıktısına koymayın. Betik zamanlayıcı kurmaz. Günlük çalıştırma, saklama süresi ve hata bildirimi barındırma ortamı seçildiğinde ayarlanmalıdır.

Geri yükleme denemesinde ağdan yalıtılmış boş bir test sunucusu kullanın. SHA-256 özetini kontrol edin. Ayrı test rollerini hazırlayın, geçiş rolüyle `pg_restore --schema=public --exit-on-error --single-transaction --no-owner --no-privileges -d <boş-test-veritabanı> <arşiv>` uygulayın. Yetkileri yeniden verip doğrulayın. Geçiş sayısı, tablo satırları, kuruş değerleri ve saklanan sertifikayla anahtarların açılmasını kontrol edin. Test sırasında dış bildirimleri engelleyin.

## Yükseltme ve geri dönüş

Yükseltmeden önce şifreli yedek alın, çözme sertifikasını ve parolasını yedekten ayrı saklayın. Geçişler ayrı transaction'larda uygulanır. 014 ve 015 tablo ekler. 016 beş indeks ekler, disk alanı tüketir ve oluşturma sırasında yazmaları bekletebilir. Düşük trafikli bakım zamanı seçin. Kilit bekleme sınırı beş saniyedir. Hata halinde tamamlanan geçişler kalır. Sebebi giderip aynı sürümü tekrar çalıştırın. Geri dönüş gerekiyorsa yazmaları durdurun ve yedeği ayrı veritabanında önceki uygulama sürümüyle doğrulayın. Geçiş günlüğünü veya yeni tabloları elle silmeyin.
