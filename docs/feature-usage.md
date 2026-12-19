# Özellik kullanım raporu

FinBudget, hangi özelliklerin ne sıklıkta kullanıldığını günlük toplamlarla gösterir. Her satırda İstanbul takvim günü, önceden belirlenmiş özellik kodu ve kullanım sayısı bulunur. Ayrı bir analitik hizmeti veya takip çerezi gerekmez.

## Neler sayılır?

- 26 başarılı işlem türü sayılır. Bunlar gelirler, giderler, ödemeler, düzenli planlar, bütçeler, birikim hedefleri, içe aktarma, hesap veya kart ekleme ve veri dışa aktarma işlemlerini kapsar. Birden çok satır içeren içe aktarma onayı tek kullanımdır.
- Panelde Genel Bakış, Bütçeler, Finansal Disiplin ve Ayarlar arasında bölüm değiştirmek bir geçiş sayılır. İlk otomatik açılış, yenileme, aynı sekmeyi tekrar seçme, demo ve arka plan sorguları sayılmaz.
- Başarısız istekler ve aynı işlem anahtarına ait kayıtların yeniden döndürülmesi sayılmaz. Anahtarsız iki ayrı başarılı kayıt iki işlem sayılır.

Analitik tablosunda kimlik, IP adresi, hesap veya cihaz bilgisi, tutar, kategori, belge, serbest metin, tam saat ya da kullanıcı geçmişi tutulmaz. Finansal işlemler mevcut API üzerinden yapılmaya devam eder. Sayaçlar işlemin içeriğini okumadan başarılı yanıtı ve sabit rota şablonunu kullanır. Bölüm geçişi bildirimi aynı sunucuya yalnızca izin verilen ekran koduyla gider. Panel bu isteğe kimlik doğrulama bilgisi, çerez, yönlendiren sayfa veya gövde eklemez. Sunucunun normal ağ trafiği ve barındırma günlükleri analitik tablosundan ayrıdır.

**Ayarlar → Gizlilik** üzerinden bu tarayıcıdaki katkı kapatılabilir. Tercih cihazdaki tarayıcıya aittir. GPC veya DNT açıkken panel sayım dışı kalır. API istemcileri de `X-FinBudget-Usage: off` gönderebilir. Sunucuda tüm sayaçları kapatmak için `Analytics__Enabled=false` ayarlayıp API'yi yeniden başlatın.

## Raporu oluşturma

Önce 018 geçişi ile güncel rol izinleri uygulanmış olmalıdır. Uygulama rolü yalnızca toplama fonksiyonunu çağırabilir. Raporu sunan herkese açık bir adres yoktur.

1. Yetkili bilgisayarda PowerShell 7.4+ ve psql kullanın. [Yönetilen PostgreSQL](managed-postgresql.md) belgesindeki doğrudan bağlantı ayarlarıyla `PGUSER=finbudget_migrator` ve `PGDATABASE=finbudget` seçin. Parolayı komut satırına veya dosyaya yazmayın. Uzak bağlantıda doğrulanan sunucu adı ve TLS zorunludur.
2. Depo kökünde aşağıdaki komutu çalıştırın. Dosya adı her çalıştırmada değişir.

```powershell
$file = Join-Path $HOME ("FinBudget-kullanim-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".html")
./tools/Show-FeatureUsage.ps1 -Destination $file
```

3. Oluşan HTML dosyasını tarayıcıda açın. Rapor çevrimdışı çalışır. 7, 30 veya 90 günü seçin. Grafiği tek bir özelliğe, başarılı işlemlere ya da bölüm geçişlerine göre süzün. Alttaki sıralama seçilen dönemin tamamını gösterir. Yeni toplamları görmek için raporu yeniden oluşturun.

## Sayıların sınırları

Bu rapor tekil kullanıcı, oturum veya geri dönüş oranını ölçmez. Bölüm sinyalleri kimliksiz ve yaklaşık olduğundan engellenebilir veya taklit edilebilir. Küçük grupların toplamlarını dışarıda paylaşmayın.

Sayaçlar bellekte birleştirilip dakikada bir ve normal kapanışta tek sorguda aktarılır. Boşta veritabanına sorgu gitmez. Ani kapanış veya yazma hatası halinde aktarılmamış sayılar kaybolabilir. İşlemler analitik hatası yüzünden geri alınmaz. Her başarılı aktarımda bugünden önceki 89 gün ve bugün korunur, daha eskiler silinir. Hiç yeni kullanım yoksa silme sonraki aktarıma kalır. Önceden oluşturulmuş rapor ve yedekler ayrıca yönetilir.
