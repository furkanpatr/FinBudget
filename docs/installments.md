# Hesap, kart ve taksitler

Hesap ve kart adları harcamaları ayırt etmenizi sağlar. FinBudget bakiye, limit veya kart borcu tutmaz. Banka bilgilerinizi, IBAN’ınızı ya da kart numaranızı girmeyin.

## Hesap veya kart seçme

Hesap için `/api/accounts`, kart için `/api/cards` yolunu kullanın. İstekler oturum açan kullanıcının kayıtlarıyla sınırlıdır.

| İşlem | Kart örneği | İstek gövdesi |
| --- | --- | --- |
| Ad ekleme | `POST /api/cards` | `{"name":"Günlük kartım"}` |
| Seçenekleri listeleme | `GET /api/cards` | |
| Ad değiştirme | `PUT /api/cards/7` | `{"name":"Market kartım"}` |
| Arşive alma | `PATCH /api/cards/7/archive` | `{"archived":true}` |
| Arşivdekileri de görme | `GET /api/cards?includeArchived=true` | |
| Yeniden kullanma | `PATCH /api/cards/7/archive` | `{"archived":false}` |

Listeden adı seçin ve yanındaki `id` değerini kullanın. Aynı kullanıcının iki kartı aynı adı taşıyamaz. Ad değişirse eski kayıtlarda da yeni ad görünür. Arşivden önceki hareketler korunur.

- Gelir eklerken `accountId` gönderebilirsiniz.
- Gider eklerken, planlı ödeme yaparken veya belgeyi onaylarken `accountId` ya da `cardId` seçebilirsiniz. İkisini birlikte göndermeyin.
- Hesap ve kart seçimi isteğe bağlıdır. Kart adı seçilmesi, taksit girilmesi veya ekstre aktarımı halinde varsayılan ödeme yöntemi kredi kartıdır. FinBudget sizin yerinize belirli bir kart adı seçmez.

## Taksitli alışveriş

`POST /api/expenses` ile elle girişte **alışverişin toplam tutarını** ve ilk taksit tarihini gönderin.

```json
{
  "categoryId": 5,
  "date": "2026-12-16",
  "amount": 3000,
  "installmentCount": 6,
  "place": "Örnek mağaza",
  "description": "Telefon",
  "cardId": 7
}
```

Kart seçeneğiniz yoksa `cardId` alanını çıkarın. `GET /api/expenses` tek bir 3.000 TL’lik alışveriş gösterir. `GET /api/installments` ise aralıktan mayısa kadar altı adet 500 TL’lik taksit döndürür. Listeyi `?expenseId=42` veya `?cardId=7` ile sınırlayabilirsiniz.

Ayın 31’inde başlayan bir ödeme şubatta ayın son gününe, martta yeniden 31’ine gelir. Tutar kuruşlara tam bölünmezse kalan kuruşlar ilk taksitlere dağıtılır. En fazla 120 taksit girilebilir. Her taksit en az bir kuruş olmalıdır.

Bütçedeki `spentAmount` alanı ilgili ayın harcamasıdır. Tarih aralığı raporunda yalnızca seçilen tarihlere düşen taksitler yer alır. Genel özet ve kategori toplamları gelecek aylara ait taksitleri dışarıda bırakır. Gideri düzenleyince takvim yeniden hesaplanır. Bir ödemeye bağlanmış giderlerde düzenleme ve silme koruması geçerlidir.

## Ekstre örneği

Ekstredeki **500 TL 1/6 taksit** ifadesinde 500 TL tek taksittir. Önizleme `installmentAmount` için 500, `installmentNumber` için 1, `installmentCount` için 6 ve `amount` için 3000 döndürür. Başlangıç ayı, ekstredeki işlem tarihinden taksit sırasına göre hesaplanır.

```csv
Tarih;Açıklama;Tutar;Taksit
16.12.2026;Örnek mağaza;500,00;1/6
```

Bir sonraki ay `2/6` satırı geldiğinde [önizlemede](expense-imports.md) aynı alışverişi kontrol edin. `existingExpenseId` ile mevcut gideri seçerek ikinci kez gider oluşturmadan ekstreyi bağlayın. Banka her ay aynı alışveriş tarihini yazıyorsa bu tarihte kayıtlı giderler de önerilir. İlk kez ara taksitten başlıyorsanız veya taksitler eşit değilse onaylamadan önce ilk tarihi ve toplamı kontrol edin. Gerektiğinde `/api/expense-imports/revise` üzerinden düzeltin.
