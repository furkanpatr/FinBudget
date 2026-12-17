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
function render(data) {
    const {income,payments,installments,categories} = data;
    const expense = (categories ?? []).reduce((sum,row)=>sum+Math.round(row.amount*100),0)/100;
    $('income').textContent = money(income);
    $('expense').textContent = money(expense);
    $('net').textContent = money(Math.round((income-expense)*100)/100);
    for (const id of ['payments','installments']) $(id).replaceChildren();
    $('due').textContent = money((payments || []).reduce((sum,p)=>sum+Math.round(p.amount*100),0)/100);
    showRecent(data,request.signal);
    bindViews(data,request.signal);
    $('incomeCard').onclick = ()=>showTransactions(false,data);
    $('expenseCard').onclick = ()=>showTransactions(true,data);
    if (!installments?.length) $('installments').append(element('p','Bu ay taksit yok.'));
    installments?.forEach(p=>line('installments',p.place || 'Alışveriş',p.amount,
        [p.card,p.number+'/'+p.count,p.remaining ? p.remaining+' taksit kaldı':'Son taksit'].filter(Boolean).join(' · ')));
}
function dashboard(date,signal) {
    return api('dashboard?month='+date+'&includeTrend=false','GET',null,signal);
}
async function load(selected, confirmation='') {
    today = istanbulDate.format(new Date());
    current = today.slice(0,7) + '-01';
    selected ??= current;
    if (selected<'0002-01-01' || selected>'9998-12-01') return;
    if (selected>current) {
        if (confirmation) confirmation += ' Gelecek tarihli işlem için güncel ay gösteriliyor.';
        selected = current;
    }
    month = selected;
    $('bell').disabled = true;
    $('inbox').hidePopover();
    viewRequest?.abort();
    $('sections').inert = true;
    $('saved').textContent = confirmation;
    $('month').textContent = dateLabel(month,{month:'long',year:'numeric'});
    $('next').disabled = month>=current;
    $('prev').disabled = month==='0002-01-01';
    $('content').inert = $('actions').inert = true;
    $('notice').textContent = $('content').hidden ? 'Yükleniyor…' : '';
    request?.abort();
    const pending = request = new AbortController();
    try {
        const data = await dashboard(selected,pending.signal);
        if (pending.signal.aborted) return;
        render(data);
        $('importFile').onclick = ()=>startFlow('Fiş veya ekstre yükle',data,token?importScreen:demoImport);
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
        if (!pending.signal.aborted) { $('sections').inert = false; $('content').inert = false; $('actions').inert = $('content').hidden; }
    }
}
function returnToCurrentMonth() {
    return load();
}
function openPanel(identity,userId) {
    notifications.start(userId);
    $('demoNote').hidden = $('importHint').hidden = !!token;
    $('sections').hidden = $('menuToggle').hidden = false;
    resetViews();
    $('welcome').hidden = true;
    $('identity').textContent = identity;
    $('logout').hidden = $('panel').hidden = false;
    returnToCurrentMonth();
}
function logout(message='') {
    request?.abort();
    notifications.stop();
    closeFlow();
    $('importFile').onclick = null;
    closeEntry();
    $('incomeCard').onclick = $('expenseCard').onclick = $('addIncome').onclick = $('addExpense').onclick = null;
    $('sections').hidden = $('menuToggle').hidden = true;
    $('menuToggle').setAttribute('aria-expanded','false');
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
$('logout').onclick = ()=>logout();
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
    $('toggleRegister').textContent = enabled?'Girişe dön':'Hesap oluştur';
    const password = $('login').elements.password;
    password.autocomplete = enabled?'new-password':'current-password';
    password.minLength = enabled ? 6 : 1;
    $('error').textContent = '';
}
$('toggleRegister').onclick = ()=>setRegistration($('registration').disabled);
$('login').onsubmit = async event=>{
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('submitLogin');
    if (button.disabled) return;
    button.disabled = $('demo').disabled = $('toggleRegister').disabled = true;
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
        const response = await fetch('/api/auth/login',{method:'POST',headers,
            body:JSON.stringify({email:values.email,password:values.password})});
        if (!response.ok) {
            $('error').textContent = registering?'Hesabın oluşturuldu. Giriş yapmayı tekrar dene.':
                response.status===401 ? 'E-posta veya şifre hatalı.' : 'Giriş yapılamadı. Tekrar dene.';
            return;
        }
        const data = await response.json();
        if (!data.token) throw new Error();
        token = data.token;
        form.reset();
        openPanel(data.email,data.id);
    } catch {
        $('error').textContent = registering && $('registration').disabled ?
            'Hesabın oluşturuldu. Giriş yapmayı tekrar dene.' : 'Sunucuya bağlanılamadı. Tekrar dene.';
    } finally {
        button.disabled = $('demo').disabled = $('toggleRegister').disabled = false;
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
    $(id).replaceChildren(...rows.map(row=>new Option(row.name,row.id)));
    if (placeholder) $(id).prepend(new Option(placeholder,'',true,true));
    $(id).selectedIndex = 0;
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
    $('parts').disabled = $('place').disabled = $('method').disabled = !expense;
    options('category',expense ? data.expenseCategories : data.incomeCategories,'Kategori seç');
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
        const category = Number($('category').value);
        const source = Number($('source').value) || null;
        const description = $('description').value.trim();
        const parts = expense ? $('parts').valueAsNumber : 1;
        if (Math.round(amount*100)<parts) {
            $('entryError').textContent = 'Tutar her ödeme için en az 1 kuruş olmalı.';
            return;
        }
        const method = Number($('method').value);
        const body = expense ? {
            amount,date,description,categoryId:category,place:$('place').value.trim(),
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
            await api(path,row?'PUT':'POST',body,pending.signal);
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

$('menuToggle').onclick = event=>{
    const button = event.currentTarget;
    button.setAttribute('aria-expanded',button.getAttribute('aria-expanded')!=='true');
};
