'use strict';
const flow = $('flow'), workspace = $('workspace');
let session;
function block(...children) {
    const div = element('div');
    div.append(...children);
    return div;
}
function actions(...buttons) {
    const row = block(...buttons);
    row.className = 'tools';
    return row;
}
function action(text,handler,primary=false) {
    const button = element('button',text);
    button.type = 'button';
    button.onclick = handler;
    if (primary) button.className = 'primary';
    return button;
}
function field(label,input) {
    const node = element('label',label);
    node.append(input);
    return node;
}
function control(type,value='',attrs={}) {
    return Object.assign(element('input'),{type,value,required:true},attrs);
}
function amountField(value) {
    return control('text',value?.toString().replace('.',',') || '',{
        inputMode:'decimal',pattern:'[0-9]{1,8}([.,][0-9]{1,2})?',title:'Örnek tutar 1250,50'
    });
}
function amountOf(input) {
    const value = Number(input.value.replace(',','.'));
    if (!value) throw Error('Tutar en az bir kuruş olmalı.');
    return value;
}
function dateField(value,min='0002-01-01') {
    return control('date',value,{min,max:'9998-12-31'});
}
function fillChoices(select,rows,placeholder) {
    select.replaceChildren(...rows.map(r=>new Option(r.name,r.id)));
    if (placeholder) select.prepend(new Option(placeholder,''));
    select.selectedIndex = 0;
}
function choice(rows,value,placeholder) {
    const select = element('select');
    select.required = true;
    fillChoices(select,rows,placeholder);
    if (value!=null) select.value = value;
    return select;
}
function valid(container) {
    for (const input of container.querySelectorAll('input,select')) {
        if (!input.reportValidity()) return false;
    }
    return true;
}
const displayDate = date=>dateLabel(date,{day:'numeric',month:'short',year:'numeric'});
const lookup = (rows,id)=>rows.find(r=>r.id===id)?.name || 'Belirtilmedi';
function startFlow(title,data,screen) {
    session = {controller:new AbortController(),data,busy:false};
    $('flowTitle').textContent = title;
    flow.showModal();
    screen();
}
let drag;
function clearDrag() {
    drag=null;
    flow.style.removeProperty('translate');
}
const dragBar=flow.querySelector('.flowTop');
dragBar.addEventListener('pointerdown',event=>{
    if (!flow.classList.contains('drawer') || !event.isPrimary || event.button!==0 ||
        event.target.closest('button') || session?.busy || !matchMedia('(max-width:960px)').matches) return;
    drag={id:event.pointerId,y:event.clientY};
    dragBar.setPointerCapture(event.pointerId);
});
dragBar.addEventListener('pointermove',event=>{
    if (drag?.id===event.pointerId)
        flow.style.translate='0 '+Math.max(0,event.clientY-drag.y)+'px';
});
dragBar.addEventListener('pointerup',event=>{
    if (drag?.id!==event.pointerId) return;
    const dismiss=event.clientY-drag.y>=Math.min(90,flow.offsetHeight*.25);
    clearDrag();
    if (dismiss && !session?.busy) closeFlow();
});
dragBar.addEventListener('lostpointercapture',clearDrag);
dragBar.addEventListener('pointercancel',clearDrag);
document.addEventListener('pointerdown',()=>document.documentElement.classList.add('pointerMode'),true);
document.addEventListener('keydown',()=>document.documentElement.classList.remove('pointerMode'),true);

function closeFlow() {
    clearDrag();
    session?.controller.abort();
    session = null;
    flow.close();
    flow.classList.remove('drawer');
    workspace.replaceChildren();
    workspace.inert = $('flowClose').disabled = false;
    $('flowInfo').textContent = $('flowError').textContent = '';
}
$('flowClose').onclick = closeFlow;
flow.oncancel = event=>{
    event.preventDefault();
    if (!session.busy) closeFlow();
};
function page(...nodes) {
    workspace.replaceChildren(...nodes);
    $('flowError').textContent = '';
    flow.scrollTop = 0;
}
function completed(message,date,refreshSubscriptions=false) {
    closeFlow();
    load(date ? date.slice(0,7)+'-01' : month,message,refreshSubscriptions);
}
async function runFlow(message,task) {
    const active = session;
    if (!active || active.busy) return;
    active.busy = workspace.inert = $('flowClose').disabled = true;
    $('flowInfo').textContent = message;
    $('flowError').textContent = '';
    try {
        await task();
    } catch(error) {
        if (active===session) $('flowError').textContent = error.message;
    } finally {
        if (active===session) {
            active.busy = workspace.inert = $('flowClose').disabled = false;
            $('flowInfo').textContent = '';
        }
    }
}
// Keep the key on the form, including after a lost response. Reopening creates a new intent.
function creationKey() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    return Array.from(bytes,(n,i)=>([4,6,8,10].includes(i)?'-':'')+n.toString(16).padStart(2,'0')).join('');
}
const usagePreference='finbudget.usageDisabled';
let usageBlockedInMemory=false;
const privacyRequested=()=>navigator.globalPrivacyControl===true || navigator.doNotTrack==='1';
function usageAllowed() {
    try { return !usageBlockedInMemory && !privacyRequested() && localStorage.getItem(usagePreference)!=='1'; }
    catch { return false; }
}
function setUsagePreference(enabled) {
    usageBlockedInMemory=true;
    try {
        if (enabled) localStorage.removeItem(usagePreference);
        else localStorage.setItem(usagePreference,'1');
        if ((localStorage.getItem(usagePreference)==='1')===enabled) return false;
        usageBlockedInMemory=false;
        return true;
    } catch { return false; }
}
function countSection(section) {
    if (!token || demoSession || !usageAllowed()) return;
    fetch('/api/usage/view',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
        mode:'same-origin',redirect:'error',cache:'no-store',headers:{'X-FinBudget-View':section}})
        .catch(()=>{});
}
async function api(path,method='GET',body,signal=session.controller.signal,requestKey) {
    signal.throwIfAborted();
    if (demoSession) return demoSession(path,method,body);
    if (!token) throw Error('Lütfen tekrar giriş yap.');
    const headers = {Authorization:'Bearer '+token};
    if (method!=='GET' && !usageAllowed()) headers['X-FinBudget-Usage']='off';
    if (requestKey) headers['Idempotency-Key'] = requestKey;
    if (body && !(body instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    let response;
    try {
        response = await authenticatedFetch('/api/'+path,{method,body,headers,signal,cache:'no-store'});
    } catch {
        throw Error('Bağlantı kesildi. Tekrar göndermeden önce kayıtları kontrol et.');
    }
    const data = await response.json().catch(()=>null);
    signal.throwIfAborted();
    if (response.status===401) {
        if (headers.Authorization==='Bearer '+token) logout('Oturumun sona erdi. Tekrar giriş yap.');
        throw Error();
    }
    if (!response.ok) {
        const fallback = {413:'Dosya çok büyük.',503:'Belge okuyucu kullanılamıyor. PDF için Poppler, fiş için Tesseract kurulumunu kontrol et.'};
        throw Error(data?.message || fallback[response.status] || 'İşlem tamamlanamadı. Bilgileri ve kayıtları kontrol et.');
    }
    return data;
}
async function loadSources() {
    const [accounts,cards] = await Promise.all([api('accounts'),api('cards')]);
    return {accounts,cards};
}
function sourcePicker(sources,method) {
    const input = choice([],null,'Seçilmedi');
    input.required = false;
    const label = field('',input);
    function update(id) {
        const card = Number(id)===3;
        label.replaceChildren(card?'Kart (isteğe bağlı)':'Hesap (isteğe bağlı)',input);
        fillChoices(input,card?sources.cards:sources.accounts,'Seçilmedi');
    }
    update(method);
    return {input,label,update,values:id=>Number(id)===3 ? {cardId:Number(input.value)||null} : {accountId:Number(input.value)||null}};
}
