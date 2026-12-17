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
function closeFlow() {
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
function completed(message,date) {
    closeFlow();
    load(date ? date.slice(0,7)+'-01' : month,message);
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
async function api(path,method='GET',body,signal=session.controller.signal) {
    signal.throwIfAborted();
    if (demoSession) return demoSession(path,method,body);
    if (!token) throw Error('Lütfen tekrar giriş yap.');
    const headers = {Authorization:'Bearer '+token};
    if (body && !(body instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    let response;
    try {
        response = await fetch('/api/'+path,{method,body,headers,signal,cache:'no-store'});
    } catch {
        throw Error('Bağlantı kesildi. Tekrar göndermeden önce kayıtları kontrol et.');
    }
    const data = await response.json().catch(()=>null);
    signal.throwIfAborted();
    if (response.status===401) {
        logout('Oturumun sona erdi. Tekrar giriş yap.');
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
