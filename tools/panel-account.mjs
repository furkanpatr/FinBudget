// Optional integration scenario for test-panel.mjs. Use only with an isolated test database.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

export async function isolatedServer() {
    const db = process.env.FINBUDGET_TEST_CONNECTION;
    if (!/^Host=127\.0\.0\.1;Port=\d+;Username=postgres;Database=finbudget_automated_test;Password=[a-f0-9]{32}$/.test(db))
        throw Error('Temporary PostgreSQL fixture required');
    const child = spawn('dotnet',['bin/Debug/net10.0/FinBudget.Api.dll','--urls','http://127.0.0.1:0'],{
        windowsHide:true,env:{...process.env,ASPNETCORE_ENVIRONMENT:'Testing',DOTNET_ENVIRONMENT:'Testing',
            ConnectionStrings__DefaultConnection:db, Jwt__Key:crypto.randomUUID(),Logging__LogLevel__Default:'Information'}
    });
    const timeout = setTimeout(()=>child.kill(),30000);
    for await (const line of createInterface({input:child.stdout})) {
        const match = line.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/);
        if (!match) continue;
        clearTimeout(timeout);
        child.stdout.resume();
        return {url:match[1],stop:()=>child.kill()};
    }
    throw Error('Isolated API did not start');
}

export async function accountScenario() {
    const check = (ok,label)=>{if (!ok) throw Error(label);};
    async function waitFor(predicate,label) {
        for (let n=0;n<200;n++) {
            if (predicate()) return;
            await new Promise(resolve=>setTimeout(resolve,20));
        }
        throw Error(label);
    }
    const ready = ()=>waitFor(()=>!$('content').hidden && !$('content').inert && $('score').textContent!=='…' && $('count').textContent!=='','panel ready');
    const menu = ()=>[...$('sections').children].map(b=>b.textContent).join('|');
    async function insert(expense) {
        $('addAction').click();
        $(expense?'addExpense':'addIncome').click();
        await waitFor(()=>$('editor').open && !$('save').disabled,'open entry');
        $('category').value='1';
        $('amount').value=expense?'100,01':'500,01';
        if (expense) {
            $('place').value='Parity';
            $('parts').value='3';
            $('parts').dispatchEvent(new Event('input'));
        }
        $('save').click();
        await waitFor(()=>!$('editor').open,'save entry');
        await ready();
    }
    const email = crypto.randomUUID()+'@example.invalid', password = crypto.randomUUID();
    const login = async(address=email)=>{
        $('login').elements.email.value=address;
        $('login').elements.password.value=password;
        $('login').requestSubmit();
        await ready();
    };
    $('demo').click();
    await ready();
    const labels = menu();
    const base = ['income','expense','net'].map(id=>$(id).textContent);
    await insert(false);
    await insert(true);
    check($('income').textContent===money(39000.01) && $('installments').textContent.includes(money(33.34)),'demo shares');
    $('importFile').click();
    check(!workspace.querySelector('input[type=file]') && workspace.textContent.includes('PNG'),'upload blocked');
    [...workspace.querySelectorAll('button')].find(b=>b.textContent==='Hesap oluştur').click();
    $('login').elements.namedItem('name').value='Panel';
    $('login').elements.surname.value='Test';
    check(!$('login').elements.phone.required && !$('passwordHint').hidden,'optional phone');
    $('showPassword').click();
    check($('loginPassword').type==='text','show password');
    await login();
    check($('loginPassword').type==='password','password hidden');
    check(labels===menu() && $('demoNote').hidden && $('importHint').hidden,'menu parity');
    check($('count').textContent==='0' && $('net').textContent===money(0) && $('score').textContent==='—','account isolation');
    await waitFor(()=>!$('bell').disabled,'account inbox');
    check($('unread').hidden && !$('alerts').querySelector('.alertItem'),'empty account');
    $('importFile').click();
    const accept = workspace.querySelector('input[type=file]').accept;
    check(['.pdf','.png','.csv','.jpg'].every(ext=>accept.includes(ext)),'account upload');
    $('flowClose').click();
    await insert(false);
    await insert(true);
    const verify = ()=>check($('income').textContent===money(500.01) && $('expense').textContent===money(33.34) &&
        $('net').textContent===money(466.67) && $('count').textContent==='2','account shares');
    verify();
    await waitFor(()=>$('payments').textContent.includes('Tüm ödemeler'),'overview payments');
    const createPlan = await api('future-payments','POST',{categoryId:1,paymentMethodId:1,importanceLevel:'medium',
        amount:40,plannedDate:shift(today,0,1)},request.signal);
    await load(month);
    await waitFor(()=>!$('bell').disabled,'new payment reminder');
    check($('unread').textContent==='1' && $('alerts').textContent.includes('Yarın ödenecek'),'payment alert');
    $('bell').click();
    $('readAll').click();
    $('closeInbox').click();
    check($('ledger').getClientRects().length && $('upcoming').getClientRects().length,'combined account overview');
    for (const id of ['settings','budgets','discipline']) {
        document.querySelector('[data-target="'+id+'"]').click();
        await waitFor(()=>!$('viewBody').textContent.includes('Yükleniyor'),'load '+id);
        check(!$('viewBody').textContent.includes('Tekrar dene') && document.documentElement.scrollWidth<=innerWidth,'view '+id);
    }
    $('logout').click();
    await login(email.toUpperCase());
    verify();
    await waitFor(()=>!$('bell').disabled,'read after login');
    check($('unread').hidden && $('alerts').textContent.includes('Yarın ödenecek'),'read persisted');
    await api('future-payments/'+createPlan.id+'/postpone','PATCH',{newPlannedDate:shift(today,0,3)},request.signal);
    await load(month);
    await waitFor(()=>!$('bell').disabled,'postpone reminder');
    check($('alerts').textContent.includes('3 gün kaldı') && !$('unread').hidden,'new reminder');
    await api('future-payments/'+createPlan.id+'/pay','PATCH',{date:today},request.signal);
    await load(month);
    await waitFor(()=>!$('bell').disabled,'paid reminder');
    check(!$('alerts').textContent.includes('3 gün kaldı') && $('alerts').textContent.includes('5 puan yükseldi'),'paid and score');
    $('logout').click();
    $('demo').click();
    await ready();
    check(['income','expense','net'].every((id,i)=>$(id).textContent===base[i]),'demo reset');
    document.title='PASS';
}
