# API kullanımı

| İşlem | API yolu |
| --- | --- |
| Hesap oluşturma ve giriş yapma | `/api/auth` |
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
| Ödeme ve erteleme geçmişi | `GET /api/future-payments/history` |
| Gelir ve giderleri karşılaştırma, finansal disiplin puanını görme | `/api/reports` |

Raporları haftalık, aylık veya seçtiğiniz tarih aralığına göre inceleyebilirsiniz. Düzenli ödemelerde sistem, ay sonlarını ve artık yılları hesaba katar.

## Hesap oluşturma ve giriş

Kayıtta ad, soyad, e-posta ve en az altı karakterli şifre gerekir. Telefon isteğe bağlıdır. Ad, soyad, telefon ve e-posta en fazla 100 karakter olabilir. Bu alanların başındaki ve sonundaki boşluklar temizlenir. Şifredeki boşluklar korunur.

Yeni e-posta adreslerinde A–Z harfleri küçük harfe dönüştürülür. Aynı adresin farklı harf büyüklüğüyle yeniden kaydı engellenir. Girişte tek eşleşme varsa harf büyüklüğü fark etmez. Eski hesaplarda yalnızca yazımı farklı birden fazla kayıt varsa e-posta adresini kayıtlı biçimiyle girin.

## Gösterge paneli

Tarayıcıda ana sayfayı açıp giriş yapın. Üstteki oklarla ayı değiştirin. Ay adına veya yenile düğmesine tıkladığınızda bu aya dönersiniz. Oturum yalnızca açık sayfada tutulur.

Gelir ve Gider kartları seçili ayın işlemlerini açar. İşlem listesinde kategori, açıklama, harcama yeri, kart veya hesap adına göre arama yapabilirsiniz. Geniş ekranda seçilen satırın ayrıntıları listenin yanında, dar ekranda altta açılır.

Finansal Disiplin bölümündeki puan `GET /api/reports/financial-discipline-score` ile alınır. Seçili aydan bağımsızdır. İstanbul saatine göre bugün dahil son 90 takvim günündeki ödemeler ve ertelemeler ile tüm açık gecikmeler hesaba katılır. Veri yoksa yanıt yalnızca mesaj içerir. Örnek görünümde puan temsilidir.

Bütçeler bölümünde seçili ayın kategori sınırları, harcanan ve kalan tutarlar yer alır. Ayarlar bölümünden hesap ve kart adlarını ekleyebilir, değiştirebilir, arşivleyebilir veya geri alabilirsiniz.

API isteğinde ayın ilk gününü gönderin. Panel, altı aylık hesaplamayı atlamak için `includeTrend=false` gönderir ve boş bir `trend` dizisi alır. Varsayılan yanıtta `trend` seçilen ay dahil altı aylık giderleri, `income` o ayın gelirini gösterir. Aylık fark, gelirden o ayın gideri çıkarılarak hesaplanır. `installments` içindeki `remaining` seçilen aydan sonraki taksit sayısıdır. Seçili ayın taksitleri zaten giderlere dahildir. `payments` seçilen aydan bağımsız olarak Türkiye saatine göre geciken ve bugün dahil 30 gün içinde beklenen ödemeleri gösterir.

“İşlem ekle” menüsünden gelir veya gider kaydedebilirsiniz. Panel en fazla güncel aya kadar ilerler. Taksitli giderlerde toplam tutarı, ilk taksit tarihini ve taksit sayısını girin. Ödeme yöntemi kredi kartına geçer. Kart adı seçmek isteğe bağlıdır. Örnek panelde gelir, gider, taksit, bütçe ve hesap/kart adlarını deneyebilirsiniz. Değişiklikler yalnızca açık sayfanın belleğinde kalır. Çıkışta veya tarayıcı sayfası yenilendiğinde silinir ve yeni hesaba aktarılmaz. Ödeme planları ve puan örnektir. PDF, CSV, PNG ve JPG yüklemek için hesap oluşturup giriş yapın.

Gelir ve Gider kartları seçili ayın işlemlerini listeler. Satırı açarak ayrıntıları görebilir, düzenleme yapabilir veya silmeyi onaylayabilirsiniz. Ödemeye bağlı giderler değiştirilemez. Taksitli alışverişte düzenleme ve silme tüm taksitlere uygulanır.

İşlem listesi için `kind=income` veya `kind=expense` ve ayın ilk gününü gönderin. `displayDate` ve `monthlyAmount` o aydaki tarihi ve payı, `date` ve `amount` asıl işlemin tarihini ve toplamını verir. PUT isteğinde hesap veya kart bağlantısını kaldırmak için `clearSource: true` gönderin.

Panel yanıtında `incomeCategories`, `expenseCategories` ve `paymentMethods` listeleri her seçenek için `id` ve `name` döndürür. Form, aktif hesap ve kart adlarını ayrıca `/api/accounts` ve `/api/cards` üzerinden alır.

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

## Panel bildirimleri

Panel, bekleyen ödemeleri vadeye 7, 3 ve 1 gün kala, vade gününde ve gecikince gösterir. Ödeme tamamlanınca hatırlatma kalkar. Bildirim merkezi ayrıca bu ayın bütçe kullanımını %80’den itibaren ve finansal disiplin puanındaki son değişimi gösterir.

İlk puan karşılaştırma için saklanır. Okundu bilgisi ve son iki farklı puan tarayıcıda hesaba göre tutulur. Demo verileri oturumla sınırlıdır. Uyarılar panel yenilendiğinde mevcut API verilerinden hesaplanır. Panel kapalıyken bildirim gönderilmez.
