'use strict';
function importScreen() {
    const file = control('file','',{accept:'.jpg,.jpeg,.png,.pdf,.csv'});
    const preview = action('Önizle',()=>{
        if (!file.reportValidity()) return;
        runFlow('Belge okunuyor…',async()=>{
            const item = file.files[0];
            if (!/\.(csv|pdf|jpe?g|png)$/i.test(item.name) || !item.size)
                throw Error('Dolu bir JPG, PNG, PDF veya CSV dosyası seç.');
            if (item.size > (/\.csv$/i.test(item.name) ? 512*1024 : 8*1024*1024))
                throw Error('CSV en fazla 512 KB, diğer dosyalar 8 MB olabilir.');
            const body = new FormData();
            body.append('file',item);
            const [result,sources] = await Promise.all([api('expense-imports/preview','POST',body),loadSources()]);
            reviewDocument(result,sources,item.name);
        });
    },true);
    page(element('p','JPG veya PNG fiş, metin içeren PDF (en fazla 8 MB) ya da UTF-8 CSV (512 KB). Önizleme kayıt oluşturmaz.'),
        field('Belge',file),actions(preview));
}
function reviewDocument(result,sources,name) {
    const list = block(), summary = element('b');
    const confirm = action('Seçilenleri onayla',submit,true);
    const models = [];
    function update() {
        const selected = models.filter(m=>m.box.checked);
        const seen = new Set();
        for (const model of models) {
            if (!model.repeated) continue;
            const key = model.row.date+'|'+model.row.amount;
            const duplicate = model.box.checked && seen.has(key) && !model.row.existingExpenses.length;
            model.repeated.disabled = model.warning.hidden = !duplicate;
            if (!duplicate) model.repeated.checked = false;
            if (model.box.checked) seen.add(key);
        }
        confirm.disabled = !selected.length;
        summary.textContent = selected.length+' satır seçildi · '+money(selected.reduce((sum,m)=>sum+m.row.amount,0));
    }
    function build(row) {
        const card = element('article');
        const box = control('checkbox','',{required:false,disabled:row.alreadyImported});
        const heading = field('',box);
        heading.className = 'pick';
        heading.append(element('span',row.row+'. '+(row.place || 'İş yeri belirtilmedi')),element('b',money(row.amount)));
        const detail = [displayDate(row.date)];
        if (row.installmentCount>1) detail.push(row.installmentNumber+'/'+row.installmentCount+' taksit · toplam tutar');
        if (row.alreadyImported) detail.push('Daha önce aktarıldı');
        else if (row.existingExpenses.length) detail.push('Benzer gider var');
        card.append(heading,element('p',detail.join(' · ')));
        const model = {box,row,card};
        if (row.alreadyImported) return model;
        const fields = block();
        model.repeated = control('checkbox','');
        model.warning = field('',model.repeated);
        model.warning.className = 'pick';
        model.warning.append('Aynı tarih ve tutardaki diğer seçili satırdan ayrı bir alışveriş olduğunu doğruluyorum.');
        fields.append(model.warning);
        fields.hidden = true;
        box.onchange = ()=>{
            if (box.checked && !model.selection) model.selection = rowChoices(fields,row,result.categories,sources);
            fields.hidden = !box.checked;
            update();
        };
        const revise = action('Düzelt',()=>{
            const place = control('text',row.place,{maxLength:100,pattern:'.*\\S.*'});
            const amount = amountField(row.amount), date = dateField(row.date);
            const count = control('number',row.installmentCount,{min:row.installmentNumber,max:120});
            const edit = block(field('İş yeri',place),field('Toplam tutar (₺)',amount),
                field('İlk işlem tarihi',date),field('Taksit sayısı',count));
            edit.className = 'formGrid';
            const cancel = ()=>{
                edit.remove();
                revise.hidden = box.disabled = false;
                fields.hidden = !box.checked;
                update();
            };
            edit.append(actions(action('Vazgeç',cancel),action('Yeniden incele',()=>{
                if (!valid(edit)) return;
                runFlow('Eşleşmeler güncelleniyor…',async()=>{
                    const revised = await api('expense-imports/revise','POST',{
                        token:row.token,place:place.value.trim(),date:date.value,amount:amountOf(amount),installmentCount:Number(count.value)
                    });
                    const fresh = build(revised.rows[0]);
                    models[models.indexOf(model)] = fresh;
                    card.replaceWith(fresh.card);
                    update();
                });
            },true)));
            fields.hidden = revise.hidden = box.disabled = true;
            card.append(edit);
            place.focus();
        });
        card.append(revise,fields);
        return model;
    }
    for (const row of result.rows) {
        const model = build(row);
        models.push(model);
        list.append(model.card);
    }
    function submit() {
        const selected = models.filter(m=>m.box.checked);
        if (!selected.length) return;
        if (models.some(m=>m.box.disabled && !m.row.alreadyImported)) {
            $('flowError').textContent = 'Önce açık düzeltmeyi tamamla veya iptal et.';
            return;
        }
        for (const m of selected) if (!valid(m.card)) return;
        runFlow('Seçilen satırlar kaydediliyor…',async()=>{
            const rows = selected.map(m=>{
                const choice = m.selection();
                if (m.repeated.checked) choice.separatePurchase = true;
                return choice;
            });
            const saved = await api('expense-imports/confirm','POST',{rows});
            const created = saved.rows.filter(r=>r.created).length;
            const paid = saved.rows.filter(r=>r.futurePaymentId).length;
            completed(created+' yeni gider, '+(rows.length-created)+' mevcut gider eşleşmesi, '+paid+' ödeme kaydedildi.',
                selected.map(m=>m.row.date).sort().at(-1));
        });
    }
    const review = result.reviewLines.length ? element('p','Aktarıma alınmayan satırlar: '+result.reviewLines.join(', ')) : '';
    const footer = actions(summary,confirm);
    footer.classList.add('confirmBar');
    page(actions(element('b',name),action('Başka belge seç',importScreen)),
        element('p','Belgeyle karşılaştırıp yalnızca TL harcamalarını seç. İadeleri ve kart borcu ödemelerini hariç tut. Önizleme 15 dakika geçerli.'),
        review,list,footer);
    update();
}
function rowChoices(fields,row,categories,sources) {
    const methods = session.data.paymentMethods;
    const category = choice(categories,row.categorySuggestion?.categoryId,'Kategori seç');
    const method = choice(methods,row.paymentMethodId,'Yöntem seç');
    const source = sourcePicker(sources,method.value);
    const matches = row.existingExpenses;
    const plans = row.futurePayments;
    const describe = item=>[displayDate(item.date),lookup(categories,item.categoryId),lookup(methods,item.paymentMethodId),'#'+item.id].join(' · ');
    const existing = choice([...matches.map(e=>({id:e.id,name:(e.id===row.suggestedExpenseId?'Öneri · ':'')+
        (e.place || 'Gider')+' · '+describe(e)})),{id:'new',name:'Ayrı bir alışveriş olarak kaydet'}],null,'Eşleşmeyi kontrol et');
    const plan = choice(plans.map(p=>({id:p.id,name:describe(p)})),null,'Plan seçilmedi');
    plan.required = false;
    const reason = element('p');
    if (matches.length) fields.append(field('Benzer gider',existing),reason);
    if (plans.length) fields.append(field('Ödendi olarak işaretlenecek plan',plan));
    if (row.categorySuggestion) fields.append(element('p','Geçmişe göre öneri · '+row.categorySuggestion.categoryName));
    const grid = block(field('Kategori',category),field('Ödeme yöntemi',method),source.label);
    grid.className = 'formGrid';
    fields.append(grid);
    const selected = (items,input)=>items.find(e=>e.id===Number(input.value));
    function sync() {
        const expense = selected(matches,existing), payment = selected(plans,plan);
        reason.textContent = expense?.matchReason || '';
        const fixed = expense || payment;
        if (fixed) {
            category.value = fixed.categoryId;
            if (Number(method.value)!==fixed.paymentMethodId) {
                method.value = fixed.paymentMethodId;
                source.update(method.value);
            }
        }
        category.disabled = !!fixed;
        method.disabled = !!fixed || row.installmentCount>1;
        source.label.hidden = !!expense;
    }
    method.onchange = ()=>source.update(method.value);
    existing.onchange = plan.onchange = sync;
    sync();
    return ()=>{
        const expense = selected(matches,existing), payment = selected(plans,plan);
        const fail = message=>{
            fields.scrollIntoView({block:'center'});
            throw Error(row.row+'. satır · '+message);
        };
        if (payment && (payment.categoryId!==Number(category.value) || payment.paymentMethodId!==Number(method.value)))
            fail('Plan ile giderin kategorisi ve ödeme yöntemi aynı olmalı.');
        if (row.installmentCount>1 && (Number(method.value)!==3 || (expense && expense.installmentCount!==row.installmentCount)))
            fail('Kart ve taksit bilgileri eşleşmiyor.');
        return {token:row.token,categoryId:Number(category.value),paymentMethodId:Number(method.value),
            futurePaymentId:payment?.id,existingExpenseId:expense?.id,separatePurchase:existing.value==='new',
            ...(!expense && source.values(method.value))};
    };
}
