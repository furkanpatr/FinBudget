'use strict';

function goalProgress(net,goal) {
    const achieved=net>=goal;
    const percent=achieved?100:Math.floor(100*Math.max(0,net)/goal);
    return {achieved,percent,gap:goal-net};
}

function goalHistory(rows) {
    const targets=rows.filter(row=>row.savingsGoal>0);
    if (!targets.length) return null;
    const history=element('section');
    history.className='goalHistory';
    let reached=0;
    for (const row of targets.reverse()) {
        const net=Math.round(row.income*100)-Math.round(row.amount*100);
        const goal=Math.round(row.savingsGoal*100);
        const {achieved,percent}=goalProgress(net,goal);
        if (achieved) reached++;
        const bar=element('progress');
        const label=dateLabel(row.month,{month:'long',year:'numeric'});
        bar.max=goal;
        bar.value=Math.max(0,Math.min(goal,net));
        bar.setAttribute('aria-label',label+' hedefi');
        const line=block(element('b',label+' · %'+percent),
            element('span','Net '+money(net/100)+' / Hedef '+money(goal/100)),bar);
        history.append(line);
    }
    history.prepend(heading('Birikim hedefleri'),
        element('p','Son altı ayda hedef belirlenen '+targets.length+' ayın '+reached+' tanesinde hedefe ulaşıldı.'));
    return history;
}

function subscriptionSummary(plans,date) {
    const active=plans.filter(p=>p.automatic && p.isActive).sort((a,b)=>a.nextDueDate.localeCompare(b.nextDueDate));
    const end=shift(date,0,30);
    const renewals=active.filter(p=>p.nextDueDate>=date && p.nextDueDate<end);
    const monthly=totalCents(active);
    return {active,monthly,annual:monthly*12,renewals};
}

// Only extrapolate unplanned, single payments already dated this month.
function expenseForecast(rows,date) {
    const period=date.slice(0,7)+'-01';
    const days=Number(shift(period,1,-1).slice(-2));
    const elapsed=Number(date.slice(-2));
    let fixed=0, variable=0;
    for (const row of rows) {
        const cents=Math.round(row.monthlyAmount*100);
        if (row.installmentCount>1 || row.futurePaymentId || row.displayDate>date) fixed+=cents;
        else variable+=cents;
    }
    return fixed+Math.round(variable*days/elapsed);
}

function limitOutlook(item,estimate) {
    const limit=Math.round(item.amount*100);
    const spent=Math.round(item.spentAmount*100);
    const gap=estimate-limit;
    if (spent>=limit) return spent===limit?'Sınıra ulaşıldı':'Sınır aşıldı';
    if (gap>0) return 'Bu hızla sınır '+money(gap/100)+' aşılabilir.';
    if (spent*5>=limit*4) return 'Sınıra yaklaştın.';
    return '';
}

// Keep the initial dashboard compact. A month change cancels pending reads.
function bindInsights(detail,period,signal) {
    const summary=$('monthlySummary');
    const area=element('section');
    area.className='insights';
    detail.append(area);
    let started=false;
    async function read() {
        if (started || !summary.open || signal.aborted) return;
        started=true;
        area.textContent='Altı aylık veriler yükleniyor…';
        try {
            const data=await readView('dashboard?month='+period+'&includeTrend=true',signal);
            if (signal.aborted) return;
            const rows=data.trend;
            if (!rows?.length) throw Error();
            const high=Math.max(1,...rows.map(row=>row.amount));
            const chart=block();
            for (const row of rows) {
                const bar=element('progress');
                bar.max=high;
                bar.value=row.amount;
                bar.setAttribute('aria-hidden','true');
                const line=block(element('span',dateLabel(row.month,{month:'short',year:'numeric'})),
                    bar,element('b',money(row.amount)));
                line.className='trendRow';
                chart.append(line);
            }
            const prior=rows.slice(0,-1);
            const avg=Math.round(totalCents(prior)/prior.length);
            const diff=Math.round(rows.at(-1).amount*100)-avg;
            area.replaceChildren(heading('Altı aylık harcama eğilimi'),
                element('p','Önceki beş ayın ortalaması '+money(avg/100)+'. '+
                    (diff?'Seçili ay '+money(Math.abs(diff)/100)+(diff>0?' üzerinde.':' altında.'):'Seçili ay aynı düzeyde.')),
                chart,element('small','Kayıtsız aylar sıfır sayılır. Taksitlerin yalnızca aylık payı dahildir.'));
            const history=goalHistory(rows);
            if (history) area.append(history);
        } catch {
            if (signal.aborted) return;
            started=false;
            area.replaceChildren(element('p','Aylık analiz alınamadı.'),action('Tekrar dene',read));
        }
    }
    summary.addEventListener('toggle',read,{signal});
    read();
}
