import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const asset=name=>readFileSync(new URL('../wwwroot/'+name,import.meta.url),'utf8');
const shift=asset('panel.js').match(/function shift\([\s\S]*?\n}/)[0];
const month='2028-01-01';
const env={today:'2028-01-31',URLSearchParams,structuredClone};
const createDemo=runInNewContext(shift+'\n'+asset('demo.js')+'\ncreateDemo',env);
const totalCents=asset('panel.js').match(/const totalCents = [^;]+;/)[0];
const insights=runInNewContext(shift+'\n'+totalCents+'\n'+asset('insights.js')+
    '\n({limitWarning,subscriptionSummary,goalProgress})');
assert.equal(insights.goalProgress(-500,1000).gap,1500);
assert.equal(insights.goalProgress(9999,10000).percent,99);
assert.equal(insights.goalProgress(10000,10000).achieved,true);
assert.equal(insights.goalProgress(15000,10000).percent,100);
const monthlyPlan={automatic:true,isActive:true,amount:49.99,nextDueDate:'2028-01-31'};
const subscriptions=insights.subscriptionSummary([monthlyPlan,{...monthlyPlan,isActive:false},
    {...monthlyPlan,automatic:false},{...monthlyPlan,nextDueDate:'2028-03-01'}],'2028-01-31');
assert.equal(subscriptions.annual,119976);
assert.equal(subscriptions.renewals.length,1);
assert.equal(insights.limitWarning({amount:100,spentAmount:79.99}),'');
assert.match(insights.limitWarning({amount:100,spentAmount:80}),/yaklaştın/);
assert.match(insights.limitWarning({amount:100,spentAmount:100}),/ulaşıldı/);
assert.match(insights.limitWarning({amount:100,spentAmount:100.01}),/aşıldı/);
{
    const ledger=createDemo(month,null);
    const copy=items=>ledger('budget-limits/copy','POST',{period:month,items});
    for(const categoryId of [1,2,3]) await ledger('budget-limits','POST',{categoryId,period:'2027-12-01',amount:50});
    await ledger('budget-limits','POST',{categoryId:1,period:month,amount:45});
    const item={categoryId:2,amount:80.01};
    for(const bad of [{categoryId:1,amount:50},item,{categoryId:3,amount:1.234}])
        await assert.rejects(copy([item,bad]));
    assert.equal(ledger.snapshot().budgets.length,4);
    await copy([item]);
    await assert.rejects(copy([item]));
    assert.deepEqual(ledger.snapshot().budgets.slice(3).map(b=>b.amount),[45,80.01]);
}
const dashboard='dashboard?month='+month;
const score='reports/financial-discipline-score';
let api=createDemo(month,null);
const reload=()=>{ api=createDemo(month,JSON.parse(JSON.stringify(api.snapshot()))); };
const save=(path,data,key)=>api(path,'POST',data,key);
const pending=()=>api('future-payments?status=pending');
{
    const [documents,rowIds]=runInNewContext(asset('local-vault.js')+'\n[localDocumentExpenses,localDocumentRowIds]',
        {TextEncoder,URL,crypto,location:{href:'https://localhost/'}});
    const id='ab'.repeat(32), other='cd'.repeat(32);
    const first={row:1,date:month,place:' Market ',amount:325.75,categoryId:1,paymentMethodId:1};
    const second={...first,row:2,amount:750,place:'Servis'};
    const [a,b,c]=await rowIds(id,[first,second,first]);
    assert.notEqual(a,c);
    const ambiguous={...first,review:true,credit:true};
    const [plus,minus]=await rowIds(id,[ambiguous,{...ambiguous,credit:false}]);
    assert.notEqual(plus,minus);
    assert.notEqual(plus,a);
    assert.equal((await rowIds(id,[{...ambiguous,credit:false}]))[0],minus);
    assert.equal((await rowIds(id,[second]))[0],b);
    assert.equal((await rowIds(id,[second,first]))[1],a);
    let saved=createDemo(month,null).snapshot();
    const get=async hash=>structuredClone(await documents(createDemo(month,saved),saved,'document-expenses/'+hash,'GET'));
    const post=async (rows,documentId=id)=>{
        const ledger=createDemo(month,saved);
        const ids=await rowIds(documentId.toLowerCase(),rows);
        rows=rows.map((item,i)=>({rowId:ids[i],...item}));
        const result=await documents(ledger,saved,'document-expenses','POST',{documentId,rows});
        saved=JSON.parse(JSON.stringify(ledger.snapshot()));
        return result.createdCount;
    };
    assert.deepEqual(await get(id),{imported:[],sourceIds:[],existing:[]});
    await assert.rejects(post([first],'invalid'));
    await assert.rejects(post([]));
    await assert.rejects(post(Array(501).fill(first)));
    await assert.rejects(post([first,{...first,separatePurchase:true}]),/iki kez/);
    await assert.rejects(post([first,{...first,row:2}]),/aynı tarih/);
    for(const bad of [{amount:1.005},{amount:0},{date:'2028-02-30'},{categoryId:0},{paymentMethodId:9},{rowId:'bad'},
        {row:0},{row:1.5},{place:' '},{place:'x'.repeat(101)}])
        await assert.rejects(post([first,{...second,...bad}]));
    assert.deepEqual(await get(id),{imported:[],sourceIds:[],existing:[]});
    await assert.rejects(post([{...first,remember:true},{...second,amount:0}]));
    assert.equal(saved.merchantRules,undefined);
    const original=saved;
    await post([{...first,place:'  özel  iş ',remember:true},second]);
    assert.equal(saved.version,3);
    assert.deepEqual((await get(other)).merchantRules,[['ÖZEL İŞ',1]]);
    assert.throws(()=>createDemo(month,{...saved,merchantRules:[['ALFA',500]]}));
    const ruleLedger=createDemo(month,saved);
    await ruleLedger('merchant-rules','DELETE',{name:'ÖZEL İŞ'});
    assert.deepEqual(ruleLedger.snapshot().merchantRules,[]);
    saved=original;
    assert.equal(await post([{...first,raw:'secret-document'},second]),2);
    assert.ok(!JSON.stringify(saved).includes('secret-document'));
    assert.deepEqual((await get(id)).imported,[a,b]);
    await assert.rejects(post([{...second,row:1,amount:123.01,rowId:b,separatePurchase:true}]),/zaten/);
    assert.deepEqual((await get(other)).imported,[]);
    assert.deepEqual((await get(id)).existing.map(x=>[x.place,x.amount]),[['Market',325.75],['Servis',750]]);
    await assert.rejects(post([{...first,separatePurchase:true}],id.toUpperCase()),/zaten/);
    await assert.rejects(post([first],other),/aynı tarih/);
    assert.equal(await post([{...first,separatePurchase:true}],other),1);
    assert.equal(await post([{...second,row:3,amount:0.01},{...second,row:4,amount:0.01,separatePurchase:true}]),2);
    const restored=createDemo(month,saved);
    const single=createDemo(month,null);
    for(const item of saved.expenses) {
        const {amount,place,date,categoryId,paymentMethodId}=item;
        await single('expenses','POST',{amount,place,date,categoryId,paymentMethodId});
    }
    assert.deepEqual(await restored('expenses'),await single('expenses'));
    await restored('expenses/'+saved.expenses[0].id,'DELETE');
    saved=restored.snapshot();
    await assert.rejects(post([{...first,separatePurchase:true}]),/zaten/);
    saved.requests.push(['expenses/document/'+id+'/1',saved.expenses[0].id]);
    await assert.rejects(get(id),/eski sürümde/);
    await assert.rejects(post([second]),/eski sürümde/);
    assert.equal((await get(other)).imported.length,1);

    saved=createDemo(month,null).snapshot();
    const incoming={row:2,date:month,place:' Market ',amount:325.75,categoryId:5,income:true};
    const [credit]=await rowIds(id,[incoming]);
    assert.notEqual(credit,a);
    assert.deepEqual([...await rowIds(id,[incoming,first])],[credit,a]);
    for(const bad of [{income:'false'},{amount:1.005},{amount:0},{categoryId:0},{date:'2028-02-31'}])
        await assert.rejects(post([first,{...incoming,...bad}]));
    await assert.rejects(post([incoming,{...first,paymentMethodId:0}]));
    await assert.rejects(post([incoming,{...incoming,row:3}]),/aynı tarih ve tutarda gelir/);
    assert.deepEqual(await get(id),{imported:[],sourceIds:[],existing:[]});
    assert.equal(await post([first,incoming]),2);
    assert.deepEqual((await get(id)).imported,[a,credit]);
    assert.deepEqual((await get(id)).existing.filter(x=>x.income),[{date:month,amount:325.75,income:true}]);
    assert.equal(saved.incomes[0].description,'Market');
    assert.equal(saved.incomes[0].incomeCategoryId,5);
    assert.ok(!('paymentMethodId' in saved.incomes[0]));
    await assert.rejects(post([incoming],other),/aynı tarih ve tutarda gelir/);
    await assert.rejects(post([{...incoming,separatePurchase:true}]),/zaten/);
    assert.equal(await post([{...incoming,separatePurchase:true}],other),1);
    const mixed=createDemo(month,saved);
    const totals=await mixed(dashboard);
    assert.equal(totals.income,651.50);
    await mixed('incomes/'+saved.incomes[0].id,'DELETE');
    saved=mixed.snapshot();
    await assert.rejects(post([{...incoming,separatePurchase:true}]),/zaten/);

    saved=createDemo(month,null).snapshot();
    assert.equal(saved.version,1);
    assert.deepEqual(createDemo(month,saved).snapshot(),saved);
    const internal={row:3,internal:true,date:month,amount:0.01,place:'Aktarım',sourceId:'e'.repeat(64)};
    for(const bad of [{internal:1},{date:'2028-02-31'},{amount:0.012},{amount:0},{sourceId:'raw'}])
        await assert.rejects(post([first,{...internal,...bad}]));
    assert.deepEqual(saved,createDemo(month,null).snapshot());
    const pair=[internal,{...internal,row:4,income:true,sourceId:'f'.repeat(64)}];
    await post(pair);
    assert.equal(saved.version,2);
    assert.throws(()=>createDemo(month,{...saved,version:1}));
    assert.throws(()=>createDemo(month,{...saved,internalTransfers:undefined}));
    assert.throws(()=>createDemo(month,{...saved,documentBatches:undefined}));
    const own=createDemo(month,saved);
    assert.deepEqual(await own(dashboard),await createDemo(month,null)(dashboard));
    assert.equal((await own('internal-transfers')).length,2);
    assert.equal((await get(id)).existing.filter(e=>e.internal).length,2);
    await assert.rejects(post([internal],other),/aynı tarih/);
    await assert.rejects(post([{...internal,amount:0.02}],other),/aktarılmış/);
    await assert.rejects(post([{...internal,separatePurchase:true}]),/zaten/);
    const [batch]=await own('document-batches');
    assert.equal(batch.internalCount,2);
    assert.equal(batch.date,env.today);
    assert.equal((await own('document-batches/'+batch.id,'DELETE')).removedCount,2);
    await assert.rejects(own('document-batches/'+batch.id,'DELETE'));
    saved=own.snapshot();
    assert.equal(saved.version,2);
    assert.deepEqual(await get(id),{imported:[],sourceIds:[],existing:[]});
    const purchase={...first,sourceId:'b'.repeat(64)};
    const linked={...second,row:5};
    await post([...pair,purchase,incoming,linked]);
    for(const bad of [{internalTransfers:[{...saved.internalTransfers[0],amount:1.001}]},
        {documentBatches:[{...saved.documentBatches[0],entries:[]}]},{requests:[]}])
        assert.throws(()=>createDemo(month,{...saved,...bad}));
    const edited=createDemo(month,saved);
    await edited('expenses/'+saved.expenses[0].id,'PUT',{...saved.expenses[0],amount:100.01});
    await edited('incomes/'+saved.incomes[0].id,'DELETE');
    const plan=await edited('future-payments','POST',{categoryId:1,amount:750,paymentMethodId:1,
        importanceLevel:'medium',plannedDate:month});
    await edited('future-payments/'+plan.id+'/pay','PATCH',{date:month,existingExpenseId:saved.expenses[1].id});
    saved=edited.snapshot();
    await assert.rejects(post([purchase],other),/aktarılmış/);
    const undo=createDemo(month,JSON.parse(JSON.stringify(saved)));
    const [summary]=await undo('document-batches');
    assert.equal(summary.protectedCount,3);
    assert.equal(summary.count,5);
    const result=await undo('document-batches/'+summary.id,'DELETE');
    assert.equal(result.removedCount,2);
    assert.equal(result.protectedCount,3);
    saved=undo.snapshot();
    assert.equal(saved.expenses[0].amount,100.01);
    assert.equal(saved.expenses[1].futurePaymentId,plan.id);
    assert.equal(saved.incomes.length,0);
    assert.equal((await get(id)).imported.length,3);
    await post(pair);
    assert.equal((await get(id)).imported.length,5);
}
{
    const ledger=createDemo(month,null);
    const {expenseCategories:out,incomeCategories:inc}=await ledger(dashboard);
    for(const [rows,old,count] of [
        [out,['Yemek','Ulaşım','Kira','Fatura','Kişisel','Yatırım'],39],
        [inc,['Maaş','Freelance','Yatırım','Ek Gelir','Diğer'],17]
    ]) {
        assert.equal(rows.length,count);
        assert.equal(new Set(rows.map(r=>r.id)).size,count);
        assert.equal(new Set(rows.map(r=>r.name)).size,count);
        old.forEach((name,i)=>assert.equal(rows.find(r=>r.id===i+1).name,name));
    }
    const market=out.find(r=>r.name==='Market').id;
    const burs=inc.find(r=>r.name==='Burs').id;
    await ledger('incomes','POST',{amount:450,date:month,incomeCategoryId:burs});
    await ledger('budget-limits','POST',{amount:200,period:month,categoryId:market});
    const order={amount:100.01,date:month,installmentCount:1,paymentMethodId:1,categoryId:market};
    await ledger('expenses','POST',order,'receipt');
    const restored=createDemo(month,JSON.parse(JSON.stringify(ledger.snapshot())));
    await restored('expenses','POST',order,'receipt');
    assert.equal((await restored('incomes'))[0].incomeCategoryId,burs);
    assert.equal((await restored(dashboard)).income,450);
    assert.equal((await restored(dashboard)).categories[0].name,'Market');
    assert.equal((await restored('budget-limits'))[0].spentAmount,100.01);
    await assert.rejects(restored('expenses','POST',{...order,categoryId:999}));
}
assert.ok(createDemo(month)(dashboard,'GET').income>0);
assert.equal((await api(dashboard)).income,0);
assert.equal((await api(score)).effects.length,0);
assert.equal((await api(score)).score,undefined);
for (const path of ['accounts','cards','incomes','expenses','budget-limits','recurring-payments','future-payments'])
    assert.deepEqual(await api(path),[]);

const accountId=(await save('accounts',{name:'Hesap'})).id;
const cardId=(await save('cards',{name:'Kart'})).id;
await save('incomes',{amount:200.29,date:month,incomeCategoryId:1,accountId});
const purchase={amount:100.01,installmentCount:3,paymentMethodId:3,date:env.today,categoryId:1,cardId};
const expense=await save('expenses',purchase,'tekil');
await api('cards/'+cardId+'/archive','PATCH',{archived:true});
await api('savings-goals/'+month,'PUT',{amount:15.29});
const budget={amount:60.04,period:month,categoryId:1};
await save('budget-limits',budget);
await assert.rejects(save('budget-limits',budget));
reload();
assert.equal((await save('expenses',purchase,'tekil')).id,expense.id);
assert.equal((await api('expenses')).length,1);
assert.deepEqual(await api('cards'),[]);
assert.equal((await api('cards?includeArchived=true'))[0].name,'Kart');
assert.equal((await api(dashboard)).income,200.29);
assert.equal((await api(dashboard)).savingsGoal,15.29);
assert.equal((await api(dashboard+'&includeTrend=false')).trend.length,0);
const historyRows=(await api('dashboard?month=2028-03-01&includeTrend=true')).trend;
assert.equal(historyRows.length,6);
assert.equal(historyRows[3].income,200.29);
assert.equal(historyRows[3].savingsGoal,15.29);
assert.equal(historyRows[4].savingsGoal,null);
assert.deepEqual(Array.from(historyRows.slice(3),r=>r.amount),[33.34,33.34,33.33]);
assert.equal((await api('budget-limits'))[0].spentAmount,33.34);
const installments=[];
for (const period of [month,'2028-02-01','2028-03-01']) {
    const [row]=await api('dashboard/transactions?kind=expense&month='+period);
    assert.equal(row.cardName,'Kart');
    installments.push([row.displayDate,row.monthlyAmount]);
}
assert.deepEqual(installments,[['2028-01-31',33.34],['2028-02-29',33.34],['2028-03-31',33.33]]);
const original=api.snapshot();
for (const amount of [0,0.02,1.005,100000000,NaN]) await assert.rejects(save('expenses',{...purchase,amount}));
await assert.rejects(save('expenses',{...purchase,date:'2028-02-30'}));
assert.deepEqual(api.snapshot(),original);
for (const bad of [{version:2},{sequence:1},{expenses:[{...expense,amount:1.001}]},{cards:[]},{pending:null}])
    assert.throws(()=>createDemo(month,{...original,...bad}));
original.expenses[0].amount=1;
assert.equal((await api('expenses'))[0].amount,100.01);

const plan={categoryId:1,importanceLevel:'medium',amount:100.01,paymentMethodId:3,plannedDate:env.today};
const payment='future-payments/'+(await save('future-payments',plan)).id;
await api(payment+'/postpone','PATCH',{newPlannedDate:'2028-02-03'});
reload();
const effect=(await api(score)).effects[0];
assert.equal(effect.kind,'postponed');
await api(payment+'/undo-postpone/'+effect.key.slice(1),'PATCH');
assert.equal((await pending())[0].plannedDate,env.today);
await assert.rejects(api(payment+'/pay','PATCH',{date:env.today}));
for (const change of [{amount:100},{plannedDate:'2028-02-03'},{categoryId:2},{paymentMethodId:1}])
    await assert.rejects(api(payment+'/pay','PATCH',{date:env.today,existingExpenseId:expense.id,
        expectedPlan:{...plan,...change}}),/Ödeme planı değişti/);
assert.equal((await pending()).length,1);
await api(payment+'/pay','PATCH',{date:env.today,existingExpenseId:expense.id,expectedPlan:plan});
reload();
await assert.rejects(api(payment+'/pay','PATCH',{date:env.today}));
await assert.rejects(api('expenses/'+expense.id,'DELETE'));
assert.equal((await pending()).length,0);
assert.equal((await api('future-payments?status=paid'))[0].expenseId,expense.id);
assert.deepEqual((await api('future-payments/history')).map(h=>h.action),['paid','reversed','postponed']);
assert.equal((await api(score)).onTimePayments,1);
assert.equal((await api('expenses')).length,1);
const second=await save('future-payments',{...plan,amount:0.02});
const pay='future-payments/'+second.id+'/pay';
await assert.rejects(api(pay,'PATCH',{date:env.today,installmentCount:3}));
await api(pay,'PATCH',{date:env.today,installmentCount:2});
reload();
assert.equal((await api('budget-limits'))[0].spentAmount,33.35);

const regular={categoryId:2,amount:3.12,paymentMethodId:2,importanceLevel:'high',
    nextDueDate:env.today,frequency:'monthly',automatic:true,name:'Abonelik'};
{
    const annualLedger=createDemo(month,null);
    const path='recurring-payments';
    const plan={...regular,frequency:'yearly',amount:100.01,nextDueDate:'2028-02-29'};
    await assert.rejects(annualLedger(path,'POST',{...plan,frequency:'weekly'}));
    const {id}=await annualLedger(path,'POST',plan,'once');
    await annualLedger(path,'POST',plan,'once');
    const costs=insights.subscriptionSummary([{...regular,isActive:true},...await annualLedger(path)],env.today);
    assert.equal(costs.annual,13745);
    assert.equal(costs.monthly,1145);
    assert.equal(costs.renewals.length,2);
    await annualLedger(path+'/'+id,'PUT',{...plan,amount:100.02});
    const restored=createDemo(month,annualLedger.snapshot());
    assert.deepEqual((await restored(path))[0].priceHistory,[{date:env.today,amount:100.01,frequency:'yearly'}]);
    env.today='2028-02-29';
    const run=()=>restored(path+'/process-due?automaticOnly=true','POST');
    assert.equal((await run()).createdCount,1);
    assert.equal((await run()).createdCount,0);
    assert.equal((await restored(path))[0].nextDueDate,'2029-02-28');
    assert.equal((await restored('future-payments?status=pending'))[0].amount,100.02);
    env.today='2028-01-31';
}
await save('recurring-payments',regular);
await save('recurring-payments',{...regular,automatic:false,frequency:'weekly',name:'Haftalık'});
const processDue='recurring-payments/process-due';
const automatic=processDue+'?automaticOnly=true';
assert.equal((await save(automatic)).createdCount,1);
reload();
assert.equal((await save(automatic)).createdCount,0);
assert.equal((await save(processDue)).createdCount,1);
assert.equal((await save(processDue)).createdCount,0);
assert.equal((await api('recurring-payments'))[1].nextDueDate,'2028-02-07');
const monthly=createDemo(month,api.snapshot());
env.today='2028-02-29';
assert.equal((await monthly(automatic,'POST')).createdCount,1);
env.today='2028-03-31';
assert.equal((await monthly(automatic,'POST')).createdCount,1);
reload();
assert.equal((await save(automatic)).createdCount,2);
assert.deepEqual((await pending()),await monthly('future-payments?status=pending'));
assert.deepEqual((await pending()).map(p=>p.plannedDate),['2028-01-31','2028-01-31','2028-02-29','2028-03-31']);
assert.equal((await api('recurring-payments'))[0].nextDueDate,'2028-04-30');
reload();
assert.equal((await save(automatic)).createdCount,0);
const annual=await save('recurring-payments',{...regular,frequency:'yearly',automatic:false,nextDueDate:'2028-02-29'});
await save(processDue);
assert.equal((await api('recurring-payments')).find(p=>p.id===annual.id).nextDueDate,'2029-02-28');
const overdue=(await pending()).find(p=>p.recurringPaymentId===annual.id);
await api('future-payments/'+overdue.id+'/pay','PATCH',{date:env.today});
reload();
assert.equal((await api(score)).latePayments,1);
assert.equal((await api('future-payments/history?limit=1&offset=1'))[0].futurePaymentId,second.id);
console.log('Local ledger PASS');
