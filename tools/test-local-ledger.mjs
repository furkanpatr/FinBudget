import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const asset=name=>readFileSync(new URL('../wwwroot/'+name,import.meta.url),'utf8');
const shift=asset('panel.js').match(/function shift\([\s\S]*?\n}/)[0];
const month='2028-01-01';
const env={today:'2028-01-31',URLSearchParams,structuredClone};
const createDemo=runInNewContext(shift+'\n'+asset('demo.js')+'\ncreateDemo',env);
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
    assert.deepEqual(await get(id),{imported:[],existing:[]});
    await assert.rejects(post([first],'invalid'));
    await assert.rejects(post([]));
    await assert.rejects(post(Array(501).fill(first)));
    await assert.rejects(post([first,{...first,separatePurchase:true}]),/iki kez/);
    await assert.rejects(post([first,{...first,row:2}]),/aynı tarih/);
    for(const bad of [{amount:1.005},{amount:0},{date:'2028-02-30'},{categoryId:0},{paymentMethodId:9},{rowId:'bad'},
        {row:0},{row:1.5},{place:' '},{place:'x'.repeat(101)}])
        await assert.rejects(post([first,{...second,...bad}]));
    assert.deepEqual(await get(id),{imported:[],existing:[]});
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
await api(payment+'/pay','PATCH',{date:env.today,existingExpenseId:expense.id});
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
