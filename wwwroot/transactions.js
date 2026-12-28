'use strict';

const wideLedger = matchMedia('(min-width: 961px)');
let filterLedger;
const kinds = [...$('kinds').children];
const types = [undefined,false,true];
kinds.forEach((button,index)=>button.onclick = ()=>filterLedger?.(types[index],false,true));
function resetLedger() {
    filterLedger = null;
    $('ledgerSort').onchange = null;
    $('ledgerSort').value = 'newest';
    $('clearFilter').onclick = $('search').oninput = null;
    $('filterBar').hidden = true;
    for (const id of ['count','incomeCount','expenseCount','inspector','filterLabel']) $(id).replaceChildren();
}
function deletionText(row) {
    return (row.installmentCount>1 ? money(row.amount)+' tutarındaki alışveriş ve tüm taksitleri silinecek.'
        : money(row.monthlyAmount)+' tutarındaki işlem silinecek.')+' Bu işlem geri alınamaz.';
}
function showTransactions(expense,data,selectedRow) {
    if (wideLedger.matches && filterLedger && !selectedRow) {
        filterLedger(expense);
        return;
    }
    const kind = expense?'expense':'income';
    if (selectedRow) flow.classList.add('drawer');
    const title = selectedRow?'İşlem detayı':expense?'Giderler':'Gelirler';
    startFlow(title+' · '+$('month').textContent,data,()=>runFlow('İşlemler yükleniyor…',async()=>{
        const rows = selectedRow ? [selectedRow] : await api('dashboard/transactions?month='+month+'&kind='+kind);
        const list = block();
        list.className = 'transactions';
        const cents = rows.reduce((sum,row)=>sum+Math.round(row.monthlyAmount*100),0);
        const summary = element('div');
        summary.className = 'ledgerSummary';
        summary.append(element('span',rows.length+' işlem'),element('b',money(cents/100)));
        if (!rows.length) list.append(element('p','Bu ay henüz işlem yok.'));
        for (const row of rows) {
            const category = row.category || (expense ? lookup(data.expenseCategories,row.categoryId)
                : lookup(data.incomeCategories,row.incomeCategoryId));
            const name = row.place || category;
            const split = row.installmentCount>1;
            const heading = element('summary');
            const caption = block(element('b',name),element('p',[displayDate(row.displayDate),
                row.place && category,split && row.installmentNumber+'/'+row.installmentCount+' taksit'].filter(Boolean).join(' · ')));
            heading.append(caption,element('b',money(row.monthlyAmount)));
            const details = element('details');
            details.name = 'transactions';
            details.open = !!selectedRow;
            details.append(heading);
            const info = [row.paymentMethodId && lookup(data.paymentMethods,row.paymentMethodId),
                row.accountName || row.cardName].filter(Boolean);
            if (info.length) details.append(element('p',info.join(' · ')));
            if (row.description) details.append(element('p',row.description));
            if (split) details.append(element('p','Alışveriş toplamı '+money(row.amount)+(row.date?' · İlk taksit '+displayDate(row.date):'')));
            if (row.futurePaymentId) details.append(element('p','Planlı ödemeye bağlı olduğu için bu gider değiştirilemez veya silinemez.'));
            else {
                const remove = action('Sil',()=>confirmDelete());
                remove.className = 'danger';
                const controls = actions(action('Düzenle',()=>openEntry(expense,data,row)),remove);
                details.append(controls);
                function confirmDelete() {
                    const confirm = action('Silmeyi onayla',()=>runFlow('Siliniyor…',async()=>{
                        await api(kind+'s/'+row.id,'DELETE');
                        completed('İşlem silindi.');
                    }));
                    confirm.className = 'danger';
                    const back = action('Vazgeç',()=>{warning.replaceWith(controls);remove.focus();});
                    const warning = block(element('p',deletionText(row)),actions(back,confirm));
                    warning.className = 'deleteWarning';
                    controls.replaceWith(warning);
                    back.focus();
                    details.ontoggle = ()=>{
                        if (!details.open) warning.replaceWith(controls);
                    };
                }
            }
            list.append(details);
        }
        if (selectedRow) page(list);
        else page(summary,list);
    }));
}

function inspectEntry(entry,data) {
    const target = $('inspector');
    target.replaceChildren(element('h2','İşlem detayı'));
    if (!entry) {
        target.append(element('p','Gösterilecek işlem yok.'));
        return;
    }
    const {row,expense,name,category} = entry;
    const card = block();
    const badge = element('span',expense?'Gider':'Gelir');
    badge.className = expense?'debit':'credit';
    const title = block(element('h3',name),badge);
    title.className = 'detailTitle';
    card.append(title,element('b',(expense?'−':'+')+money(row.monthlyAmount)));
    if (row.description && row.description!==name) card.append(element('p',row.description));
    const facts = element('dl');
    function fact(label,value) {
        if (value) facts.append(element('dt',label),element('dd',value));
    }
    fact('Kategori',category);
    fact('Tarih',displayDate(row.displayDate));
    fact(row.cardName?'Kart':'Hesap',row.cardName || row.accountName);
    if (row.paymentMethodId) fact('Yöntem',lookup(data.paymentMethods,row.paymentMethodId));
    if (row.installmentCount>1) {
        fact('Taksit',row.installmentNumber+' / '+row.installmentCount);
        fact('Toplam',money(row.amount));
        if (row.date) fact('İlk taksit',displayDate(row.date));
    }
    card.append(facts);
    if (row.futurePaymentId) card.append(element('p','Planlı ödemeye bağlı bu gider değiştirilemez veya silinemez.'));
    else {
        const remove = action('Sil',()=>startFlow('İşlemi sil',data,()=>{
            const confirm = action('Silmeyi onayla',()=>runFlow('Siliniyor…',async()=>{
                await api((expense?'expenses/':'incomes/')+row.id,'DELETE');
                completed('İşlem silindi.');
            }));
            confirm.className = 'danger';
            page(element('b',name),element('p',deletionText(row)),actions(action('Vazgeç',closeFlow),confirm));
        }));
        remove.className = 'danger';
        card.append(actions(remove,action('Düzenle',()=>openEntry(expense,data,row),true)));
    }
    target.append(card);
}

function ledgerText(value) {
    return value.toLocaleLowerCase('tr').replaceAll('ı','i').normalize('NFD').replace(/\p{M}/gu,'');
}

async function showRecent(data,signal) {
    resetLedger();
    const list = $('recent'), search = $('search'), sort = $('ledgerSort');
    search.value = '';
    search.oninput = null;
    list.textContent = 'Yükleniyor…';
    const selected = month;
    try {
        const groups = await Promise.all(['expense','income'].map(async kind=>{
            const expense = kind==='expense';
            const rows = await api('dashboard/transactions?month='+selected+'&kind='+kind,'GET',null,signal);
            return rows.map(row=>{
                const category = row.category || (expense ? lookup(data.expenseCategories,row.categoryId)
                    : lookup(data.incomeCategories,row.incomeCategoryId));
                const name = row.place || row.description || category;
                const keywords = [name,category,row.description,row.cardName,row.accountName,expense?'Gider':'Gelir'];
                return {row,expense,name,category,cents:Math.round(row.monthlyAmount*100),text:ledgerText(keywords.join(' '))};
            });
        }));
        if (signal.aborted) return;
        const entries = groups.flat().sort((a,b)=>b.row.displayDate.localeCompare(a.row.displayDate));
        if(localMode) $('ledger').classList.toggle('emptyLedger',entries.length===0);
        $('expenseCount').textContent = groups[0].length+' işlem';
        $('incomeCount').textContent = groups[1].length+' işlem';
        function updateTargets() {
            for (const node of document.querySelectorAll('#incomeCard,#expenseCard,#recent .incoming,#recent .outgoing')) {
                node.setAttribute('aria-haspopup',wideLedger.matches?'false':'dialog');
                node.setAttribute('aria-controls',wideLedger.matches?(list.contains(node)?'inspector':'ledger'):'flow');
            }
        }
        wideLedger.addEventListener('change',updateTargets,{signal});
        let selection;
        const select = (button,entry)=>{
            list.querySelector('[aria-current]')?.removeAttribute('aria-current');
            button?.setAttribute('aria-current','true');
            inspectEntry(entry,data);
        };
        const renderRows = ()=>{
            list.replaceChildren();
            list.scrollTop = 0;
            const query = ledgerText(search.value).split(/\s+/).filter(Boolean);
            const matches = entries.filter(item=>(!selection || item.expense===selection.expense) &&
                query.every(word=>item.text.includes(word)));
            if (sort.value==='oldest') matches.sort((a,b)=>a.row.displayDate.localeCompare(b.row.displayDate));
            if (sort.value==='highest') matches.sort((a,b)=>b.cents-a.cents);
            if (sort.value==='lowest') matches.sort((a,b)=>a.cents-b.cents);
            $('count').textContent = matches.length;
            kinds.forEach((button,index)=>button.setAttribute('aria-pressed',String(selection?.expense===types[index])));
            const filtered = !!selection || query.length>0;
            $('filterBar').hidden = !filtered;
            const totals = [];
            if (filtered && matches.length) {
                let income=0, expense=0;
                for (const item of matches) {
                    if (item.expense) expense+=item.cents;
                    else income+=item.cents;
                }
                if (income) totals.push('Gelir '+money(income/100));
                if (expense) totals.push('Gider '+money(expense/100));
            }
            $('filterLabel').textContent = totals.join(' · ');
            if (!matches.length) list.append(element('p',filtered?'Eşleşen işlem yok.':'Bu ay henüz işlem yok.'));
            let offset = 0;
            function more() {
                for (const entry of matches.slice(offset,offset+6)) {
                    const {row,expense,name,category} = entry;
                    const button = action('',()=>{
                        if (wideLedger.matches) select(button,entry);
                        else showTransactions(expense,data,row);
                    });
                    const date = dateLabel(row.displayDate,{day:'numeric',month:'short'});
                    const caption = element('span',name);
                    const part = row.installmentCount>1 && row.installmentNumber+'/'+row.installmentCount+' taksit';
                    caption.append(element('small',[date,category,part].filter(Boolean).join(' · ')));
                    button.className = expense?'outgoing':'incoming';
                    const type = element('span',category);
                    if (part) type.append(element('small',part));
                    button.append(caption,type,element('time',date),element('b',(expense?'−':'+')+money(row.monthlyAmount)));
                    list.append(button);
                }
                updateTargets();
                offset += 6;
                if (matches.length>offset) list.append(action('Daha fazla göster',event=>{event.currentTarget.remove();more();}));
            }
            more();
            select(list.querySelector('button'),matches[0]);
        };
        filterLedger = (expense,navigate=true,keepSearch=false)=>{
            selection = expense===undefined ? null : {expense};
            if (!keepSearch) search.value = '';
            renderRows();
            if (navigate) {
                $('ledger').focus({preventScroll:true});
                $('ledger').scrollIntoView({block:'nearest'});
            }
        };
        $('clearFilter').onclick = ()=>filterLedger();
        search.oninput = renderRows;
        sort.onchange = renderRows;
        renderRows();
    } catch {
        if (!signal.aborted) list.textContent = 'İşlemler alınamadı. Ayı yenileyerek tekrar dene.';
    }
}
