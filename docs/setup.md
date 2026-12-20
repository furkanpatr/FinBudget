# Kurulum ve testler

İki yöntemden birini seçin. Docker kullanıyorsanız doğrudan [Docker ile kurulum](#docker-ile-kurulum) bölümüne geçin. Komutları proje klasöründe PowerShell 7 ile çalıştırın. `YOUR_` ile başlayan örnek değerleri kendi bilgilerinizle değiştirin.

## Bilgisayarda kurulum

**Profil anahtarı** için [geçiş notlarını](database-migrations.md) okuyun. İlk kurulumda 32 rastgele baytı 64 onaltılık karakter olarak üretip ayrı bir parola kasasına kaydedin. Her geçiş ve API başlangıcında aynı değeri güvenli ortamdan `FINBUDGET_PROFILE_KEY` olarak sağlayın. Var olan anahtarın üzerine yazmayın. Docker dışındaki .NET komutları `.env` dosyasını kendiliğinden okumaz.

.NET 10 SDK ve FinBudget’a ayrılmış bir PostgreSQL 18 kurulumu gerekir.

**1. Veritabanını hazırlayın.** Yönetici hesabıyla `finbudget` veritabanını oluşturun. [Rol kurulum rehberine](database-roles.md) göre iki hesap hazırlayın. `finbudget_migrator` tabloları oluşturur ve günceller. API ise `finbudget_runtime` hesabını kullanır.

Mevcut bir veritabanınız varsa önce rehberdeki geçiş adımlarını izleyin. Roller aynı PostgreSQL kurulumundaki tüm veritabanlarını etkileyebilir. Bu işlemleri başka projelerle ortak kullanılan bir sunucuda çalıştırmayın.

**2. Bağlantı bilgilerini kaydedin.** Aşağıdaki komutlar ayarları .NET User Secrets içinde saklar. JWT için en az 32 baytlık rastgele bir anahtar kullanın.

```powershell
dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Host=localhost;Database=finbudget;Username=finbudget_runtime;Password=YOUR_RUNTIME_PASSWORD" --project FinBudget.Api.csproj

dotnet user-secrets set "Jwt:Key" "YOUR_LONG_RANDOM_JWT_SECRET" --project FinBudget.Api.csproj
```

**3. Tabloları oluşturun veya güncelleyin.** Bu komut ana `finbudget` veritabanında değişiklik yapar. Önce bağlantı adresini kontrol edin. Mevcut bir kurulumda [güncelleme notlarını](database-migrations.md) okuyun.

```powershell
$previousMigrationsConnection = $env:FINBUDGET_MIGRATIONS_CONNECTION
$previousAllowMainDb = $env:FINBUDGET_ALLOW_MAIN_DB

try {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = "Host=localhost;Database=finbudget;Username=finbudget_migrator;Password=YOUR_MIGRATOR_PASSWORD"
    $env:FINBUDGET_ALLOW_MAIN_DB = "YES"

    dotnet run --project tools/FinBudget.Migrations/FinBudget.Migrations.csproj
    if ($LASTEXITCODE -ne 0) {
        throw "Veritabanı güncellenemedi (çıkış kodu $LASTEXITCODE)."
    }
}
finally {
    $env:FINBUDGET_MIGRATIONS_CONNECTION = $previousMigrationsConnection
    $env:FINBUDGET_ALLOW_MAIN_DB = $previousAllowMainDb
}
```

**4. Yetkileri kontrol edin.** [Rol rehberindeki](database-roles.md) `grants.sql` ve `verify.sql` adımlarını sırayla tamamlayın. Ardından API’yi başlatın.

```powershell
dotnet run --project FinBudget.Api.csproj
```

[İlk isteğinizi](api.md) göndermek için sunucunun açılmasını bekleyin. Varsayılan HTTP profili `http://localhost:5099` adresini kullanır.

## Docker ile kurulum

API ve geçiş hizmeti aynı kalıcı `FINBUDGET_PROFILE_KEY` değerini ister. Yalnızca yeni kurulumda `[Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))` ile üretin. JWT anahtarından ayrı tutun. Yerel Compose için Git dışında kalan ve erişimi sınırlandırılmış `.env` dosyasını kullanabilirsiniz. [Kişisel veri ve yayın kontrollerini](privacy-operations.md) tamamlamadan kullanıcı kaydı almayın.

Docker Desktop ve Docker Compose gerekir. Eski bir Docker veri birimini kullanacaksanız önce [geçiş rehberini](database-roles.md) okuyun.

### 1. Sertifikayı hazırlayın

`.secrets/dataprotection.pfx` zaten varsa bu adımı atlayın. İlk kurulumda Windows’ta PowerShell üzerinden aşağıdaki komutlarla bir sertifika oluşturun. Uygulama bu sertifikayla veri koruma anahtarlarını şifreler.

```powershell
New-Item -ItemType Directory -Path ".secrets" -Force | Out-Null

$dpCert = New-SelfSignedCertificate -Type DocumentEncryptionCert -Subject "CN=FinBudget DataProtection" -CertStoreLocation "Cert:\CurrentUser\My" -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(2)

$pfxPassword = Read-Host "PFX sertifikasının parolası" -AsSecureString

Export-PfxCertificate -Cert $dpCert -FilePath ".secrets/dataprotection.pfx" -Password $pfxPassword
```

Sertifikayı ve parolasını güvenli bir yerde yedekleyin. Özel anahtarı kaybederseniz eski verilere erişemeyebilirsiniz. Sertifikaları, parolaları ve anahtarları Git’e eklemeyin.

### 2. Parolaları ayarlayın

Aynı terminalde üç farklı veritabanı parolası girin. Hizmet hesaplarının parolaları en az 24 karakter olmalıdır. PFX için önceki adımda kullandığınız parolayı girin.

```powershell
$env:FINBUDGET_POSTGRES_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "PostgreSQL yönetici parolası" -AsSecureString)).Password

$env:FINBUDGET_MIGRATOR_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Şema güncelleme parolası" -AsSecureString)).Password
$env:FINBUDGET_RUNTIME_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "API veritabanı parolası" -AsSecureString)).Password

$env:FINBUDGET_JWT_KEY = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))

$env:FINBUDGET_DP_CERT_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "PFX sertifikasının parolası" -AsSecureString)).Password
```

Yeniden başlatırken mevcut parolaları kullanın. Yukarıdaki komut her çalıştığında yeni bir JWT anahtarı üretir. Açık oturumların geçerli kalması için önceki anahtarı kullanın.

### 3. API’yi başlatın

8080 numaralı bağlantı noktasının boş olduğundan emin olun.

```powershell
docker compose up -d --build api
```

Compose, PostgreSQL’i başlatır, tabloları günceller ve yetkileri kontrol eder. API’ye `http://localhost:8080` adresinden ulaşabilirsiniz. Varsayılan ayarlarda yalnızca bu bilgisayardan erişim sağlanır. PostgreSQL dışarıya açılmaz.

Durumu ve son 30 kayıt satırını görmek için aşağıdaki komutları kullanın.

```powershell
docker compose ps -a
docker compose logs --tail 30 api
```

Uygulamayı durdurmak için aşağıdaki komutu çalıştırın.

```powershell
docker compose down
```

**Verilerinizi korumak için `-v` eklemeyin.** Bu seçenek veritabanını ve veri koruma anahtarlarını saklayan Docker birimlerini siler.

## Testler

Entegrasyon testleri gerçek PostgreSQL kullanır. Ayrı bir test ortamında `finbudget_automated_test` veritabanını oluşturun ve [rolleri hazırlayın](database-roles.md). Test aracı veritabanını kendisi oluşturmaz. İlk çalıştırmadan önce test veritabanında geçişleri tamamlayın ve [yetkileri uygulayıp doğrulayın](database-roles.md#yetkileri-uygulama-ve-doğrulama). Üretim ayarlarının bulunmadığı ayrı bir terminal kullanın.

```powershell
if ($env:FINBUDGET_MANAGED_HOST) { throw "Yönetilen sunucu ayarlarını içermeyen bir terminal kullanın." }
$previousJwt = $env:Jwt__Key
$previousTestConnection = $env:FINBUDGET_TEST_CONNECTION
$previousTestMigrator = $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION
try {
    $env:Jwt__Key = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
    $env:FINBUDGET_TEST_CONNECTION = "Host=127.0.0.1;Database=finbudget_automated_test;Username=finbudget_runtime;Password=YOUR_TEST_RUNTIME_PASSWORD"
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = "Host=127.0.0.1;Database=finbudget_automated_test;Username=finbudget_migrator;Password=YOUR_TEST_MIGRATOR_PASSWORD"
    .\tools\run-integration-tests.ps1
    if ($LASTEXITCODE -ne 0) {
        throw "Entegrasyon testleri başarısız oldu (çıkış kodu $LASTEXITCODE)."
    }
}
finally {
    $env:Jwt__Key = $previousJwt
    $env:FINBUDGET_TEST_CONNECTION = $previousTestConnection
    $env:FINBUDGET_TEST_MIGRATIONS_CONNECTION = $previousTestMigrator
}
```

İki bağlantı da aynı sunucuyu ve portu kullanmalıdır. Sunucu yalnızca `localhost` veya `127.0.0.1` olabilir. İki bağlantıyı da açıkça belirtin. Araç yetki betiklerini çalıştırmaz. Geçiş bağlantısı eksikse kısıtlı API hesabıyla güncelleme başarısız olabilir. API hesabına tablo değiştirme yetkisi vermeyin.

xUnit testleri kullanıcı erişimini, tutarları, raporları ve ödeme işlemlerini kontrol eder. Aynı anda gelen ödemeler, başarısız işlemlerin geri alınması ve ay sonu hesapları da test edilir.

[GitHub Actions](../.github/workflows/ci.yml), `main` dalına gönderilen değişiklikleri ve bu dala açılan birleştirme isteklerini kontrol eder. Kontroller arasında gizli bilgi taraması, derleme, veritabanı geçişleri, yetkiler, entegrasyon testleri, Docker ve HTTPS testleri bulunur.

## Test ortamında HTTPS

Bu adım isteğe bağlıdır. Ayrı bir test ortamı kullanın. Çalışan bir kurulumun veri birimlerini ikinci bir kurulumla paylaşmayın.

1. Docker ayarlarını ve PFX dosyasını hazırlayın. Sunucu sertifikasını `.secrets/tls/fullchain.pem`, özel anahtarı `.secrets/tls/privkey.pem` yoluna koyun.
2. `FINBUDGET_PUBLIC_HOST` değerine sertifikadaki alan adını yazın. Başına `https://` veya sonuna port ya da yol eklemeyin.
3. `172.30.249.0/29` ağının boş olduğunu kontrol edin. NGINX `172.30.249.2`, API ise `172.30.249.3` adresini kullanır.
4. [HTTPS ayarlarını](../compose.tls.yaml) kontrol edip NGINX’i başlatın.

```powershell
docker compose -f compose.yaml -f compose.tls.yaml config --quiet
if ($LASTEXITCODE) { throw "TLS ayarları geçersiz" }
docker compose -f compose.yaml -f compose.tls.yaml up -d --build proxy
```

Varsayılan olarak yalnızca NGINX, `127.0.0.1:443` üzerinden bağlantı alır. Yerel testlerde bu ayarı koruyun. Dış erişim için `FINBUDGET_TLS_BIND` ile ağ adresini seçin, yalnızca TCP 443’e izin verin ve erişimi başka bir bilgisayardan doğrulayın.

API yalnızca tanımlı NGINX adresinden gelen HTTPS isteklerini kabul eder. Bu ağlara başka hizmet bağlamayın. İletilen başlıkları otomatik işleme özelliğini açmayın. NGINX, istemciden gelen `X-Real-IP` değerinin üzerine bağlantı adresini yazar. API yalnızca doğrulanmış vekilden gelen bu bilgiyi belirli istekleri sınırlamak için kullanır.

Compose her hizmete kendi `FINBUDGET_DB_PASSWORD` değerini verir. Yerel User Secrets kullanımında bu değişkeni boş bırakın. Ayrıntılar için [parola ve anahtar yönetimine](secret-management.md) ve [HTTPS testine](../tools/test-publication.sh) bakın.
