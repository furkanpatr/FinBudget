'use strict';

let activeView = 'panel', viewData, viewRequest, scoreState;
const navigation = [...$('sections').children];
const bodyView = $('viewBody');
const readView = (path,signal)=>api(path,'GET',null,signal);

function resetViews() {
    viewRequest?.abort();
    viewData = scoreState = null;
    activeView = 'panel';
    bodyView.replaceChildren();
    $('monthControls').hidden = false;
    $('viewTitle').textContent = 'Genel Bakış';
    $('score').textContent = $('scoreHint').textContent = '';
    document.title = 'FinBudget · Genel Bakış';
}
function bindViews(data,signal) {
    viewData = data;
    scoreState = null;
    $('score').textContent = '…';
    $('scoreHint').textContent = 'Hesaplanıyor';
    const score = loadScore(signal);
    const agenda = renderAgenda(data,signal);
    notifications.refresh(data,signal,score,agenda);
    showView(activeView);
}
async function loadScore(signal) {
    try {
        const result = token ? await readView('reports/financial-discipline-score',signal)
            : {score:81,onTimePayments:4,latePayments:0,postponements:1,overduePayments:1};
        if (signal.aborted) return;
        scoreState = result;
        const available = Number.isInteger(result.score);
        $('score').textContent = available ? result.score+' / 100' : '—';
        $('scoreHint').textContent = !token?'Örnek puan':available?'Güncel puan ›':'Henüz veri yok';
    } catch {
        if (signal.aborted) return;
        scoreState = {failed:true};
        $('score').textContent = '—';
        $('scoreHint').textContent = 'Puan alınamadı';
    }
    if (activeView==='discipline') renderDiscipline();
    return scoreState;
}
function goToSection(id) {
    if (!viewData || $('content').inert || $('content').hidden) return;
    $('menuToggle').setAttribute('aria-expanded','false');
    showView(id);
    $('panel').focus({preventScroll:true});
    window.scrollTo(0,0);
}
for (const button of navigation) button.onclick = ()=>goToSection(button.dataset.target);
$('scoreCard').onclick = ()=>goToSection('discipline');


async function showView(id) {
    activeView = id;
    viewRequest?.abort();
    viewRequest = new AbortController();
    const {signal} = viewRequest;
    for (const button of navigation) {
        const current = button.dataset.target===id;
        button.setAttribute('aria-current',current?'page':'false');
        if (current) $('viewTitle').textContent = button.textContent;
    }
    document.title = 'FinBudget · '+$('viewTitle').textContent;
    const overview = id==='panel';
    $('monthControls').hidden = !(overview || id==='budgets');
    $('actions').hidden = $('overview').hidden = !overview;
    bodyView.hidden = overview;
    bodyView.replaceChildren();
    if (overview && filterLedger && (!$('filterBar').hidden || $('search').value)) filterLedger(undefined,false);
    if (bodyView.hidden) return;
    if (id==='discipline') return renderDiscipline();
    bodyView.append(element('p','Yükleniyor…'));
    try {
        const nodes = await ({budgets:budgetView,settings:settingsView})[id](viewData,signal);
        if (!signal.aborted) bodyView.replaceChildren(...nodes);
    } catch(error) {
        if (!signal.aborted) bodyView.replaceChildren(element('p',error.message),action('Tekrar dene',()=>showView(id)));
    }
}

function renderDiscipline() {
    const score = scoreState;
    const panel = block(element('h2','Ödeme disiplini puanı'));
    panel.className = 'scorePanel';
    bodyView.replaceChildren(panel);
    if (!score) return panel.append(element('p','Puan yükleniyor…'));
    if (score.failed) return panel.append(element('p','Puan alınamadı.'),action('Tekrar dene',()=>load(month)));
    if (Number.isInteger(score.score)) {
        const meter = element('progress');
        meter.max = 100;
        meter.value = score.score;
        meter.setAttribute('aria-label','Ödeme disiplini');
        panel.append(element('b',score.score+' / 100'),meter,element('p',
            (token?'':'Örnek puan · ')+'Son 90 günlük ödeme geçmişi ve halen gecikmiş tüm ödemeler'));
        const totals = block();
        totals.className = 'metrics';
        for (const [label,count] of [['Zamanında',score.onTimePayments],['Geç ödendi',score.latePayments],
            ['Erteleme',score.postponements],['Gecikmiş ve açık',score.overduePayments]]) {
            totals.append(block(element('span',label),element('b',count)));
        }
        panel.append(totals);
    } else {
        panel.append(element('p','Henüz yeterli ödeme geçmişi yok. Planlı bir ödeme ödendiğinde, ertelendiğinde veya geciktiğinde puanın oluşur.'));
    }
    panel.append(action('Ödemelere git',()=>{
        goToSection('panel');
        $('upcoming').focus({preventScroll:true});
        $('upcoming').scrollIntoView({block:'start'});
    },true));
    const help = element('details');
    help.append(element('summary','Puan nasıl hesaplanır?'),
        element('p','FinBudget puanı 70’ten başlar ve 0–100 aralığında kalır. Etki, ödeme önceliğine göre değişir.'),
        element('p','Zamanında ödeme +3 ile +8 · Geç ödeme −3 ile −10 · Erteleme −2 ile −7 · Açık gecikme −5 ile −15.'),
        element('p','Bu puan yalnızca uygulamadaki planlı ödemelerini özetler. Banka kredi notunu göstermez.'));
    bodyView.append(help);
}

function heading(title,...buttons) {
    const top = block(element('h2',title),...buttons);
    top.className = 'sectionTitle';
    return top;
}
function editView(title,data,screen) {
    startFlow(title,data,()=>{
        session.back = closeFlow;
        screen();
    });
}
async function renderAgenda(data,signal) {
    const area = $('payments');
    area.textContent = 'Ödemeler yükleniyor…';
    try {
        const {nodes,pending,due} = await agendaView(data,signal);
        if (!signal.aborted) area.replaceChildren(...nodes);
        return {pending,due};
    } catch {
        if (!signal.aborted) area.replaceChildren(element('p','Ödeme takvimi alınamadı.'),
            action('Tekrar dene',()=>load(month)));
    }
}

async function agendaView(data,signal) {
    const [plans,recurring] = token ? await Promise.all(['future-payments','recurring-payments'].map(p=>readView(p,signal)))
        : [(data.payments || []).map(p=>({...p,status:'pending',plannedDate:p.date})),[]];
    const pending = plans.filter(p=>p.status==='pending').sort((a,b)=>a.plannedDate.localeCompare(b.plannedDate));
    const due = recurring.filter(p=>p.isActive && p.nextDueDate<=data.today);
    const open = tab=>startFlow('Ödemeleri yönet',data,()=>paymentScreen(tab));
    const toolbar = token ? actions(action('Ödeme planla',()=>editView('Ödemeler',data,()=>planEditor(false)),true),
        action('Düzenli planlar'+(due.length?' · '+due.length+' vadesi geldi':''),()=>open('Düzenli')),
        action('Tüm ödemeler',()=>open('Bekleyen')),action('Geçmiş',()=>open('Geçmiş'))) : element('p','Ödeme planlama ve erteleme için hesap oluştur.');
    const schedule = block();
    schedule.className = 'list';
    if (due.length) schedule.append(element('p','Vadesi gelen düzenli planları bekleyen ödemelere eklemek için Düzenli planlar bölümünü aç.'));
    if (!pending.length) schedule.append(element('p','Bekleyen ödemen yok.'));
    let previous;
    for (const p of pending) {
        const date = p.plannedDate;
        if (date!==previous) {
            const day = element('h3',(date<data.today?'Gecikti · ':date===data.today?'Bugün · ':'')+
                dateLabel(date,{weekday:'long',day:'numeric',month:'long',year:'numeric'}));
            if (date<data.today) day.className = 'late';
            schedule.append(day);
            previous = date;
        }
        const row = block(element('strong',p.category || lookup(data.expenseCategories,p.categoryId)),element('b',money(p.amount)));
        row.className = 'sectionTitle';
        row.dataset.plan = p.id;
        row.tabIndex = -1;
        if (token) row.append(actions(action('Ertele',()=>editView('Ödemeler',data,()=>postponePlan(p))),
            action('Ödendi',()=>editView('Ödemeler',data,()=>payPlan(p)),true)));
        schedule.append(row);
    }
    return {nodes:[toolbar,schedule],pending,due};
}

async function budgetView(data,signal) {
    const budgets = (await readView('budget-limits',signal)).filter(b=>b.period===month);
    function edit(item) {
        editView('Bütçeler',data,()=>{
            const category = choice(data.expenseCategories,item?.categoryId,'Kategori seç');
            const amount = amountField(item?.amount);
            paymentForm($('month').textContent,[field('Gider kategorisi',category),field('Aylık sınır (₺)',amount)],'Kaydet',async()=>{
                await api(item?'budget-limits/'+item.id:'budget-limits',item?'PUT':'POST',
                    {categoryId:Number(category.value),amount:amountOf(amount),period:month});
                completed('Bütçe kaydedildi.');
            });
        });
    }
    const title = heading('Aylık kategori sınırları');
    title.append(action('Bütçe ekle',()=>edit(),true));
    const nodes = [title,element('p','Harcamalara bu ayın taksit payları dahildir.')];
    if (!budgets.length) nodes.push(element('p','Bu ay için sınır belirlemedin.'));
    for (const item of budgets) {
        const name = item.name || lookup(data.expenseCategories,item.categoryId);
        const left = (Math.round(item.amount*100)-Math.round(item.spentAmount*100))/100;
        const meter = element('progress');
        meter.max = item.amount;
        meter.value = Math.min(item.spentAmount,item.amount);
        meter.setAttribute('aria-label',name+' harcaması');
        const info = element('b',money(Math.abs(left))+(left<0?' aşıldı':' kaldı'));
        if (left<0) info.className = 'late';
        const row = element('article');
        row.append(heading(name,info),meter,element('p',money(item.spentAmount)+' harcandı · Sınır '+money(item.amount)));
        row.append(actions(action('Düzenle',()=>edit(item)),action('Kaldır',()=>editView('Bütçeler',data,()=>
            verifyAction(name,'Bu ayın sınırı kaldırılacak. Giderler korunur.','Kaldırmayı onayla',async()=>{
                await api('budget-limits/'+item.id,'DELETE');
                completed('Bütçe sınırı kaldırıldı.');
            })))));
        nodes.push(row);
    }
    return nodes;
}

async function settingsView(data,signal) {
    const paths = ['accounts','cards'];
    const groups = await Promise.all(paths.map(path=>readView(path+'?includeArchived=true',signal)));
    const nodes = [element('p','Yalnızca görünen adları kullan. Kart veya hesap numarası girme.')];
    groups.forEach((items,index)=>{
        const path = paths[index], label = index?'Kart':'Hesap';
        function edit(item) {
            editView('Ayarlar',data,()=>{
                const name = control('text',item?.name || '',{maxLength:80,autocomplete:'off'});
                paymentForm(label,[field('Görünen ad',name)],'Kaydet',async()=>{
                    await api(item?path+'/'+item.id:path,item?'PUT':'POST',{name:name.value.trim()});
                    completed(label+' kaydedildi.');
                });
            });
        }
        const title = heading(index?'Kartlar':'Hesaplar');
        title.append(action(label+' ekle',()=>edit(),true));
        const group = element('article');
        group.append(title);
        if (!items.length) group.append(element('p','Henüz kayıt yok.'));
        for (const item of items) {
            const row = block(element('b',item.name+(item.archived?' · Arşivde':'')));
            row.className = 'sectionTitle';
            const toggle = item.archived?'Geri al':'Arşivle';
            row.append(actions(action('Adı değiştir',()=>edit(item)),action(toggle,()=>editView('Ayarlar',data,()=>
                verifyAction(item.name,item.archived?'Ad seçim listesine geri eklenecek.':'Ad seçimlerden kaldırılacak. Eski işlemler korunur.',toggle,async()=>{
                    await api(path+'/'+item.id+'/archive','PATCH',{archived:!item.archived});
                    completed(label+' güncellendi.');
                })))));
            group.append(row);
        }
        nodes.push(group);
    });
    return nodes;
}
