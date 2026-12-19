# FinBudget gizlilik metni

Son güncelleme 19 Aralık 2026

Bu metin FinBudget’ın kaynak koduyla gelen veri işleme davranışını açıklar. Verilerini kullandığın FinBudget sunucusunun işletmecisi yönetir. Kendi sunucunu çalıştırıyorsan veriler seçtiğin altyapıda kalır. Projenin kaynak kodunu GitHub’dan indirmek, bütçe kayıtlarını GitHub’a veya proje geliştiricilerine göndermez.

## Hesap ve bütçe bilgileri

Kayıt sırasında ad, soyad, e-posta ve şifre istenir. Telefon numarası isteğe bağlıdır. Girişini doğrulamak için şifrenin özeti saklanır. Kurtarma kodu oluşturursan sunucuda yalnızca kodun özeti tutulur. Kodunu güvenli bir yerde sakla.

Girdiğin tutarlar, tarihler, kategoriler, açıklamalar, hesap ve kart adları, taksitler, bütçeler, birikim hedefleri ve ödeme geçmişi paneli ve raporları oluşturmak için veritabanına kaydedilir. Tekrar gönderilen işlemleri ayırt etmek için bazı kayıtlarda işlem anahtarı, içerik özeti ve kayıt numarası da saklanır. Hesap veya kart adına banka şifresi, kart numarası ya da güvenlik kodu yazma.

Örnek paneldeki bütçe değişiklikleri yalnızca açık sayfanın belleğinde kalır. Sayfayı yenilediğinde silinir. Demo bildirimini denersen tarayıcının bildirim hizmetiyle ağ bağlantısı kurulur.

## Fiş ve ekstreler

Seçtiğin dosya önizleme için sunucuya yüklenir. PDF metni ve fiş görselleri sunucuda çalışan araçlarla okunur. FinBudget bu işlem için harici bir belge tanıma hizmeti kullanmaz ve özgün dosyayı kalıcı bütçe kaydı olarak saklamaz. Önizleme için oluşturulan korumalı işlem kodu 15 dakika geçerlidir.

Onayladığın satırların işlem bilgileri, tekrar aktarımı önlemek için belgenin özeti, satır numarası ve ilgili gider veya ödeme bağlantıları saklanır. Yüklemeden önce gereksiz kimlik ve kart bilgilerini kapat.

## Oturum ve cihazdaki bilgiler

Girişten sonra erişim belirteci sayfa belleğinde tutulur. HTTPS üzerinden “Bu cihazda 30 gün açık kal” seçeneğini kullanırsan tarayıcıya 30 günlük bir oturum çerezi kaydedilir. Bu seçenek ana ekrandan açılan uygulamada varsayılan olarak açıktır. Sunucuda cihaz sırrının özeti ve oturumu doğrulamak için gereken kayıt bulunur. Çıkış yapmak bu cihazın kalıcı oturumunu iptal eder. Bağlantı yoksa sunucudaki iptal işlemi bağlantı geri geldiğinde veya sonraki açılışta yeniden denenir. Şifreni sıfırlamak önceki oturumlarını geçersiz kılar.

Tarayıcı tema ve kullanım istatistiği tercihlerini saklayabilir. Bağlantısız çıkışın unutulmaması için yerel depolamaya ve HTTPS üzerinde en fazla 30 günlük bir çereze kişisel bilgi taşımayan bir çıkış işareti yazılır. Başarılı çıkış veya yeni giriş bu işareti kaldırır. Aynı tarayıcıdaki sekmelere hesap değişikliği duyurulur. Bu duyuruda hesap bilgileri paylaşılmaz.

Okunan bildirimler için özetlenmiş işaretler ve son finansal disiplin puanlarına ilişkin bazı bilgiler tarayıcıda hesaba göre saklanır. Bildirimlerin ödeme adı, tutarı veya vade tarihi bu kayda yazılmaz. Çıkışta o hesaba ait yerel bildirim kaydı kaldırılır. Ortak cihazlarda bildirimleri kapat, çıkışın tamamlandığını doğrula ve tarayıcının site verilerini temizle.

## Bildirimler

İzin verirsen ödeme hatırlatmaları için tarayıcının sağladığı bildirim adresi, hesap bağlantısı, saat tercihi ve son bildirim günü sunucuda şifreli olarak saklanır. Tarayıcına göre Apple, Google, Microsoft veya Mozilla’nın bildirim hizmetine bir iletim isteği gönderilir. İsteğin içeriğinde ödeme adı veya tutarı bulunmaz. Cihazda genel bir hatırlatma görünür.

Çıkış yaptıktan sonra da hatırlatmalar sürebilir. Durdurmak için Ayarlar bölümünden bildirimleri kapat. Tarayıcı veya işletim sistemi ayarlarından izni geri alabilirsin.

## Kullanım istatistikleri

FinBudget hangi özelliklerin kullanıldığını anlamak için başarılı işlemleri ve bölüm geçişlerini sayar. İstatistikler varsayılan olarak açıktır. Analitik tablosunda yalnızca İstanbul takvim günü, özellik kodu ve toplam kullanım sayısı bulunur. Kişi, cihaz, IP adresi, tutar, açıklama, belge veya işlem saati bu tabloya yazılmaz. Tekil kullanıcı profili oluşturulmaz.

Ayarlar → Gizlilik bölümünden bu tarayıcı için katkıyı kapatabilirsin. Tarayıcının Do Not Track veya Global Privacy Control tercihi açıkken de sayım yapılmaz. Önceki toplamlar kişiyle eşleştirilemediğinden hesap silindiğinde değişmez. Her başarılı sayaç aktarımında son 90 takvim gününden eski toplamlar temizlenir.

## Sunucu kayıtları ve hizmet sağlayıcılar

Sunucu bağlantı sırasında IP adresini alır ve belirli istekleri sınırlamak için kullanabilir. Uygulamanın olağan istek günlüğünde zaman, HTTP yöntemi, adres şablonu, yanıt durumu, süre ve teknik izleme numarası bulunur. Hata kayıtları, ters vekil, barındırma ve yedekleme hizmetleri ayrıca teknik veri işleyebilir. Bunların erişim kuralları, konumu ve saklama süreleri kuruluma bağlıdır.

## Verilerini indirme ve silme

Ayarlar bölümünde “Verilerimi indir” ile hesap ve bütçe bilgilerini JSON, gelir ve giderlerini CSV olarak alabilirsin. İndirilen dosyaları güvenli bir yerde tut. Gerçek kayıtları, fişleri ve ekran görüntülerini herkese açık hata bildirimlerine ekleme.

“Hesabımı sil” işlemi şifreni ve SİL onayını ister. Hesabın, bağlı bütçe kayıtların ve bildirim adreslerin aktif sistemden kaldırılır. Daha önce indirdiğin dosyalar, diğer cihazlardaki yerel bilgiler, teknik günlükler ve önceden alınan yedekler ayrıca yönetilir. Yedeklerin ne zaman kaldırılacağını kurulumu işleten kişi veya kurum belirler.

## Sorular ve başvurular

Verilerin hakkında bilgi almak, eksik veya yanlış bilgilerin düzeltilmesini ya da kayıtların silinmesini istemek için kullandığın sunucunun işletmecisine özel bir kanaldan ulaş. Proje deposundaki herkese açık tartışmalar kişisel başvurular için uygun değildir.

Bu sürüm genel kurulum açıklamasıdır. Başkalarına hizmet sunan işletmeci, kayıt almadan önce kendi kimliğini ve başvuru kanalını, veri işleme amaçlarını ve hukuki sebeplerini, erişen tarafları, olası yurt dışı aktarımları, saklama sürelerini ve kullanıcı haklarını kendi kurulumuna göre açıklamalıdır.
