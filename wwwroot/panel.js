'use strict';
const $ = id => document.getElementById(id);
const currency = new Intl.NumberFormat('tr-TR', { style:'currency', currency:'TRY' });
const money = n => currency.format(n);
const istanbulDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Istanbul'});
let today = istanbulDate.format(new Date());
let current = today.slice(0,7) + '-01';
const dateLabel = (date, options) => new Date(date+'T12:00:00Z').toLocaleDateString('tr-TR', {...options,timeZone:'UTC'});
function shift(date, months, days=0) {
    const d = new Date(date+'T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth()+months);
    d.setUTCDate(d.getUTCDate()+days);
    return d.toISOString().slice(0,10);
}
let month = current, token = '', request, demoSession;
const localMode = document.querySelector('meta[name="finbudget-mode"]')?.content==='local';
const securePanel = !localMode && location.protocol==='https:';
$('rememberLabel').hidden = !securePanel;
$('remember').defaultChecked = securePanel && (matchMedia('(display-mode: standalone)').matches || navigator.standalone===true);
let rememberedUser, renewal, signingOut, sessionGeneration=0;
const logoutFlag = 'finbudget.logoutPending';
const logoutCookie = '__Host-fb-logout';
const sessionSignal = 'finbudget.sessionChanged';
let localLock=false, sessionChannel;
try { if (!localMode) sessionChannel=new BroadcastChannel(sessionSignal); } catch { /* Storage event fallback. */ }
function pendingLogout() {
    if (localLock) return true;
    try {
        if (securePanel && document.cookie.split(';').some(c=>c.trim()===logoutCookie+'=1')) return true;
        return localStorage.getItem(logoutFlag)==='1';
    } catch {
        // Never restore a device automatically when we cannot check its logout state.
        return true;
    }
}
function markLogout(pending) {
    localLock=pending;
    try {
        if (pending) localStorage.setItem(logoutFlag,'1');
        else localStorage.removeItem(logoutFlag);
    } catch { /* The independent expiry flag also works when storage is full. */ }
    if (securePanel) {
        try {
            document.cookie=logoutCookie+'=1; Path=/; Secure; SameSite=Strict; Max-Age='+(pending?2592000:0);
        } catch { /* Retain the in-memory lock even if both stores are inaccessible. */ }
    }
}
function notifySessionChange() {
    // No user identifiers or credentials are shared between tabs.
    if (sessionChannel) sessionChannel.postMessage('changed');
    else try {
        localStorage.setItem(sessionSignal,'1');
        localStorage.removeItem(sessionSignal);
    } catch { /* This tab still closes its own session. */ }
}
function invalidateOtherTab() {
    if (token) logout('Başka bir sekmede oturum değişti. Yeniden giriş yap.');
    else sessionGeneration++;
}
async function sessionAction(action) {
    const response = await fetch('/api/auth/'+(action==='restore'?'session':'logout'), {
        method:'POST',headers:{'X-FinBudget-Session':action},cache:'no-store',
        keepalive:action==='logout',signal:AbortSignal.timeout(60000)
    });
    if (response.status===401 && action==='restore') return null;
    if (!response.ok) throw Error('Oturum kontrol edilemedi.');
    return action==='restore'?response.json():null;
}
function finishLogout() {
    if (signingOut) return signingOut;
    markLogout(true);
    signingOut=sessionAction('logout').then(()=>markLogout(false)).catch(()=>{
        if (!token && !demoSession) $('error').textContent='Sunucudan çıkış tamamlanamadı. Bağlantı kurunca sayfayı yenile.';
    }).finally(()=>{signingOut=null;});
    return signingOut;
}
async function authenticatedFetch(url,options) {
    const generation=sessionGeneration;
    const previous=token;
    const response=await fetch(url,options);
    if (response.status!==401 || !rememberedUser || generation!==sessionGeneration || pendingLogout()) return response;
    if (previous===token) {
        renewal ??= sessionAction('restore').finally(()=>{if(generation===sessionGeneration) renewal=null;});
        const data=await renewal;
        if (!data?.token || data.id!==rememberedUser || generation!==sessionGeneration || pendingLogout()) return response;
        token=data.token;
    }
    options.signal?.throwIfAborted();
    options.headers.Authorization='Bearer '+token;
    return fetch(url,options);
}
async function restorePanel() {
    if (!securePanel) return;
    const generation=sessionGeneration;
    $('welcome').hidden=true;
    $('opening').hidden=false;
    try {
        if (pendingLogout()) return await finishLogout();
        const data=await sessionAction('restore');
        if (!data?.token || generation!==sessionGeneration || pendingLogout()) return;
        rememberedUser=data.id;
        token=data.token;
        openPanel(data.email,data.id);
    } catch {
        $('error').textContent='Oturum kontrol edilemedi. Bağlantını kontrol edip sayfayı yenile.';
    } finally {
        $('opening').hidden=true;
        $('welcome').hidden=!!token;
    }
}
window.addEventListener('DOMContentLoaded',restorePanel,{once:true});
if(sessionChannel) sessionChannel.onmessage=event=>{
    if(event.data==='changed') invalidateOtherTab();
};
window.addEventListener('online',()=>{if(!localMode && pendingLogout() && !signingOut && !token) finishLogout();});
window.addEventListener('storage',event=>{
    if (!localMode && event.key===sessionSignal && event.newValue==='1') invalidateOtherTab();
});
window.addEventListener('pageshow',event=>{if(event.persisted && token) location.reload();});
function element(tag, text='') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
}
function line(target, label, amount, detail, late=false) {
    const row = element('div');
    row.className = 'line';
    const title = element('div', label);
    if (detail) {
        const note = element('p',detail);
        if (late) note.className = 'late';
        title.append(note);
    }
    row.append(title, element('b',money(amount)));
    $(target).append(row);
}
const rateFormat = new Intl.NumberFormat('tr-TR',{style:'percent',maximumFractionDigits:1});
function monthFigures(income,expense,installments) {
    const net=income-expense;
    return {income,expense,installments,net,rate:income>0 ? rateFormat.format(net/income) : '—'};
}
function renderMonthlySummary(data,figures) {
    const prior=data.previousMonth;
    const previous=prior && monthFigures(Math.round(prior.income*100),Math.round(prior.expense*100),
        Math.round(prior.installments*100));
    const hasPrevious=previous && (previous.income || previous.expense);
    const {income,expense,net,rate}=figures;
    const empty=!income && !expense;
    if(localMode) {
        $('savingRate').hidden=empty;
        $('savingChange').hidden=empty || !hasPrevious;
    }
    const rateLabel=$('savingRate');
    rateLabel.textContent=empty?'Henüz işlem yok':income?'Tasarruf oranı '+rate:'Gelir kaydı yok';
    rateLabel.className=net<0?'loss':net>0?'gain':'';
    const delta=net-(previous?.net || 0);
    $('savingChange').textContent=empty?'Gelir veya gider ekleyerek başla':
        !hasPrevious?'Önceki ayda kayıt yok':!delta?'Net tutar geçen ayla aynı':
        'Geçen aya göre net '+money(Math.abs(delta)/100)+(delta>0?' arttı':' azaldı');
    const detail=$('savingDetail');
    detail.replaceChildren(savingsPanel(data,net));
    bindInsights(detail,month,request.signal);
    const report=block(element('small','Aylık özet ve kategori toplamları · PDF şifresizdir.'),reportButton(month,data));
    report.className='reportActions';
    detail.append(report);
    if (empty) {
        detail.append(element('p','Bu aya işlem eklediğinde tasarruf analizini burada görebilirsin.'));
        return;
    }
    const table=element('table');
    table.setAttribute('aria-label','Aylık finansal karşılaştırma');
    function row(label,values,header=false) {
        const line=table.insertRow();
        const title=element('th',label);
        title.scope=header?'col':'row';
        line.append(title);
        for (const value of values) {
            const cell=element(header?'th':'td',value);
            if (header) cell.scope='col';
            line.append(cell);
        }
    }
    const label=date=>dateLabel(date,{month:'short',year:'numeric'});
    row('Kalem',[label(shift(month,-1)),label(month)],true);
    for(const [key,title] of [['income','Gelir'],['expense','Gider'],['installments','Gidere dahil taksit'],
        ['net','Aylık net'],['rate','Tasarruf oranı']]) {
        const format=f=>key==='rate'?f.rate:money(f[key]/100);
        row(title,[hasPrevious?format(previous):'—',format(figures)]);
    }
    const explanation=element('div');
    explanation.append(element('strong',net<0?money(-net/100)+' açık':net>0?money(net/100)+' gelir fazlası':'Gelir ve gider eşit'));
    explanation.append(element('p',income?'Tasarruf oranı, gelirden giderler çıkarıldıktan sonra kalan tutarın gelire oranıdır.':
        'Gelir kaydı olmadığı için tasarruf oranı hesaplanamadı.'));
    if (hasPrevious && delta) {
        const incomeDiff=income-previous.income, expenseDiff=expense-previous.expense;
        const describe=(name,diff)=>name+' '+money(Math.abs(diff)/100)+(diff>0?' arttı.':' azaldı.');
        explanation.append(element('p',[incomeDiff && describe('Gelir',incomeDiff),expenseDiff && describe('Gider',expenseDiff)].filter(Boolean).join(' ')));
    }
    explanation.append(element('small',(month===current?'Bu ay henüz tamamlanmadı. ':'')+
        'Yalnızca kayıtlı işlemler ve aya düşen taksitler hesaba katılır. Bekleyen ödemeler hariçtir.'));
    detail.append(table,explanation);
}
const totalCents = rows=>(rows || []).reduce((sum,row)=>sum+Math.round(row.amount*100),0);
function dashboardFigures(data) {
    const {income,installments,categories}=data;
    return monthFigures(Math.round(income*100),totalCents(categories),totalCents(installments));
}
function render(data) {
    const figures=dashboardFigures(data);
    const {payments,installments}=data;
    $('income').textContent = money(figures.income/100);
    $('expense').textContent = money(figures.expense/100);
    $('net').textContent = money(figures.net/100);
    renderMonthlySummary(data,figures);
    for (const id of ['payments','installments']) $(id).replaceChildren();
    const dueCents=month===current ? totalCents(payments) : 0;
    $('due').textContent = dueCents ? money(dueCents/100) : '';
    $('duePeriod').hidden=!dueCents;
    const signal = request.signal;
    const ledgerReady = showRecent(data,signal);
    async function openLedger(expense) {
        if (wideLedger.matches && !filterLedger) await ledgerReady;
        if (!signal.aborted) showTransactions(expense,data);
    }
    bindViews(data,request.signal);
    $('incomeCard').onclick = ()=>openLedger(false);
    $('expenseCard').onclick = ()=>openLedger(true);
    $('plans').hidden=!installments?.length;
    installments?.forEach(p=>line('installments',p.place || 'Alışveriş',p.amount,
        [p.card,p.number+'/'+p.count,p.remaining ? p.remaining+' taksit kaldı':'Son taksit'].filter(Boolean).join(' · ')));
}
function dashboard(date,signal) {
    return api('dashboard?month='+date+'&includeTrend=false','GET',null,signal);
}
async function load(selected, confirmation='',refreshSubscriptions=false) {
    today = istanbulDate.format(new Date());
    current = today.slice(0,7) + '-01';
    selected ??= current;
    if (selected<'0002-01-01' || selected>'9998-12-01') return;
    if (selected>current) {
        if (confirmation) confirmation += ' Gelecek tarihli işlem için güncel ay gösteriliyor.';
        selected = current;
    }
    const direction = selected.localeCompare(month);
    month = selected;
    $('bell').disabled = true;
    $('inbox').hidePopover();
    viewRequest?.abort();
    $('sections').inert = true;
    $('saved').textContent = confirmation;
    $('month').textContent = dateLabel(month,{month:'long',year:'numeric'});
    if (direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        $('month').animate([{opacity:0,transform:'translateX('+direction*18+'px)'},
            {opacity:1,transform:'translateX(0)'}],{duration:240,easing:'ease-out'});
    }
    $('next').disabled = month>=current;
    $('prev').disabled = month==='0002-01-01';
    $('content').inert = $('actions').inert = true;
    $('notice').textContent = $('content').hidden ? 'Yükleniyor…' : '';
    request?.abort();
    const pending = request = new AbortController();
    try {
        if (token && refreshSubscriptions) {
            try {
                await api('recurring-payments/process-due?automaticOnly=true','POST',null,pending.signal);
            } catch {
                $('saved').textContent += ' Vadeler kontrol edilemedi. Yenile düğmesiyle tekrar dene.';
            }
        }
        const data = await dashboard(selected,pending.signal);
        if (pending.signal.aborted) return;
        render(data);
        $('importFile').onclick = localMode ? ()=>startFlow('Belge oku',data,localDocumentScreen)
            : ()=>startFlow('Fiş veya ekstre yükle',data,token?importScreen:demoImport);
        $('addIncome').onclick = ()=>openEntry(false,data);
        $('addExpense').onclick = ()=>openEntry(true,data);
        $('notice').textContent = '';
        $('content').hidden = false;
    } catch {
        if (!pending.signal.aborted) {
            $('content').hidden = true;
            $('monthControls').hidden = false;
            $('notice').textContent = 'Veriler alınamadı. Yenile düğmesiyle tekrar dene.';
        }
    } finally {
        if (!pending.signal.aborted) { $('sections').inert = false; $('content').inert = false; $('actions').inert = $('content').hidden; browserReminders.navigate(); }
    }
}
function returnToCurrentMonth() {
    return load(undefined, '', !!token);
}
function openPanel(identity,userId,newAccount=false) {
    setupWelcome(newAccount || !userId);
    notifications.start(userId);
    $('demoNote').hidden = $('importHint').hidden = !!token;
    $('sections').hidden = false;
    resetViews();
    $('welcome').hidden = true;
    $('identity').textContent = identity;
    $('logout').hidden = localMode;
    $('panel').hidden = false;
    returnToCurrentMonth();
}
function logout(message='') {
    sessionGeneration++;
    rememberedUser = null;
    renewal = null;
    request?.abort();
    $('firstSteps').replaceChildren();
    notifications.stop();
    $('monthlySummary').open=false;
    for(const id of ['savingRate','savingChange','savingDetail']) $(id).replaceChildren();
    closeFlow();
    $('importFile').onclick = null;
    closeEntry();
    $('incomeCard').onclick = $('expenseCard').onclick = $('addIncome').onclick = $('addExpense').onclick = null;
    $('sections').hidden = true;
    resetLedger();
    resetViews();
    $('search').oninput = null;
    $('search').value = '';
    token = '';
    demoSession = null;
    $('panel').hidden = $('logout').hidden = $('content').hidden = true;
    for (const id of ['recent','due','identity','income','expense','net','payments','installments']) $(id).replaceChildren();
    $('welcome').hidden = false;
    $('error').textContent = message;
    $('login').reset();
}
$('prev').onclick = ()=>load(shift(month,-1));
$('next').onclick = ()=>load(shift(month,1));
$('month').onclick = $('refresh').onclick = returnToCurrentMonth;
$('logout').onclick = ()=>{
    const revoke = !!rememberedUser;
    if (token) notifySessionChange();
    logout();
    if (revoke) finishLogout();
};
$('demo').onclick = ()=>{
    demoSession = createDemo(istanbulDate.format(new Date()).slice(0,7)+'-01');
    openPanel('Demo');
};
$('joinDemo').onclick = ()=>startFlow('Hesap oluştur',viewData,demoImport);
$('addMenu').onbeforetoggle = event=>{
    if (event.newState!=='open') return;
    const rect = $('addAction').getBoundingClientRect();
    $('addMenu').style.left = Math.min(rect.left,innerWidth-(token?242:266))+'px';
    $('addMenu').style.top = Math.max(8, Math.min(rect.bottom+6,innerHeight-216))+'px';
};
$('addMenu').addEventListener('click',event=>{
    if (event.target.closest('button')) $('addMenu').hidePopover();
},true);
function revealPassword(visible) {
    $('loginPassword').type = visible?'text':'password';
    $('showPassword').textContent = visible?'Gizle':'Göster';
    $('showPassword').setAttribute('aria-label',visible?'Şifreyi gizle':'Şifreyi göster');
}
$('showPassword').onclick = ()=>revealPassword($('loginPassword').type==='password');
$('login').onreset = ()=>revealPassword(false);
function setRegistration(enabled) {
    revealPassword(false);
    $('passwordHint').hidden = !enabled;
    const email = $('login').elements.email;
    if (enabled) email.maxLength = 100;
    else email.removeAttribute('maxlength');
    $('registration').hidden = $('registration').disabled = !enabled;
    $('loginTitle').textContent = $('submitLogin').textContent = enabled?'Hesap oluştur':'Giriş yap';
    $('forgot').hidden = enabled;
    $('toggleRegister').textContent = enabled?'Girişe dön':'Hesap oluştur';
    const password = $('login').elements.password;
    password.autocomplete = enabled?'new-password':'current-password';
    password.minLength = enabled ? 12 : 1;
    if (enabled) password.maxLength=256;
    else password.removeAttribute('maxlength');
    $('error').textContent = '';
}
$('forgot').onclick = ()=>startFlow('Şifremi unuttum',null,()=>{
    const email = control('email',$('login').elements.email.value,{autocomplete:'username'});
    const code = control('text','',{autocomplete:'off',spellcheck:false,pattern:'[0-9a-fA-F]{32}',title:'32 karakterli kurtarma kodu'});
    const password = control('password','',{autocomplete:'new-password',minLength:12,maxLength:256});
    const confirm = control('password','',{autocomplete:'new-password'});
    const form = element('form');
    const save = element('button','Şifreyi yenile');
    save.className='primary';
    form.append(element('p','Ayarlar bölümünde oluşturduğun tek kullanımlık kodu gir. İşlem tüm açık oturumları kapatır.'),
        field('E-posta',email),field('Kurtarma kodu',code),field('Yeni şifre (12–256 karakter)',password),
        field('Yeni şifreyi tekrarla',confirm),save);
    form.onsubmit=event=>{
        event.preventDefault();
        runFlow('Şifre yenileniyor…',async()=>{
            if (password.value!==confirm.value) throw Error('Şifreler eşleşmiyor.');
            const response=await fetch('/api/auth/reset-password',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({email:email.value.trim(),code:code.value,password:password.value}),signal:session.controller.signal});
            if (!response.ok) throw Error((await response.json().catch(()=>null))?.message || 'Şifre yenilenemedi.');
            $('login').elements.email.value=email.value;
            $('loginPassword').value='';
            page(element('p','Şifren yenilendi. Giriş yaptıktan sonra Ayarlar bölümünde yeni bir kurtarma kodu oluştur.'),
                action('Girişe dön',closeFlow,true));
        });
    };
    page(form);
});
$('toggleRegister').onclick = ()=>setRegistration($('registration').disabled);
$('login').onsubmit = async event=>{
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('submitLogin');
    if (button.disabled) return;
    button.disabled = $('demo').disabled = $('forgot').disabled = $('toggleRegister').disabled = true;
    revealPassword(false);
    const registering = !$('registration').disabled;
    button.textContent = registering?'Hesap oluşturuluyor…':'Giriş yapılıyor…';
    $('error').textContent = '';
    try {
        const values = Object.fromEntries(new FormData(form));
        const headers = {'Content-Type':'application/json'};
        if (registering) {
            values.name = values.name.trim();
            values.surname = values.surname.trim();
            values.phone = values.phone.trim() || null;
            if (!values.name || !values.surname || values.email.length>100) {
                $('error').textContent = 'Ad, soyad ve e-posta alanlarını kontrol et.';
                return;
            }
            const signup = await fetch('/api/auth/register',{method:'POST',headers,body:JSON.stringify(values)});
            if (!signup.ok) {
                const error = await signup.json().catch(()=>null);
                $('error').textContent = error?.message || 'Hesap oluşturulamadı.';
                return;
            }
            setRegistration(false);
            button.textContent = 'Giriş yapılıyor…';
        }
        if (signingOut) await signingOut;
        if (securePanel) headers['X-FinBudget-Session']=$('remember').checked?'remember':'forget';
        const response = await fetch('/api/auth/login',{method:'POST',headers,
            body:JSON.stringify({email:values.email,password:values.password})});
        if (!response.ok) {
            $('error').textContent = registering?'Hesabın oluşturuldu. Giriş yapmayı tekrar dene.':
                response.status===429 ? 'Çok fazla deneme. Bir dakika sonra tekrar dene.' :
                response.status===401 ? 'E-posta veya şifre hatalı.' : 'Giriş yapılamadı. Tekrar dene.';
            return;
        }
        const data = await response.json();
        if (!data.token) throw new Error();
        markLogout(false);
        notifySessionChange();
        rememberedUser=data.remembered?data.id:null;
        token = data.token;
        form.reset();
        openPanel(data.email,data.id,registering);
    } catch {
        $('error').textContent = registering && $('registration').disabled ?
            'Hesabın oluşturuldu. Giriş yapmayı tekrar dene.' : 'Sunucuya bağlanılamadı. Tekrar dene.';
    } finally {
        button.disabled = $('demo').disabled = $('forgot').disabled = $('toggleRegister').disabled = false;
        button.textContent = $('loginTitle').textContent;
    }
};

let entryRequest;
function closeEntry() {
    entryRequest?.abort();
    $('editor').close();
    $('entry').reset();
    $('sourceName').onkeydown = $('newSource').onclick = $('saveSource').onclick = null;
    $('sourceForm').hidden = true;
    for (const id of ['source','method','category']) $(id).replaceChildren();
    $('entry').onsubmit = $('method').onchange = $('parts').oninput = null;
}
$('cancel').onclick = closeEntry;
$('editor').oncancel = event=>{
    event.preventDefault();
    if (!$('cancel').disabled) closeEntry();
};
function options(id, rows, placeholder) {
    fillChoices($(id),rows,placeholder);
}
async function openEntry(expense,data,row) {
    const pending = entryRequest = new AbortController();
    const title = expense ? 'Gider' : 'Gelir';
    $('entryTitle').textContent = title+(row?' düzenle':' ekle');
    $('entryHint').textContent = row?.installmentCount>1 ?
        'Toplam tutarı ve ilk taksit tarihini düzenliyorsun. Değişiklik tüm taksitlere uygulanır.' : '';
    $('date').value = row?.date || (month===current ? today : month);
    $('description').maxLength = expense ? 100 : 200;
    $('expenseFields').hidden = !expense;
    $('entryOptions').open = !!row;
    $('entryOptions').querySelector('summary').textContent = expense?'Taksit, kart veya hesap ve açıklama':'Hesap ve açıklama';
    $('parts').parentElement.hidden = !expense;
    $('parts').disabled = $('place').disabled = $('method').disabled = !expense;
    const defaultIncome = expense ? null : data.incomeCategories.find(c=>c.name==='Diğer');
    $('category').required = expense;
    options('category',expense ? data.expenseCategories : data.incomeCategories,
        expense ? 'Kategori seç' : 'İsteğe bağlı (Diğer)');
    options('method',data.paymentMethods);
    if (row) {
        $('amount').value = row.amount.toFixed(2).replace('.',',');
        $('description').value = row.description || '';
        $('category').value = expense ? row.categoryId : row.incomeCategoryId;
        if (expense) {
            $('method').value = row.paymentMethodId;
            $('place').value = row.place || '';
            $('parts').value = row.installmentCount;
        }
    }
    $('dateLabel').textContent = 'Tarih';
    $('sourceLabel').textContent = 'Hesap';
    $('fields').disabled = $('save').disabled = true;
    $('cancel').disabled = false;
    $('entryError').textContent = '';
    $('save').textContent = 'Yükleniyor…';
    $('editor').showModal();
    $('editor').scrollTop = 0;
    const sources = path=>api(path,'GET',null,pending.signal);
    try {
        const [accounts,cards] = await Promise.all([sources('accounts'),expense ? sources('cards') : []]);
        if (pending.signal.aborted) return;
        const byCard = ()=>expense && $('method').value==='3';
        function updateSource() {
            $('sourceForm').hidden = true;
            $('newSource').textContent = byCard()?'＋ Kart ekle':'＋ Hesap ekle';
            $('sourceLabel').textContent = byCard() ? 'Kart' : 'Hesap';
            options('source',byCard() ? cards : accounts,'Seçilmedi');
        }
        updateSource();
        $('newSource').onclick = ()=>{
            $('sourceForm').hidden = !$('sourceForm').hidden;
            if (!$('sourceForm').hidden) $('sourceName').focus();
        };
        $('saveSource').onclick = async()=>{
            const name = $('sourceName').value.trim();
            if (!name || $('save').disabled) return;
            $('entryError').textContent = '';
            $('fields').disabled = $('save').disabled = $('cancel').disabled = true;
            try {
                const item = await api(byCard()?'cards':'accounts','POST',{name},pending.signal);
                (byCard()?cards:accounts).push(item);
                updateSource();
                $('source').value = item.id;
                $('sourceName').value = '';
            } catch(error) {
                if (!pending.signal.aborted) $('entryError').textContent = error.message;
            } finally {
                if (!pending.signal.aborted) $('fields').disabled = $('save').disabled = $('cancel').disabled = false;
            }
        };
        $('sourceName').onkeydown = event=>{
            if (event.key==='Enter') { event.preventDefault(); $('saveSource').click(); }
        };
        const previous = row?.cardId || row?.accountId;
        if (previous) {
            if (![...$('source').options].some(o=>Number(o.value)===previous))
                $('source').add(new Option((row.cardName || row.accountName)+' (arşivde)','keep'));
            $('source').value = [...$('source').options].some(o=>o.value==='keep')?'keep':previous;
        }
        $('method').onchange = updateSource;
        $('parts').oninput = ()=>{
            const split = $('parts').valueAsNumber>1;
            $('dateLabel').textContent = split ? 'İlk taksit tarihi' : 'Tarih';
            $('method').disabled = split;
            if (split && !byCard()) {
                $('method').value = '3';
                updateSource();
            }
        };
        if (expense) $('parts').oninput();
        $('fields').disabled = $('save').disabled = false;
        $('amount').focus();
    } catch {
        if (!pending.signal.aborted) {
            $('entryError').textContent = 'Seçenekler alınamadı. Formu kapatıp tekrar aç.';
            $('save').textContent = 'Kaydet';
        }
        return;
    }
    $('save').textContent = 'Kaydet';
    const requestKey = row ? null : creationKey();
    $('entry').onsubmit = async event=>{
        event.preventDefault();
        if ($('save').disabled) return;
        if (!$('sourceForm').hidden && $('sourceName').value.trim()) {
            $('entryError').textContent = 'Önce yeni adı kaydet veya ad alanını temizle.';
            $('sourceName').focus();
            return;
        }
        const amount = Number($('amount').value.replace(',','.'));
        const date = $('date').value;
        const category = Number($('category').value) || defaultIncome?.id;
        if (!category) {
            $('entryError').textContent = 'Kategori bulunamadı. Bir kategori seç.';
            $('category').focus();
            return;
        }
        const source = Number($('source').value) || null;
        const description = $('description').value.trim();
        const parts = expense ? $('parts').valueAsNumber : 1;
        if (Math.round(amount*100)<parts) {
            $('entryOptions').open = true;
            $('entryError').textContent = 'Tutar her ödeme için en az 1 kuruş olmalı.';
            return;
        }
        const method = Number($('method').value);
        const body = expense ? {
            amount,date,description,categoryId:category,
            place:$('place').value.trim() || $('category').selectedOptions[0].text,
            paymentMethodId:method,installmentCount:parts>1 ? parts : null,
            accountId:method===3 ? null : source,cardId:method===3 ? source : null
        } : {amount,date,description,incomeCategoryId:category,accountId:source};
        if (row) {
            body.clearSource = !$('source').value;
            if (expense) body.installmentCount = parts;
        }
        $('entryError').textContent = '';
        $('fields').disabled = $('save').disabled = $('cancel').disabled = true;
        $('save').textContent = 'Kaydediliyor…';
        try {
            const path = (expense ? 'expenses' : 'incomes')+(row?'/'+row.id:'');
            await api(path,row?'PUT':'POST',body,pending.signal,requestKey);
            if (pending.signal.aborted) return;
            closeEntry();
            if (flow.open) closeFlow();
            const selected = row && row.date===date ? month : date.slice(0,7)+'-01';
            await load(selected,title+(row?' güncellendi.':' kaydedildi.'));
        } catch(error) {
            if (!pending.signal.aborted) $('entryError').textContent = error.message || 'Kayıt doğrulanamadı. Tekrar göndermeden önce paneli yenileyip kontrol et.';
        } finally {
            if (!pending.signal.aborted) {
                $('fields').disabled = $('save').disabled = $('cancel').disabled = false;
                $('save').textContent = 'Kaydet';
            }
        }
    };
}
