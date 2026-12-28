'use strict';

function merchantKey(name) {
    return name.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleUpperCase('tr-TR');
}

// İkinci argüman yoksa demo, null ise boş kasa, nesne ise kayıtlı kasa açılır.
function createDemo(firstMonth, saved) {
    const demo = saved===undefined;
    const fields = ['accounts','cards','incomes','expenses','budgets','recurring','pending','paid',
        'events','history','savingsGoals','generated','requests'];
    // Older builds reject v2 instead of silently dropping transfers and undo metadata.
    const personal=saved?.version===3;
    const batchFormat=personal || saved?.version===2;
    if(personal ? !Array.isArray(saved.merchantRules) : saved?.merchantRules!==undefined)
        throw Error('Kasa tercihleri geçersiz.');
    if (saved!=null && ((!batchFormat && saved.version!==1) || fields.some(k=>!Array.isArray(saved[k])) ||
        (batchFormat ? !Array.isArray(saved.documentBatches) || !Array.isArray(saved.internalTransfers)
            : saved.documentBatches!==undefined || saved.internalTransfers!==undefined)))
        throw Error('Kasa biçimi geçersiz.');
    const state = saved==null ? {} : structuredClone(saved);
    const names = (...labels)=>labels.map((name,index)=>({id:index+1,name}));
    // Kayıtlar ve şifreli yedekler kategori kimliğini tutar. Sıralamadan bağımsız tut.
    const categories=groups=>Object.entries(groups).flatMap(([group,items])=>
        items.map(([id,name])=>({id,name,group})));
    const expenseCategories=categories({
        'Günlük ihtiyaçlar':[[1,'Yemek'],[7,'Market'],[8,'Kafe ve restoran'],[9,'Temizlik']],
        'Ev ve faturalar':[[3,'Kira'],[10,'Aidat'],[4,'Fatura'],[11,'Elektrik'],[12,'Su'],
            [13,'Doğal gaz'],[14,'İnternet'],[15,'Telefon'],[16,'Ev eşyası'],[17,'Bakım ve onarım']],
        'Ulaşım ve araç':[[2,'Ulaşım'],[18,'Yakıt'],[19,'Araç bakımı'],[20,'Otopark ve geçiş']],
        'Kişisel ve aile':[[5,'Kişisel'],[21,'Giyim'],[22,'Sağlık'],[23,'Eczane'],[24,'Eğitim'],
            [25,'Çocuk'],[26,'Evcil hayvan'],[27,'Spor']],
        'Sosyal yaşam':[[28,'Eğlence'],[29,'Tatil ve seyahat'],[30,'Kültür ve hobi'],
            [31,'Dijital abonelikler'],[32,'Teknoloji'],[33,'Hediye'],[34,'Bağış']],
        'Finans ve diğer':[[6,'Yatırım'],[35,'Kredi ödemesi'],[36,'Banka masrafları'],
            [37,'Sigorta'],[38,'Vergi ve harç'],[39,'Diğer']]
    });
    const incomeCategories=categories({
        'Çalışma':[[1,'Maaş'],[2,'Freelance'],[6,'Prim ve ikramiye'],[7,'Fazla mesai'],
            [8,'Ticari kazanç'],[9,'Emekli aylığı']],
        'Birikim ve varlıklar':[[3,'Yatırım'],[10,'Kira geliri'],[11,'Faiz'],[12,'Temettü'],[13,'Satış geliri']],
        'Destek ve diğer':[[14,'Burs'],[15,'Aile desteği'],[16,'Hediye'],[17,'İade'],
            [4,'Ek Gelir'],[5,'Diğer']]
    });
    const paymentMethods = names('Nakit','Banka Transferi','Kredi Kartı');
    const {accounts=[],cards=[],incomes=[],expenses=[],budgets=[],recurring=[],pending=[],paid=[],events=[],history=[]}=state;
    const savingsGoals=new Map(state.savingsGoals);
    const generated=new Set(state.generated);
    const requests=new Map(state.requests);
    const {internalTransfers=[],documentBatches=[]}=state;
    const merchantRules=new Map(state.merchantRules);
    const importedEntries=new Map();
    const documentLists={expenses,incomes,internalTransfers};
    const importKey=(batch,entry)=>entry.type+'/document/'+batch.documentId+'/'+entry.rowId;
    let sequence = saved==null ? 10 : state.sequence;
    if (demo) {
        accounts.push(...names('Maaş hesabı'));
        cards.push(...names('Günlük kart'));
        savingsGoals.set(firstMonth,15000);
        for (let n=0;n<6;n++) {
            const start = shift(firstMonth,-n);
            const total = [18200,23500,16100,27400,20100,24200][(Number(start.slice(5,7))-1)%6];
            incomes.push({id:sequence++,incomeCategoryId:1,date:start,amount:38500,accountId:1,description:'Aylık ücret'});
            budgets.push({id:sequence++,categoryId:1,period:start,amount:10000});
            for (const [categoryId,place,amount,day] of [[3,'Ev kirası',10500,0],[1,'Market alışverişi',total-15000,3],
                [2,'Ulaşım kartı yüklemesi',2700,6],[5,'Kitap alışverişi',1300,9]]) {
                expenses.push({id:sequence++,categoryId,place,amount,date:shift(start,0,day),installmentCount:1,
                    ...(day ? {paymentMethodId:3,cardId:1} : {paymentMethodId:2,accountId:1})});
            }
        }
        expenses.push({id:sequence++,categoryId:5,place:'Spor mağazası',amount:3000,installmentCount:6,
            date:shift(firstMonth,-5,11),cardId:1,paymentMethodId:3});

        recurring.push(...['Ev kirası','İnternet'].map((name,i)=>({
            id:sequence++,name,amount:i?900:9000,categoryId:i?4:3,paymentMethodId:2,
            importanceLevel:'medium',frequency:'monthly',isActive:true,automatic:true,
            nextDueDate:shift(firstMonth,1,i?6:2),anchor:i?7:3
        })));
        pending.push(...[[2,250,-2],[4,730,0],[5,350,1],[3,9000,3],[4,900,7]].map(
            ([categoryId,amount,days],i)=>({id:i+1,date:shift(today,0,days),categoryId,amount,
                name:expenseCategories.find(c=>c.id===categoryId).name,paymentMethodId:2,
                importanceLevel:i===0?'low':'medium'})));
        const original = shift(today,0,-6);
        pending[4].name='İnternet';
        events.push({key:'h1',planId:pending[4].id,label:'İnternet',kind:'postponed',
            date:original,dueDate:original,priority:'medium'});
    }

    function rows(period,expense) {
        const result = [];
        for (const row of expense?expenses:incomes) {
            const count = row.installmentCount || 1;
            const offset = (Number(period.slice(0,4))-Number(row.date.slice(0,4)))*12+
                Number(period.slice(5,7))-Number(row.date.slice(5,7));
            if (offset<0 || offset>=count) continue;
            const last = shift(period,1,-1);
            const date = period.slice(0,8)+row.date.slice(8);
            const cents = Math.round(row.amount*100);
            result.push({...row,displayDate:date>last?last:date,installmentNumber:offset+1,
                monthlyAmount:(Math.floor(cents/count)+(offset<cents%count?1:0))/100,
                accountName:accounts.find(a=>a.id===row.accountId)?.name,
                cardName:cards.find(c=>c.id===row.cardId)?.name});
        }
        return result.sort((a,b)=>b.displayDate.localeCompare(a.displayDate) || b.id-a.id);
    }
    const sum = list=>list.reduce((total,row)=>total+Math.round(row.monthlyAmount*100),0)/100;
    function advance(p) {
        if (p.frequency==='weekly') {
            p.nextDueDate=shift(p.nextDueDate,0,7);
            return;
        }
        const months = p.frequency==='yearly'?12:1;
        const first = p.nextDueDate.slice(0,7)+'-01';
        p.nextDueDate = shift(first,months,Math.min(p.anchor,Number(shift(first,months+1,-1).slice(-2)))-1);
    }
    function processDue(automaticOnly) {
        const before=pending.length;
        for (const p of recurring) {
            if (automaticOnly && !p.automatic) continue;
            while (p.isActive && p.nextDueDate<=today) {
                const key=p.id+'/'+p.nextDueDate;
                if (!generated.has(key)) {
                    generated.add(key);
                    pending.push({id:sequence++,recurringPaymentId:p.id,date:p.nextDueDate,name:p.name,amount:p.amount,
                        categoryId:p.categoryId,paymentMethodId:p.paymentMethodId,importanceLevel:p.importanceLevel});
                }
                advance(p);
                if (!automaticOnly) break;
            }
        }
        return {createdCount:pending.length-before};
    }
    function dashboard(period) {
        if (demo) processDue(true);
        const purchases = rows(period,true);
        const previous = shift(period,-1);
        const priorRows = rows(previous,true);
        const previousMonth = {income:sum(rows(previous,false)),expense:sum(priorRows),
            installments:sum(priorRows.filter(p=>p.installmentCount>1))};
        return {savingsGoal:savingsGoals.get(period)??null,today,previousMonth,expenseCategories,incomeCategories,paymentMethods,income:sum(rows(period,false)),
            categories:expenseCategories.map(c=>({name:c.name,amount:sum(purchases.filter(p=>p.categoryId===c.id))})).filter(c=>c.amount),
            installments:purchases.filter(p=>p.installmentCount>1).map(p=>({place:p.place,card:p.cardName,
                number:p.installmentNumber,count:p.installmentCount,remaining:p.installmentCount-p.installmentNumber,amount:p.monthlyAmount})),
            payments:period===firstMonth ? pending.filter(p=>p.date<shift(today,0,30)) : []};
    }
    function check(ok,message='Kasa kaydı geçersiz.') {
        if (!ok) throw Error(message);
    }
    function validDate(date) {
        return typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date) && date>='0002-01-01' &&
            date<='9998-12-31' && Number.isFinite(Date.parse(date)) && shift(date,0)===date;
    }
    const validPeriod=date=>validDate(date) && date.endsWith('-01');
    const priority=value=>['low','medium','high'].includes(value);
    const includesId=(list,id)=>list.some(row=>row.id===id);
    function checkAmount(amount) {
        check(amount>0 && amount<=99999999.99 && Math.round(amount*100)/100===amount,
            'Pozitif, en fazla iki ondalık basamaklı bir tutar gir.');
    }
    function checkItem(list,item) {
        if (list===accounts || list===cards) {
            check(typeof item.name==='string' && item.name.trim() && item.name.replace(/\D/g,'').length<12 &&
                typeof item.archived==='boolean','Yalnızca bir ad girin.');
            return;
        }
        checkAmount(item.amount);
        if(list===internalTransfers) {
            check(validDate(item.date) && typeof item.income==='boolean' &&
                typeof item.place==='string' && item.place.trim() && item.place.length<=100);
            return;
        }
        if (list===incomes) check(includesId(incomeCategories,item.incomeCategoryId));
        else check(includesId(expenseCategories,item.categoryId));
        if (list===budgets) return check(validPeriod(item.period));
        if (list!==incomes) check(includesId(paymentMethods,item.paymentMethodId));
        if (list===recurring || list===pending || list===paid) {
            check(priority(item.importanceLevel) && typeof item.name==='string' && item.name.trim());
            if (list===recurring) {
                check(typeof item.isActive==='boolean' && typeof item.automatic==='boolean' &&
                    ['weekly','monthly','yearly'].includes(item.frequency) && (!item.automatic || item.frequency!=='weekly') &&
                    Number.isInteger(item.anchor) && item.anchor>=1 && item.anchor<=31 && validDate(item.nextDueDate));
                if(item.priceHistory!==undefined) {
                    check(item.automatic && Array.isArray(item.priceHistory));
                    for(const change of item.priceHistory) {
                        check(validDate(change.date) && ['monthly','yearly'].includes(change.frequency));
                        checkAmount(change.amount);
                    }
                }
                return;
            }
        }
        check(validDate(item.date),'Geçerli bir tarih seç.');
        if (list===expenses || list===incomes) {
            if (item.accountId!=null) check(item.paymentMethodId!==3 && includesId(accounts,item.accountId));
            if (item.cardId!=null) check(item.paymentMethodId===3 && includesId(cards,item.cardId));
        }
        if (list===expenses) {
            const n=item.installmentCount;
            check(Number.isInteger(n) && n>=1 && n<=120 && (n===1 || item.paymentMethodId===3) &&
                Math.round(item.amount*100)>=n && shift(item.date.slice(0,8)+'01',n-1)<='9998-12-31',
                'Taksit başına en az 1 kuruş olmalı. Taksit sayısını ve tarihi kontrol et.');
        }
    }
    if (saved!=null) {
        check(Number.isSafeInteger(sequence) && sequence>0 && sequence<Number.MAX_SAFE_INTEGER);
        if(personal) {
            check(merchantRules.size===state.merchantRules.length);
            for(const [name,id] of merchantRules)
                check(typeof name==='string' && name.length>0 && name.length<=300 && name===merchantKey(name) && includesId(expenseCategories,id));
        }
        const allIds=new Set();
        check(Array.isArray(internalTransfers) && Array.isArray(documentBatches));
        for (const list of [incomes,expenses,accounts,cards,budgets,recurring,pending,paid,internalTransfers]) {
            for (const item of list) {
                check(Number.isSafeInteger(item.id) && item.id>0 && item.id<sequence && !allIds.has(item.id));
                allIds.add(item.id);
                checkItem(list,item);
            }
        }
        check(savingsGoals.size===saved.savingsGoals.length && requests.size===saved.requests.length);
        check(new Set(budgets.map(b=>b.period+'/'+b.categoryId)).size===budgets.length);
        for (const [period,amount] of savingsGoals) {
            check(validPeriod(period));
            checkAmount(amount);
        }
        const plans=new Map([...pending,...paid].map(p=>[p.id,p]));
        const linked=new Map(paid.map(p=>[p.expenseId,p]));
        check(linked.size===paid.length);
        for (const row of expenses) {
            const plan=linked.get(row.id);
            if (plan || row.futurePaymentId!=null) {
                check(plan && plan.id===row.futurePaymentId && plan.amount===row.amount &&
                    plan.categoryId===row.categoryId && plan.paymentMethodId===row.paymentMethodId);
                linked.delete(row.id);
            }
        }
        check(!linked.size);
        for (const e of events) check(plans.has(e.planId) && validDate(e.date) && validDate(e.dueDate) &&
            priority(e.priority) && ['onTime','late','postponed'].includes(e.kind) && /^h\d+$/.test(e.key));
        for (const h of history) check(plans.has(h.futurePaymentId) && validDate(h.oldPlannedDate) &&
            ['postponed','reversed','paid'].includes(h.action) && Number.isFinite(Date.parse(h.createdAt)) &&
            (h.action==='paid' || validDate(h.newPlannedDate)));
        for (const key of generated) check(typeof key==='string' && /^\d+\//.test(key) && validDate(key.split('/')[1]));
        for (const [key,id] of requests) check(typeof key==='string' && Number.isSafeInteger(id) && id>0 && id<sequence);
        const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
        const batchIds=new Set();
        for(const batch of documentBatches) {
            check(validDate(batch.date) && digest(batch.documentId) && Array.isArray(batch.entries) &&
                batch.entries.length>0 && batch.entries.length<=500 && Number.isSafeInteger(batch.id) &&
                batch.id>0 && batch.id<sequence && !batchIds.has(batch.id));
            batchIds.add(batch.id);
            for(const entry of batch.entries) {
                check(Object.hasOwn(documentLists,entry.type) && digest(entry.rowId) &&
                    (entry.sourceId===undefined || digest(entry.sourceId)) &&
                    (entry.edited===undefined || entry.edited===true) &&
                    requests.get(importKey(batch,entry))===entry.id && Number.isSafeInteger(entry.id) &&
                    !importedEntries.has(entry.id));
                importedEntries.set(entry.id,entry);
            }
        }
        for(const row of internalTransfers) check(importedEntries.get(row.id)?.type==='internalTransfers');
    }
    function changePayment(id,operation,body,eventId) {
        const plan = pending.find(p=>p.id===id);
        if (!plan) throw Error('Bu ödeme artık beklemiyor.');
        const dueDate = plan.date;
        function record(action,newPlannedDate) {
            history.unshift({futurePaymentId:id,name:plan.name,categoryId:plan.categoryId,amount:plan.amount,
                action,oldPlannedDate:dueDate,newPlannedDate,createdAt:new Date().toISOString()});
        }
        let kind;
        if (operation==='undo-postpone') {
            const last=events.find(e=>e.planId===id);
            if (!last || last.kind!=='postponed' || last.key!=='h'+eventId) throw Error('Plan değişti.');
            plan.date=last.dueDate;
            record('reversed',plan.date);
            events.splice(events.indexOf(last),1);
            return;
        }
        if (operation==='postpone') {
            if (!(validDate(body.newPlannedDate) && body.newPlannedDate>dueDate && body.newPlannedDate>=today))
                throw Error('İleri bir tarih seç.');
            plan.date=body.newPlannedDate;
            record('postponed',plan.date);
            kind='postponed';
        } else if (operation==='pay') {
            const expected=body.expectedPlan;
            if (expected && (expected.amount!==plan.amount || expected.categoryId!==plan.categoryId ||
                expected.paymentMethodId!==plan.paymentMethodId || expected.plannedDate!==dueDate))
                throw Error('Ödeme planı değişti. Sayfayı yenileyip güncel bilgileri kontrol edin.');
            if (!validDate(body.date) || body.date>today) throw Error('Ödeme tarihi bugünden sonra olamaz.');
            if (body.existingExpenseId) {
                const match=expenses.find(e=>e.id===body.existingExpenseId && !e.futurePaymentId &&
                    e.date===body.date && e.amount===plan.amount && e.categoryId===plan.categoryId &&
                    e.paymentMethodId===plan.paymentMethodId);
                if (!match) throw Error('Eşleşen gider bulunamadı.');
                match.futurePaymentId=id;
                plan.expenseId=match.id;
            } else {
                if (!demo && !body.separatePurchase && expenses.some(e=>!e.futurePaymentId && e.date===body.date && e.amount===plan.amount))
                    throw Error('Aynı tarih ve tutarda gider var. Mevcut gideri seç veya ayrı bir alışveriş olarak kaydet.');
                const purchase={id:sequence,futurePaymentId:id,place:plan.name,categoryId:plan.categoryId,
                    amount:plan.amount,paymentMethodId:plan.paymentMethodId,date:body.date,
                    accountId:body.accountId,cardId:body.cardId,installmentCount:body.installmentCount ?? 1};
                checkItem(expenses,purchase);
                expenses.push(purchase);
                plan.expenseId=sequence++;
            }
            pending.splice(pending.indexOf(plan),1);
            paid.push(plan);
            record('paid',null);
            kind=body.date<=dueDate?'onTime':'late';
        } else throw Error('Geçersiz işlem.');
        events.unshift({key:'h'+sequence++,planId:id,label:plan.name,kind,date:body.date || today,dueDate,
            priority:plan.importanceLevel});
    }
    function handle(path,method,body,requestKey) {
        const [route,query] = path.split('?');
        const params = new URLSearchParams(query);
        if(!demo && route==='merchant-rules') {
            if(method==='GET') return [...merchantRules];
            if(method==='DELETE') return merchantRules.delete(body.name);
        }
        if(!demo && route==='internal-transfers' && method==='GET') return internalTransfers;
        if(!demo && (route==='document-batches' || route.startsWith('document-batches/'))) {
            const live=new Map([...expenses,...incomes,...internalTransfers].map(item=>[item.id,item]));
            const protectedEntry=entry=>entry.edited || !live.has(entry.id) || live.get(entry.id).futurePaymentId!=null;
            if(route==='document-batches' && method==='GET') return documentBatches.map(batch=>{
                const countOf=type=>batch.entries.filter(e=>e.type===type).length;
                return {id:batch.id,date:batch.date,count:batch.entries.length,
                    protectedCount:batch.entries.filter(protectedEntry).length,internalCount:countOf('internalTransfers'),
                    incomeCount:countOf('incomes'),expenseCount:countOf('expenses')};
            });
            const batch=documentBatches.find(item=>route==='document-batches/'+item.id);
            if(method==='GET' && batch) return batch.entries.map(entry=>{
                const item=live.get(entry.id);
                return {type:entry.type,protected:!!protectedEntry(entry),date:item?.date,
                    amount:item?.amount,label:item?.place || item?.description};
            });
            check(method==='DELETE' && batch,'Aktarım bulunamadı.');
            const keep=batch.entries.filter(protectedEntry);
            const count=batch.entries.length;
            for(const entry of batch.entries) {
                if(protectedEntry(entry)) continue;
                const list=documentLists[entry.type];
                const index=list.findIndex(item=>item.id===entry.id);
                check(index>=0 && requests.get(importKey(batch,entry))===entry.id);
                list.splice(index,1);
                requests.delete(importKey(batch,entry));
                importedEntries.delete(entry.id);
            }
            if(keep.length) batch.entries=keep;
            else documentBatches.splice(documentBatches.indexOf(batch),1);
            return {removedCount:count-keep.length,protectedCount:keep.length};
        }
        if (demo && route==='account/export' && method==='POST') return structuredClone({
            version:1, demo:true, exportedAt:new Date().toISOString(), currency:'TRY',
            savingsGoals:Array.from(savingsGoals,([period,amount])=>({period,amount})),accounts,cards,incomes,expenses,budgets,recurring,payments:pending,history:events,
            expenseCategories,incomeCategories,paymentMethods
        });
        if (route==='dashboard') {
            const period=params.get('month');
            const result=dashboard(period);
            result.trend=params.get('includeTrend')==='true' ? Array.from({length:6},(_,i)=>{
                const month=shift(period,i-5);
                return {month,income:sum(rows(month,false)),amount:sum(rows(month,true)),savingsGoal:savingsGoals.get(month)??null};
            }) : [];
            return result;
        }
        if (route==='dashboard/transactions') return rows(params.get('month'),params.get('kind')==='expense');
        if(route==='budget-limits/copy' && method==='POST') {
            const {period,items}=body;
            check(validPeriod(period) && Array.isArray(items) && items.length && items.length<=expenseCategories.length);
            const previous=shift(period,-1);
            const available=new Set(budgets.filter(b=>b.period===previous).map(b=>b.categoryId));
            for(const b of budgets) if(b.period===period) available.delete(b.categoryId);
            const additions=items.map(({categoryId,amount},i)=>{
                check(available.delete(categoryId),'Kategori artık kopyalanamıyor. Bütçeleri yenile.');
                const item={id:sequence+i,period,categoryId,amount};
                checkItem(budgets,item);
                return item;
            });
            budgets.push(...additions);
            sequence+=additions.length;
            return {createdCount:additions.length};
        }
        const [type,key,operation] = route.split('/');
        if (type==='savings-goals') {
            check(validPeriod(key));
            if (method==='DELETE') savingsGoals.delete(key);
            else if (method==='PUT') {
                checkAmount(body.amount);
                savingsGoals.set(key,body.amount);
            }
            return;
        }
        if (route==='reports/financial-discipline-score') return demoDiscipline(events,pending,demo);
        if (route==='recurring-payments/process-due' && method==='POST') return processDue(params.get('automaticOnly')==='true');
        if (type==='future-payments') {
            if (method==='GET') {
                const start=Number(params.get('offset'));
                const page=items=>items.slice(start,params.has('limit')?start+Number(params.get('limit')):undefined);
                if (key==='history') return page(history);
                const status=params.get('status')==='paid'?'paid':'pending';
                const tracked=new Set(history.map(h=>h.futurePaymentId));
                return page((status==='paid'?paid:pending).map(p=>({...p,status,plannedDate:p.date,hasHistory:tracked.has(p.id)}))
                    .sort((a,b)=>a.date.localeCompare(b.date) || a.id-b.id));
            }
            if (method==='PATCH') return changePayment(Number(key),operation,body,route.split('/')[3]);
        }
        const list = {'future-payments':pending,'recurring-payments':recurring,accounts,cards,incomes,expenses,'budget-limits':budgets}[type];
        if (!Array.isArray(list)) throw Error('Bu işlem cihaz modunda desteklenmiyor.');
        const attempt=method==='POST' && requestKey ? type+'/'+requestKey : null;
        if (attempt && requests.has(attempt)) {
            const result=list.find(r=>r.id===requests.get(attempt));
            if (!result) throw Error('Bu kayıt silindi.');
            return result;
        }
        const id = Number(key);
        const index = list.findIndex(item=>item.id===id);
        if (method==='GET') {
            if (list===expenses && params.has('amount')) return expenses.filter(e=>e.amount===Number(params.get('amount')));
            if (list===budgets) return budgets.map(b=>({...b,spentAmount:sum(rows(b.period,true).filter(p=>p.categoryId===b.categoryId))}));
            return list.filter(item=>!item.archived || params.get('includeArchived')==='true');
        }
        if (method!=='POST' && index<0) throw Error('Kayıt bulunamadı.');
        if (list===expenses && list[index]?.futurePaymentId) throw Error('Bu gider planlı bir ödemeye bağlı.');
        if (list===pending && history.some(h=>h.futurePaymentId===id)) throw Error('Geçmişi olan plan değiştirilemez.');
        if (list===accounts || list===cards) check(method!=='DELETE');
        if (method==='DELETE') return list.splice(index,1)[0];
        const item = {...body,id:method==='POST'?sequence:id};
        if (list===pending) {
            item.date=list[index]?.date ?? body.plannedDate;
            delete item.plannedDate;
            if (list[index]?.recurringPaymentId) {
                item.recurringPaymentId=list[index].recurringPaymentId;
                item.name=list[index].name;
            } else item.name=expenseCategories.find(c=>c.id===body.categoryId)?.name;
        }
        if (list===recurring) {
            const old = list[index];
            if (operation==='status') {
                check(typeof body.isActive==='boolean');
                while (body.isActive && old.automatic && old.nextDueDate<today) advance(old);
                return Object.assign(old,{isActive:body.isActive});
            }
            if (item.automatic && item.nextDueDate<today) throw Error('Bugün veya sonraki bir tarih seç.');
            delete item.priceHistory;
            if(item.automatic && old?.automatic) {
                if(old.priceHistory) item.priceHistory=old.priceHistory;
                if(old.amount!==item.amount || old.frequency!==item.frequency) {
                    item.priceHistory=[{date:today,amount:old.amount,frequency:old.frequency},...(old.priceHistory || [])];
                }
            }
            item.isActive = old?.isActive ?? true;
            item.anchor = old?.nextDueDate===item.nextDueDate && old.frequency===item.frequency?old.anchor:Number(item.nextDueDate.slice(-2));
        }
        if (operation==='archive') {
            check((list===accounts || list===cards) && typeof body.archived==='boolean');
            return Object.assign(list[index],{archived:body.archived});
        }
        check(method==='PUT' || (method==='POST' && key===undefined));
        if (list===accounts || list===cards) {
            item.archived = list[index]?.archived || false;
            checkItem(list,item);
            if (list.some(a=>a.id!==id && a.name.toLocaleLowerCase('tr')===item.name.toLocaleLowerCase('tr')))
                throw Error('Bu ad zaten kayıtlı.');
        } else {
            if (list===budgets && budgets.some(b=>b.id!==id && b.categoryId===item.categoryId && b.period===item.period))
                throw Error('Bu kategori için zaten bir sınır var.');
            if (list===expenses) {
                check(item.futurePaymentId==null);
                item.installmentCount ??= 1;
            }
            if ((list===expenses || list===incomes) && index>=0 && !item.clearSource && !item.cardId && !item.accountId &&
                item.paymentMethodId===list[index].paymentMethodId) {
                item.cardId = list[index].cardId;
                item.accountId = list[index].accountId;
            }
            checkItem(list,item);
        }
        if (index<0) {
            list.push(item);
            sequence++;
            if (attempt) requests.set(attempt,item.id);
        }
        else {
            list[index] = item;
            const imported=importedEntries.get(item.id);
            if(imported) imported.edited=true;
        }
        return item;
    }
    if (demo) return handle;
    const local=async (path,method='GET',body,requestKey)=>structuredClone(handle(path,method,body,requestKey));
    local.recordInternal=(body,requestKey)=>{
        const row={...body,id:sequence};
        checkItem(internalTransfers,row);
        internalTransfers.push(row);
        requests.set('internalTransfers/'+requestKey,sequence++);
        return row.id;
    };
    local.rememberMerchant=(place,categoryId)=>merchantRules.set(merchantKey(place),categoryId);
    local.recordBatch=(documentId,entries)=>{
        documentBatches.unshift({id:entries[0].id,date:today,documentId,entries});
        for(const entry of entries) importedEntries.set(entry.id,entry);
    };
    local.snapshot=()=>{
        const preferences=personal || merchantRules.size>0 || recurring.some(p=>p.automatic && (p.frequency==='yearly' || p.priceHistory));
        const extended=preferences || batchFormat || documentBatches.length>0;
        return structuredClone({version:preferences?3:extended?2:1,...(preferences?{merchantRules:[...merchantRules]}:{}),
            sequence,accounts,cards,incomes,expenses,budgets,recurring,
            pending,paid,events,history,savingsGoals:[...savingsGoals],generated:[...generated],requests:[...requests],
            ...(extended?{internalTransfers,documentBatches}:{})});
    };
    return local;
}

function demoDiscipline(events,pending,demo=true) {
    const sample = demo ? [['Ev kirası','onTime',-12],['Elektrik','onTime',-19],
        ['Telefon','onTime',-26],['Ev kirası','onTime',-43]].map(([label,kind,offset],i)=>{
        const date=shift(today,0,offset);
        return {key:'demo'+i,kind,label,date,dueDate:date,priority:'medium'};
    }) : [];
    const overdue=pending.filter(p=>p.date<today).map(p=>({key:'pending'+p.id,kind:'overdue',correctablePlanId:p.id,
        label:p.name,priority:p.importanceLevel,date:p.date,dueDate:p.date}));
    const weights={onTime:[3,5,8],late:[-3,-6,-10],postponed:[-2,-4,-7],overdue:[-5,-10,-15]};
    const editable = new Set(pending.map(p=>p.id));
    const recent = events.map(e=>({...e,correctablePlanId:editable.delete(e.planId) && e.kind==='postponed'?e.planId:null}));
    const effects=[...overdue,...recent.filter(e=>e.date>=shift(today,0,-89) && e.date<=today),...sample]
        .map(e=>({...e,points:weights[e.kind][['low','medium','high'].indexOf(e.priority)]}));
    if (!effects.length) return {effects};
    const count=kind=>effects.filter(e=>e.kind===kind).length;
    const rawScore=70+effects.reduce((sum,e)=>sum+e.points,0);
    return {rawScore,score:Math.min(100,Math.max(0,rawScore)),onTimePayments:count('onTime'),
        latePayments:count('late'),postponements:count('postponed'),overduePayments:overdue.length,effects};
}

function demoImport() {
    page(element('p','Hesap oluşturup giriş yaptıktan sonra PDF veya CSV ekstrelerini ve PNG ya da JPG fişlerini yükleyebilirsin. İşlemleri kaydetmeden önce inceleyip onaylarsın.'),
        element('p','Demoda eklediğin kayıtlar hesabına taşınmaz.'),
        actions(action('Demoya dön',closeFlow),action('Hesap oluştur',()=>{
            logout();
            setRegistration(true);
            $('login').elements.namedItem('name').focus();
        },true)));
}
