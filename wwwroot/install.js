'use strict';
(()=>{
    const local = document.querySelector('meta[name="finbudget-mode"]')?.content==='local';
    if ((local ? window.isSecureContext : location.protocol==='https:') && 'serviceWorker' in navigator) {
        if (local)
            navigator.serviceWorker.register('./local-worker.js',{scope:'./',updateViaCache:'none'}).catch(()=>{});
        else
            navigator.serviceWorker.register('/app-worker.js',{scope:'/'}).catch(()=>{});
    }
    const button = document.getElementById('installApp');
    const guide = document.getElementById('installGuide');
    const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)');
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const mobile = apple || /Android/.test(navigator.userAgent) || matchMedia('(pointer: coarse)').matches;
    let prompt, installed = false;

    function update() {
        button.hidden = installed || standalone.matches || navigator.standalone === true || (!mobile && !prompt);
        if (button.hidden && guide.open) guide.close();
    }
    standalone.addEventListener('change', update);
    window.addEventListener('beforeinstallprompt', event=>{
        event.preventDefault();
        prompt = event;
        update();
    });
    window.addEventListener('appinstalled', ()=>{
        installed = true;
        prompt = null;
        update();
    });
    button.onclick = async ()=>{
        if (prompt) {
            const current = prompt;
            prompt = null;
            try {
                await current.prompt();
                if ((await current.userChoice).outcome === 'accepted') installed = true;
                update();
                return;
            } catch {
                // A browser can withdraw the installation prompt before the click.
            }
        }
        const steps = apple ? [
            'FinBudget’i Safari’de aç. Paylaş düğmesine dokun.',
            'Ana Ekrana Ekle’yi seç. Gerekirse eylem listesini aşağı kaydır.',
            'Varsa Web Uygulaması Olarak Aç seçeneğini etkinleştir ve Ekle’ye dokun.'
        ] : [
            'FinBudget’i Chrome’da aç ve sağ üstteki üç nokta menüsüne dokun.',
            'Ana ekrana ekle veya Uygulamayı yükle seçeneğini seç.',
            'Sorulduğunda Yükle’ye dokun.'
        ];
        document.getElementById('installSteps').replaceChildren(...steps.map(text=>{
            const item = document.createElement('li');
            item.textContent = text;
            return item;
        }));
        guide.showModal();
    };
    document.getElementById('installClose').onclick = ()=>guide.close();
    update();
})();
