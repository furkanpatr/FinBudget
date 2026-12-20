# FinBudget cihaz sürümü

## Başlatma

Depo kökünde Node.js 24 ile paketi oluştur. Yerelde denemek için Python 3 ile yalnızca çıktı klasörünü sun.

```sh
node tools/build-local.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory artifacts/local
```

[FinBudget cihaz sürümünü aç](http://127.0.0.1:4173/). HTML dosyasını çift tıklayarak çalıştırma. Mobil kurulum için telefondan erişilebilen güvenilir bir HTTPS adresi gerekir. Yalnızca `artifacts/local/` içeriğini kullan. Aynı alan adında başka uygulama veya güvenilmeyen betik barındırma. Statik dosyaları değiştirebilen biri, sonraki açılışta girilen parolaya ve açık kasaya erişebilir.

1. İlk açılışta çevrimdışı kullanıma hazır mesajını bekle. Telefonda ana ekrana ekle ve kasanı bu simgeden açılan uygulamada oluştur.
2. Bir kullanıcı adı ve benzersiz, uzun bir parola seç. Adın şifreli kasanın içinde saklanır. Her tarayıcı profilinde bu adreste tek yerel üyelik bulunur. Giriş için yalnız parola gerekir. Merkezi parola sıfırlama yoktur.
3. Bağlantıyı kesip aynı adresten tekrar açmayı dene. Varsayılan olarak yeniden açılışta ve beş dakika arka planda kaldıktan sonra kasa parolası istenir.
4. Yalnız kendi kilitli cihazında **Bu cihazda 30 gün açık kal** seçeneğini kullanabilirsin. Bu seçim tarayıcıda dışa aktarılamayan bir CryptoKey saklar. Cihazına erişen biri de kasayı açabilir. Süre uygulama tarafından cihaz saatine göre denetlenir. **Kilitle** anahtarı siler. Süre dolduğunda ilk kontrolde otomatik açılış kapatılır. Üyelik ve kayıtlar korunur. Yedeklere oturum anahtarı eklenmez.

## Yedekleme ve geri yükleme

**Ayarlar → Şifreli yedek indir** tüm kasanın bir kopyasını alır. Dosyayı başka bir güvenli ortama taşı. İndirilenler klasörünün bulut eşitlemesini kontrol et. Otomatik yedekleme yoktur. Tarayıcı site verilerini temizlerse, cihaz kaybolursa veya gizli pencere kapanırsa tek kopya kaybolabilir.

**Kilitle → Yedekten geri yükle** ile `.finbudget` dosyasını seç ve o yedeğin parolasını gir. Mevcut kasa varsa önce yedek al. Onaydan sonra içeriğin tamamı değiştirilir, kayıtlar birleştirilmez. Yeni cihazda aynı adımlar ilk ekrandan uygulanır. Sunucudaki hesaplar, PostgreSQL ve JSON dışa aktarımları ayrı kalır.

## Teknik sınırlar

- Kasa tarayıcı profiline, site adresine (protokol, alan adı ve port) ve uygulama dizinine bağlıdır. Adres değişiminden önce yedek al. Birden çok sekmede eşzamanlı düzenleme yapma.
- IndexedDB kaydı ve yedek aynı şifreli biçimdedir. Web Crypto ile PBKDF2-SHA256 (600.000 yineleme, 16 bayt rastgele tuz) ve AES-256-GCM (her yazmada yeni 12 bayt IV) kullanılır. Kasa tek işlemde değiştirilir. Şifreli dosya sınırı 24 MiB. Büyük kasalarda her değişiklik tüm kasayı yeniden şifreler.
- Parola ve açık kayıtlar uygulama tarafından kalıcı depoya yazılmaz. Tema tercihi ve sabit uygulama dosyaları şifresizdir. Cihaz, tarayıcı eklentileri ve parola yöneticisini ayrıca koru.
- Kullanım analitiği, hesap senkronizasyonu, sunucu bildirimleri ve fiş/ekstre yükleme yoktur. Otomatik vadeler panel açıldığında veya güncel ay yenilendiğinde işlenir. Siteyi sunan hizmet bağlantı bilgilerini görebilir. Cihaz modu tek başına coğrafi veri konumu garantisi vermez.

## Yerel test

### Başvuru kanalı

Yayın paketi için `FINBUDGET_PRIVACY_EMAIL` ortam değişkenini veya Git dışında kalan `.secrets/device-contact.txt` dosyasını kullan. Ortam değişkeni önceliklidir. **Adres, oluşturulan gizlilik sayfasında herkese görünür.** Kişisel iletişim bilgisini kaynak dosyalarına yazma. Yalnızca göndermeye karar verdiğin mesaj posta uygulamasından iletilir.

`node tools/check-device.mjs --release` başvuru adresi yoksa veya örnek adres kullanılmışsa durur. Adressiz geliştirme paketleri deneme uyarısı gösterir. Adres değiştiğinde paketi yeniden oluştur.

Yayın öncesi [kontrol listesi](release-checklist.md) için `node tools/check-device.mjs` çalıştır. Aşağıdaki komutlar ayrı testleri tekrarlar.

```sh
node tools/test-local-ledger.mjs
node tools/build-local.mjs
node tools/test-local-build.mjs
node tools/test-local.mjs
```

Son komut Windows üzerinde Chrome kullanır. Başka bir kurulum için çalıştırılabilir tarayıcı yolunu ilk argüman olarak ver. Test geçici bir profil ve sentetik veriler kullanır.

## Cloudflare yerel denemesi

Paketi oluşturduktan sonra PowerShell üzerinden aşağıdaki yerel emülatörü başlat. Bu işlem için Cloudflare hesabı gerekmez. npm ilk kullanımda Wrangler paketini indirir.

```powershell
$env:WRANGLER_SEND_METRICS='false'
npm exec --yes --package=wrangler@4.176.0 -- wrangler dev --local --ip 127.0.0.1 --port 18783
```

İkinci bir PowerShell penceresinde aynı proje klasöründen çalıştır.

```powershell
$env:FINBUDGET_LOCAL_WRANGLER_PORT='18783'
try { node tools/test-local.mjs } finally { Remove-Item Env:FINBUDGET_LOCAL_WRANGLER_PORT }
```

Emülatörü Ctrl+C ile kapat. Bu deneme yerel yönlendirmeleri, güvenlik başlığını, sunucu dosyalarının erişime kapalı olmasını ve mobil Chrome akışını denetler. Gerçek HTTPS dağıtımı ayrı doğrulanır. Cloudflare üzerinde HTML değiştiren ek hizmetleri ve analitik enjeksiyonunu kapalı tut. Dosya içerikleri değişirse çevrimdışı kurulum bütünlük kontrolünden geçmez.
