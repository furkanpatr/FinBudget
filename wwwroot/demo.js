'use strict';

// Demo verisi yalnızca bu sayfanın belleğinde tutulur.
function createDemo(firstMonth) {
    const names = (...labels)=>labels.map((name,index)=>({id:index+1,name}));
    const expenseCategories = names('Yemek','Ulaşım','Kira','Fatura','Kişisel','Yatırım');
    const incomeCategories = names('Maaş','Freelance','Yatırım','Ek Gelir','Diğer');
    const paymentMethods = names('Nakit','Banka Transferi','Kredi Kartı');
    const accounts = names('Maaş hesabı'), cards = names('Günlük kart');
    const savingsGoals=new Map([[firstMonth,15000]]);
    const incomes = [], expenses = [], budgets = [];
    let sequence = 10;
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
    const recurring = ['Ev kirası','İnternet'].map((name,i)=>({
        id:sequence++,name,amount:i?900:9000,categoryId:i?4:3,paymentMethodId:2,
        importanceLevel:'medium',frequency:'monthly',isActive:true,automatic:true,
        nextDueDate:shift(firstMonth,1,i?6:2),anchor:i?7:3
    }));
    const pending = [[2,250,-2],[4,730,0],[5,350,1],[3,9000,3],[4,900,7]].map(
        ([categoryId,amount,days],i)=>({id:i+1,date:shift(today,0,days),categoryId,amount,
            name:expenseCategories.find(c=>c.id===categoryId).name,paymentMethodId:2,
            importanceLevel:i===0?'low':'medium'}));
    const original = shift(today,0,-6);
    pending[4].name='İnternet';
    const events = [{key:'h1',planId:pending[4].id,label:'İnternet',kind:'postponed',
        date:original,dueDate:original,priority:'medium'}];
    const generated = new Set();
    function advance(p) {
        const first = p.nextDueDate.slice(0,7)+'-01';
        p.nextDueDate = shift(first,1,Math.min(p.anchor,Number(shift(first,2,-1).slice(-2)))-1);
    }
    function dashboard(period) {
        for (const p of recurring) {
            while (p.isActive && p.nextDueDate<=today) {
                const key=p.id+'/'+p.nextDueDate;
                if (!generated.has(key)) {
                    generated.add(key);
                    pending.push({id:sequence++,date:p.nextDueDate,name:p.name,amount:p.amount,
                        categoryId:p.categoryId,paymentMethodId:p.paymentMethodId,importanceLevel:p.importanceLevel});
                }
                advance(p);
            }
        }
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
    function changePayment(id,operation,body,eventId) {
        const plan = pending.find(p=>p.id===id);
        if (!plan) throw Error('Bu ödeme artık beklemiyor.');
        const dueDate = plan.date;
        let kind;
        if (operation==='undo-postpone') {
            const last=events.find(e=>e.planId===id);
            if (!last || last.kind!=='postponed' || last.key!=='h'+eventId) throw Error('Plan değişti.');
            plan.date=last.dueDate;
            events.splice(events.indexOf(last),1);
            return;
        }
        if (operation==='postpone') {
            if (!(body.newPlannedDate>dueDate && body.newPlannedDate>=today))
                throw Error('İleri bir tarih seç.');
            plan.date=body.newPlannedDate;
            kind='postponed';
        } else if (operation==='pay') {
            if (!body.date || body.date>today) throw Error('Ödeme tarihi bugünden sonra olamaz.');
            if (body.existingExpenseId) {
                const match=expenses.find(e=>e.id===body.existingExpenseId && !e.futurePaymentId &&
                    e.date===body.date && e.amount===plan.amount && e.categoryId===plan.categoryId &&
                    e.paymentMethodId===plan.paymentMethodId);
                if (!match) throw Error('Eşleşen gider bulunamadı.');
                match.futurePaymentId=id;
            } else {
                expenses.push({id:sequence++,futurePaymentId:id,place:plan.name,categoryId:plan.categoryId,
                    amount:plan.amount,paymentMethodId:plan.paymentMethodId,date:body.date,
                    accountId:body.accountId,cardId:body.cardId,installmentCount:body.installmentCount || 1});
            }
            pending.splice(pending.indexOf(plan),1);
            kind=body.date<=dueDate?'onTime':'late';
        } else throw Error('Geçersiz işlem.');
        events.unshift({key:'h'+sequence++,planId:id,label:plan.name,kind,date:body.date || today,dueDate,
            priority:plan.importanceLevel});
    }
    function handle(path,method,body) {
        const [route,query] = path.split('?');
        const params = new URLSearchParams(query);
        if (route==='account/export' && method==='POST') return structuredClone({
            version:1, demo:true, exportedAt:new Date().toISOString(), currency:'TRY',
            savingsGoals:Array.from(savingsGoals,([period,amount])=>({period,amount})),accounts,cards,incomes,expenses,budgets,recurring,payments:pending,history:events,
            expenseCategories,incomeCategories,paymentMethods
        });
        if (route==='dashboard') return dashboard(params.get('month'));
        if (route==='dashboard/transactions') return rows(params.get('month'),params.get('kind')==='expense');
        const [type,key,operation] = route.split('/');
        if (type==='savings-goals') {
            if (method==='DELETE') savingsGoals.delete(key);
            else if (method==='PUT') savingsGoals.set(key,body.amount);
            return;
        }
        if (route==='reports/financial-discipline-score') return demoDiscipline(events,pending);
        if (type==='future-payments') {
            if (method==='GET') return pending.map(p=>({...p,status:'pending',plannedDate:p.date}));
            if (method==='PATCH') return changePayment(Number(key),operation,body,route.split('/')[3]);
        }
        const list = {'recurring-payments':recurring,accounts,cards,incomes,expenses,'budget-limits':budgets}[type];
        if (!Array.isArray(list)) throw Error('Bu özellik için hesap oluştur.');
        const id = Number(key);
        const index = list.findIndex(item=>item.id===id);
        if (method==='GET') {
            if (list===budgets) return budgets.map(b=>({...b,spentAmount:sum(rows(b.period,true).filter(p=>p.categoryId===b.categoryId))}));
            return list.filter(item=>!item.archived || params.get('includeArchived')==='true');
        }
        if (method!=='POST' && index<0) throw Error('Kayıt bulunamadı.');
        if (method==='DELETE') return list.splice(index,1)[0];
        const item = {...body,id:method==='POST'?sequence++:id};
        if (list===recurring) {
            const old = list[index];
            if (operation==='status') {
                while (body.isActive && old.nextDueDate<today) advance(old);
                return Object.assign(old,body);
            }
            if (item.nextDueDate<today) throw Error('Bugün veya sonraki bir tarih seç.');
            item.isActive = old?.isActive ?? true;
            item.anchor = old?.nextDueDate===item.nextDueDate?old.anchor:Number(item.nextDueDate.slice(-2));
        }
        if (operation==='archive') return Object.assign(list[index],{archived:body.archived});
        if (list===accounts || list===cards) {
            if (!item.name || item.name.replace(/\D/g,'').length>=12) throw Error('Yalnızca bir ad girin.');
            if (list.some(a=>a.id!==id && a.name.toLocaleLowerCase('tr')===item.name.toLocaleLowerCase('tr')))
                throw Error('Bu ad zaten kayıtlı.');
            item.archived = list[index]?.archived || false;
        } else {
            if (!(item.amount>0 && item.amount<=99999999.99)) throw Error('Geçerli bir tutar girin.');
            if (list===budgets && budgets.some(b=>b.id!==id && b.categoryId===item.categoryId && b.period===item.period))
                throw Error('Bu kategori için zaten bir sınır var.');
            if (list===expenses) item.installmentCount ||= 1;
            if (index>=0 && !item.clearSource && !item.cardId && !item.accountId) {
                item.cardId = list[index].cardId;
                item.accountId = list[index].accountId;
            }
        }
        if (index<0) list.push(item);
        else list[index] = item;
        return item;
    }
    return handle;
}

function demoDiscipline(events,pending) {
    const sample = [['Ev kirası','onTime',-12],['Elektrik','onTime',-19],
        ['Telefon','onTime',-26],['Ev kirası','onTime',-43]].map(([label,kind,offset],i)=>{
        const date=shift(today,0,offset);
        return {key:'demo'+i,kind,label,date,dueDate:date,priority:'medium'};
    });
    const overdue=pending.filter(p=>p.date<today).map(p=>({key:'pending'+p.id,kind:'overdue',correctablePlanId:p.id,
        label:p.name,priority:p.importanceLevel,date:p.date,dueDate:p.date}));
    const weights={onTime:[3,5,8],late:[-3,-6,-10],postponed:[-2,-4,-7],overdue:[-5,-10,-15]};
    const editable = new Set(pending.map(p=>p.id));
    const recent = events.map(e=>({...e,correctablePlanId:editable.delete(e.planId) && e.kind==='postponed'?e.planId:null}));
    const effects=[...overdue,...recent.filter(e=>e.date>=shift(today,0,-89) && e.date<=today),...sample]
        .map(e=>({...e,points:weights[e.kind][['low','medium','high'].indexOf(e.priority)]}));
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
