'use strict';
const priorities = [{id:'low',name:'Düşük'},{id:'medium',name:'Orta'},{id:'high',name:'Yüksek'}];
const intervals = [{id:'weekly',name:'Haftalık'},{id:'monthly',name:'Aylık'},{id:'yearly',name:'Yıllık'}];
function paymentTitle(p) {
    return (p.name || lookup(session.data.expenseCategories,p.categoryId))+' · '+money(p.amount)+' · #'+p.id;
}
function paymentScreen(tab='Bekleyen',offset=0) {
    runFlow('Ödemeler yükleniyor…',async()=>{
        const size = 50;
        const query = 'limit='+(size+1)+'&offset='+offset;
        const status = tab==='Bekleyen'?'pending':'paid';
        const recurringTab = tab==='Düzenli' || tab==='Abonelikler';
        const rows = await api(recurringTab?'recurring-payments':tab==='Geçmiş'
            ? 'future-payments/history?'+query : 'future-payments?status='+status+'&'+query);
        const more = !recurringTab && rows.length>size;
        const items = recurringTab ? rows : rows.slice(0,size);
        function show(key) {
            session.back = ()=>show(key);
            const tabs = actions(...(token?['Bekleyen','Ödenen','Abonelikler','Düzenli','Geçmiş']:['Abonelikler']).map(name=>{
                const button = action(name,()=>paymentScreen(name));
                button.setAttribute('aria-pressed',String(key===name));
                return button;
            }));
            const list = block();
            page(tabs,list);
            if (key==='Geçmiş') {
                for (const h of items) {
                    const p = h.amount==null ? null : {...h,id:h.futurePaymentId};
                    const when = new Date(h.createdAt).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'});
                    const detail = h.action==='paid' ? 'Ödendi · Vade '+displayDate(h.oldPlannedDate)
                        : (h.action==='reversed'?'Erteleme geri alındı':'Ertelendi')+' · '+displayDate(h.oldPlannedDate)+' → '+displayDate(h.newPlannedDate);
                    list.append(paymentItem(p ? paymentTitle(p) : 'Planlı ödeme',detail+' · Kayıt '+when));
                }
            } else if (key==='Düzenli' || key==='Abonelikler') {
                const add = action('Abonelik ekle',()=>planEditor(true,undefined,true),true);
                workspace.insertBefore(key==='Düzenli' ? actions(action('Düzenli plan ekle',()=>planEditor(true),true),
                    action('Vadesi gelenleri işle',()=>verifyAction('Vadesi gelen planlar',
                        'Her aktif ve vadesi gelmiş plan için bir dönemlik bekleyen ödeme oluşturulur. Gider, ödendiğinde kaydedilir.',
                        'İşle',async()=>{
                            const result = await api('recurring-payments/process-due','POST');
                            completed(result.createdCount+' bekleyen ödeme oluşturuldu.');
                        }))) : actions(add),list);
                if (key==='Abonelikler') {
                    const {active,monthly,annual,renewals}=subscriptionSummary(items,session.data.today);
                    if (active.length) {
                        const summary=block(element('strong',money(monthly/100)+' / ay · '+money(annual/100)+' / yıl'),
                            element('p','Yıllık karşılık, aktif aboneliklerin bugünkü fiyatlarıyla 12 aylık toplamıdır.'),
                            element('b','Önümüzdeki 30 gün'));
                        summary.className='subscriptionCosts';
                        if (!renewals.length) summary.append(element('p','Yaklaşan yenileme yok.'));
                        for (const item of renewals) {
                            summary.append(element('p',displayDate(item.nextDueDate)+' · '+item.name+' · '+money(item.amount)));
                        }
                        workspace.insertBefore(summary,list);
                    }
                }
                for (const p of items.filter(p=>!!p.automatic===(key==='Abonelikler')).sort((a,b)=>a.nextDueDate.localeCompare(b.nextDueDate))) {
                    const yearly=p.frequency==='yearly';
                    const equivalent=yearly?money(Math.round(p.amount*100/12)/100)+' / ay':money(Math.round(p.amount*100)*12/100)+' / yıl';
                    const toggle = p.isActive?'Duraklat':'Etkinleştir';
                    const card=paymentItem(paymentTitle(p),
                        [p.automatic?(yearly?'Yıllık':'Aylık')+' abonelik':lookup(intervals,p.frequency),displayDate(p.nextDueDate),p.isActive?'Aktif':'Duraklatıldı',
                         lookup(session.data.paymentMethods,p.paymentMethodId),
                         p.automatic && p.isActive && equivalent].filter(Boolean).join(' · '),
                        action('Düzenle',()=>planEditor(true,p)),
                        action(toggle,()=>verifyAction(paymentTitle(p),'Mevcut ödemeler değişmez.',toggle,async()=>{
                            await api('recurring-payments/'+p.id+'/status','PATCH',{isActive:!p.isActive});
                            completed('Düzenli plan güncellendi.',null,p.automatic && !p.isActive);
                        })),removePlan(p,true));
                    if(p.priceHistory?.length) {
                        const history=element('details');
                        history.append(element('summary','Fiyat geçmişi'));
                        for(const h of p.priceHistory) history.append(element('p',displayDate(h.date)+' öncesi · '+
                            lookup(intervals,h.frequency)+' · '+money(h.amount)));
                        card.append(history);
                    }
                    list.append(card);
                }
            } else {
                const pending = key==='Bekleyen';
                if (pending) workspace.insertBefore(actions(action('Ödeme planla',()=>planEditor(false),true)),list);
                for (const p of items.filter(p=>p.status===status)) {
                    const controls = [];
                    const details = ['Vade '+displayDate(p.plannedDate),lookup(session.data.paymentMethods,p.paymentMethodId),
                        'Öncelik '+lookup(priorities,p.importanceLevel)];
                    if (pending) {
                        if (p.plannedDate<session.data.today) details.unshift('Gecikti');
                        controls.push(action('Ödendi',()=>payPlan(p),true),action('Ertele',()=>postponePlan(p)));
                        if (!p.hasHistory) controls.push(action('Düzenle',()=>planEditor(false,p)),removePlan(p,false));
                    } else if (p.expenseId) details.push('Gider #'+p.expenseId);
                    list.append(paymentItem(paymentTitle(p),details.join(' · '),...controls));
                }
            }
            if (!list.childElementCount) list.append(element('p','Bu listede kayıt yok.'));
            const buttons = [];
            if (offset) buttons.push(action('Önceki sayfa',()=>paymentScreen(key,offset-size)));
            if (more) buttons.push(action('Sonraki sayfa',()=>paymentScreen(key,offset+size)));
            if (buttons.length) list.append(actions(...buttons));
        }
        show(tab);
    });
}
function paymentItem(title,details,...buttons) {
    const item = element('article');
    item.append(element('b',title),element('p',details));
    if (buttons.length) item.append(actions(...buttons));
    return item;
}
function paymentForm(title,fields,submit,handler) {
    const body = block(...fields);
    body.className = 'formGrid';
    const footer=actions(action('Geri',session.back),action(submit,()=>{
        if (valid(body)) runFlow('İşlem sürüyor…',handler);
    },true));
    footer.classList.add('paymentActions');
    page(element('h3',title),body,footer);
}
function verifyAction(title,message,submit,handler) {
    paymentForm(title,[element('p',message)],submit,handler);
}
function removePlan(p,recurring) {
    return action('Sil',()=>verifyAction(paymentTitle(p),'Bu plan kalıcı olarak silinecek.','Silmeyi onayla',async()=>{
        await api((recurring?'recurring-payments/':'future-payments/')+p.id,'DELETE');
        completed('Plan silindi.');
    }));
}
function planEditor(recurring,p,subscription=p?.automatic || false) {
    const requestKey = p ? null : creationKey();
    const {expenseCategories,paymentMethods,today} = session.data;
    const category = choice(expenseCategories,p?.categoryId,'Kategori seç');
    const method = choice(paymentMethods,p?.paymentMethodId,'Yöntem seç');
    const amount = amountField(p?.amount);
    const date = dateField(p?.nextDueDate || p?.plannedDate || (subscription || month===current ? today : month));
    if (subscription) date.min = today;
    const priority = choice(priorities,p?.importanceLevel || 'medium');
    const fields = [field('Kategori',category),field('Toplam tutar (₺)',amount),field('Ödeme yöntemi',method),field('Öncelik',priority)];
    const name = control('text',p?.name,{maxLength:100,pattern:'.*\\S.*'});
    const frequency = choice(subscription?intervals.filter(i=>i.id!=='weekly'):intervals,p?.frequency || 'monthly');
    const description = control('text',p?.description || '',{required:false,maxLength:250});
    if (recurring) {
        if (subscription) {
            const extra = element('details');
            extra.className = 'subscriptionOptions';
            extra.open = !!p && (priority.value!=='medium' || !!description.value);
            extra.append(element('summary','Öncelik ve açıklama'),fields.pop(),field('Açıklama',description));
            fields.unshift(field('Abonelik adı',name));
            if(localMode) fields.push(field('Ödeme sıklığı',frequency));
            fields.push(field('Sonraki vade',date),extra);
        }
        else fields.unshift(field('Plan adı',name),field('Sıklık',frequency));
        if (!subscription) fields.push(field('Sonraki vade',date),field('Açıklama (isteğe bağlı)',description));
    } else if (!p) fields.push(field('Vade',date));
    paymentForm(p ? paymentTitle(p) : subscription?(localMode?'Yeni abonelik':'Aylık abonelik'):recurring?'Yeni düzenli plan':'Yeni ödeme',fields,'Kaydet',async()=>{
        const data = {categoryId:Number(category.value),amount:amountOf(amount),paymentMethodId:Number(method.value),
            importanceLevel:priority.value};
        if (recurring) Object.assign(data,{nextDueDate:date.value,name:name.value.trim(),
            automatic:subscription,frequency:frequency.value,description:description.value.trim()});
        else if (!p) data.plannedDate = date.value;
        await api((recurring?'recurring-payments':'future-payments')+(p?'/'+p.id:''),p?'PUT':'POST',data,undefined,requestKey);
        completed(subscription?'Abonelik kaydedildi.':'Ödeme planı kaydedildi.',null,subscription && date.value===today);
    });
}
function postponePlan(p) {
    const next = shift(p.plannedDate<today?today:p.plannedDate,0,1);
    const date = dateField(next,next);
    paymentForm(paymentTitle(p),[field('Yeni vade',date)],'Ertelemeyi onayla',async()=>{
        await api('future-payments/'+p.id+'/postpone','PATCH',{newPlannedDate:date.value});
        completed('Ödeme '+displayDate(date.value)+' tarihine ertelendi.');
    });
}
function payPlan(p) {
    const {amount,categoryId,paymentMethodId,plannedDate} = p;
    const expectedPlan = {amount,categoryId,paymentMethodId,plannedDate};
    runFlow('Giderler kontrol ediliyor…',async()=>{
        const [expenses,sources] = await Promise.all([api('expenses?amount='+encodeURIComponent(p.amount)),loadSources()]);
        const date = dateField(session.data.today);
        date.max=session.data.today;
        const method = p.paymentMethodId;
        const source = sourcePicker(sources,method);
        const parts = control('number',1,{min:1,max:120});
        const duplicate = choice([]);
        const resolve = field('Aynı tarih ve tutarda gider var',duplicate);
        const newFields = block(source.label);
        if (method===3) newFields.append(field('Taksit sayısı',parts));
        function refreshMatches() {
            const matches = expenses.filter(e=>!e.futurePaymentId && e.date===date.value && e.amount===p.amount);
            const eligible = matches.filter(e=>e.categoryId===p.categoryId && e.paymentMethodId===method);
            const choices = eligible.map(e=>({id:e.id,name:[e.place || 'Gider',e.cardName || e.accountName,'#'+e.id].filter(Boolean).join(' · ')}));
            choices.push({id:'new',name:'Ayrı bir alışveriş olarak kaydet'});
            fillChoices(duplicate,choices,'Mevcut gideri seç veya ayrı kaydet');
            resolve.hidden = duplicate.disabled = !matches.length;
            duplicate.onchange();
        }
        duplicate.onchange = ()=>{
            newFields.hidden = !duplicate.disabled && duplicate.value!=='new';
            parts.disabled = newFields.hidden;
        };
        date.onchange = refreshMatches;
        refreshMatches();
        paymentForm(paymentTitle(p),[field('Gerçek ödeme tarihi',date),element('p',lookup(session.data.paymentMethods,method)+
            ' · Mevcut bir gider seçmezsen yeni gider oluşturulur.'),resolve,newFields],'Ödemeyi kaydet',async()=>{
            const existing = Number(duplicate.value);
            const body = {date:date.value,expectedPlan};
            if (existing) body.existingExpenseId = existing;
            else {
                Object.assign(body,source.values(method));
                if (method===3 && Number(parts.value)>1) body.installmentCount = Number(parts.value);
                if (duplicate.value==='new') body.separatePurchase = true;
            }
            await api('future-payments/'+p.id+'/pay','PATCH',body);
            completed('Ödeme kaydedildi.',date.value);
        });
    });
}
