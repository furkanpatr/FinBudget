'use strict';

function localBatchScreen() {
    runFlow('Aktarımlar okunuyor…',async()=>{
        const batches=await api('document-batches');
        const title=batch=>'Aktarım #'+batch.id+' · '+dateLabel(batch.date,{day:'numeric',month:'short',year:'numeric'});
        const counts=batch=>batch.incomeCount+' gelir · '+batch.expenseCount+' gider · '+batch.internalCount+' iç transfer';
        async function confirmUndo(batch) {
            const entries=await api('document-batches/'+batch.id);
            const preview=element('details');
            preview.className='skippedRows';
            preview.append(element('summary','Kayıtları kontrol et ('+entries.length+')'));
            const list=element('ol');
            const names={expenses:'Gider',incomes:'Gelir',internalTransfers:'İç transfer'};
            for(const entry of entries) {
                const line=entry.date ? [displayDate(entry.date),names[entry.type],entry.label,money(entry.amount)].filter(Boolean).join(' · ')
                    : 'Daha önce silinmiş';
                list.append(element('li',line+(entry.protected?' · Değişmeyecek':'')));
            }
            preview.append(list);
            const cancel=action('Vazgeç',localBatchScreen);
            const undo=action('Aktarımı geri al',()=>runFlow('Geri alınıyor…',async()=>{
                const result=await api('document-batches/'+batch.id,'DELETE');
                completed(result.removedCount+' kayıt kaldırıldı. '+result.protectedCount+' kayıt korundu.');
            }));
            undo.id='confirmBatchUndo';
            page(element('h2',title(batch)),element('p',counts(batch)),preview,
                element('p',(batch.count-batch.protectedCount)+' kayıt silinecek. Düzenlenen veya ödemeye bağlı kayıtlar korunur.'),
                element('p','Devam etmeden önce şifreli yedek alman önerilir.'),actions(cancel,undo));
            return cancel;
        }
        const cards=batches.map(batch=>{
            const card=element('article');
            card.append(element('h3',title(batch)),element('p',counts(batch)));
            if(batch.protectedCount) card.append(element('p',batch.protectedCount+' kayıt korunuyor.'));
            if(batch.count>batch.protectedCount) {
                const undo=action('Geri al',async()=>{
                    let cancel;
                    await runFlow('Kayıtlar okunuyor…',async()=>{cancel=await confirmUndo(batch);});
                    cancel?.focus();
                });
                undo.setAttribute('aria-label',title(batch)+' geri al');
                card.append(undo);
            }
            return card;
        });
        page(element('p','Yalnızca bu özellik eklendikten sonra yapılan aktarımlar listelenir.'),
            ...(cards.length?cards:[element('p','Henüz geri alınabilecek bir aktarım yok.')]));
    });
}
function localTransfersScreen() {
    runFlow('Transferler okunuyor…',async()=>{
        const rows=await api('internal-transfers');
        const cards=rows.sort((a,b)=>b.date.localeCompare(a.date)).map(row=>{
            const card=element('article');
            card.append(element('h3',row.place),element('p',displayDate(row.date)+' · '+
                (row.income?'Gelen':'Giden')+' · '+money(row.amount)));
            return card;
        });
        page(element('p','Kendi hesapların arasındaki transferler gelir ve gider toplamlarına dahil edilmez.'),
            ...(cards.length?cards:[element('p','Henüz iç transfer yok.')]));
    });
}
const backupKey='finbudget.backup:'+new URL('.',location.href).pathname;
function backupDate() {
    try { return Number(localStorage.getItem(backupKey)) || 0; } catch { return 0; }
}
function backupReminder(now=Date.now()) {
    const last=backupDate();
    return !last || last>now || now-last>=7*86400000;
}
function localSettings(data) {
    const card=element('article'), status=element('p');
    status.setAttribute('role','status');
    const stamp=element('p');
    function refreshStamp() {
        const date=backupDate();
        stamp.textContent=date?'Son doğruladığın yedek · '+new Date(date).toLocaleString('tr-TR'):'Henüz doğruladığın yedek yok.';
    }
    refreshStamp();
    const download=action('Şifreli yedek indir',async()=>{
        try {
            const link=element('a');
            link.href=URL.createObjectURL(await localVault.backup());
            link.download='FinBudget-'+new Date().toISOString().replace(/[:.]/g,'-')+'.finbudget';
            const started=Date.now();
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),60000);
            status.textContent='Dosyanın indirildiğini kontrol et. Geri yüklerken bugünkü kasa parolan gerekecek.';
            const saved=action('Dosyayı kaydettim',()=>{
                try {
                    localStorage.setItem(backupKey,String(started));
                    refreshStamp();
                    $('backupReminder')?.remove();
                    status.textContent='Yedek tarihi güncellendi.';
                } catch { status.textContent='Yedek tarihi bu tarayıcıda saklanamadı.'; }
            });
            saved.id='backupSaved';
            status.append(' ',saved);
        } catch(error) { status.textContent=error.message; }
    },true);
    download.id='downloadVault';
    const restore=action('Yedekten geri yükle',()=>{
        if(!confirm('Geri yükleme ekranı açılacak ve oturumun kapanacak. Devam etmek için yedek parolan veya mevcut parolan gerekecek. Devam edilsin mi?')) return;
        history.replaceState({...history.state,restoreVault:true},'');
        lockDevice();
    });
    restore.id='restoreFromSettings';
    const sessionInfo=element('p',localVault.expires?'Bu cihazda '+new Date(localVault.expires).toLocaleString('tr-TR')+' tarihine kadar parola sorulmayacak.':'Otomatik giriş kapalı.');
    card.append(element('h2','Yerel üyelik · '+localVault.identity),
        sessionInfo);
    if(localVault.expires) {
        const forget=action('Otomatik girişi kapat',async()=>{
            try {
                await localVault.forgetSession();
                deviceChannel?.postMessage('lock');
                forget.remove();
                sessionInfo.textContent='Otomatik giriş kapalı. Bir sonraki açılışta parolan gerekecek.';
            } catch(error) { status.textContent=error.message; }
        });
        forget.id='forgetSession';
        card.append(forget);
    }
    const rules=action('Kategori kuralları',()=>startFlow('Kategori kuralları',null,()=>{
        runFlow('Tercihler okunuyor…',async()=>{
            const rows=await api('merchant-rules');
            rows.sort(([a],[b])=>a.localeCompare(b,'tr'));
            const list=block();
            const empty=()=>{if(!list.childElementCount) list.append(element('p','Belge aktarırken işletme için kategori hatırlamayı seçebilirsin.'));};
            for(const [name,id] of rows) {
                const row=block(element('p',name+' · '+lookup(data.expenseCategories,id)),action('Kaldır',()=>runFlow('Kaldırılıyor…',async()=>{
                    await api('merchant-rules','DELETE',{name});
                    row.remove();
                    empty();
                })));
                list.append(row);
            }
            empty();
            page(list);
        });
    }));
    const batches=action('Aktarım geçmişi',()=>startFlow('Aktarım geçmişi',null,localBatchScreen));
    const transfers=action('İç transferler',()=>startFlow('İç transferler',null,localTransfersScreen));
    batches.id='documentBatches';
    transfers.id='internalTransfers';
    card.append(element('p','Tarayıcı verileri silinirse kayıtların kaybolur. Düzenli yedek al ve ayrı bir yerde sakla.'),
        stamp,actions(download,restore),status,actions(batches,transfers,rules));
    return card;
}
let deviceChannel;
try { deviceChannel=new BroadcastChannel('finbudget-lock:'+new URL('.',location.href).pathname); } catch {}
async function lockDevice() {
    token='';
    document.body.replaceChildren(element('p','Oturum kapatılıyor…'));
    try {
        await localVault.lock();
        deviceChannel?.postMessage('lock');
        location.reload();
    } catch {
        document.body.replaceChildren(element('p','Otomatik açılış kapatılamadı. Cihazını kilitle.'),
            action('Yeniden dene',lockDevice));
    }
}
async function setupDevice() {
    const form=$('login'), error=$('error'), welcome=$('welcome');
    $('pushSettings').hidden=true;
    $('importFile').firstChild.textContent='Belge oku';
    $('importFile').querySelector('small').textContent='Ekstre · Fiş · Fatura';
    form.onreset=null;
    form.onsubmit=event=>event.preventDefault();
    document.body.classList.add('deviceMode');
    const offline=element('p','Çevrimdışı kullanım için bağlantını açık tut.');
    offline.setAttribute('role','status');
    offline.className='offlineStatus';
    welcome.replaceChildren(form,offline);
    navigator.serviceWorker?.ready.then(()=>offline.remove());
    form.replaceChildren(error);
    $('welcome').hidden=false;
    let exists;
    try { exists=await localVault.init(); }
    catch {
        error.textContent='Kasa açılamadı. HTTPS veya localhost kullan ve tarayıcının site verilerine izin verdiğini kontrol et.';
        return;
    }
    function refreshReminder() {
        if(!backupReminder()) {
            $('backupReminder')?.remove();
        } else if(!$('backupReminder')) {
            const note=element('p','Haftalık yedek zamanı. ');
            note.id='backupReminder';
            note.append(action('Yedek ayarları',()=>goToSection('settings')));
            $('overview').prepend(note);
        }
    }
    function start() {
        token='device';
        openPanel(localVault.identity,1);
        refreshReminder();
        navigator.storage?.persist?.().catch(()=>{});
    }
    if(deviceChannel) deviceChannel.onmessage=event=>{
        if(event.data==='lock' && token) {
            document.body.replaceChildren();
            location.reload();
        }
    };
    let hiddenAt;
    function checkLock() {
        if(!token) return;
        if(localVault.expires) {
            if(Date.now()>=localVault.expires) lockDevice();
        } else if(hiddenAt && Date.now()-hiddenAt>=300000) lockDevice();
        if(token && !document.hidden) refreshReminder();
    }
    document.addEventListener('visibilitychange',()=>{
        if(document.hidden) hiddenAt=Date.now();
        else { checkLock(); hiddenAt=0; }
    });
    setInterval(checkLock,30000);
    if(exists && await localVault.resume().catch(()=>false)) return start();
    const profile=control('text','',{id:'vaultProfile',maxLength:40,autocomplete:'off'});
    const remember=control('checkbox','',{id:'deviceRemember',required:false,autocomplete:'off'});
    const option=element('label');
    option.id='rememberLabel';
    option.append(remember,'30 gün boyunca parola sorma');
    const warning=element('p','Bu cihazı kullanan herkes bütçeni görebilir.');
    warning.id='deviceRememberHint';
    remember.setAttribute('aria-describedby',warning.id);
    remember.onchange=()=>{warning.hidden=!remember.checked;};
    const password=control('password','',{id:'vaultPassword',minLength:12,maxLength:256,autocomplete:'off'});
    const repeat=control('password','',{id:'vaultRepeat',autocomplete:'new-password',minLength:12,maxLength:256});
    const file=control('file','',{id:'vaultFile',accept:'.finbudget,application/octet-stream'});
    const comparison=control('password','',{required:false,maxLength:256,autocomplete:'off'});
    const submit=element('button'), title=element('h1');
    const info=element('p','Bütçen yalnızca bu cihazda şifreli saklanır. Parolanı unutursan kayıtlarını kurtaramazsın.');
    info.className='deviceNote';
    submit.className='primary';
    const toggle=action('',()=>{
        show(!restoring);
        (restoring?file:exists?password:profile).focus();
    });
    toggle.id='restoreVault';
    let restoring=false;
    function show(restore) {
        restoring=restore;
        const create=!exists && !restore;
        title.textContent=restore?'Yedeği geri yükle':create?'Bütçeni oluştur':'Bütçeni aç';
        submit.textContent=restore?'Geri yükle':create?'Başla':'Giriş yap';
        toggle.textContent=restore?'Vazgeç':'Yedekten geri yükle';
        remember.checked=false;
        warning.hidden=true;
        error.textContent=password.value=repeat.value=file.value=comparison.value='';
        form.replaceChildren(title);
        if(create) form.append(info,field('Kullanıcı adı',profile));
        if(restore) form.append(field('Şifreli yedek (.finbudget)',file));
        form.append(field(restore?'Yedek parolası':create?'Parola (en az 12 karakter)':'Parola',password));
        if(restore && exists) form.append(field('Karşılaştırma için mevcut parola (farklıysa)',comparison));
        if(create) form.append(field('Parola tekrarı',repeat));
        form.append(option,warning,submit,error,toggle);
    }
    const restoreRequested=history.state?.restoreVault===true;
    if(restoreRequested) history.replaceState({...history.state,restoreVault:false},'');
    show(restoreRequested);
    form.onsubmit=async event=>{
        event.preventDefault();
        if(form.inert) return;
        form.inert=true;
        error.textContent='';
        try {
            if(!exists && !restoring && password.value!==repeat.value) throw Error('Parolalar eşleşmiyor.');
            if(restoring && !file.files.length) throw Error('Yedek seç.');
            if(!await localVault.enter(password.value,restoring?file.files[0]:null,profile.value,remember.checked,comparison.value)) return;
            if(restoring || !exists) try { localStorage.removeItem(backupKey); } catch {}
            if(remember.checked && !localVault.expires) alert('Otomatik açılış etkinleştirilemedi. Tekrar açarken parolan gerekecek.');
            form.reset();
            start();
        } catch(e) { error.textContent=e.message; }
        finally { form.inert=false; }
    };
}
if(localMode) setupDevice();
