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
    window.fetch = async (path, init) => {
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
            return Response.json({...createDemo(selected)('dashboard?month='+selected,'GET'),incomeCategories:rows,expenseCategories:[{id:7,name:'Kira'},{id:8,name:'Yemek'}],
                paymentMethods:[{id:1,name:'Nakit'},{id:3,name:'Kredi Kartı'}],income:posts.length*100});
        }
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
        if (path==='/api/future-payments' && init.method==='GET') return Response.json([plan]);
        if (path==='/api/future-payments/history' || path==='/api/recurring-payments' && init.method==='GET') return Response.json([]);
        if (path==='/api/expenses' && init.method==='GET') return Response.json([{...plan,date:today,id:55,place:'Market'}]);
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
    $('importFile').click();
    check(flow.open && workspace.textContent.includes('PDF') && workspace.textContent.includes('PNG') && !workspace.querySelector('input[type=file]'),'demo import gate');
    $('flowClose').click();
    check(!document.querySelector('.distribution,.rose') && !$('categories'),'distribution removed');
    check($('recent').children.length===6 && $('due').textContent===money(11230),'recent and due');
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
    if (wide) {
        $('recent').children[1].click();
        check(!flow.open && $('inspector').textContent.includes('Kitap alışverişi') &&
            $('inspector').getBoundingClientRect().left>$('ledger').getBoundingClientRect().right,'inline selection');
    }
    $('search').value='kitap';
    $('search').dispatchEvent(new Event('input'));
    check($('recent').children.length===1,'search');
    $('recent').firstChild.click();
    await tick();
    if (wide) check(!flow.open && $('inspector').textContent.includes(money(1300)),'filtered row');
    else check(workspace.querySelector('details[open]') && flow.classList.contains('drawer'),'row drawer');
    $('flowClose').click();
    $('menuToggle').click();
    const visit = async id=>{
        document.querySelector('[data-target="'+id+'"]').click();
        await tick();
        check(document.documentElement.scrollWidth<=innerWidth,'width '+id);
        check(document.querySelector('#sections [aria-current=page]').dataset.target===id,'navigation '+id);
    };
    check($('sections').children.length===4,'navigation');
    check(['stats','ledger','upcoming','plans'].every(id=>$(id).getClientRects().length),'combined overview');
    for (const id of ['budgets','settings','discipline']) {
        await visit(id);
        check(!$('viewBody').textContent.includes('Tekrar dene'),'demo '+id);
    }
    check($('viewBody').textContent.includes('81 / 100'),'example score');
    $('viewBody').querySelector('.primary').click();
    await tick();
    check(document.activeElement===$('upcoming') && !$('overview').hidden,'payments shortcut');
    await visit('panel');
    $('search').value='Kişisel';
    $('search').dispatchEvent(new Event('input'));
    check($('recent').children.length===2,'search by category');
    $('search').value='eşleşme yok';
    $('search').dispatchEvent(new Event('input'));
    check(!$('recent').querySelector('button') && !$('inspector').querySelector('dl'),'empty search');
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
    const prior = $('expense').textContent;
    const priorIncome = $('income').textContent;
    for (const kind of ['Income','Expense']) {
        $('add'+kind).click();
        await tick();
        const cancel = $('cancel').getBoundingClientRect(), save = $('save').getBoundingClientRect();
        check(getComputedStyle($('cancel')).whiteSpace==='nowrap' && cancel.height===save.height &&
            $('cancel').scrollWidth<=$('cancel').clientWidth && $('editor').scrollWidth<=$('editor').clientWidth,'cancel layout');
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
    check($('income').textContent===money(38600.01) && $('expense').textContent!==prior && $('installments').textContent.includes(money(33.34)),'demo money');
    await checkNavigation();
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
    $('logout').click();
    $('toggleRegister').click();
    $('login').elements.namedItem('name').value='Test';
    $('login').elements.surname.value='User';
    $('login').elements.phone.value='0000000000';
    $('login').elements.email.value='test@example.org';
    $('login').elements.password.value='test123';
    $('login').requestSubmit();
    await tick();
    check(registered && $('registration').disabled && !$('actions').hidden,'registration');
    check(notes.textContent.includes('Sınır aşıldı') && !notes.textContent.includes('puan düştü'),'budget and account isolation');
    $('bell').click();
    notes.querySelector('.urgent').click();
    await tick();
    check(activeView==='budgets','open budget');
    await visit('panel');
    check($('score').textContent==='70 / 100','authenticated score');
    $('scoreCard').click();
    check($('viewBody').querySelectorAll('.metrics b').length===4,'score details');
    for (const [value,label] of [[{message:'empty'},'yeterli'],[null,'alınamadı'],[{...mockScore,score:0},'0 / 100']]) {
        mockScore = value;
        $('refresh').click();
        await tick();
        check($('viewBody').textContent.includes(label) && !$('content').hidden,'score state '+label);
    }
    await visit('panel');
    await checkNavigation();
    for (const expense of [false,true]) {
        $('addAction').click();
        check($('addMenu').matches(':popover-open'),'actions menu');
        $(expense?'addExpense':'addIncome').click();
        await tick();
        $('category').value='7';
        $('amount').value='100,25';
        $('date').value='2024-02-29';
        $('source').value='7';
        if (expense) {
            $('place').value='Market';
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
        income.incomeCategoryId===7 && income.amount===100.25,'income');
    check(expense.path==='/api/expenses' && expense.cardId===9 && expense.accountId===null &&
        expense.paymentMethodId===3 && expense.installmentCount===4 && expense.categoryId===7,'expense');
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
                check(!flow.open && $('inspector').querySelector('button'),'inline edit');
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
    check($('viewBody').textContent.includes('aşıldı'),'budget spent');
    await viewClick('Bütçe ekle');
    workspace.querySelector('select').value='7';
    workspace.querySelector('input').value='250,50';
    await click('Kaydet');
    check(changes.at(-1).amount===250.5 && changes.at(-1).period===month,'create budget');
    await viewClick('Kaldır');
    await click('Kaldırmayı onayla');
    check(changes.at(-1).method==='DELETE','delete budget');
    await visit('settings');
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
    $('newSource').click();
    $('sourceName').value='Yeni hesap';
    $('saveSource').click();
    await tick();
    check($('source').value==='11','inline source');
    $('cancel').click();
    document.title='PASS';
}

const integration = process.argv.includes('--account');
const asset = name=>readFileSync(new URL('../wwwroot/'+name,import.meta.url),'utf8');
const files = new Map([
    ['/',asset('index.html').replace('</head>','<script defer src="/test.js"></script></head>')],
    ['/panel.js',asset('panel.js')],['/panel.css',asset('panel.css')],
    ...['demo.js','workflow.js','transactions.js','imports.js','payments.js','views.js','notifications.js'].map(file=>['/'+file,asset(file)]),
    ['/test.js','('+(integration?accountScenario:scenario).toString()+')().catch(error=>document.title=error.message)']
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
        ['--headless','--no-first-run','--window-size='+(process.argv[3] || '1280,900'),'--user-data-dir='+profile,integration?'--virtual-time-budget=60000':'--virtual-time-budget=5000',
         '--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{timeout:90000,windowsHide:true});
    const title = stdout.match(/<title>(.*?)<\/title>/)?.[1];
    if (title!=='PASS') throw Error('Panel test failed: '+title);
    console.log('Panel PASS');
} finally {
    backend?.stop();
    server.close();
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
