# API kullanımı


| İşlem | API yolu |
| --- | --- |
| Hesap oluşturma ve giriş yapma | `/api/auth` |
| Kurtarma kodu oluşturma | `POST /api/auth/recovery-code` |
| Şifre yenileme | `POST /api/auth/reset-password` |
| Aylık gösterge paneli | `GET /api/dashboard?month=2026-12-01` |
| Aya ait gelir veya gider satırları | `GET /api/dashboard/transactions?month=2026-12-01&kind=expense` |
| [Fiş ve ekstre aktarımı](expense-imports.md) | `/api/expense-imports` |
| [Hesap ve kart adları](installments.md) | `/api/accounts`, `/api/cards` |
| Taksit takvimi | `/api/installments` |
| Gider ekleme, listeleme, düzenleme ve silme | `/api/expenses` |
| Gelir ekleme, listeleme, düzenleme ve silme | `/api/incomes` |
| Kategoriye göre aylık bütçe sınırı belirleme | `/api/budget-limits` |
| Haftalık, aylık veya yıllık ödeme planlama | `/api/recurring-payments` |
| Yaklaşan ödemeleri takip etme, erteleme ve ödendi olarak işaretleme | `/api/future-payments` |
| Bekleyen planın son ertelemesini geri alma | `PATCH /api/future-payments/{id}/undo-postpone/{historyId}` |
| Ödeme ve erteleme geçmişi | `GET /api/future-payments/history` |
| Gelir ve giderleri karşılaştırma, finansal disiplin puanını görme | `/api/reports` |

Raporları haftalık, aylık veya seçtiğiniz tarih aralığına göre inceleyebilirsiniz. Düzenli ödemelerde sistem, ay sonlarını ve artık yılları hesaba katar.

## Hesap oluşturma ve giriş

Kayıtta ad, soyad, e-posta ve 12–256 karakterli şifre gerekir. Telefon isteğe bağlıdır. Ad, soyad, telefon ve e-posta en fazla 100 karakter olabilir. Bu alanların başındaki ve sonundaki boşluklar temizlenir. Şifredeki boşluklar korunur. Mevcut kullanıcılar eski şifreleriyle giriş yapabilir.

Yeni e-posta adreslerinde A–Z harfleri küçük harfe dönüştürülür. Aynı adresin farklı harf büyüklüğüyle yeniden kaydı engellenir. Girişte tek eşleşme varsa harf büyüklüğü fark etmez. Eski hesaplarda yalnızca yazımı farklı birden fazla kayıt varsa e-posta adresini kayıtlı biçimiyle girin.

## Gösterge paneli

Tarayıcıda ana sayfayı açıp giriş yapın. Üstteki oklarla ayı değiştirin. Ay adına veya yenile düğmesine tıkladığınızda bu aya dönersiniz.

### Ana ekrandan açma ve cihaz oturumu

HTTPS üzerinden “Ana ekrana ekle” düğmesini kullanın. iPhone’da Safari’nin Paylaş menüsünden, Android’de Chrome menüsünden ana ekrana ekleyebilirsiniz. Simgeye dokunarak uygulamayı açın. İlk girişte “Bu cihazda 30 gün açık kal” seçeneği bağımsız uygulamada işaretlidir. Normal tarayıcıda isteğe bağlıdır. Paylaşılan cihazlarda bu seçeneği kapatın. Bütçeye erişim için internet gerekir.

Panel, HTTPS üzerinde giriş isteğine `X-FinBudget-Session` başlığını ekler. `remember` değeri 30 günlük sabit süreli bir cihaz oturumu oluşturur. `forget` önceki cihaz oturumunu kaldırır. Başlıksız istemciler bir saatlik erişim belirteciyle çalışmaya devam eder.

- `POST /api/auth/session` ve `X-FinBudget-Session: restore` ile uygulama açılışında veya erişim süresi dolduğunda yeni belirteç alınır. Tarayıcı `__Host-finbudget` çerezini otomatik gönderir. Çerez Secure, HttpOnly ve SameSite=Strict niteliklerini taşır. Veritabanında yalnızca cihaz sırrının özeti tutulur. Panel erişim belirtecini bellekte tutar.
- `POST /api/auth/logout` ve `X-FinBudget-Session: logout` bu cihazın kalıcı oturumunu ve ona bağlı erişim belirteçlerini iptal eder. Çevrimdışı çıkışta panel kapatılır. Bağlantı geri geldiğinde veya sonraki açılışta sunucuya çıkış isteği yeniden gönderilir. Şifre sıfırlama tüm eski oturumları geçersiz kılar.

API güncellemesinden önce 017 geçişini uygulayın ve rol yetkilerini güncelleyin. Uygulama ile API aynı HTTPS adresinden sunulmalıdır. Güvenilir ters vekil yapılandırması üzerinden HTTPS bilgisini doğrulayın.

Gelir ve Gider kartları seçili ayın işlemlerini açar. İşlem listesinde kategori, açıklama, harcama yeri, kart veya hesap adına göre arama yapabilirsiniz. Geniş ekranda seçilen satırın ayrıntıları listenin yanında, dar ekranda altta açılır.

Finansal Disiplin bölümündeki puan `GET /api/reports/financial-discipline-score` ile alınır. Seçili aydan bağımsızdır. İstanbul saatine göre bugün dahil son 90 takvim günündeki ödemeler ve ertelemeler ile tüm açık gecikmeler hesaba katılır. Veri yoksa yanıt yalnızca mesaj içerir. Örnek görünümde puan temsilidir.

Puan etkilerinde `correctablePlanId` varsa, açık gecikmeyi gerçek ödeme tarihiyle mevcut `pay` akışından kaydedebilirsiniz. Aynı gideri iki kez yazmamak için varsa eşleşen kaydı seçin. Ertelemede `key` alanındaki h önekinden sonraki sayı geçmiş kimliğidir. Geri alma, bekleyen planın son geçerli ertelemesi için gövdesiz PATCH isteğidir. Önceki vade geri gelir. Geçmişte asıl kayıt ve `reversed` düzeltmesi birlikte saklanır. İkisi de puan hesabının dışındadır. Eski vade geçmişse açık gecikme tekrar sayılır. Güncel olmayan veya ödenmiş plan için 409, bulunamayan veya başka kullanıcıya ait plan için 404 döner.

`effects` her olayın etiketini, tarihini, vadesini, önceliğini ve puan etkisini içerir. Başlangıç puanı 70 ile etkilerin toplamı `rawScore` değerini verir. `score` bu değerin 0–100 aralığına sınırlandırılmış halidir. Örneğin yüksek öncelikli bir gecikme kapandığında −15 kaldırılıp geç ödemeye −10 uygulanır. Başka değişiklik veya sınır etkisi yoksa puan 5 artar.

Bütçeler bölümünde seçili ayın kategori sınırları, harcanan ve kalan tutarlar yer alır. Ayarlar bölümünden hesap ve kart adlarını ekleyebilir, değiştirebilir, arşivleyebilir veya geri alabilirsiniz.

API isteğinde ayın ilk gününü gönderin. Panel, altı aylık hesaplamayı atlamak için `includeTrend=false` gönderir ve boş bir `trend` dizisi alır. Varsayılan yanıtta `trend` seçilen ay dahil altı aylık giderleri, `income` o ayın gelirini gösterir. Aylık fark, gelirden o ayın gideri çıkarılarak hesaplanır. `installments` içindeki `remaining` seçilen aydan sonraki taksit sayısıdır. Seçili ayın taksitleri zaten giderlere dahildir. `payments` seçilen aydan bağımsız olarak Türkiye saatine göre geciken ve bugün dahil 30 gün içinde beklenen ödemeleri gösterir.

“İşlem ekle” menüsünden gelir veya gider kaydedebilirsiniz. Panel en fazla güncel aya kadar ilerler. Taksitli giderlerde toplam tutarı, ilk taksit tarihini ve taksit sayısını girin. Ödeme yöntemi kredi kartına geçer. Kart adı seçmek isteğe bağlıdır. Örnek panelde gelir, gider, taksit, bütçe ve hesap/kart adlarını deneyebilirsiniz. Değişiklikler yalnızca açık sayfanın belleğinde kalır. Çıkışta veya tarayıcı sayfası yenilendiğinde silinir ve yeni hesaba aktarılmaz. Ödeme planları ve puan örnektir. PDF, CSV, PNG ve JPG yüklemek için hesap oluşturup giriş yapın.

Gelir ve Gider kartları seçili ayın işlemlerini listeler. Satırı açarak ayrıntıları görebilir, düzenleme yapabilir veya silmeyi onaylayabilirsiniz. Ödemeye bağlı giderler değiştirilemez. Taksitli alışverişte düzenleme ve silme tüm taksitlere uygulanır.

İşlem listesi için `kind=income` veya `kind=expense` ve ayın ilk gününü gönderin. `displayDate` ve `monthlyAmount` o aydaki tarihi ve payı, `date` ve `amount` asıl işlemin tarihini ve toplamını verir. PUT isteğinde hesap veya kart bağlantısını kaldırmak için `clearSource: true` gönderin.

Panel yanıtında `incomeCategories`, `expenseCategories` ve `paymentMethods` listeleri her seçenek için `id` ve `name` döndürür. Form, aktif hesap ve kart adlarını ayrıca `/api/accounts` ve `/api/cards` üzerinden alır.

## Listeleme ve sayfalama

`GET /api/incomes`, `GET /api/expenses`, `GET /api/future-payments` ve `GET /api/future-payments/history` için sayfa boyutunu `limit` (1–200), atlanacak kayıt sayısını `offset` (varsayılan 0) ile belirtin. Örneğin `GET /api/future-payments?status=pending&limit=50&offset=50` ikinci sayfayı döndürür. İki parametreyi de göndermezseniz tüm eşleşmeler döner. Tek başına `offset` geçersizdir.

Planları `status=pending` veya `status=paid`, giderleri `amount=125.25` gibi bir tutarla süzebilirsiniz. Planlar vade ve kimlik sırasıyla, geçmiş en yeni kayıttan başlayarak, gelir ve giderler artan kimlik sırasıyla gelir. Liste değiştiğinde sayfaları baştan yükleyin.

## İlk gelir kaydı

1. `POST /api/auth/register` ile hesap oluşturun.
2. `POST /api/auth/login` ile giriş yapın.
3. Korumalı isteklere `Authorization: Bearer <JWT>` başlığını ekleyin. Her kullanıcı yalnızca kendi kayıtlarına erişebilir.

Örneğin, `POST /api/incomes` ile gelir eklemek için aşağıdaki gibi bir JSON gövdesi gönderin. Kategori numarasını kendi veritabanınıza göre seçin.

```json
{
  "incomeCategoryId": 1,
  "amount": 1250.50,
  "date": "2026-12-13"
}
```

### Tutar kuralları

Gelir, gider, bütçe sınırı ve ödeme tutarları `0.01` ile `99999999.99` arasında olmalıdır. İki sınır da geçerlidir. JSON içinde ondalık ayırıcı olarak nokta kullanın.

- `1.230` değeri `1.23` olarak kaydedilir.
- `1.005` tam kuruşa çevrilemediği için API `400` döndürür. Kayıt oluşturmaz.

### Planlanan ödemeler

Genel Bakış sayfasında işlem listesinin altındaki Ödemeler takvimi, bekleyen ödemeleri vadeye göre listeler. “Tüm ödemeler” ile planları yönetebilirsiniz. Bekleyen bir ödemede “Ödendi” seçeneği kayıt öncesi ödeme tarihini ve varsa benzer giderleri gösterir. Mevcut gideri seçerseniz aynı tutar ikinci kez eklenmez. “Düzenli” bölümünden plan ekleyebilir, duraklatabilir ve vadesi gelenleri bekleyen ödemelere aktarabilirsiniz.

“Geçmiş” sekmesinde yalnızca oturum açan kullanıcının işlemleri en yeniden en eskiye sıralanır. `createdAt` işlemin kayda alındığı zamandır. `oldPlannedDate` eski vadeyi, `newPlannedDate` ertelemede yeni vadeyi gösterir. Ödemede yeni vade boştur.

Bir ödemeyi yalnızca beklemedeyken ve henüz işlem geçmişi yokken değiştirebilir veya silebilirsiniz. Örneğin bir faturayı ertelediyseniz tekrar erteleyebilir ya da ödendi olarak işaretleyebilirsiniz. Erteleme için daha ileri bir tarih seçin.

| Ödeme durumu | Düzenleme veya silme (PUT, DELETE) | Ödeme veya erteleme (PATCH) |
| --- | --- | --- |
| Bekliyor, işlem geçmişi yok | 200 | 200 |
| Ertelendi, hâlâ bekliyor | 409 | 200 |
| Ödendi, geçmişi olmasa bile | 409 | 400 |
| Kayıt yok veya başka bir kullanıcıya ait | 404 | 404 |

Örneğin `PATCH /api/future-payments/42/postpone` başarılı olduktan sonra `DELETE /api/future-payments/42` isteği `409` döndürür. Bu durumda ödeme bilgilerini yeniden alın. API, aynı ödemeye gelen eşzamanlı istekleri sırayla işler.

### Ödeme kaydetme

`PATCH /api/future-payments/42/pay` isteği planlı ödemeyi kapatır, geçmişe ekler ve giderle ilişkilendirir. Gövde göndermezseniz gider tarihi Türkiye’de bugündür. Ödemenin tutarı, kategorisi ve ödeme yöntemi plandan alınır. Yanıt `expenseId` ve `date` alanlarını içerir.

Onay ekranı açıldığında gösterilen planın `amount`, `categoryId`, `paymentMethodId` ve `plannedDate` alanlarını `expectedPlan` içinde gönderin. Sunucu bu alanları kilitlediği kayıtla karşılaştırır. Değişiklik varsa gider veya geçmiş kaydı oluşturmadan HTTP 409 döner. Planı yeniden okuyup kullanıcıdan tekrar onay alın. Eski istemciler için `expectedPlan` isteğe bağlıdır. Gönderilmezse güncel plan kullanılır.

Ödemeyi önceden gider olarak kaydettiyseniz ilgili tarihi ve gider numarasını gönderin.

```json
{
  "date": "2026-12-16",
  "existingExpenseId": 17
}
```

Aynı tarih ve tutarda henüz başka plana bağlanmamış bir gider varsa API seçim yapmanızı ister (409). Harcamalar gerçekten farklıysa `existingExpenseId` yerine `separatePurchase: true` gönderin. İki farklı plan aynı tutarla aynı gün ödenebilir.

Manuel ve [belgeden](expense-imports.md) ödemelerde gider, geçmiş ve ödeme durumu birlikte kaydedilir. Giderlerde `futurePaymentId`, planlarda `expenseId` bağlantıyı gösterir. Ödemeye bağlı gideri değiştirme ve silme istekleri 409 döndürür. Finansal disiplin puanında bağlı giderin tarihi kullanılır.

## Düzenli ödemeler

Vadesi gelen planları işlemek için `POST /api/recurring-payments/process-due` isteği gönderin. Aynı dönem için ikinci bir ödeme oluşturulmaz.

### Aylık abonelikler

Genel Bakış → Ödemeler → Abonelik ekle ile oluşturulur. API isteğinde `frequency: "monthly"`, `automatic: true` ve bugünden erken olmayan bir `nextDueDate` kullanılır. Aylık sabit gider toplamı yalnızca aktif abonelikleri içerir. Yaklaşan abonelikler 7, 3 ve 1 gün kala bildirimlerde görünür.

API açıkken her dakika en fazla 200 vade kontrol edilir. Her turda abonelik başına bir dönem işlenir. İstanbul gününe göre vade gelince bekleyen ödeme oluşturulur. Gider yalnızca ödeme onayıyla kaydedilir. Kısa aylarda son gün kullanılır ve sonraki ay asıl güne dönülür. Duraklatılan dönemdeki vadeler yeniden etkinleştirmede atlanır. Önceden oluşturulan ödemeler değişmez.

`POST /api/recurring-payments/process-due?automaticOnly=true` yalnızca oturum sahibinin aboneliklerini işler. Demo işlemleri geçicidir ve panel yenilendiğinde vade kontrolü yapılır.

## Aylık özet

Panel ilk açılışta `includeTrend=false` kullanır. Aylık özet açıldığında `GET /api/dashboard?month=2026-12-01&includeTrend=true` isteği seçili ay dahil altı ayı eskiden yeniye sıralar. `trend` dizisinde her ay için `month`, `income`, taksit paylarını içeren gider toplamı `amount` ve varsa `savingsGoal` döner. Kayıtsız ayların gelir ve gideri sıfır, tanımsız hedefler `null` olur. `includeTrend=false` için dizi boştur.

Genel Bakış sayfasındaki Aylık özet, seçili ayı önceki takvim ayıyla karşılaştırır. Dashboard yanıtındaki `previousMonth` alanı önceki ayın gelirini, giderini ve gidere dahil taksit payını verir. Tutarlar kuruş üzerinden karşılaştırılır. Bekleyen ödemeler toplama girmez.

Tasarruf oranı = (gelir − gider) / gelir × 100. Gelir yoksa oran gösterilmez. Gider geliri aşarsa açık ve negatif oran gösterilir. Net tutar, kayıtlı işlemlerden kalan farktır. Güncel ay tamamlanmadan karşılaştırma değişebilir.

## Panel bildirimleri

Panel, bekleyen ödemeleri vadeye 7, 3 ve 1 gün kala, vade gününde ve gecikince gösterir. Ödeme tamamlanınca hatırlatma kalkar. Bildirim merkezi ayrıca bu ayın bütçe kullanımını %80’den itibaren ve finansal disiplin puanındaki son değişimi gösterir.

İlk puan karşılaştırma için saklanır. Okundu işaretleri özetlenerek, son iki farklı puan ve etkileriyle birlikte tarayıcıda hesaba göre tutulur. Çıkışta ilgili yerel bildirim kaydı kaldırılır. Eski sürümdeki tarihli işaretler geçişte temizlenir. Demo verileri oturumla sınırlıdır. Uyarılar panel yenilendiğinde mevcut API verilerinden hesaplanır. Panel dışı bildirimler ayrıca izin gerektirir.

### Tarayıcı bildirimleri

Zil → Tarayıcı bildirimleri veya Ayarlar üzerinden bu tarayıcıya izin verilir. Kayıtlı hesaplarda, API çalıştığı sürece İstanbul saatiyle 09.00–22.00 arasında beş dakikada bir kontrol yapılır. Vadesine 7, 3 veya 1 gün kalan ödemeler ve abonelikler, bugünkü veya gecikmiş ödemeler ve vadesi gelmiş düzenli planlar için cihaz başına günde en fazla bir özet gönderilir. Ödenenler hariç tutulur. Oturum kapatmak izni kaldırmaz. Paylaşılan cihazlarda çıkıştan önce Bildirimleri kapat seçeneğini kullanın.

Demo aynı ekrandan 30 saniye sonrası için tek test planlar. Test kuyruğu bellektedir. Sunucu yeniden başlarsa bekleyen demo testleri silinir. İşletim sistemi, tarayıcı ve ağ ayarları teslimi etkiler. HTTPS veya localhost gerekir. Tarayıcı tamamen sonlandırıldığında arka plan desteği cihaza bağlıdır.

Tek API örneği için VAPID özel anahtarı, cihaz adresleri, kullanıcı eşlemesi ve son gönderim günü ASP.NET Data Protection ile korunur. Docker ortamında dosya DataProtection-Keys biriminde saklanır. Yedeklerken sertifika ve anahtarları koruyun. Sağlayıcının istediği iletişim URI’si Push__Contact ortam değişkeniyle ayarlanabilir. Gönderim içeriği boştur. Service worker sabit bir mesaj gösterir. Sağlayıcının 404 veya 410 yanıtı cihaz kaydını kaldırır.

## Hesap kurtarma ve deneme sınırları

Oturum açtıktan sonra **Ayarlar → Hesap kurtarma** bölümünde mevcut şifrenizi girin. Kod oluşturma isteğinde Bearer oturumu ve `password` gerekir. Yanıttaki 32 karakterli kodu bir parola yöneticisinde saklayın. Kod yalnızca bir kez gösterilir. Yeni kod önceki kodu iptal eder. Kodunu önceden saklamayan kullanıcı bu yöntemle şifresini sıfırlayamaz.

**Şifremi unuttum** formu `email`, `code` ve 12–256 karakterli yeni `password` alanlarını gönderir. Başarıda 204 döner. Kod tüketilir, önceki oturumlar geçersiz olur. Yeni kod için tekrar giriş gerekir. Kod veya şifreyi URL, günlük ya da destek mesajına yazmayın.

Tek API örneğinde istemci adresi başına bir dakikada 12 giriş, 6 kayıt ve iki kurtarma işlemi için toplam 5 istek kabul edilir. Sınırda 429 döner. Test bildirimi ayrı sınır kullanır. TLS dağıtımında NGINX istemciden gelen X-Real-IP değerini değiştirir. API bu değeri yalnız tanımlı vekilden kabul eder. Birden çok API örneği için merkezi sınır ayrıca planlanmalıdır.

## Hesap ve tercihler

Aşağıdaki yollar oturum gerektirir. Kimlik oturumdan alınır.

- `POST /api/account/export` mevcut `password` ile JSON döndürür. Panel aynı veriden işlemlerin CSV dosyasını üretir. Taksitli alışverişler toplam tutarıyla bir kez yer alır.
- `POST /api/account/delete` mevcut `password` ve tam olarak `SİL` değerinde `confirmationText` ister. Başarılı yanıtta 204 döner. Hesap, bağlı finansal geçmiş ve bildirim kayıtları kaldırılır. Bu iki işlem IP başına dakikada toplam beş deneme ile sınırlıdır.
- `PUT /api/savings-goals/YYYY-MM-01` gövdedeki pozitif `amount` değerini en fazla iki ondalık basamakla kaydeder. Aynı ay için önceki hedef güncellenir. `DELETE` aynı yoldaki hedefi kaldırır. Panel seçili ayın `savingsGoal` değerini aylık netle karşılaştırır.
- `POST /api/push/preferences` kayıtlı cihazın `endpoint`, İstanbul saatine göre 9–21 arası tam sayı `hour` ve `upcoming` alanlarını alır. Varsayılan saat 09.00. Yaklaşanlar açıksa 7, 3 ve 1 gün önce de kontrol edilir. Zamanlayıcı günde en fazla bir başarılı hatırlatma gönderir. `POST /api/push/status` cihaz sahibine tercihleri döndürür.

### Tekrar gönderim ve dosya sınırı

Gelir, gider, manuel gelecek ödeme, düzenli ödeme planı veya otomatik abonelik oluştururken her yeni kayıt için ayrı bir UUID değerini `Idempotency-Key` başlığıyla gönderin. Yanıt kaybolursa aynı içerik ve anahtarla yeniden deneyin. İlk başarıdaki kayıt kimliği döner. Aynı kullanıcının aynı anahtarla farklı içerik göndermesi 409, geçersiz anahtar 400 döndürür. Anahtarsız eski istemciler tekrar korumasından yararlanamaz. Panel anahtarı açık form süresince tutar. Hesap silindiğinde bu anahtarların kayıtları da silinir.

İşlem tarihi ve varsa son taksit tarihi 0002-01-01 ile 9998-12-31 arasında olmalıdır. Her iki sınır da geçerlidir.

Fiş ve ekstre önizlemesi kullanıcı başına dakikada 10 istekle sınırlıdır. Sınırda HTTP 429 döner.
