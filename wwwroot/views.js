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
let agendaReady;
async function openAgenda(planId) {
    goToSection('panel');
    if (month!==current) {
        await load(current);
        await agendaReady;
    }
    if (month!==current || $('overview').hidden || $('content').hidden) return;
    const row = planId && $('payments').querySelector('[data-plan="'+planId+'"]') || $('upcoming');
    row.focus({preventScroll:true});
    row.scrollIntoView({block:planId?'center':'start'});
}
function bindViews(data,signal) {
    viewData = data;
    scoreState = null;
    $('score').textContent = '…';
    $('scoreHint').textContent = 'Hesaplanıyor';
    const score = loadScore(signal);
    // The rolling calendar belongs to the current month. Notifications stay global.
    $('upcoming').hidden = month!==current;
    agendaReady = renderAgenda(data,signal);
    notifications.refresh(data,signal,score,agendaReady);
    showView(activeView);
}
async function loadScore(signal) {
    try {
        const result = await readView('reports/financial-discipline-score',signal);
        if (signal.aborted) return;
        notifications.trackScore(result);
        scoreState = result;
        const available = Number.isInteger(result.score);
        $('score').textContent = available ? result.score+' / 100' : '—';
        $('scoreHint').textContent = Number.isInteger(result.previous)
            ? (token?'':'Örnek · ')+signedPoints(result.score-result.previous)+' puan · Neden? ›'
            : available?'Puan ayrıntıları ›':'Henüz veri yok';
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
    $('themeToggle').hidden=!overview;
    $('stats').hidden = !overview;
    $('firstSteps').hidden = !overview || !$('firstSteps').childElementCount;
    $('monthControls').hidden = !(overview || id==='budgets');
    $('actions').hidden = false;
    $('overview').hidden = !overview;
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

const signedPoints = n=>n>0?'+'+n:n<0?'−'+Math.abs(n):'0';
const effectNames = {onTime:'Zamanında ödendi',late:'Geç ödendi',postponed:'Ertelendi',overdue:'Vadesi geçti'};
function effectLine(label,points,detail) {
    const info = block(element('strong',label));
    if (detail) info.append(element('small',detail));
    const line = block(info,element('b',signedPoints(points)));
    line.className = 'effectLine '+(points>0?'gain':'loss');
    return line;
}
function renderEffects(panel,score) {
    const {effects,previous,changes,rawScore} = score;
    if (Number.isInteger(previous)) {
        const delta = score.score-previous;
        const title = 'Puanın neden '+(delta>0?'yükseldi?':'düştü?');
        const reason = block(element('h3',title),element('p',
            (token?'Bu tarayıcıdaki son değişim':'Örnek değişim')+' · '+previous+' → '+score.score));
        reason.className = 'scoreReason '+(delta>0?'gain':'loss');
        const badge=element('b',(delta>0?'↑ ':'↓ ')+signedPoints(delta)+' puan');
        badge.className='scoreDelta';
        reason.querySelector('h3').append(badge);
        if (changes?.length) {
            for (const e of changes) {
                const label = e.removed ? (e.kind==='overdue'?'Açık gecikme cezası kalktı':
                    effectNames[e.kind]+' · Artık 90 günlük hesapta yok') : e.label+' · '+effectNames[e.kind];
                reason.append(effectLine(label,e.points,e.removed?'':displayDate(e.date)));
            }
            if (changes.reduce((sum,e)=>sum+e.points,0)!==delta)
                reason.append(element('p','Net değişime 0–100 puan sınırı uygulandı.'));
        } else reason.append(element('p','Önceki puanın işlem ayrıntıları bu tarayıcıda yok.'));
        panel.append(reason);
    }
    const positive = effects.reduce((sum,e)=>sum+Math.max(0,e.points),0);
    const negative = effects.reduce((sum,e)=>sum+Math.min(0,e.points),0);
    const breakdown = block(
        element('p','Başlangıç 70'+(positive?' '+signedPoints(positive):'')+(negative?' '+signedPoints(negative):'')+' = '+rawScore+
            (rawScore===score.score?'':' · Sınır uygulandı → '+score.score)));
    breakdown.className = 'effectList';
    let shown = 0;
    const more = action('Daha fazla göster',show);
    function show() {
        more.remove();
        for (const e of effects.slice(shown,shown+6)) {
            const when = e.kind==='overdue'?'Vade '+displayDate(e.dueDate):displayDate(e.date)+
                (e.date===e.dueDate?'':' · Vade '+displayDate(e.dueDate));
            const line = effectLine(e.label+' · '+effectNames[e.kind],e.points,
                when+' · '+lookup(priorities,e.priority)+' öncelik');
            if (e.correctablePlanId) {
                const label = e.kind==='overdue'?'Ödeme tarihini gir':'Ertelemeyi geri al';
                const correction = action(label,async()=>{
                    const signal = request.signal;
                    const agenda = await agendaReady;
                    if (signal.aborted || activeView!=='discipline' || flow.open) return;
                    const plan = agenda?.pending.find(p=>p.id===e.correctablePlanId);
                    if (!plan) return load(month,'Ödeme listesi yenilendi. Tekrar kontrol et.');
                    editView(label,viewData,()=>{
                        if (e.kind==='overdue') return payPlan(plan);
                        const message = displayDate(plan.plannedDate)+' yerine '+displayDate(e.dueDate)+
                            ' vadesine dönülecek. Düzeltme geçmişe eklenecek ve puanın yeniden hesaplanacak.'+
                            (e.dueDate<today?' Ödeme gecikmiş görünecek. Ödediysen gerçek ödeme tarihini gir.':'');
                        verifyAction(paymentTitle(plan),message,'Geri almayı onayla',async()=>{
                            await api('future-payments/'+plan.id+'/undo-postpone/'+e.key.slice(1),'PATCH');
                            completed('Erteleme geri alındı. Vade '+displayDate(e.dueDate)+'.');
                        });
                    });
                });
                correction.className='correctPayment';
                line.firstElementChild.append(correction);
            }
            breakdown.append(line);
        }
        shown+=6;
        if (shown<effects.length) breakdown.append(more);
    }
    show();
    const details = element('details');
    details.className = 'effectDetails';
    details.open = effects.some(e=>e.correctablePlanId) || !matchMedia('(max-width:760px)').matches;
    details.append(element('summary','Puanı etkileyen işlemler ('+effects.length+')'),breakdown);
    panel.append(details);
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
        if (score.effects) renderEffects(panel,score);
    } else {
        panel.append(element('p','Henüz yeterli ödeme geçmişi yok. Planlı bir ödeme ödendiğinde, ertelendiğinde veya geciktiğinde puanın oluşur.'));
    }
    panel.append(action('Ödemelere git',()=>openAgenda(),true));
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
        const {nodes,pending,due,upcoming} = await agendaView(data,signal);
        if (!signal.aborted) area.replaceChildren(...nodes);
        return {pending,due,upcoming};
    } catch {
        if (!signal.aborted) area.replaceChildren(element('p','Ödeme takvimi alınamadı.'),
            action('Tekrar dene',()=>load(month)));
    }
}

async function agendaView(data,signal) {
    const recurring = await readView('recurring-payments',signal);
    const plans = await readView('future-payments?status=pending',signal);
    const pending = plans.filter(p=>p.status==='pending').sort((a,b)=>a.plannedDate.localeCompare(b.plannedDate));
    const due = recurring.filter(p=>!p.automatic && p.isActive && p.nextDueDate<=data.today);
    const upcoming = recurring.filter(p=>p.automatic && p.isActive && p.nextDueDate>data.today &&
        p.nextDueDate<=shift(data.today,0,7));
    const open = tab=>startFlow('Ödemeleri yönet',data,()=>paymentScreen(tab));
    const toolbar = token ? actions(action('Ödeme planla',()=>editView('Ödemeler',data,()=>planEditor(false)),true),
        action('Tüm ödemeler',()=>open('Bekleyen'))) : null;
    if(toolbar) toolbar.classList.add('agendaActions');
    const {active,monthly:fixed,annual}=subscriptionSummary(recurring,data.today);
    const next = active[0];
    const nodes=[];
    if(next || !token) {
        const manage=action('Abonelikler',()=>open('Abonelikler'));
        if(next) manage.append(element('b',money(fixed/100)+' / ay'));
        const subscriptions=block(manage);
        if(next) subscriptions.append(element('small','Yıllık karşılık '+money(annual/100)),
            element('small','Sıradaki · '+next.name+' · '+displayDate(next.nextDueDate)+' · '+money(next.amount)));
        subscriptions.className='subscriptions';
        nodes.push(subscriptions);
    }
    if(due.length) nodes.push(action(due.length+' düzenli ödemenin vadesi geldi ›',()=>open('Düzenli')));
    if(!pending.length && !due.length && !next) nodes.push(element('p','Bekleyen ödemen yok.'));
    if(toolbar) nodes.push(toolbar);
    const schedule = block();
    schedule.className = 'list';
    for (const p of pending) {
        const date=p.plannedDate;
        const when=date<data.today?'Gecikti · '+displayDate(date):date===data.today?'Bugün':
            date===shift(data.today,0,1)?'Yarın':displayDate(date);
        const caption=block(element('strong',p.name || p.category || lookup(data.expenseCategories,p.categoryId)),
            element('small',when));
        const row=block(caption,element('b',money(p.amount)));
        row.className='planCard'+(date<data.today?' overdue':date===data.today?' today':'');
        row.dataset.plan = p.id;
        row.tabIndex = -1;
        row.append(actions(action('Ertele',()=>editView('Ödemeler',data,()=>postponePlan(p))),
            action('Ödendi',()=>editView('Ödemeler',data,()=>payPlan(p)),true)));
        schedule.append(row);
    }
    if(pending.length) nodes.push(schedule);
    return {nodes,pending,due,upcoming};
}

async function budgetView(data,signal) {
    const period=month;
    const live=period===data.today.slice(0,7)+'-01';
    const limits=await readView('budget-limits',signal);
    const budgets=limits.filter(b=>b.period===period);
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
    const previous=limits.filter(b=>b.period===shift(period,-1) && !budgets.some(t=>t.categoryId===b.categoryId));
    if(localMode && previous.length) {
        nodes.push(action('Önceki aydan kopyala',()=>editView('Bütçeler',data,()=>{
            const rows=previous.map(b=>{
                const select=control('checkbox','',{required:false,checked:true});
                const input=amountField(b.amount);
                select.onchange=()=>{input.disabled=!select.checked;};
                const name=lookup(data.expenseCategories,b.categoryId);
                const label=field(name,select);
                label.className='pick';
                return {select,input,categoryId:b.categoryId,node:block(label,field(name+' sınırı (₺)',input))};
            });
            paymentForm($('month').textContent+' · Eksik sınırlar',
                [element('p','Mevcut sınırlar korunur. Kopyalamak istemediğin kategorilerin işaretini kaldır.'),...rows.map(r=>r.node)],
                'Seçilenleri kopyala',async()=>{
                    const items=rows.filter(r=>r.select.checked).map(r=>({categoryId:r.categoryId,amount:amountOf(r.input)}));
                    if(!items.length) throw Error('En az bir kategori seç.');
                    await api('budget-limits/copy','POST',{period,items});
                    completed(items.length+' sınır kopyalandı.');
                });
        })));
    }
    if (!budgets.length) nodes.push(element('p','Bu ay için sınır belirlemedin.'));
    for (const item of budgets) {
        const name = item.name || lookup(data.expenseCategories,item.categoryId);
        const left = (Math.round(item.amount*100)-Math.round(item.spentAmount*100))/100;
        const meter = element('progress');
        meter.max = item.amount;
        meter.value = Math.min(item.spentAmount,item.amount);
        meter.setAttribute('aria-label',name+' harcaması');
        const info = element('b',money(Math.abs(left))+(left<0?' aşıldı':' kaldı'));
        if (left<0) {
            info.className = 'late';
            meter.className = 'overLimit';
            meter.setAttribute('aria-valuetext',info.textContent);
        }
        const row = element('article');
        row.append(heading(name,info),meter,element('p',money(item.spentAmount)+' harcandı · Sınır '+money(item.amount)));
        if (live) {
            const warning=limitWarning(item);
            if (warning) {
                const note=element('p',warning);
                note.className='late';
                row.append(note);
            }
        }
        row.append(actions(action('Düzenle',()=>edit(item)),action('Kaldır',()=>editView('Bütçeler',data,()=>
            verifyAction(name,'Bu ayın sınırı kaldırılacak. Giderler korunur.','Kaldırmayı onayla',async()=>{
                await api('budget-limits/'+item.id,'DELETE');
                completed('Bütçe sınırı kaldırıldı.');
            })))));
        nodes.push(row);
    }
    nodes.push(savingsPanel(data,dashboardFigures(data).net));
    return nodes;
}

async function settingsView(data,signal) {
    const paths = ['accounts','cards'];
    const groups = await Promise.all(paths.map(path=>readView(path+'?includeArchived=true',signal)));
    const nodes = [element('p','Kart veya hesap numarası yerine yalnızca ad gir.')];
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
        const archived = items.filter(item=>item.archived).length;
        const archive = element('details');
        archive.className = 'archive';
        archive.append(element('summary','Arşivlenen '+(index?'kartlar':'hesaplar')+' ('+archived+')'));
        if (archived===items.length) group.append(element('p','Aktif '+(index?'kart':'hesap')+' yok.'));
        for (const item of items) {
            const row = block(element('b',item.name));
            row.className = 'sectionTitle';
            const toggle = item.archived?'Geri al':'Arşivle';
            row.append(actions(action('Adı değiştir',()=>edit(item)),action(toggle,()=>editView('Ayarlar',data,()=>
                verifyAction(item.name,item.archived?'Ad seçim listesine geri eklenecek.':'Ad seçimlerden kaldırılacak. Eski işlemler korunur.',toggle,async()=>{
                    await api(path+'/'+item.id+'/archive','PATCH',{archived:!item.archived});
                    completed(label+' güncellendi.');
                })))));
            (item.archived?archive:group).append(row);
        }
        if (archived) group.append(archive);
        nodes.push(group);
    });
    if (localMode) return [localSettings(data),...nodes];
    if (token) {
        const security=element('article');
        security.id='recoverySettings';
        security.append(element('h2','Hesap kurtarma'),
            element('p','Şifreni unutursan hesabına dönebilmek için bir kod oluştur ve güvenli bir yerde sakla.'),
            action('Kurtarma kodu oluştur',()=>editView('Hesap kurtarma',data,()=>{
                const password=control('password','',{autocomplete:'current-password'});
                const form=element('form');
                const save=element('button','Yeni kod oluştur');
                save.className='primary';
                form.append(element('p','Yeni kod önceki kodu geçersiz kılar. Kod yalnızca bir kez gösterilir.'),
                    field('Mevcut şifre',password),save);
                form.onsubmit=event=>{
                    event.preventDefault();
                    runFlow('Kod oluşturuluyor…',async()=>{
                        const result=await api('auth/recovery-code','POST',{password:password.value});
                        const output=element('code',result.code);
                        output.className='recoveryCode';
                        page(element('p','Kodu parola yöneticine kaydet. Kimseyle paylaşma.'),output,
                            action('Kaydettim',closeFlow,true));
                    });
                };
                page(form);
            })));
        nodes.push(security);
    }
    nodes.push(accountControls());
    const reminders=browserReminders.settings(signal);
    if (reminders.id) nodes.unshift(reminders);
    else nodes.push(reminders);
    return nodes;
}
