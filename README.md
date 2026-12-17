# FinBudget

FinBudget ile gelirlerinizi, harcamalarınızı ve yaklaşan ödemelerinizi tek bir panelden takip edebilirsiniz.

Örneğin market harcamalarınız için aylık bir sınır koyabilir, alışverişlerinizi kaydedebilir ve ay sonunda hangi kategoriye ne kadar harcadığınızı görebilirsiniz.

## Neler yapabilirsiniz?

- Fiş fotoğrafı veya PDF ve CSV biçimindeki kart ekstresinden [gider ekleyebilir](docs/expense-imports.md), eşleşen planlı ödemeleri kapatabilirsiniz.
- [Hesap ve kartlarınızı](docs/installments.md) adlarıyla seçebilir, taksitli alışverişlerinizi aylara dağıtabilirsiniz.
- Gelir ve giderlerinizi kaydedip haftalık veya aylık olarak karşılaştırabilirsiniz.
- Kira ve abonelik gibi düzenli ödemeler için haftalık, aylık veya yıllık planlar oluşturabilirsiniz.
- Yaklaşan bir ödemeyi erteleyebilir, ödendi olarak işaretleyebilir ve işlem geçmişini inceleyebilirsiniz.
- Seçtiğiniz tarihler arasındaki gelir ve giderleri raporlayabilir, finansal disiplin puanınızı görebilirsiniz.

## Başlangıç

FinBudget, ASP.NET Core (.NET 10) ve PostgreSQL 18 ile çalışır.

1. [Kurulum rehberinden](docs/setup.md) yerel kurulumu veya Docker’ı seçin.
2. [Yerel paneli](http://localhost:5099/) veya [Docker panelini](http://localhost:8080/) açın. “Örnek paneli incele” ile hesap açmadan deneyebilirsiniz.
3. Panelde “Hesap oluştur” ile kaydolun. “İşlem ekle” menüsünden gelir veya gider ekleyin. Ayın kayıtlarını görmek için Gelir veya Gider kartına tıklayın.

## Teknik belgeler

- [Veritabanı rolleri ve yetkiler](docs/database-roles.md)
- [Veritabanı güncellemeleri](docs/database-migrations.md)
- [Parolalar, anahtarlar ve sertifikalar](docs/secret-management.md)
