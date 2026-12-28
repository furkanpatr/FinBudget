'use strict';

const notifications = (()=>{
    const bell = $('bell'), inbox = $('inbox'), list = $('alerts');
    let storageKey, state, items = [], partial;
    // v1 used readable payment dates in read markers. Never import those records.
    function clearLegacy() {
        if (localMode) return;
        try {
            for (let i=localStorage.length-1;i>=0;i--) {
                const key=localStorage.key(i);
                if (key?.startsWith('finbudget.alerts.v1.')) localStorage.removeItem(key);
            }
        } catch { /* Retry when storage becomes accessible. */ }
    }
    clearLegacy();
    async function opaqueKey(key) {
        const data=new TextEncoder().encode(key);
        const hash=await crypto.subtle.digest('SHA-256',data);
        return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    }

    function start(userId) {
        clearLegacy();
        storageKey = !localMode && userId ? 'finbudget.alerts.v2.'+userId : null;
        state = {read:[],score:token?null:86};
        if (!storageKey) return;
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey));
            if (Array.isArray(saved?.read)) state = saved;
        } catch { /* Depolama kapalıysa oturum belleği yeterli. */ }
    }
    function save() {
        if (!storageKey) return;
        try {
            const read=state.read.filter(k=>/^[a-f0-9]{64}$/.test(k));
            localStorage.setItem(storageKey,JSON.stringify({...state,read}));
        }
        catch { /* Depolama kapalı olsa da panel kullanılabilir. */ }
    }
    function stop() {
        try { if (storageKey) localStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
        inbox.hidePopover();
        items = [];
        list.replaceChildren();
        storageKey = state = null;
        bell.disabled = $('unread').hidden = true;
        bell.setAttribute('aria-label','Bildirimler');
        $('inboxCount').textContent = $('unread').textContent = '';
    }
    function paymentItems(data,{pending,due,upcoming=[]}) {
        const notes = [];
        for (const plan of pending) {
            const date = plan.plannedDate;
            const days = (Date.parse(date)-Date.parse(data.today))/86400000;
            if (!Number.isFinite(days) || days>7) continue;
            // Ara günlerde de en son hatırlatma gösterilir. Her eşikte tek yeni bildirim oluşur.
            const stage = days<0?'late':days<=1?days:days<=3?3:7;
            const when = days<0 ? -days+' gün gecikti' : days===0?'Bugün son gün':
                days===1?'Yarın ödenecek':days+' gün kaldı';
            const category = plan.name || plan.category || lookup(data.expenseCategories,plan.categoryId);
            notes.push({
                key:['payment',plan.id,date,stage].join('/'),
                type:days<0?'urgent':days===0?'warning':'payment',
                title:category+' · '+when,detail:money(plan.amount)+' · '+displayDate(date),
                open:()=>openAgenda(plan.id)
            });
        }
        for (const p of upcoming) {
            const days = (Date.parse(p.nextDueDate)-Date.parse(data.today))/86400000;
            notes.push({
                key:['subscription',p.id,p.nextDueDate,days<=1?1:days<=3?3:7].join('/'),
                type:'payment',title:p.name+' · '+(days===1?'Yarın yenileniyor':days+' gün kaldı'),
                detail:money(p.amount)+(p.frequency==='yearly'?' · Yıllık':' · Aylık')+' abonelik · '+displayDate(p.nextDueDate),
                open:()=>startFlow('Abonelikler',data,()=>paymentScreen('Abonelikler'))
            });
        }
        for (const p of due) notes.push({
            key:'recurring/'+p.id+'/'+p.nextDueDate,type:'warning',
            title:p.name+' · Planın vadesi geldi',detail:displayDate(p.nextDueDate)+' · Düzenli planları incele',
            open:()=>startFlow('Düzenli planlar',data,()=>paymentScreen('Düzenli'))
        });
        return notes;
    }
    function budgetItems(data,budgets) {
        const notes = [], period = data.today.slice(0,7)+'-01';
        for (const b of budgets) {
            if (b.period!==period) continue;
            const spent = Math.round(b.spentAmount*100), limit = Math.round(b.amount*100);
            if (limit<=0 || spent*5<limit*4) continue;
            const stage = spent>limit?'over':spent===limit?'full':'near';
            const label = stage==='over'?'Sınır aşıldı':stage==='full'?'Sınıra ulaşıldı':'Sınıra yaklaşıldı';
            const balance = Math.abs(limit-spent)/100;
            notes.push({
                key:['budget',period,b.id,stage].join('/'),type:stage==='over'?'urgent':'warning',
                title:lookup(data.expenseCategories,b.categoryId)+' · '+label,
                detail:money(spent/100)+' / '+money(limit/100)+(balance?' · '+money(balance)+(spent>limit?' aşıldı':' kaldı'):''),
                open:()=>{
                    goToSection('budgets');
                    if (month!==period) load(period);
                }
            });
        }
        return notes;
    }
    // Tarayıcıya ödeme adı, tutar veya tarih yazma.
    function trackScore(result) {
        if (!Number.isInteger(result.score)) {
            state.score = state.previous = state.effects = state.baseline = null;
            save();
            return;
        }
        const compact = result.effects?.map(({key,kind,points})=>({key,kind,points}));
        if (state.score!==result.score) {
            state.previous = state.score;
            state.baseline = !token && !state.effects ? compact?.filter(e=>e.kind!=='overdue') : state.effects;
            state.score = result.score;
        }
        state.effects = compact;
        save();
        if (!Number.isInteger(state.previous)) return;
        result.previous = state.previous;
        if (!Array.isArray(state.baseline) || !compact) return;
        const before = new Map(state.baseline.map(e=>[e.key,e]));
        const now = new Map(compact.map(e=>[e.key,e]));
        result.changes = [
            ...state.baseline.filter(e=>now.get(e.key)?.points!==e.points)
                .map(e=>({...e,removed:true,points:-e.points})),
            ...result.effects.filter(e=>before.get(e.key)?.points!==e.points)
        ];
    }
    function scoreItems(result) {
        if (!Number.isInteger(result?.previous)) return [];
        const delta = state.score-state.previous;
        return [{
            key:'score/'+state.previous+'/'+state.score,type:delta>0?'positive':'payment',
            title:'Ödeme puanın '+Math.abs(delta)+' puan '+(delta>0?'yükseldi':'düştü'),
            detail:state.previous+' → '+state.score+' / 100 · Finansal Disiplin',
            open:()=>goToSection('discipline')
        }];
    }
    async function refresh(data,signal,scoreTask,agendaTask) {
        const [score,agenda,budgets] = await Promise.all([scoreTask,agendaTask,
            readView('budget-limits',signal).catch(()=>null)]);
        if (signal.aborted || !state) return;
        const next = [...(agenda?paymentItems(data,agenda):[]),...budgetItems(data,budgets || []),...scoreItems(score)];
        if (storageKey && globalThis.crypto?.subtle) {
            await Promise.all(next.map(async item=>{
                try { item.key=await opaqueKey(item.key); }
                catch { /* Raw keys stay in memory only. */ }
            }));
        }
        if (signal.aborted || !state) return;
        partial = !agenda || !budgets || !score || score.failed;
        items = next;
        if (!partial) state.read = state.read.filter(key=>items.some(item=>item.key===key));
        save();
        render();
        bell.disabled = false;
    }
    function render() {
        const unread = items.filter(item=>!state.read.includes(item.key)).length;
        $('unread').hidden = !unread;
        $('unread').textContent = unread>99?'99+':unread;
        bell.setAttribute('aria-label','Bildirimler, '+unread+' okunmamış');
        $('inboxCount').textContent = unread?unread+' okunmamış':'Okunmamış bildirim yok';
        $('readAll').disabled = !unread;
        list.replaceChildren();
        if (partial) list.append(element('p','Bazı bildirimler alınamadı.'),action('Tekrar dene',()=>load(month)));
        if (!items.length && !partial) list.append(element('p','Şu anda bildirimin yok.'));
        for (const item of items) {
            const button = action('',()=>{
                if (!state.read.includes(item.key)) state.read.push(item.key);
                save();
                inbox.hidePopover();
                render();
                item.open();
            });
            button.className = 'alertItem '+item.type;
            const unread = !state.read.includes(item.key);
            button.classList.toggle('fresh',unread);
            button.setAttribute('aria-label',(unread?'Okunmamış · ':'')+item.title+' · '+item.detail);
            button.append(element('b',item.title),element('span',item.detail));
            list.append(button);
        }
    }
    $('readAll').onclick = ()=>{
        state.read = [...new Set([...state.read,...items.map(item=>item.key)])];
        save();
        render();
    };
    function place() {
        const rect = bell.getBoundingClientRect();
        inbox.style.right = Math.max(10,Math.min(innerWidth-rect.right,innerWidth-410))+'px';
        inbox.style.top = Math.max(10,Math.min(rect.bottom+8,innerHeight-190))+'px';
        inbox.style.maxHeight = 'calc(100dvh - '+inbox.style.top+' - 12px)';
    }
    inbox.onbeforetoggle = event=>{if (event.newState==='open') place();};
    window.addEventListener('resize',()=>{if (inbox.matches(':popover-open')) place();});
    function checkDay() {
        if (state && viewData && !document.hidden && !$('content').inert && !$('editor').open && !flow.open &&
            !inbox.matches(':popover-open') && viewData.today!==istanbulDate.format(new Date()))
            load(month===current?undefined:month);
    }
    setInterval(checkDay,60000);
    document.addEventListener('visibilitychange',checkDay);
    return {start,stop,refresh,trackScore,forget:stop};
})();
