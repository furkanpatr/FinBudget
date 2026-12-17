# Parolalar, anahtarlar ve sertifikalar

Her hesap ve anahtar için ayrı bir değer kullanın. Parolaları Git’e veya komut geçmişine yazmayın. Ortam değişkenlerini, Docker inceleme çıktısını ve değerleri doldurulmuş Compose ayarlarını paylaşmayın.

## JWT anahtarı

`FINBUDGET_JWT_KEY` en az 32 baytlık rastgele bir değer olmalı. API tek anahtar kullanır. Anahtarı değiştirip tüm API örneklerini yeniden başlattığınızda eski oturumlar geçersiz olur.

Anahtar açığa çıkarsa yeni bir değer üretin. Tüm örnekleri güncelleyin. Yeniden giriş yapıp korumalı bir isteği deneyin. Eski anahtarı tekrar kullanmayın.

## PostgreSQL parolaları

Yönetici, `finbudget_migrator` ve `finbudget_runtime` parolalarını ayrı tutun. Compose ayarını değiştirmek PostgreSQL’deki parolayı değiştirmez.

1. Yetkili bir hesapla psql üzerinden ilgili rolün parolasını etkileşimli olarak değiştirin.
2. Parolayı kullanan hizmetin ayarını güncelleyin ve hizmeti yeniden başlatın.
3. Bir sonraki hesaba geçmeden önce ilgili bağlantıyı ve [yetkileri](database-roles.md) doğrulayın. Parola açığa çıktıysa erişim kayıtlarını da inceleyin.

## Veri koruma sertifikası

API, `finbudget_dataprotection_keys` birimindeki anahtarları `.secrets/dataprotection.pfx` ile korur. İkisini birlikte yedekleyin. PFX parolasını ayrı saklayın.

Uygulama tek sertifika kullanır. Eski anahtarları okumak için önceki sertifika gerekebilir. Değişimden önce eski sertifikayla okuyup yenisiyle yazabilecek bir geçiş planı hazırlayın ve geri yüklemeyi deneyin. Yalnızca ortam değişkenindeki parolayı değiştirmek mevcut anahtarları yeniden şifrelemez. PFX parolası açığa çıkarsa sertifikayı da risk altında kabul edin.

Kurtarma sırasında aynı yedekteki PFX dosyasını ve anahtarları geri yükleyin. API’yi yeniden başlatıp eski verilerin okunabildiğini doğrulayın. Anahtar birimini silmeyin.

## HTTPS sertifikası

NGINX, [HTTPS bağlantıları](setup.md) için ayrı bir sunucu sertifikası ve özel anahtar kullanır. Yenileme sırasında sertifika zincirini ve alan adını kontrol edin. NGINX yapılandırmasını yeniden yükleyip HTTPS bağlantısını doğrulayın. Bu işlem için veri koruma sertifikasını veya anahtarlarını değiştirmeyin.
