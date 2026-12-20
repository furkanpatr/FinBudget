# Oracle Cloud ARM64, PostgreSQL ve DuckDNS

**Türkiye’de saklama şartı olan kurulumlar için uyarı.** [OCI genel bölge listesinde](https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm) Türkiye bölgesi doğrulanmadı. Bu senaryoda aşağıdaki bulut adımlarını uygulamayın. Yalnızca çevrimdışı test bölümünü kullanın. Veritabanının, günlüklerin ve yedeklerin konumunu ayrıca doğrulayın.

Bu kılavuz boş bir Ubuntu ARM64 sunucusu içindir. Tek makinede API, web paneli, PostgreSQL 18 ve NGINX çalışır. Mevcut kişisel veritabanını, yerel ortam dosyalarını veya yedeklerini sunucuya taşımayın. Kurulum bir yüksek erişilebilirlik çözümü değildir.

## Çevrimdışı kontrol

Depo kökünde Bash, OpenSSL, Node.js ve Docker Compose v2.24.4 veya üstüyle çalıştırın. İlk test geçici bir dizin kullanır. İkinci test yalnızca Compose sonucunu okur. İkisi de sunucu açmaz.

```bash
bash tools/test-oracle-init.sh
node tools/test-oracle-compose.mjs
```

[CI](../.github/workflows/ci.yml) içindeki `oracle-arm64` işi, GitHub tarafından sağlanan geçici ARM64 makinede sahte bir sertifika otoritesiyle HTTPS, yanlış Host, dışa kapalı portlar, kayıt ve sertifika yenilemesini sınar. DuckDNS veya Oracle hesabına bağlanmaz.

## Sunucu hazırlığı

Aşağıdaki adımlar yalnızca kurulum kararı verildiğinde uygulanır.

1. Oracle ana bölgesinde [Always Free kapsamını](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) ve kalan toplam kotayı kontrol edin. Örnek başlangıç boyutu bir Ampere A1 Flex, 1 OCPU, 6 GB RAM ve 50 GB önyükleme diskidir. Deneme kredisine bağlı ücretli kaynak kullanmayın. Atıl sunucular geri alınabilir.
2. Ubuntu ARM64 üzerinde Docker Engine, Compose eklentisi, Bash, OpenSSL ve Certbot hazırlayın. `uname -m` sonucu `aarch64` olmalı. Docker ve Certbot yenileme zamanlayıcısının yeniden başlatma sonrası etkin olduğunu kontrol edin. Docker ağı için `172.30.249.0/29` boş olmalı.
3. OCI güvenlik kurallarında ve makinenin güvenlik duvarında SSH erişimini yönetici IP adresiyle sınırlayın. 5432 ve 8080 için gelen trafiği açmayın. Başlangıçta 443 de kapalı kalsın. Docker'ın [port ve güvenlik duvarı davranışını](https://docs.docker.com/engine/network/packet-filtering-firewalls/) hesaba katın.
4. [DuckDNS](https://www.duckdns.org/about.jsp) panelinde kendi alt alanınızı sunucunun genel IPv4 adresine bağlayın. Eski AAAA kaydı bırakmayın. DNS sonucunu bağımsız bir ağdan doğrulayın. IP değişirse kaydı güncelleyin. Sunucuyu bırakmadan önce kaydı kaldırın. DuckDNS belirtecini sunucuya veya Git'e eklemeyin.
5. Temiz sürümü yalnızca yöneticinin yazabildiği `/opt/finbudget` dizinine kurun. Aşağıda `ornek-ad.duckdns.org` yerine kendi adınızı kullanın. Komutlar yetkili bir Linux terminali içindir. İlk betik mevcut `.env` veya `.secrets` varsa durur. Yükseltmede tekrar çalıştırmayın.

```bash
cd /opt/finbudget
host=ornek-ad.duckdns.org
bash tools/oracle-init.sh "$host"
bash tools/oracle-compose.sh check
```

Yapılandırma doğrulaması gerçek DNS, TLS veya veritabanı bağlantısını sınamaz. `.secrets/oracle.env` erişimini yalnızca yöneticiyle sınırlayın. Dosya içeriğini ve ayrıntılı Compose çıktısını paylaşmayın. Oracle kurulumu `finbudget-oracle` proje adını kullanır. Normal `docker compose up` komutu farklı bir kurulum başlatır.

## Başvuru adresi

Gizlilik başvuruları için herkese açık bir e-posta adresi seçin. Sunucudaki `.secrets/oracle.env` dosyasına `FINBUDGET_PRIVACY_EMAIL=privacy@example.invalid` satırını kendi adresinizle ekleyin. Değişiklik API konteyneri yeniden oluşturulduğunda geçerli olur. Adres, giriş yapmadan erişilen `/privacy.html` sayfasında görünür. Git deposuna veya Docker imajına yazmayın. Adres tanımlanmazsa genel metin gösterilir.

## TLS ve ayrı ortam doğrulaması

[Certbot standalone](https://eff-certbot.readthedocs.io/en/stable/using.html#standalone) ile ilk sertifika ve sonraki [HTTP-01 doğrulamaları](https://letsencrypt.org/docs/challenge-types/) için TCP 80 erişilebilir olmalıdır. Bu portta panel sunulmaz. Sertifika isteği alan adını kamuya açık sertifika kayıtlarına ekleyebilir.

```bash
certbot certonly --standalone --cert-name "$host" -d "$host"
bash tools/oracle-compose.sh start
bash tools/oracle-compose.sh status
curl --resolve "$host:443:127.0.0.1" --fail --silent --show-error -o /dev/null "https://$host/"
install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
install -m 0755 deploy/finbudget-renew.sh /etc/letsencrypt/renewal-hooks/deploy/finbudget
certbot renew --cert-name "$host" --dry-run --run-deploy-hooks
```

Yenileme kancasını ilk başarılı HTTPS denemesinden sonra kurun. NGINX yalnızca bu alanın `live` ve `archive` dizinlerini salt okunur bağlar. Kanca farklı sertifikaları atlar ve NGINX ayarını sınamadan yeniden yüklemez.

İlk çalıştırma yalnızca `127.0.0.1:443` dinler. Geçiş, yetkilendirme ve doğrulama işlerinin sıfır çıkış koduyla bittiğini kontrol edin. Sentetik kayıtlarla [yayın listesini](release-checklist.md) tamamlayın. Yeniden başlatma sonrasında oturum, bildirim, ödeme ve veritabanı kalıcılığını sınayın. Veritabanı ve API için dışarıya açılmış port bulunmamalıdır.

## Yedekleme ve erişim

Gerçek kayıt kabul etmeden önce günlük şifreli yedeklemeyi sunucudan bağımsız bir hedefe kurun. [Yedek ve geri dönüş](secret-management.md) denemesini izole PostgreSQL üzerinde tamamlayın. PowerShell aracında konteyner adlarını `-DatabaseContainer finbudget-oracle-db-1 -ApiContainer finbudget-oracle-api-1` ile belirtin. PFX, anahtar birimi ve veritabanı birlikte kurtarılmalı, PFX parolası ve ortam sırları ayrı bir güvenli yerde tutulmalıdır. İzlemede yedek yaşı, disk doluluğu ve TLS son kullanma tarihini kontrol edin.

Yalnızca yayın onayından sonra `.secrets/oracle.env` içinde `FINBUDGET_TLS_BIND` değerini makinenin VNIC üzerindeki özel IPv4 adresine ayarlayın. `check` ve `start` adımlarını tekrarlayın. OCI ve sunucu tarafında TCP 443 erişimini açıp başka bir ağdan sınayın. Erişimi geri çekmek için önce OCI kuralını kapatın, ardından bağlama adresini tekrar `127.0.0.1` yapıp aynı adımları uygulayın. Veri birimlerini silmeyin.
