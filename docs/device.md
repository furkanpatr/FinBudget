# FinBudget cihaz sürümü

## Başlatma

Depo kökünde Node.js 24 ile paketi oluştur. Yerelde denemek için Python 3 ile yalnızca çıktı klasörünü sun.

```sh
npm ci --prefix tools/document-libs --ignore-scripts --omit=optional
node tools/build-local.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory artifacts/local
```

[FinBudget cihaz sürümünü aç](http://127.0.0.1:4173/). HTML dosyasını çift tıklayarak çalıştırma. Mobil kurulum için telefondan erişilebilen güvenilir bir HTTPS adresi gerekir. Yalnızca `artifacts/local/` içeriğini kullan. Aynı alan adında başka uygulama veya güvenilmeyen betik barındırma. Statik dosyaları değiştirebilen biri, sonraki açılışta girilen parolaya ve açık kasaya erişebilir.

1. İlk açılışta çevrimdışı kullanıma hazır mesajını bekle. Telefonda ana ekrana ekle ve kasanı bu simgeden açılan uygulamada oluştur.
2. Bir kullanıcı adı ve benzersiz, uzun bir parola seç. Adın şifreli kasanın içinde saklanır. Her tarayıcı profilinde bu adreste tek yerel üyelik bulunur. Giriş için yalnız parola gerekir. Merkezi parola sıfırlama yoktur.
3. Bağlantıyı kesip aynı adresten tekrar açmayı dene. Varsayılan olarak yeniden açılışta ve beş dakika arka planda kaldıktan sonra kasa parolası istenir.
4. **Bu cihazda 30 gün boyunca parola sorma** seçeneğini yalnızca kendi kilitli cihazında kullan. Bu seçim tarayıcıda dışa aktarılamayan bir CryptoKey saklar. Cihazına erişen biri de kasayı açabilir. Süre uygulama tarafından cihaz saatine göre denetlenir. **Ayarlar → Otomatik girişi kapat** kayıtlı anahtarı siler. Mevcut oturum devam eder, sonraki açılışta parolan gerekir. Süre dolduğunda ilk kontrolde otomatik açılış kapatılır. Üyelik ve kayıtlar korunur. Yedeklere oturum anahtarı eklenmez.

## Aylık analiz ve planlama

- **Genel Bakış → Aylık özet** altında seçili ayı önceki ayla karşılaştırabilir, altı aylık gider eğilimini görebilirsin. Beş aylık ortalamada kayıtsız aylar sıfır sayılır.
- Her ay için bir birikim hedefi belirleyebilirsin. İlerleme, kayıtlı gelirden giderler çıkarılarak hesaplanır. Açık varsa hedefe kalan tutar bu açığı da içerir. Geçmişte yalnızca hedef belirlenen aylar sayılır.
- **Bütçeler** ekranında kayıtlı harcamaları, aya düşen taksit paylarını ve kategori sınırına kalan veya sınırı aşan tutarı görebilirsin. Güncel ayda sınırın %80’ine ulaştığında uyarı görürsün.
- **Bütçeler → Önceki aydan kopyala** yalnızca seçili ayda eksik olan sınırları sunar. Seçimi ve tutarları düzenleyebilirsin. Tüm seçimler birlikte kaydedilir.
- **Abonelikler** aylık ve yıllık planları destekler. Yıllık plan vadesinde tek ödeme oluşturur. Aylık karşılık, toplam yıllık bedelin 12’ye bölünmesiyle kuruşa yuvarlanır. Tutarı veya sıklığı değiştirince önceki bedeli **Fiyat geçmişi** altında görebilirsin. Bugün dahil 30 günlük listeye ek olarak uygulama içi bildirimlerde yaklaşan yenilemeleri son yedi günde görebilirsin.
- **Aylık özet → PDF indir** ile gelir, gider, net tutar, hedef ve kategori toplamlarını cihazında kaydedebilirsin. PDF şifresizdir. Kasa yedeği olarak kullanılamaz.

## Yedekleme ve geri yükleme

**Ayarlar → Şifreli yedek indir** tüm kasanın bir kopyasını alır. Dosyayı başka bir güvenli ortama taşı. İndirilenler klasörünün bulut eşitlemesini kontrol et. Otomatik yedekleme yoktur. Tarayıcı site verilerini temizlerse, cihaz kaybolursa veya gizli pencere kapanırsa tek kopya kaybolabilir.

**Ayarlar → Yedekten geri yükle** ile `.finbudget` dosyasını seç ve o yedeğin parolasını gir. Geri yükleme ekranını açmak oturumu kapatır. Mevcut kasa varsa önce yedek al. Onaydan sonra içeriğin tamamı değiştirilir, kayıtlar birleştirilmez. Yeni cihazda aynı adımlar ilk ekrandan uygulanır. Sunucudaki hesaplar, PostgreSQL ve JSON dışa aktarımları ayrı kalır.

İndirmeyi kontrol ettikten sonra **Dosyayı kaydettim** seçeneğiyle tarihi doğrula. Tarih yalnızca bu tarayıcıda saklanır. Tarih yoksa veya yedi gün geçtiyse Genel Bakış’ta hatırlatma görünür. Geri yüklerken onaydan önce kayıt sayılarını incele. Parolalar farklıysa karşılaştırma için mevcut kasa parolanı da gir. Mevcut kasaya erişemiyorsan karşılaştırma alanını boş bırakabilirsin.

## Teknik sınırlar

- Kasa tarayıcı profiline, site adresine (protokol, alan adı ve port) ve uygulama dizinine bağlıdır. Adres değişiminden önce yedek al. Birden çok sekmede eşzamanlı düzenleme yapma.
- IndexedDB kaydı ve yedek aynı şifreli biçimdedir. Web Crypto ile PBKDF2-SHA256 (600.000 yineleme, 16 bayt rastgele tuz) ve AES-256-GCM (her yazmada yeni 12 bayt IV) kullanılır. Kasa tek işlemde değiştirilir. Şifreli dosya sınırı 24 MiB. Büyük kasalarda her değişiklik tüm kasayı yeniden şifreler.
- Parola ve açık kayıtlar uygulama tarafından kalıcı depoya yazılmaz. Tema tercihi ve sabit uygulama dosyaları şifresizdir. Cihaz, tarayıcı eklentileri ve parola yöneticisini ayrıca koru.
- Kullanım analitiği, hesap senkronizasyonu ve sunucu bildirimleri yoktur. Otomatik vadeler panel açıldığında veya güncel ay yenilendiğinde işlenir. Siteyi sunan hizmet bağlantı bilgilerini görebilir. Cihaz modu tek başına coğrafi veri konumu garantisi vermez.

## Ekstre, fiş ve fatura

Çevrimdışı kurulum tamamlandıktan sonra **İşlem ekle → Belge oku** yolunu kullan. PDF, JPG veya PNG seç ve **Önizle** düğmesine bas. Kaydetmek istediğin işlemlerin tarihini, açıklamasını, tutarını ve kategorisini kontrol et. Giderlerde ödeme yöntemini de kontrol et. Kaydettikten sonra ilk seçili işlemin ayı açılır.

- Dosya sınırı 8 MB, PDF sınırı 20 sayfa ve en fazla 500 işlemdir. Metin katmanı olmayan en fazla 3 sayfa ve fotoğraflar Türkçe OCR ile okunur. Parolalı PDF desteklenmez.
- Metin içeren PDF’lerde sütun başlıkları ve konumları kullanılır. Bakiye sütunlu hesap hareketlerinde gider için eksi işaretli işlem tutarı aranır. Puan, bonus ve bakiye tutarları aktarılmaz.
- Serbest metinden veya görüntüden okunan hesap hareketlerinde işaretsiz tutarlar **Atlanan satırlar** bölümüne gider. Kredi kartı ekstrelerinde işaretsiz harcamalar seçilebilir.
- Desteklenen Kanal sütunlu TL vadesiz hesap PDF’lerinde gelen para, giden para ve banka masrafları ayrı gösterilir. Grup başlığı tüm grubu, alttaki gelir ve gider toplamları yalnız seçtiğin satırları gösterir. Grubun kutusuyla o grubu, **Tümünü seç** ile kaydedilebilir tüm satırları işaretle.
- Açıklamadaki gönderen veya alıcı bilgisi tutarın işaretiyle çelişirse işlem **İncelenmesi gereken** grubuna taşınır. **İşlem türü** alanından sınıflandırdıktan sonra satırı seç. Yanlış sınıflandırılan satırları aynı alandan düzeltebilirsin. Hariç tutulanlar, inceleme bekleyenler ve daha önce aktarılanlar toplu seçime girmez. **Atlanan satırlar** bölümünde tanınabilen satırların sayfası, metindeki sırası ve atlama nedeni gösterilir.
- Tanınan hesap hareketlerinde **Banka Transferi**, kredi kartı ekstrelerinde **Kredi Kartı** önerilir. Komisyonlar **Banka masrafları**, BSMV ve KKDF **Vergi ve harç** kategorisine önerilir. Kaydetmeden önce önerileri kontrol et.
- Kendi hesapların arasındaki hareketi saklamak için **Kendi hesaplarım** seçip satırı işaretle. **Ayarlar → İç transferler** altında görebilirsin. Gelir ve gider toplamları değişmez. İki ayrı ekstrede aynı transferin iki yönü varsa tek kayıt için birini seç. **Hariç tut** seçersen o satır bu aktarımda kaydedilmez.
- Paraf, Bonus, World ve Bankkart benzeri dört sütun düzeni sentetik PDF’lerle sınandı. Tüm bankaların ve ekstre sürümlerinin uyumluluğu doğrulanmadı. Tarama ve fotoğraflarda sütun konumları kaybolabilir. Her fiş veya faturayı tek dolu sayfa olarak seç. İadeleri, kart ödemelerini, taksitleri ve belirsiz satırları ayrıca kontrol et. Tanınmayan giderleri elle gir.
- Fişlerde KDV, indirim, nakit ve para üstü ayrı birer harcama sayılmaz. Faturalarda varsa ödenecek tutar ve düzenleme tarihi kullanılır. Yalnızca son ödeme tarihi bulunan veya birden fazla farklı ödenecek tutar içeren belgelerde gider önerilmez. Faturayı henüz ödemediysen aynı harcamayı hem gider hem de planlı ödeme olarak kaydetme.
- PDF.js, Tesseract ve Türkçe dil verisi ilk kurulumda uygulamayla birlikte önbelleğe alınır. Dosya ve ham metin sunucuya gönderilmez. Onaylanan satırların ve dosyanın dijital özetleri şifreli yedeğe dahildir. Aynı satır tekrar kaydedilemez. Farklı ekstrelerde ilk okunan tarih, yön, tutar ve sadeleştirilmiş işlem adı karşılaştırılır. Benzer işlemleri ayrı ayrı inceleyip gerçekten farklıysa onayla.

### Aktarımı geri alma

**Ayarlar → Aktarım geçmişi** ekranında ilgili aktarımı bul. **Geri al** ile kayıtları incele ve onayla. Yalnızca o aktarımdaki değişmemiş kayıtlar kaldırılır. Düzenlenen ve ödemeye bağlı kayıtlar korunur. Silinmiş kayıtlar geri getirilmez. Geri alınan satırlar tekrar aktarılabilir.

**Bu işletme için kategoriyi hatırla** seçiliyken gideri aktarırsan sonraki belgelerde aynı işletme adı için bu kategori önerilir. Büyük ve küçük harfler ile fazladan boşluklar eşleşmeyi etkilemez. Tercihler aktarımı geri alınca korunur. **Ayarlar → Kategori kuralları** üzerinden silebilirsin.

Aktarım geçmişi özelliğinden önceki aktarımlar listelenmez. Güncellemeden önce şifreli yedek al. İlk belge aktarımı en az sürüm 2 gerektirir. İlk işletme kuralı, yıllık abonelik veya fiyat geçmişi kaydı kasayı sürüm 3’e geçirir. Uygulama önceki kasaları okur. Eski uygulamalar sürüm 3’ü açamaz. Geri dönüşte yeni kayıtları korumak için güncel uygulamayı ve yedeğini sakla.

## Yerel test

### Başvuru kanalı

Yayın paketi için `FINBUDGET_PRIVACY_EMAIL` ortam değişkenini veya Git dışında kalan `.secrets/device-contact.txt` dosyasını kullan. Ortam değişkeni önceliklidir. **Adres, oluşturulan gizlilik sayfasında herkese görünür.** Kişisel iletişim bilgisini kaynak dosyalarına yazma. Yalnızca göndermeye karar verdiğin mesaj posta uygulamasından iletilir.

`node tools/check-device.mjs --release` başvuru adresi yoksa veya örnek adres kullanılmışsa durur. Adressiz geliştirme paketleri deneme uyarısı gösterir. Adres değiştiğinde paketi yeniden oluştur.

Yayın öncesi [kontrol listesi](release-checklist.md) için `node tools/check-device.mjs` çalıştır. Aşağıdaki komutlar ayrı testleri tekrarlar.

```sh
node tools/test-document-parser.mjs
node tools/test-local-ledger.mjs
node tools/build-local.mjs
node tools/test-local-build.mjs
node tools/test-local.mjs
```

Son komut Windows üzerinde Chrome kullanır. Başka bir kurulum için çalıştırılabilir tarayıcı yolunu ilk argüman olarak ver. Test geçici bir profil ve sentetik veriler kullanır.

Belge testi, tools/fixtures/receipts/ içindeki sentetik POS ve akaryakıt fişlerini, su ve internet faturalarını JPG, PNG, metinli PDF ve taranmış PDF olarak okur. Taramalar test sırasında JPG örneklerinden üretilir. Satıcı, tarih ve tutarın yanı sıra yalnızca sayfa numarası seçilebilen bir PDF de kontrol edilir. Örnekler uygulama paketine dahil edilmez.

## Cloudflare yerel denemesi

Hedef adres `app.finbudget.workers.dev`. Worker adı `app` olduğu için yayın öncesinde seçili Cloudflare hesabının Workers alt alanının `finbudget.workers.dev` olduğunu doğrula. Farklı bir hesapta devam etme. Aşağıdaki yerel test adresi yayına açmaz.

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
