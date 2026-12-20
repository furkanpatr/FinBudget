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
    card.append(element('h2','Yerel üyelik · '+localVault.identity),
        element('p',localVault.expires?'Otomatik açılış '+new Date(localVault.expires).toLocaleString('tr-TR')+' tarihine kadar açık. Kilitle düğmesi bu izni kaldırır.':'Otomatik açılış kapalı.'),
        element('p','Tarayıcı verileri silinirse kayıtların kaybolur. Düzenli yedek al ve ayrı bir yerde sakla. Geri yüklemek için kasayı kilitle.'),
        actions(download,action('Kasayı kilitle',lockDevice)),status);
    return card;
}
let deviceChannel;
try { deviceChannel=new BroadcastChannel('finbudget-lock:'+new URL('.',location.href).pathname); } catch {}
async function lockDevice() {
    token='';
    document.body.replaceChildren(element('p','Kasa kilitleniyor…'));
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
    const form=$('login'), error=$('error'), intro=$('welcome').firstElementChild;
    $('logout').textContent='Kilitle';
    $('logout').onclick=lockDevice;
    $('pushSettings').hidden=$('importFile').hidden=true;
    form.onreset=null;
    form.onsubmit=event=>event.preventDefault();
    intro.querySelector('small').textContent='CİHAZ MODU';
    intro.querySelector('p').textContent='Bütçen bu tarayıcıda şifreli saklanır. Cihazlar arasında eşitlenmez. Parolanı unutursan kayıtlarını kurtaramayız.';
    $('demo').remove();
    const offline=intro.querySelector('.trialHint');
    offline.textContent='Çevrimdışı açılış henüz hazır değil. İlk kurulum için bağlantını açık tut.';
    navigator.serviceWorker?.ready.then(()=>{
        offline.textContent='Çevrimdışı kullanıma hazır.';
    });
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
    const profile=control('text','',{id:'vaultProfile',maxLength:40,autocomplete:'off',placeholder:'Takma ad kullanabilirsin'});
    const remember=control('checkbox','',{id:'deviceRemember',required:false,autocomplete:'off'});
    const option=element('label');
    option.id='rememberLabel';
    option.append(remember,'Bu cihazda 30 gün açık kal');
    const warning=element('small','Yalnız kendi telefonunda seç. Cihazı açabilen herkes bütçeni görür. Kilitle düğmesi otomatik açılışı kapatır.');
    const password=control('password','',{id:'vaultPassword',minLength:12,maxLength:256,autocomplete:'off'});
    const repeat=control('password','',{id:'vaultRepeat',autocomplete:'new-password',minLength:12,maxLength:256});
    const file=control('file','',{id:'vaultFile',accept:'.finbudget,application/octet-stream'});
    const submit=element('button'), title=element('h2');
    submit.className='primary';
    const toggle=action('',()=>show(!restoring));
    toggle.id='restoreVault';
    let restoring=false;
    function show(restore) {
        restoring=restore;
        const create=!exists && !restore;
        title.textContent=restore?'Yedeği geri yükle':create?'Yerel üyelik oluştur':'Kasayı aç';
        submit.textContent=restore?'Geri yükle':create?'Üyelik oluştur':'Kilidi aç';
        toggle.textContent=restore?'Vazgeç':'Yedekten geri yükle';
        remember.checked=false;
        error.textContent=password.value=repeat.value=file.value='';
        form.replaceChildren(title);
        if(create) form.append(field('Cihazdaki kullanıcı adı',profile));
        if(restore) form.append(field('Şifreli yedek (.finbudget)',file));
        form.append(field(restore?'Yedek parolası':create?'Parola (en az 12 karakter)':'Kasa parolası',password));
        if(create) form.append(field('Parola tekrarı',repeat));
        form.append(option,warning,submit,error,toggle);
    }
    show(false);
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
