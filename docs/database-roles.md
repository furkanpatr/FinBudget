# PostgreSQL rolleri ve yetkiler

Her ortam için FinBudget’a ayrılmış bir PostgreSQL 18 sunucusu kullanın. Roller aynı sunucudaki tüm veritabanlarında geçerlidir. Aşağıdaki işlemleri başka projelerin de kullandığı bir sunucuda çalıştırmayın.

| Hesap | Görevi |
| --- | --- |
| Kurulum yöneticisi | Veritabanını ve hizmet hesaplarını oluşturur. Veritabanının sahibi olarak kalır. |
| `finbudget_migrator` | `public` şemasının, tabloların, kimlik dizilerinin ve DbUp günlüğünün sahibidir. Güncellemeleri ve yetkileri uygular. |
| `finbudget_runtime` | API isteklerini işler. Şema veya geçici tablo oluşturamaz ve geçiş günlüğüne erişemez. |

API hesabı kategorileri ve ödeme yöntemlerini okuyabilir. Kullanıcı, belge aktarımı, ödeme bağlantısı ve ödeme geçmişi tablolarında okuma ve ekleme yapabilir. Altı mali kayıt tablosunda ayrıca güncelleme ve silme yetkisi vardır. Hesap ve kart adlarını okuyabilir, ekleyebilir ve güncelleyebilir. Adları arşivlemek geçmiş kayıtları korur. Kayıt sahipliğini ve ödenmiş kayıtları API denetler.

Kullanıcı tablosunda güncelleme yalnız parola ve kurtarma özeti sütunlarıyla sınırlıdır. API, tekrar denetimi kayıtlarını ve veri koruma anahtarlarını okuyup ekleyebilir. Şifreli bildirim kaydını güncelleyebilir. Cihaz oturumlarını okuyabilir, oluşturabilir ve iptal edebilir. Hesap silme ve özellik sayma işlemleri için ayrı işlevler kullanılır. Güncel izinler [grants.sql](../Database/Roles/grants.sql) dosyasındadır.

Yönetilen bir veritabanı için [ayrı kurulum rehberini](managed-postgresql.md) izleyin.

## İlk kurulum

Docker Compose, [bootstrap.sql](../Database/Roles/bootstrap.sql) dosyasını yalnızca boş bir veri birimini hazırlarken çalıştırır. [Kurulum rehberindeki](setup.md) üç farklı parolayı önceden ayarlayın. İlk kurulumda veritabanı üç parolayı da alır. API ve doğrulama hizmeti yalnızca API parolasını, geçiş ve yetkilendirme hizmetleri yalnızca geçiş parolasını alır.

Yerel kurulumda psql 18 kullanın. Yönetici hesabıyla `finbudget` veritabanını oluşturun. Test ortamında aşağıdaki **tüm adımlarda** bunun yerine `finbudget_automated_test` kullanın.

1. Ayrı bir terminalde yönetici için `PGPASSWORD`, diğer hesaplar için `FINBUDGET_RUNTIME_PASSWORD` ve `FINBUDGET_MIGRATOR_PASSWORD` değerlerini güvenli kaynaktan alın. Hizmet parolaları en az 24 karakter olmalı. Parolaları psql komutuna yazmayın. Sunucunun parametre değerlerini günlüğe kaydetmediğini kontrol edin.
2. Aşağıdaki komutu proje klasöründe çalıştırın. Gerekiyorsa yönetici adını ve portu kendi kurulumunuza göre değiştirin.

```powershell
psql -X -h 127.0.0.1 -U finbudget_bootstrap -d finbudget -f Database/Roles/bootstrap.sql
if ($LASTEXITCODE) { throw "Hesaplar hazırlanamadı" }
```

3. Bu terminali kapatın. [Kurulum rehberindeki](setup.md) DbUp adımını `finbudget_migrator` ile çalıştırın. Test ortamında `FINBUDGET_MIGRATIONS_CONNECTION` yalnızca test veritabanını göstermeli. `FINBUDGET_ALLOW_MAIN_DB` ayarını etkinleştirmeyin.

## Yetkileri uygulama ve doğrulama

Her şema güncellemesinden sonra yeni bir terminalde şu komutları çalıştırın. Compose bu adımları kendisi yürütür.

```powershell
psql -X -W -h 127.0.0.1 -U finbudget_migrator -d finbudget -f Database/Roles/grants.sql
if ($LASTEXITCODE) { throw "Yetkiler uygulanamadı" }
psql -X -W -h 127.0.0.1 -U finbudget_runtime -d finbudget -f Database/Roles/verify.sql
if ($LASTEXITCODE) { throw "Yetkiler doğrulanamadı" }
```

[grants.sql](../Database/Roles/grants.sql) tablo ve dizi yetkilerini tek işlemde düzenler. [verify.sql](../Database/Roles/verify.sql) API oturumunu, sahipliği ve geçerli yetkileri denetler. Hata alırsanız durun. API’ye yönetici yetkisi vermeyin. Yeni tablolar otomatik olarak erişime açılmaz. İki betiği birlikte güncelleyin.

## Eski tek hesaplı Docker kurulumundan geçiş

Bu işlem bir kez yapılır. Önce onay alın. Sunucuyu, veri birimini, veritabanı sahibini, geçiş geçmişini ve geri yükleme noktasını kontrol edin. [Gelir kontrolünü](database-migrations.md) yapın. Kayıt sayılarını ve toplamları not edin. Tüm API örneklerini ve eski güncelleme görevlerini durdurun.

1. Mevcut yönetici parolasını koruyarak üç parolayı ayarlayın. `docker compose up -d db` ile yalnızca veritabanını başlatın. `POSTGRES_USER` değişikliği mevcut hesapların adını değiştirmez.
2. Eski yönetici `finbudget_app` ise proje klasöründe şu komutu çalıştırın.

```powershell
docker compose exec -T db sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -h 127.0.0.1 -U finbudget_app -d finbudget -v upgrade_existing=true -f /docker-entrypoint-initdb.d/10-roles.sql'
if ($LASTEXITCODE) { throw "Rol geçişi başarısız oldu" }
```

3. Betik çakışan hesapları, tanınmayan nesneleri ve beklenmeyen sahipleri reddeder. Yalnızca denetlediği tabloları ve bağlı dizileri aktarır. Geçiş geçmişini korur. Eski yönetici hesabını API’den çıkarın. Yönetici erişimini koruyarak [parolasını yenileyin](secret-management.md).
4. `docker compose up -d --build verify` çalıştırın. `docker compose ps -a` çıktısında `migrations`, `grants` ve `verify` işlemlerinin çıkış kodu sıfır olmalı. Kayıt sayılarını ve toplamları karşılaştırıp API’yi başlatın.

İşlem tamamlanmadan hata oluşursa PostgreSQL değişiklikleri geri alır. Sahiplik aktarımı tamamlandıysa uygulamayı kapalı tutun ve yalnızca başarısız adımı düzeltip yineleyin. Kurulum betiğini tekrar çalıştırmayın. Yedeği geri yüklemek veya sahipliği geri çevirmek için ayrıca onay alın. Yedekten sonra eklenen verileri hesaba katın.
