'use strict';

const browserReminders = (()=>{
    if (localMode) return {navigate(){}};
    let pending = new URLSearchParams(location.search).get('reminder');
    const supported = ()=>window.isSecureContext && 'serviceWorker' in navigator &&
        'PushManager' in window && 'Notification' in window;
    const scope = demo=>demo?'/demo-reminders/':'/payment-reminders/';
    async function call(path,endpoint,auth,signal,options={}) {
        const headers = {};
        if (auth) headers.Authorization = 'Bearer '+auth;
        if (endpoint) headers['Content-Type']='application/json';
        const r=await (auth?authenticatedFetch:fetch)('/api/push/'+path,{method:endpoint?'POST':'GET',headers,signal,
            body:endpoint?JSON.stringify({endpoint,...options}):undefined,cache:'no-store'});
        if (r.status===429) throw Error('Bildirim sınırına ulaşıldı. Bir süre sonra tekrar dene.');
        if (!r.ok) throw Error('Bildirim kaydedilemedi. Bağlantını ve oturumunu kontrol et.');
        return r.status===200?r.json():null;
    }
    async function subscription(demo) {
        const registration = await navigator.serviceWorker.getRegistration(scope(demo));
        if (registration?.scope===new URL(scope(demo),location.origin).href)
            return registration.pushManager.getSubscription();
    }
    async function subscribe(demo,signal) {
        if (Notification.permission!=='granted' && await Notification.requestPermission()!=='granted')
            throw Error('Bildirim izni verilmedi. Tarayıcının site ayarlarında bildirimlere izin ver.');
        const {publicKey}=await call('key',null,null,signal);
        const bytes=Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
        const reg=await navigator.serviceWorker.register('/push-worker.js?mode='+(demo?'demo':'account'),{scope:scope(demo)});
        // Scope is deliberately separate from the app, so serviceWorker.ready would wait for the wrong worker.
        for(let i=0;i<100 && reg.active?.state!=='activated';i++) {
            signal.throwIfAborted();
            await new Promise(resolve=>setTimeout(resolve,50));
        }
        if (reg.active?.state!=='activated') throw Error('Bildirim hizmeti başlatılamadı. Tekrar dene.');
        let sub=await reg.pushManager.getSubscription();
        if (sub && !bytes.every((b,i)=>new Uint8Array(sub.options.applicationServerKey)[i]===b)) {
            await sub.unsubscribe();
            sub=null;
        }
        signal.throwIfAborted();
        return sub || reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
    }
    function settings(signal) {
        const demo=!token, auth=token;
        const group=element('article');
        group.id='browserReminders';
        const status=element('p');
        status.setAttribute('role','status');
        group.append(element('h2','Tarayıcı bildirimleri'),element('p',demo?
            'Tek seferlik bir deneme bildirimi al. Testi başlattıktan sonra bu sekmeyi kapatabilirsin.':
            'Seçtiğin saatten itibaren günde en fazla bir ödeme hatırlatması al. Çıkış yapsan da bildirimler devam eder. Tutar ve ödeme adı gösterilmez.'));
        const sample=block(element('strong','FinBudget · Ödeme hatırlatması'),
            element('p','Ödeme takviminde kontrol etmen gereken kayıtlar var.'));
        sample.className='pushSample';
        const preview=element('details');
        preview.append(element('summary','Bildirim örneğini gör'),sample);
        group.append(preview,status);
        const ios=/iPhone|iPad|iPod/.test(navigator.userAgent) ||
            (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
        if (ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) {
            status.textContent='Safari’de Paylaş → Ana Ekrana Ekle seçeneğini kullan. FinBudget’ı ana ekrandan açıp bildirim izni ver.';
            return group;
        }
        if (!supported()) {
            status.textContent='Bu tarayıcıda arka plan bildirimi kullanılamıyor. HTTPS veya localhost üzerinden uyumlu bir tarayıcıda aç.';
            return group;
        }
        const preferences=element('div');
        const hour=element('select');
        for (let h=9;h<=21;h++) hour.add(new Option(String(h).padStart(2,'0')+':00',h));
        const lead=element('select');
        lead.add(new Option('7, 3 ve 1 gün önce de hatırlat','yes'));
        lead.add(new Option('Sadece bugün ve gecikenler','no'));
        preferences.append(field('Hatırlatma saati (İstanbul)',hour),field('Vade tercihi',lead),
            action('Tercihleri kaydet',async()=>{
                try {
                    const sub=await subscription(false);
                    if (!sub) throw Error();
                    await call('preferences',sub.endpoint,auth,signal,{hour:Number(hour.value),upcoming:lead.value==='yes'});
                    status.textContent='Bu cihazın tercihleri kaydedildi.';
                } catch {status.textContent='Tercihler kaydedilemedi. Bildirim iznini kontrol et.';}
            }));
        if (!demo) group.append(preferences);
        let active=false;
        const button=action('',async()=>{
            button.disabled=true;
            status.textContent='İşlem sürüyor…';
            try {
                if (active) {
                    const sub=await subscription(false);
                    if (sub) {
                        await call('disable',sub.endpoint,auth,signal);
                        await sub.unsubscribe();
                    }
                    active=false;
                    hour.value=9; lead.value='yes';
                    status.textContent='Bu tarayıcıda hatırlatmalar kapatıldı.';
                } else {
                    const sub=await subscribe(demo,signal);
                    await call(demo?'test':'enable',sub.endpoint,auth,signal);
                    active=!demo;
                    status.textContent=demo?'Test 30 saniye sonrasına planlandı. Sekmeyi kapatabilirsin.':
                        'Bu tarayıcıda hatırlatmalar açık. Sekmeyi kapatabilirsin.';
                }
            } catch(e) {
                status.textContent=e.name==='Error'?e.message:'Bildirim servisine bağlanılamadı. Site izinlerini ve tarayıcı desteğini kontrol et.';
            } finally { update(); }
        },true);
        function update(){
            preferences.hidden=!active;
            button.disabled=false;
            button.textContent=demo?'30 saniye sonra test et':active?'Bildirimleri kapat':'Bildirimleri aç';
        }
        update();
        group.append(actions(button),element('small','Sunucu açık ve cihaz internete bağlı olmalı. Tarayıcı ve sistem bildirimlerine izin ver.'));
        if (Notification.permission==='denied')
            status.textContent='Bildirimler engellendi. Site ayarlarından izin verip sayfayı yenile.';
        else if (!demo) {
            button.disabled=true;
            subscription(false).then(async sub=>{
                if (sub) {
                    const result=await call('status',sub.endpoint,auth,signal);
                    active=result.enabled;
                    hour.value=result.hour??9;
                    lead.value=result.upcoming===false?'no':'yes';
                }
                status.textContent=active?'Bu tarayıcıda açık.':'Bu tarayıcıda kapalı.';
            }).catch(()=>{status.textContent='Bildirim durumu alınamadı.';}).finally(update);
        }
        return group;
    }
    function navigate() {
        if (!pending || $('panel').hidden || $('content').inert || $('content').hidden) return;
        if (pending==='payment' && token) {
            openAgenda();
        } else if (pending==='demo' && !token) goToSection('settings');
        pending=null;
    }
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message',event=>{
        if (!['demo-reminder','payment-reminder'].includes(event.data?.type)) return;
        pending=event.data.type.split('-')[0];
        navigate();
    });
    if (pending==='demo') window.addEventListener('DOMContentLoaded',()=>$('demo').click());
    return {settings,navigate};
})();
$('pushSettings').onclick=()=>{
    $('inbox').hidePopover();
    goToSection('settings');
};
