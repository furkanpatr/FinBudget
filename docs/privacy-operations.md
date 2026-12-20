# Veri koruma ve hizmete açılma kontrolleri

Bu belge kurulum sorumlusuna yöneliktir. Bir uygunluk belgesi veya sorumluluktan muafiyet taahhüdü vermez. Ücretsiz sunum, açık kaynak lisansı ve kullanım koşulları veri sorumlusunun yükümlülüklerinin yerini tutmaz.

## Kullanıcı kabul etmeden önce

- Amaç ve araçları fiilen belirleyen kişi veya kurumu tespit edin. GitHub profil adını kendiliğinden veri sorumlusu saymayın. `FINBUDGET_CONTROLLER`, `FINBUDGET_CONTACT_ADDRESS` ve `FINBUDGET_PRIVACY_EMAIL` değerlerini kurulumda tanımlayın. Bu üç değer gizlilik sayfasında herkese açık gösterilir. Kişisel bilgileri kaynak depoya koymayın.
- [KVKK aydınlatma yükümlülüğü](https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-) uyarınca kimlik, amaç, hukuki sebep, yöntem, aktarım ve hakları verilerin toplandığı anda erişilebilir kılın. [Açık rıza ile aydınlatmayı ayırın](https://www.kvkk.gov.tr/Icerik/8710/veri-sorumlulari-tarafindan-acik-riza-ve-aydinlatma-). Hizmetin gerektirmediği alanları kaldırın. Kullanılmayan telefon alanı ve ad-soyad gerekliliğini ayrıca değerlendirin.
- Her işlem için somut hukuki sebebi belgeleyin. Sözleşmenin ifası için zorunlu hesap ve bütçe işlemlerinde KVKK 5/2-c, mevzuatın zorunlu tuttuğu başvurularda 5/2-ç, gerekli güvenlik kayıtlarında hak ve menfaat dengesi değerlendirilerek 5/2-f incelenebilir. Bunlar otomatik olarak uygulanmış sayılmaz. Ayrı bir işleme şartı gereken işlevi şart sağlanmadan etkinleştirmeyin.
- Sunucu, veritabanı, günlükler, yedekler ve kurtarma kopyalarının Türkiye’de kalacağını sözleşme ve kurulumdan doğrulayın. E-posta, uzaktan destek, DNS, tarayıcı bildirimleri ve alt hizmet sağlayıcılar için alıcı, ülke, amaç ve erişimi çıkarın. Yurt dışı aktarım varsa [KVKK madde 9 rehberine](https://www.kvkk.gov.tr/Icerik/8143/Kisisel-Verilerin-Yurt-Disina-Aktarilmasi-Rehberi) göre uygun şartları sağlamadan başlatmayın. Yalnızca Türkiye’de disk seçmek bütün veri akışlarını kapsamaz.
- Her veri sınıfı için saklama gerekçesini, azami süreyi, silme işini ve sorumlusunu belirleyin. Yedek ve günlük sürelerini altyapıda uygulayıp test edin. Hesap silme sonrası geri yüklemede silinen kayıtları yeniden açmayın. Şifreli disk ve ayrı anahtarlı yedek kullanın. Profil anahtarının kurtarılabildiğini de doğrulayın.
- İşletmecinin VERBİS durumunu ve varsa muafiyetini, veri işleyenlerle sözleşmeleri, hizmet koşullarını ve yaşa ilişkin gereklilikleri somut kurulum için hukuk uzmanıyla kontrol edin. [Gizlilik kaynağını](../PRIVACY.md) tamamlayıp `node tools/sync-privacy.mjs` çalıştırın. Kişisel kurulum değerlerini yalnız sunucuda tutun.

## Başvuru ve ihlal yönetimi

1. Başvurunun tarihini, konusunu ve yanıt süresini sınırlı erişimle izleyin. Talep sahibini orantılı biçimde doğrulayın. E-posta ile başvuruda daha önce bildirilmiş ve sistemde kayıtlı adresi arayın. Güvenli yazılı başvuru dahil diğer geçerli yolları açık tutun.
2. [İlgili kişinin haklarını](https://www.kvkk.gov.tr/Icerik/2036/Ilgili-Kisinin-Haklari) gözeterek talebi en kısa sürede ve en geç 30 gün içinde sonuçlandırın. Ret gerekçesini ve başvuru yollarını iletin. İlgili alıcılara gerekli düzeltme ve silme bildirimlerini yapın.
3. İhlal şüphesinde erişimi sınırlayın, delilleri koruyun, etkilenen verileri ve kişileri belirleyin. Bildirime tabi ihlalde öğrenme anından itibaren en geç 72 saatte Kurula ve etkilenen kişilere en kısa sürede bildirim sürecini işletin. [Kurulun ihlal bildirimi duyurusunu](https://www.kvkk.gov.tr/Icerik/8595/kamuoyu-duyurusu) izleyin. Kararları, süreleri ve alınan önlemleri kaydedin.
