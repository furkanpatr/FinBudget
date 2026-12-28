// Run with node tools/test-panel.mjs [chrome-path]. No API or database required.
import {createServer,request as forward} from 'node:http';
import {isolatedServer,accountScenario} from './panel-account.mjs';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

async function scenario() {
    const check = (condition, message) => { if (!condition) throw Error(message); };
    const rows = [{id:7,name:'Test'}];
    const posts = [];
    const edits = [];
    const mutations = [];
    const plan = {id:42,categoryId:7,paymentMethodId:3,amount:90,status:'pending',plannedDate:'2028-03-01',importanceLevel:'medium'};
    const row = {row:2,amount:90,date:'2028-03-01',place:'Test',token:'original',installmentCount:1,
        installmentNumber:1,paymentMethodId:3,futurePayments:[{...plan,date:plan.plannedDate}],existingExpenses:[]};
    let selected, registered = false;
    let mockScore = {score:70,onTimePayments:1,latePayments:1,postponements:0,overduePayments:0};
    const changes = [];
    const pushCalls = [];
    const fakeSub = {endpoint:'https://web.push.apple.com/Q-illustrative-only-test-subscription',unsubscribe:async()=>true};
    const registrations=[];
    let permissionRequests=0;
    Object.defineProperty(window,'Notification',{value:{permission:'default',requestPermission:async()=>{permissionRequests++;return 'granted';}}});
    Object.defineProperty(window,'PushManager',{value:class {}});
    Object.defineProperty(navigator,'serviceWorker',{value:{
        getRegistration:async()=>null,register:async(url,{scope})=>{
            registrations.push({url,scope});
            return {active:{state:'activated'},
                pushManager:{getSubscription:async()=>null,subscribe:async options=>{
                    check(options.userVisibleOnly && options.applicationServerKey.length===65,'push options');
                    return fakeSub;
                }}};
        }
    }});
    window.fetch = async (path, init) => {
        if (path==='/api/push/key') return Response.json({publicKey:'A'.repeat(87)});
        if (path==='/api/push/test') {
            check(!init.headers.Authorization,'no login for test');
            pushCalls.push(JSON.parse(init.body).endpoint);
            return new Response(null,{status:202});
        }
        if (path==='/api/auth/register') {
            const body = JSON.parse(init.body);
            registered = body.name==='Test' && body.surname==='User' && body.phone==='0000000000';
            return Response.json({id:1},{status:201});
        }
        if (path==='/api/auth/login') return Response.json({id:44,token:'test',email:'test@example.org'});
        check(init.headers.Authorization==='Bearer test','auth');
        if (path==='/api/reports/financial-discipline-score') return mockScore ? Response.json(mockScore) : new Response(null,{status:500});
        if (path==='/api/budget-limits' && init.method==='GET') return Response.json([{id:1,categoryId:7,amount:90,spentAmount:110,period:month}]);
        if (path.endsWith('?includeArchived=true')) return Response.json([{id:8,name:'Deneme',archived:false}]);
        if (/^\/api\/(budget-limits|accounts|cards)/.test(path) && init.method && init.method!=='GET') {
            const body = JSON.parse(init.body || '{}');
            changes.push({path,method:init.method,...body});
            return Response.json({id:11,...body});
        }
        if (path.startsWith('/api/dashboard/transactions?')) {
            const expense = path.endsWith('kind=expense');
            check(path.includes('month='+month),'transaction month');
            const item = {id:20,displayDate:month,date:month,amount:100,monthlyAmount:100,incomeCategoryId:7,accountId:7};
            if (!expense) return Response.json([item]);
            const purchase = {...item,categoryId:7,place:'Market',paymentMethodId:3,cardId:9,accountId:null,
                installmentNumber:2,installmentCount:4,date:shift(month,-1),monthlyAmount:25};
            return Response.json([purchase,{...purchase,id:22,categoryId:8,place:'Diğer'},{...purchase,id:21,futurePaymentId:12}]);
        }
        if (/^\/api\/(incomes|expenses)\/20$/.test(path)) {
            edits.push({path,method:init.method,...JSON.parse(init.body || '{}')});
            return Response.json({});
        }
        if (path.startsWith('/api/dashboard?')) {
            selected = new URL(path,location.href).searchParams.get('month');
            return Response.json({...createDemo(selected)('dashboard?month='+selected,'GET'),incomeCategories:[...rows,{id:12,name:'Diğer'}],expenseCategories:[{id:7,name:'Kira'},{id:8,name:'Yemek'}],
                paymentMethods:[{id:1,name:'Nakit'},{id:3,name:'Kredi Kartı'}],income:posts.length*100});
        }
        if (path==='/api/recurring-payments/process-due?automaticOnly=true' && init.method==='POST')
            return Response.json({createdCount:0});
        if (path==='/api/accounts') return Response.json(rows);
        if (path==='/api/cards') return Response.json([{id:9,name:'Kart'}]);
        if (path==='/api/expense-imports/preview') {
            check(init.body.get('file').name.startsWith('test.'),'upload');
            return Response.json({categories:rows,reviewLines:[4],rows:[row,{...row,row:3,alreadyImported:true,token:null},
                {...row,row:5,token:'other'}]});
        }
        if (path==='/api/expense-imports/revise') {
            const data = JSON.parse(init.body);
            check(data.token==='original','revision');
            return Response.json({rows:[{...row,...data,token:'revised'}]});
        }
        if (path==='/api/future-payments?status=pending' || path==='/api/future-payments?status=pending&limit=51&offset=0') return Response.json([plan]);
        if (path==='/api/future-payments?status=paid&limit=51&offset=0') return Response.json(
            Array.from({length:51},(_,i)=>({...plan,id:100+i,status:'paid'})));
        if (path==='/api/future-payments?status=paid&limit=51&offset=50') return Response.json([{...plan,id:150,status:'paid'}]);
        if (path==='/api/future-payments/history?limit=51&offset=0' || path==='/api/recurring-payments' && init.method==='GET') return Response.json([]);
        if (path==='/api/expenses?amount='+plan.amount && init.method==='GET') return Response.json([{...plan,date:today,id:55,place:'Market'}]);
        if (!['/api/incomes','/api/expenses'].includes(path)) {
            mutations.push({path,...JSON.parse(init.body)});
            return Response.json({rows:[{created:true,futurePaymentId:42}]});
        }
        posts.push({path,...JSON.parse(init.body)});
        return new Response(null,{status:201});
    };
    const tick = ()=>new Promise(resolve=>setTimeout(resolve,10));
    async function checkNavigation() {
        const label = $('month').textContent;
        check(!$('trend') && $('next').disabled,'no trend, current month limit');
        $('prev').click();
        await tick();
        check($('month').textContent!==label && !$('next').disabled,'previous month');
        $('next').click();
        await tick();
        check($('month').textContent===label && $('next').disabled,'current month');
        $('prev').click();
        await tick();
        $('refresh').click();
        await tick();
        check($('month').textContent===label,'refresh');
    }
    $('demo').click();
    await tick();
    check(!$('actions').hidden && !$('demoNote').hidden,'demo');
    $('addAction').click();
    check($('importHint').innerText.includes('Kayıt sonrası'),'upload hint');
    const upload=$('importFile').getBoundingClientRect();
    check(upload.width>0 && upload.top>=0 && upload.bottom<=innerHeight &&
        $('importFile').innerText.includes('PNG') && $('importFile').innerText.includes('PDF'),'visible import');
    $('importFile').click();
    check(flow.open && workspace.textContent.includes('PDF') && workspace.textContent.includes('PNG') && !workspace.querySelector('input[type=file]'),'demo import gate');
    $('flowClose').click();
    check(!document.querySelector('.distribution,.rose') && !$('categories'),'distribution removed');
    check($('recent').children.length===6 && $('due').textContent===money(11230),'recent and due');
    check(monthFigures(0,104,0).rate==='—' && monthFigures(100,125,0).rate==='-%25' &&
        monthFigures(100,100,0).rate==='%0','savings boundaries');
    $('monthlySummary').querySelector('summary').click();
    await tick();
    const summaryTable = ()=>$('savingDetail').querySelector('table');
    check(summaryTable().rows[4].cells[2].textContent===$('net').textContent &&
        summaryTable().rows[3].cells[2].textContent===money(500),'demo monthly shares');
    await tick();
    check(document.querySelectorAll('.trendRow').length===6,'six monthly totals');
    check(document.querySelector('.goalHistory progress')?.max===1500000,'goal timeline');
    check(document.querySelector('.trendRow:last-child').textContent.includes($('expense').textContent),'trend monthly share');
    check($('monthlySummary').scrollWidth<=$('monthlySummary').clientWidth,'summary width');
    const previousNet=summaryTable().rows[4].cells[1].textContent;
    $('prev').click();
    await tick();
    check($('net').textContent===previousNet && $('monthlySummary').open,'previous summary');
    $('refresh').click();
    await tick();
    $('monthlySummary').open=false;
    $('bell').click();
    const inbox = $('inbox'), notes = $('alerts');
    check(inbox.matches(':popover-open') && inbox.scrollWidth<=inbox.clientWidth && inbox.getBoundingClientRect().right<=innerWidth,'inbox layout');
    for (const label of ['2 gün gecikti','Bugün son gün','Yarın ödenecek','3 gün kaldı','7 gün kaldı','5 puan düştü'])
        check(notes.textContent.includes(label),'missing reminder '+label);
    const before = Number($('unread').textContent);
    notes.querySelector('button').click();
    check(Number($('unread').textContent)===before-1 && document.activeElement.dataset.plan==='1','open payment');
    $('bell').click();
    $('readAll').click();
    check($('unread').hidden && !notes.querySelector('.fresh'),'read all');
    $('closeInbox').click();
    $('refresh').click();
    await tick();
    check($('unread').hidden,'read state after refresh');
    const wide = innerWidth>=961;
    const addRect=$('addAction').getBoundingClientRect();
    if (innerWidth<=980) check(Math.abs(addRect.left+addRect.width/2-document.documentElement.clientWidth/2)<2 &&
        addRect.bottom>innerHeight-85 && document.elementFromPoint(innerWidth/2,addRect.top+24)?.closest('#addAction'),'footer add '+JSON.stringify(addRect));
    $('prev').click();
    await tick();
    check($('upcoming').hidden && !$('due').textContent,'historical calendar');
    await load(shift(current,-7));
    check($('income').textContent===money(0) && $('expense').textContent===money(0) &&
        !$('upcoming').getClientRects().length,'empty demo month');
    $('refresh').click();
    await tick();
    check(!$('upcoming').hidden,'current calendar');
    $('kinds').children[1].click();
    check($('recent').querySelector('.incoming') && !$('recent').querySelector('.outgoing'),'income only');
    $('kinds').firstElementChild.click();
    if (wide) {
        $('recent').children[1].click();
        check(!flow.open && $('inspector').textContent.includes('Kitap alışverişi') &&
            $('inspector').getBoundingClientRect().left>$('ledger').getBoundingClientRect().right,'inline selection');
    }
    const sortLedger=value=>{
        $('ledgerSort').value=value;
        $('ledgerSort').dispatchEvent(new Event('change'));
    };
    sortLedger('highest');
    check($('recent').firstChild.textContent.includes(money(38500)),'highest first');
    sortLedger('lowest');
    check($('recent').firstChild.textContent.includes(money(500)),'sort by installment share');
    sortLedger('oldest');
    check($('recent').firstChild.textContent.includes('Ev kirası'),'oldest first');
    sortLedger('newest');
    $('search').value='maas hesabi';
    $('search').dispatchEvent(new Event('input'));
    check(!$('filterBar').hidden && $('filterLabel').textContent==='Gelir '+money(38500)+' · Gider '+money(10500),'account totals');
    check($('ledger').scrollWidth<=$('ledger').clientWidth,'filtered ledger width');
    $('kinds').children[2].click();
    check($('filterLabel').textContent==='Gider '+money(10500),'account expense only');
    $('clearFilter').click();
    check(!$('search').value && $('filterBar').hidden,'clear search and kind');
    $('search').value='ALISVERISI   KITAP';
    $('search').dispatchEvent(new Event('input'));
    check($('recent').children.length===1,'search');
    $('recent').firstChild.click();
    await tick();
    if (wide) check(!flow.open && $('inspector').textContent.includes(money(1300)),'filtered row');
    else {
        check(workspace.querySelector('details[open]') && flow.classList.contains('drawer'),'row drawer');
        check(!/Gelir ekle|Gider ekle/.test(workspace.innerText),'no add in detail');
        const bar=flow.querySelector('.flowTop');
        bar.setPointerCapture=()=>{};
        const move=(event,clientY)=>bar.dispatchEvent(new PointerEvent(event,{pointerId:4,isPrimary:true,clientY,bubbles:true}));
        move('pointerdown',30);move('pointermove',52);move('pointerup',52);
        check(flow.open && !flow.style.translate,'short swipe');
        move('pointerdown',30);move('pointermove',160);move('pointerup',160);
        check(!flow.open,'dismiss swipe');
        delete bar.setPointerCapture;
    }
    $('flowClose').click();
    check($('incomeCard').querySelector('svg') && $('expenseCard').querySelector('svg'),'stat icons');
    if(innerWidth<=980) {
        const nav=$('sections');
        check(getComputedStyle(nav).position==='fixed' && Math.abs(nav.getBoundingClientRect().bottom-innerHeight)<2,'bottom menu');
        check([...nav.children].every(b=>b.getBoundingClientRect().height>=44),'tap targets');
    }
    const visit = async id=>{
        document.querySelector('[data-target="'+id+'"]').click();
        await tick();
        check($('stats').hidden===(id!=='panel'),'summary visibility '+id);
        check(document.documentElement.scrollWidth<=innerWidth,'width '+id);
        check(document.querySelector('#sections [aria-current=page]').dataset.target===id,'navigation '+id);
    };
    check($('sections').children.length===4,'navigation');
    check(['stats','ledger','upcoming','plans'].every(id=>$(id).getClientRects().length),'combined overview');
    for (const id of ['budgets','settings','discipline']) {
        await visit(id);
        check(!$('viewBody').textContent.includes('Tekrar dene'),'demo '+id);
        if (id==='settings') {
            check(!pushCalls.length,'explicit opt in');
            // These are simulated browser capabilities, not physical-device delivery.
            Object.defineProperty(navigator,'userAgent',{configurable:true,value:'iPhone'});
            Object.defineProperty(navigator,'standalone',{configurable:true,value:false});
            await visit('settings');
            check($('browserReminders').textContent.includes('Ana Ekrana Ekle') &&
                !$('browserReminders').querySelector('button') && !permissionRequests,'Safari install instructions');
            Object.defineProperty(navigator,'standalone',{configurable:true,value:true});
            await visit('settings');
            check(!permissionRequests && !registrations.length,'standalone does not request permission on launch');
            $('browserReminders').querySelector('button').click();
            await tick();
            delete navigator.userAgent;
            delete navigator.standalone;
            check(permissionRequests===1 && registrations.length===1 &&
                registrations[0].scope==='/demo-reminders/' && registrations[0].url==='/push-worker.js?mode=demo' &&
                pushCalls[0]===fakeSub.endpoint,'isolated demo subscription');
            check(pushCalls.length===1 && $('browserReminders').textContent.includes('30 saniye sonrasına'),'test scheduled');
        }
    }
    check($('viewBody').textContent.includes('81 / 100'),'example score');
    const reason = document.querySelector('.scoreReason');
    check(reason.textContent.includes('86 → 81') && reason.textContent.includes('Ulaşım · Vadesi geçti')
        && reason.textContent.includes('−5'),'demo decline');
    check(document.querySelectorAll('.effectList .effectLine').length===6 &&
        document.querySelector('.effectList').textContent.includes('70 +20 −9 = 81'),'demo effects');
    check(reason.scrollWidth<=reason.clientWidth,'mobile score');
    const scoreDetails=document.querySelector('.effectDetails');
    if(innerWidth<=760){
        check(scoreDetails.open,'visible corrections');
        scoreDetails.querySelector('summary').click();
        check(!scoreDetails.open,'compact score');
        scoreDetails.querySelector('summary').click();
        check(scoreDetails.open,'expanded effects');
    }
    $('viewBody').querySelector('.primary').click();
    await tick();
    check(document.activeElement===$('upcoming') && !$('overview').hidden,'payments shortcut');
    await visit('panel');
    $('search').value='Kişisel';
    $('search').dispatchEvent(new Event('input'));
    check($('recent').children.length===2,'search by category');
    check($('filterLabel').textContent==='Gider '+money(1800),'category total uses monthly share');
    $('search').value='eşleşme yok';
    $('search').dispatchEvent(new Event('input'));
    check(!$('recent').querySelector('button') && !$('inspector').querySelector('dl'),'empty search');
    check(!$('filterLabel').textContent && !$('filterBar').hidden,'clear empty search without stale totals');
    $('search').value='';
    $('search').dispatchEvent(new Event('input'));
    check(document.documentElement.scrollWidth<=innerWidth,'dashboard width');
    $('expenseCard').click();
    await tick();
    if (wide) {
        check($('recent').children.length===5,'inline expenses');
        $('clearFilter').click();
        check($('recent').children.length===6,'reset filter');
    } else check(workspace.querySelectorAll('details').length===5 && workspace.querySelector('button'),'sample details');
    $('flowClose').click();
    await checkNavigation();
    await visit('panel');
    setTheme('light');
    check(!$('themeToggle').hidden,'theme on overview');
    $('themeToggle').click();
    check(getComputedStyle(document.documentElement).colorScheme==='dark','dark mode');
    $('themeToggle').click();
    check(getComputedStyle(document.documentElement).colorScheme==='light','light mode');
    await visit('settings');
    const chooseButton=async (root,label)=>{
        [...root.querySelectorAll('button')].find(b=>b.textContent===label).click();
        await tick();
    };
    check(!$('themeChoice') && $('themeToggle').hidden,'no theme settings');
    check(!$('accountControls').textContent.includes('Hesabımı sil'),'demo deletion hidden');
    await chooseButton($('accountControls'),'Rehberi aç');
    check(!$('firstSteps').hidden && $('firstSteps').querySelector('details').open,'welcome guide');
    await chooseButton($('firstSteps'),'Kapat');
    check($('firstSteps').hidden,'dismiss guide');
    await visit('settings');
    await chooseButton($('accountControls'),'Verilerimi indir');
    check(!workspace.querySelector('input'),'demo never asks password');
    await chooseButton(workspace,'Dosyaları hazırla');
    check(workspace.querySelectorAll('a[download]').length===2,'demo export');
    const example=await api('account/export','POST',{});
    check(example.demo && example.incomes.length===6,'all demo months');
    example.expenses[0].place='=1+1';
    check(transactionCsv(example).includes("'=1+1"),'escape CSV formulas');
    $('flowClose').click();
    await chooseButton($('accountControls'),'Demoyu sıfırla');
    await chooseButton(workspace,'Örnek verilere dön');
    check(!$('overview').hidden && !$('firstSteps').hidden && !mutations.length,'demo reset');
    await visit('settings');
    await visit('budgets');
    check(!/tahmin/i.test(bodyView.textContent) && bodyView.textContent.includes('harcandı'),'recorded spending only');
    const goalBox=()=>bodyView.querySelector('.goalPanel');
    check(goalBox().querySelector('progress').max===1500000,'demo goal');
    await chooseButton(goalBox(),'Hedefi düzenle');
    workspace.querySelector('input').value='100,55';
    await chooseButton(workspace,'Kaydet');
    await tick();
    check(goalBox().textContent.includes('Hedefe ulaştın'),'goal reached');
    await chooseButton(goalBox(),'Hedefi düzenle');
    await chooseButton(workspace,'Hedefi kaldır');
    await chooseButton(workspace,'Kaldırmayı onayla');
    await tick();
    check(!goalBox().querySelector('progress'),'goal cleared');
    await visit('settings');
    await chooseButton(bodyView,'Arşivle');
    await chooseButton(workspace,'Arşivle');
    const archive=bodyView.querySelector('.archive');
    check(archive && !archive.open && archive.textContent.includes('Maaş hesabı'),'collapsed archive');
    archive.querySelector('summary').click();
    await chooseButton(archive,'Geri al');
    await chooseButton(workspace,'Geri al');
    check(!bodyView.querySelector('.archive'),'restored');
    await visit('panel');
    const prior = $('expense').textContent;
    const priorIncome = $('income').textContent;
    const priorNet = Number($('net').textContent.replace(/[^0-9]/g,''));
    for (const kind of ['Income','Expense']) {
        $('add'+kind).click();
        await tick();
        const cancel = $('cancel').getBoundingClientRect(), save = $('save').getBoundingClientRect();
        check(getComputedStyle($('cancel')).whiteSpace==='nowrap' && cancel.height===save.height &&
            $('cancel').scrollWidth<=$('cancel').clientWidth && $('editor').scrollWidth<=$('editor').clientWidth,'cancel layout');
        const dateBox=$('date').getBoundingClientRect();
        const amountBox=$('amount').getBoundingClientRect();
        check(Math.abs(dateBox.right-amountBox.right)<2 && Math.abs(dateBox.left-amountBox.left)<2,'date alignment');
        $('amount').value='100,01';
        $('category').value='1';
        if (kind==='Expense') {
            $('place').value='Yeni gider';
            $('parts').value='3';
            $('parts').dispatchEvent(new Event('input'));
        }
        $('save').click();
        await tick();
        check(!$('editor').open,'save demo '+kind);
    }
    check($('savingDetail').querySelector('table').rows[4].cells[2].textContent===money((priorNet+6667)/100),'updated savings');
    check($('income').textContent===money(38600.01) && $('expense').textContent!==prior && $('installments').textContent.includes(money(33.34)),'demo money');
    await checkNavigation();
    check($('savingDetail').querySelector('table').rows[4].cells[2].textContent===money((priorNet+6667)/100),'updated savings');
    check($('income').textContent===money(38600.01) && !posts.length && !changes.length && !mutations.length,'demo isolation');
    $('search').value='Yeni gider';
    $('search').dispatchEvent(new Event('input'));
    async function selectDemoRow() {
        $('recent').firstChild.click();
        await tick();
    }
    async function demoAction(label) {
        const parent = flow.open ? workspace : $('inspector');
        const button = [...parent.querySelectorAll('button')].find(b=>b.textContent===label);
        check(button,'demo action '+label);
        button.click();
        await tick();
    }
    await selectDemoRow();
    await demoAction('Düzenle');
    $('amount').value='120';
    $('save').click();
    await tick();
    check($('installments').textContent.includes(money(40)),'demo edited');
    $('search').value='Yeni gider';
    $('search').dispatchEvent(new Event('input'));
    await selectDemoRow();
    await demoAction('Sil');
    await demoAction('Silmeyi onayla');
    check($('expense').textContent===prior && !edits.length,'demo delete');
    $('logout').click();
    $('demo').click();
    await tick();
    check($('income').textContent===priorIncome && $('expense').textContent===prior,'demo reset');
    check(!$('unread').hidden,'demo read reset');
    const fixed = ()=>$('payments').querySelector('.subscriptions');
    check(fixed().textContent.includes(money(9900)) && fixed().textContent.includes(money(118800)),'demo subscription totals');
    check(fixed().querySelectorAll('button').length===1 && !fixed().textContent.includes('Abonelik ekle'),'one subscription entry');
    fixed().querySelector('button').click();
    await tick();
    await chooseButton(workspace,'Abonelik ekle');
    check(!workspace.querySelector('.subscriptionOptions').open,'compact subscription');
    if(innerWidth<=960){
        const sticky=workspace.querySelector('.paymentActions');
        check(getComputedStyle(sticky).position==='sticky' && sticky.getBoundingClientRect().bottom<=innerHeight+1,'sticky save');
    }
    const inputs = workspace.querySelectorAll('input[type=text]');
    inputs[0].value='Müzik';
    inputs[1].value='49,99';
    const selects = workspace.querySelectorAll('select');
    selects[0].value='1';
    selects[1].value='2';
    const press = async text=>{
        const button = [...workspace.querySelectorAll('button')].find(b=>b.textContent===text);
        check(button,'subscription button '+text);
        button.click();
        await tick();
    };
    await press('Kaydet');
    check(fixed().textContent.includes(money(9949.99)) && $('due').textContent===money(11279.99) &&
        $('expense').textContent===prior,'demo create subscription');
    fixed().querySelector('button').click();
    await tick();
    check(workspace.querySelector('.subscriptionCosts').textContent.includes(money(119399.88)),'annual subscription cents');
    const music = [...workspace.querySelectorAll('article')].find(a=>a.textContent.includes('Müzik'));
    [...music.querySelectorAll('button')].find(b=>b.textContent==='Duraklat').click();
    await tick();
    await press('Duraklat');
    check(fixed().textContent.includes(money(9900)) && fixed().textContent.includes(money(118800)),'demo paused total');
    const planRow=id=>$('payments').querySelector('[data-plan="'+id+'"]');
    check(planRow(1).classList.contains('overdue'),'late card');
    await chooseButton(planRow(1),'Ertele');
    await press('Ertelemeyi onayla');
    check(planRow(1).textContent.includes('Yarın') && $('score').textContent==='84 / 100','demo postponed');
    check(!$('alerts').textContent.includes('2 gün gecikti'),'overdue removed');
    await visit('discipline');
    await chooseButton($('viewBody'),'Ertelemeyi geri al');
    await press('Geri almayı onayla');
    check($('score').textContent==='81 / 100' && planRow(1).classList.contains('overdue'),'undo postponement');
    await chooseButton($('viewBody'),'Ödeme tarihini gir');
    const actualDate=workspace.querySelector('input[type=date]');
    check(actualDate.max===today,'actual date');
    actualDate.value=shift(today,0,-2);
    actualDate.dispatchEvent(new Event('change'));
    await press('Ödemeyi kaydet');
    check($('score').textContent==='89 / 100' && !planRow(1),'retroactive payment');
    await visit('panel');
    await chooseButton(planRow(2),'Ertele');
    await press('Ertelemeyi onayla');
    await chooseButton(planRow(2),'Ödendi');
    await press('Ödemeyi kaydet');
    check(!planRow(2) && $('score').textContent==='90 / 100' && $('due').textContent===money(10299.99),'demo paid');
    check($('expense').textContent===money(Number(prior.replace(/[^0-9]/g,''))/100+730+(shift(today,0,-2)>=current?250:0)) && !mutations.length,'demo paid expense');
    await visit('discipline');
    check(document.querySelector('.scoreReason.gain .scoreDelta').textContent.includes('+5'),'demo score change');
    await visit('panel');
    $('logout').click();
    $('toggleRegister').click();
    $('login').elements.namedItem('name').value='Test';
    $('login').elements.surname.value='User';
    $('login').elements.phone.value='0000000000';
    $('login').elements.email.value='test@example.org';
    check($('loginPassword').minLength===12 && $('loginPassword').maxLength===256,'registration password bounds');
    $('login').elements.password.value='synthetic-test-123';
    localStorage.setItem('finbudget.alerts.v1.44','{"read":["payment/4/2026-12-19/1"]}');
    $('login').requestSubmit();
    await tick();
    for(let i=0;i<100 && $('bell').disabled;i++) await tick();
    check(registered && $('registration').disabled && !$('actions').hidden,'registration');
    check(!$('loginPassword').hasAttribute('maxlength') && $('loginPassword').minLength===1,'legacy login supported');
    check(localStorage.getItem('finbudget.alerts.v1.44')===null,'legacy alerts removed');
    check(notes.textContent.includes('Sınır aşıldı') && !notes.textContent.includes('puan düştü'),'budget and account isolation');
    $('bell').click();
    notes.querySelector('.urgent').click();
    await tick();
    const alerts=JSON.parse(localStorage.getItem('finbudget.alerts.v2.44'));
    check(alerts.read.length && alerts.read.every(k=>/^[a-f0-9]{64}$/.test(k)) &&
        !/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(alerts)),'opaque read markers');
    check(activeView==='budgets','open budget');
    await visit('panel');
    check($('score').textContent==='70 / 100','authenticated score');
    $('scoreCard').click();
    check($('viewBody').querySelectorAll('.metrics b').length===4,'score details');
    for (const [value,label] of [[{message:'empty'},'yeterli'],[null,'alınamadı'],[{...mockScore,score:0},'0 / 100']]) {
        mockScore = value;
        $('refresh').click();
        for(let i=0;i<100 && !$('viewBody').textContent.includes(label);i++) await tick();
        check($('viewBody').textContent.includes(label) && !$('content').hidden,'score state '+label+' '+$('viewBody').textContent.slice(0,70));
    }
    await visit('panel');
    await checkNavigation();
    for (const expense of [false,true]) {
        $('addAction').click();
        check($('addMenu').matches(':popover-open'),'actions menu');
        $(expense?'addExpense':'addIncome').click();
        await tick();
        check($('category').required===expense && !$('category').value,'category requirement');
        $('amount').value='100,25';
        $('date').value='2024-02-29';
        $('source').value='7';
        if (expense) {
            check(!$('category').checkValidity() && !$('place').required,'expense category only');
            $('category').value='7';
            $('place').value='   ';
            $('parts').value='4';
            $('parts').dispatchEvent(new Event('input'));
            check($('method').value==='3' && !$('source').value,'card default');
            $('source').value='9';
        }
        $('save').click();
        $('save').click();
        await tick();
        check(!$('editor').open && selected==='2024-02-01','save refresh '+$('entryError').textContent);
        check($('income').textContent===money(expense?200:100),'totals');
    }
    const [income,expense] = posts;
    check(posts.length===2 && income.path==='/api/incomes' && income.accountId===7 &&
        income.incomeCategoryId===12 && income.amount===100.25,'optional income category');
    check(expense.path==='/api/expenses' && expense.cardId===9 && expense.accountId===null &&
        expense.paymentMethodId===3 && expense.installmentCount===4 && expense.categoryId===7 && expense.place==='Kira','expense place fallback');
    const click = async label=>{
        const target = [...(flow.open ? workspace : $('inspector')).querySelectorAll('button')].find(b=>b.textContent===label && !b.disabled && b.getClientRects().length);
        check(target,'missing '+label);
        target.click();
        await tick();
    };
    for (const kind of ['income','expense']) {
        const open = async()=>{
            $(kind+'Card').click();
            await tick();
            if (wide) {
                for (let i=0;i<50 && $('filterBar').hidden && !flow.open;i++) await tick();
                check(!flow.open && !$('filterBar').hidden && $('inspector').querySelector('button'),'inline edit '+kind);
                return;
            }
            workspace.querySelector('summary').click();
            check(flow.scrollWidth<=flow.clientWidth,'dialog width');
        };
        await open();
        if (kind==='expense' && wide) {
            check($('filterLabel').textContent.includes(money(75)) && $('recent').children.length===3,'expense sum');
            $('recent').lastChild.click();
            check(!$('inspector').querySelector('button'),'locked row');
            $('recent').firstChild.click();
        } else if (kind==='expense') {
            check($('flowTitle').textContent.includes('Giderler') && workspace.querySelectorAll('details').length===3 &&
                workspace.textContent.includes('Diğer') && workspace.querySelector('.ledgerSummary').textContent.includes(money(75)),'expense list');
            check(workspace.querySelector('summary').textContent.includes(money(25)),'monthly share');
            check(!workspace.querySelector('details:last-child button'),'linked expense locked');
        }
        await click('Düzenle');
        check($('amount').value==='100,00' && $('source').value===(kind==='income'?'7':'9'),'prefill');
        $('amount').value='105,25';
        $('source').value='';
        $('save').click();
        await tick();
        const edited = edits.at(-1);
        check(edited.method==='PUT' && edited.amount===105.25 && edited.clearSource && !flow.open,'update');
        await open();
        await click('Sil');
        await click('Vazgeç');
        check(edits.at(-1)===edited,'cancel delete');
        await click('Sil');
        await click('Silmeyi onayla');
        check(edits.at(-1).method==='DELETE' && !flow.open,'delete');
    }
    for (const extension of ['jpg','pdf','csv']) {
        $('importFile').click();
        const files = new DataTransfer();
        files.items.add(new File(['synthetic'],'test.'+extension));
        workspace.querySelector('input').files = files.files;
        await click('Önizle');
        check(workspace.querySelectorAll('article > .pick input:disabled').length===1 && !mutations.length,'preview only');
        check(workspace.querySelector('.confirmBar button').disabled,'explicit selection');
        if (extension!=='csv') $('flowClose').click();
    }
    await click('Düzelt');
    workspace.querySelector('input[type=text]').value='Market';
    await click('Yeniden incele');
    workspace.querySelector('.pick input').click();
    const other = workspace.querySelectorAll('article > .pick input')[2];
    other.click();
    const duplicate = workspace.querySelector('article:last-child div .pick input');
    check(duplicate.willValidate && !duplicate.checkValidity(),'separate purchase required');
    other.click();
    const planSelect = workspace.querySelector('select');
    planSelect.value='42';
    planSelect.dispatchEvent(new Event('change'));
    await click('Seçilenleri onayla');
    const saved = mutations[0].rows;
    check(saved.length===1 && saved[0].token==='revised' && saved[0].futurePaymentId===42 &&
        saved[0].paymentMethodId===3 && selected===('2028-03-01'>current ? current : '2028-03-01'),'confirm');
    const viewClick = async label=>{
        const target = [...($('overview').hidden ? $('viewBody') : $('payments')).querySelectorAll('button')].find(b=>b.textContent===label);
        check(target,'missing view action '+label);
        target.click();
        await tick();
    };
    await visit('panel');
    const managePlans = ()=>viewClick('Tüm ödemeler');
    mockScore = {...mockScore,score:66};
    await managePlans();
    await click('Ödenen');
    check(workspace.querySelectorAll('article').length===50,'first payment page');
    await click('Sonraki sayfa');
    check(workspace.querySelectorAll('article').length===1 && workspace.textContent.includes('#150'),'second payment page');
    await click('Önceki sayfa');
    await click('Bekleyen');
    await click('Ertele');
    await click('Ertelemeyi onayla');
    check($('score').textContent==='66 / 100','updated score');
    check(notes.textContent.includes('66 puan yükseldi'),'score change');
    check(mutations[1].newPlannedDate==='2028-03-02','postpone');
    await managePlans();
    await click('Ödendi');
    await click('Ödemeyi kaydet');
    check(mutations.length===2,'duplicate protection');
    const link = workspace.querySelector('select');
    link.value='55';
    link.dispatchEvent(new Event('change'));
    await click('Ödemeyi kaydet');
    check(mutations[2].existingExpenseId===55 && mutations[2].path.endsWith('/42/pay'),'link');
    await managePlans();
    await click('Düzenli');
    await click('Düzenli plan ekle');
    const texts = workspace.querySelectorAll('input[type=text]');
    texts[0].value='Kira';
    texts[1].value='1400,50';
    const picks = workspace.querySelectorAll('select');
    picks[1].value='7';
    picks[2].value='3';
    await click('Kaydet');
    check(mutations[3].name==='Kira' && mutations[3].amount===1400.5,'recurring');
    await viewClick('Ertele');
    check(workspace.querySelector('input[type=date]'),'agenda shortcut');
    $('flowClose').click();
    await visit('budgets');
    check($('viewBody').textContent.includes('aşıldı') &&
        document.querySelector('progress.overLimit').getAttribute('aria-valuetext').includes('aşıldı'),'budget spent');
    await viewClick('Bütçe ekle');
    workspace.querySelector('select').value='7';
    workspace.querySelector('input').value='250,50';
    await click('Kaydet');
    check(changes.at(-1).amount===250.5 && changes.at(-1).period===month,'create budget');
    await viewClick('Kaldır');
    await click('Kaldırmayı onayla');
    check(changes.at(-1).method==='DELETE','delete budget');
    await visit('settings');
    check(document.querySelector('.legal a[href="/terms.html"]'),'terms footer');
    await viewClick('Kart ekle');
    workspace.querySelector('input').value='Kartım';
    await click('Kaydet');
    check(changes.at(-1).name==='Kartım','save card');
    await viewClick('Arşivle');
    await click('Arşivle');
    check(changes.at(-1).archived,'archive');
    await visit('panel');
    $('addIncome').click();
    await tick();
    check(!$('entryOptions').open,'compact entry');
    $('entryOptions').open=true;
    $('newSource').click();
    $('sourceName').value='Yeni hesap';
    $('saveSource').click();
    await tick();
    check($('source').value==='11','inline source');
    $('cancel').click();
    $('logout').click();
    check(!localStorage.getItem('finbudget.alerts.v2.44'),'clear local alerts on logout');
    document.title='PASS';
}

const integration = process.argv.includes('--account');
const asset = name=>readFileSync(new URL('../wwwroot/'+name,import.meta.url),'utf8');
const files = new Map([
    ['/',asset('index.html').replace('</head>','<script defer src="/test.js"></script></head>')],
    ['/monthly-report.js',asset('monthly-report.js')],
    ['/panel.js',asset('panel.js')],['/insights.js',asset('insights.js')],['/panel.css',asset('panel.css')],['/install.js',asset('install.js')],
    ...['theme.js','demo.js','workflow.js','transactions.js','imports.js','payments.js','account.js','views.js','notifications.js','push.js','push-worker.js'].map(file=>['/'+file,asset(file)]),
    ['/test.js','('+(integration?accountScenario:scenario).toString()+')().catch(error=>document.body.dataset.testFailure=error.message)']
]);
let backend;
const server = createServer((req,res)=>{
    if (backend && req.url.startsWith('/api/')) {
        const proxy = forward(backend.url+req.url,{method:req.method,headers:req.headers},response=>{
            res.writeHead(response.statusCode,response.headers);
            response.pipe(res);
        });
        proxy.on('error',()=>{res.writeHead(502);res.end();});
        req.pipe(proxy);
        return;
    }
    const path = req.url.split('?')[0];
    res.setHeader('Content-Type',(path==='/'?'text/html':path.endsWith('.css')?'text/css':'text/javascript')+'; charset=utf-8');
    res.end(files.get(path));
});
const profile = mkdtempSync(join(tmpdir(),'finbudget-panel-'));
try {
    if (integration) backend = await isolatedServer();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const {stdout} = await promisify(execFile)(process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        ['--headless','--no-first-run','--window-size='+(process.argv[3] || '1280,900'),'--user-data-dir='+profile,integration?'--virtual-time-budget=60000':'--virtual-time-budget=15000',
         '--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{timeout:90000,windowsHide:true});
    const title = stdout.match(/<title>(.*?)<\/title>/)?.[1];
    const failure=stdout.match(/data-test-failure="([^"]*)"/)?.[1];
    if (failure || title!=='PASS') throw Error('Panel test failed: '+(failure || title));
    console.log('Panel PASS');
} finally {
    backend?.stop();
    server.close();
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
