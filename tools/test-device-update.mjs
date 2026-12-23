import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const hash=(bytes,format='base64')=>createHash('sha256').update(bytes).digest(format);
const read=name=>readFileSync(new URL('../artifacts/local/'+name,import.meta.url),'utf8');

// Simulate the build before the contact link and its mobile wrapping rule.
// Keep both versions in one origin without rewriting the distribution on disk.
export function updateFixture() {
    const worker=read('local-worker.js');
    const current=worker.match(/const current = prefix \+ '([a-f0-9]+)'/)[1];
    const original=worker.match(/^const assets = (.+);$/m)[1];
    const css=read('panel.css').replace('.privacyLink{display:inline-block;max-width:100%;overflow-wrap:anywhere;',
        '.privacyLink{display:inline-block;');
    const sheet='panel.css?v='+hash(css,'hex').slice(0,16);
    const files=new Map([['panel.css',css]]);
    for(const name of ['index.html','privacy.html','terms.html']) {
        let html=read(name).replace(/panel\.css\?v=[a-f0-9]+/,sheet);
        if(name==='privacy.html') html=html.replace(/<section class="infoContact">[\s\S]*?<\/section>/,'')
            .replace(/<a class="infoJump"[^>]*>[^<]*<\/a>/,'');
        files.set(name,html);
    }
    const assets={};
    for(const [url,digest] of Object.entries(JSON.parse(original))) {
        const file=url.split('?')[0];
        assets[file==='panel.css'?sheet:url]=files.has(file)?hash(files.get(file)):digest;
    }
    const template=readFileSync(new URL('./local-worker.js',import.meta.url),'utf8');
    const version=list=>hash(template+read('_headers')+JSON.stringify(list),'hex');
    assert.equal(version(JSON.parse(original)),current);
    const previous=version(assets);
    assert.notEqual(previous,current);
    files.set('local-worker.js',worker.replace(original,JSON.stringify(assets)).replace(current,previous));
    return {previous,current,sheet,files};
}

export async function seedUpdateData(run) {
    await run(`(async()=>{
        const save=(path,body,method='POST',key)=>api(path,method,body,new AbortController().signal,key);
        const cardId=(await save('cards',{name:'TestCard'})).id;
        const expense=await save('expenses',{amount:100.01,date:today,installmentCount:3,
            paymentMethodId:3,categoryId:1,cardId,place:'Test'},'POST','update-expense');
        await save('budget-limits',{amount:60.04,period:current,categoryId:1});
        await save('savings-goals/'+current,{amount:15.29},'PUT');
        const plan=await save('future-payments',{categoryId:1,importanceLevel:'medium',
            amount:100.01,paymentMethodId:3,plannedDate:today});
        await save('future-payments/'+plan.id+'/pay',{date:today,existingExpenseId:expense.id},'PATCH');
        await save('recurring-payments',{categoryId:2,amount:3.12,paymentMethodId:2,importanceLevel:'high',
            nextDueDate:today,frequency:'monthly',automatic:true,name:'TestPlan'});
        await save('recurring-payments/process-due?automaticOnly=true',null);
    })()`);
}

export async function updateState(run) {
    return run(`(async()=>{
        const get=path=>api(path,'GET',null,new AbortController().signal);
        const months=await Promise.all([0,1,2].map(n=>get('dashboard?month='+shift(current,n))));
        return {
            identity:$('identity').textContent, expires:localVault.expires,
            income:months[0].income, goal:months[0].savingsGoal,
            installments:months.map(m=>m.installments.map(x=>x.amount)),
            accounts:await get('accounts'), cards:await get('cards'), budgets:await get('budget-limits'),
            paid:await get('future-payments?status=paid'), pending:await get('future-payments?status=pending'),
            history:await get('future-payments/history'), recurring:await get('recurring-payments'),
            expenses:await get('expenses'), incomes:await get('incomes'),
            batches:await get('document-batches'),transfers:await get('internal-transfers')
        };
    })()`);
}

// Exercise Chrome's own install, waiting and activation lifecycle, without skipWaiting.
export async function exerciseUpdate({fixture,run,send,wait,until,opened,base,raw}) {
    const expected=await updateState(run);
    assert.equal(expected.income,345.67);
    assert.equal(expected.goal,15.29);
    assert.deepEqual(expected.installments,[[33.34],[33.34],[33.33]]);
    assert.equal(expected.budgets[0].spentAmount,33.34);
    assert.equal(expected.expenses.length,4);
    assert.equal(expected.batches.length,4);
    assert.equal(expected.transfers.length,1);
    assert.equal(expected.transfers[0].amount,95.12);
    assert.equal(expected.incomes.length,3);
    assert.ok(expected.incomes.some(e=>e.date==='2020-03-04' && e.amount===25.10 &&
        e.description==='Transfer' && e.incomeCategoryId===5));
    assert.ok(expected.expenses.some(e=>e.date==='2020-03-03' && e.amount===100.01 &&
        e.place==='Giden havale' && e.paymentMethodId===2));
    assert.ok(expected.incomes.some(e=>e.date==='2020-03-03' && e.amount===100.01 &&
        e.description==='Gelen EFT' && e.incomeCategoryId===5));
    for(const name of ['paid','pending','history','recurring','cards'])
        assert.equal(expected[name].length,1,name);
    const snapshot=()=>run('localVault.backup().then(b=>b.text())');
    const verify=async(records=expected,ciphertext=raw)=>{
        assert.deepEqual(await updateState(run),records);
        assert.ok(await snapshot()===ciphertext,'Encrypted snapshot changed');
    };
    const update=()=>run(`(async()=>{
        const reg=await navigator.serviceWorker.ready;
        const result=new Promise(resolve=>reg.addEventListener('updatefound',()=>{
            const incoming=reg.installing;
            const check=()=>{if(['installed','redundant'].includes(incoming.state)) resolve(incoming.state);};
            incoming.addEventListener('statechange',check);
            check();
        },{once:true}));
        await reg.update();
        return result;
    })()`);
    const stylesheet=()=>run("document.querySelector('link[rel=stylesheet]').getAttribute('href')");
    const offline=value=>send('Network.emulateNetworkConditions',{offline:value,latency:0,downloadThroughput:0,uploadThroughput:0});
    const cacheNames=()=>run("caches.keys().then(keys=>keys.filter(k=>k.startsWith('finbudget-local:')))");
    const oldSheet=await stylesheet();
    assert.equal(oldSheet,'./'+fixture.sheet);
    assert.ok((await cacheNames()).some(k=>k.endsWith(fixture.previous)));
    await offline(false);
    fixture.stage='broken';
    assert.equal(await update(),'redundant');
    assert.ok(fixture.interrupted);
    await offline(true);
    const time=await run('performance.timeOrigin');
    await send('Page.reload');
    await until(()=>run('performance.timeOrigin!=='+time+' && document.readyState==="complete"').catch(()=>false));
    await opened();
    assert.equal(await stylesheet(),oldSheet);
    await verify();

    fixture.stage='current';
    await offline(false);
    assert.equal(await update(),'installed');
    await wait('navigator.serviceWorker.ready.then(r=>!!r.waiting)');
    await verify();
    // A user can still edit data in the old tab while an update is waiting.
    await run("api('incomes','POST',{amount:0.01,date:today,incomeCategoryId:1},new AbortController().signal,'last-edit')");
    const finalState=await updateState(run),finalBytes=await snapshot();
    assert.equal(finalState.income,345.68);
    assert.equal(finalState.incomes.length,4);
    assert.ok(finalBytes!==raw);
    // Release the old client outside the worker scope. A navigation racing activation
    // can still get the old shell, so wait for the registered worker to finish.
    const activation=new URL('/activation',base).href;
    await send('Page.navigate',{url:activation});
    await until(()=>run("location.pathname==='/activation' && document.readyState==='complete'").catch(()=>false));
    await until(()=>run("navigator.serviceWorker.getRegistration("+JSON.stringify(base)+
        ").then(r=>!r.waiting && r.active?.state==='activated')"));
    // No static asset may fall back to the network during the cold start.
    fixture.stage='disconnected';
    await send('Page.navigate',{url:'about:blank'});
    await wait("location.href==='about:blank'");
    await offline(true);
    await send('Page.navigate',{url:base});
    await until(()=>run("location.href==="+JSON.stringify(base)+" && document.readyState==='complete'").catch(()=>false));
    await opened();
    assert.notEqual(await stylesheet(),oldSheet);
    const names=await cacheNames();
    assert.equal(names.length,1);
    assert.ok(names[0].endsWith(fixture.current));
    await verify(finalState,finalBytes);
    console.log('PASS interrupted install, offline upgrade, identical vault and session',
        fixture.previous.slice(0,12),'->',fixture.current.slice(0,12));
    return expected;
}
