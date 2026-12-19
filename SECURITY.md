# Güvenlik bildirimi

Güvenlik açığı şüphesini herkese açık bir GitHub konusu, tartışma veya birleştirme isteği içinde paylaşma.

GitHub hesabınla FinBudget ana deposunu aç. **Security and quality → Advisories → Report a vulnerability** yolunu izleyerek özel rapor oluştur. Bir çatala ait sayfadaysan önce ana depoya dön. Bu seçenek yoksa proje bakımcısından yalnızca özel bir bildirim kanalı iste. Kanal doğrulanana kadar teknik ayrıntıları paylaşma. Belirli bir sunucudaki hesap veya veri ihlali için ayrıca o sunucunun işletmecisine ulaş.

Raporda etkilenen sürümü, olası etkiyi ve sorunu izole bir ortamda sentetik kayıtlarla nasıl gözlemlediğini belirt. Gerçek mali kayıt, kullanıcı adı, parola, oturum çerezi, kurtarma kodu, bildirim adresi, özel anahtar veya veritabanı dökümü gönderme.

## Kurulum güvenliği

- Test ve gerçek veritabanlarını ayrı tut. API’yi sınırlı yetkili rolle çalıştır.
- Parolaları, sertifikaları, yedekleri ve kullanım raporlarını depodan uzak tut. Yanlışlıkla paylaşılan sırları iptal edip yenile.
- İnternet erişiminden önce HTTPS, güvenilir vekil, istek sınırları, veri geri yükleme ve hesap silme davranışlarını ayrı bir ortamda doğrula.

[Anahtar ve yedek yönetimi](docs/secret-management.md) · [PostgreSQL rolleri](docs/database-roles.md)
