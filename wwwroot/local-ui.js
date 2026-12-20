'use strict';

function localSettings() {
    const card=element('article'), status=element('p');
    status.setAttribute('role','status');
    const download=action('Şifreli yedek indir',async()=>{
        try {
            const link=element('a');
            link.href=URL.createObjectURL(await localVault.backup());
            link.download='FinBudget-'+new Date().toISOString().replace(/[:.]/g,'-')+'.finbudget';
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),60000);
            status.textContent='Dosyanın indirildiğini kontrol et. Geri yüklerken bugünkü kasa parolan gerekecek.';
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
    card.append(element('p','Tarayıcı verileri silinirse kayıtların kaybolur. Düzenli yedek al ve ayrı bir yerde sakla.'),
        actions(download,restore),status);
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
    function start() {
        token='device';
        openPanel(localVault.identity,1);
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
        error.textContent=password.value=repeat.value=file.value='';
        form.replaceChildren(title);
        if(create) form.append(info,field('Kullanıcı adı',profile));
        if(restore) form.append(field('Şifreli yedek (.finbudget)',file));
        form.append(field(restore?'Yedek parolası':create?'Parola (en az 12 karakter)':'Parola',password));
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
            if(!await localVault.enter(password.value,restoring?file.files[0]:null,profile.value,remember.checked)) return;
            if(remember.checked && !localVault.expires) alert('Otomatik açılış etkinleştirilemedi. Tekrar açarken parolan gerekecek.');
            form.reset();
            start();
        } catch(e) { error.textContent=e.message; }
        finally { form.inert=false; }
    };
}
if(localMode) setupDevice();
