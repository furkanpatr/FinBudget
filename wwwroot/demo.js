'use strict';

// Demo verisi yalnızca bu sayfanın belleğinde tutulur.
function createDemo(firstMonth) {
    const names = (...labels)=>labels.map((name,index)=>({id:index+1,name}));
    const expenseCategories = names('Yemek','Ulaşım','Kira','Fatura','Kişisel','Yatırım');
    const incomeCategories = names('Maaş','Freelance','Yatırım','Ek Gelir','Diğer');
    const paymentMethods = names('Nakit','Banka Transferi','Kredi Kartı');
    const accounts = names('Maaş hesabı'), cards = names('Günlük kart');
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
    function dashboard(period) {
        const purchases = rows(period,true);
        return {today,expenseCategories,incomeCategories,paymentMethods,income:sum(rows(period,false)),
            categories:expenseCategories.map(c=>({name:c.name,amount:sum(purchases.filter(p=>p.categoryId===c.id))})).filter(c=>c.amount),
            installments:purchases.filter(p=>p.installmentCount>1).map(p=>({place:p.place,card:p.cardName,
                number:p.installmentNumber,count:p.installmentCount,remaining:p.installmentCount-p.installmentNumber,amount:p.monthlyAmount})),
            payments:[{id:1,date:shift(today,0,-2),category:'Ulaşım',amount:250},
                {id:2,date:today,category:'Fatura',amount:730},
                {id:3,date:shift(today,0,1),category:'Kişisel',amount:350},
                {id:4,date:shift(today,0,3),category:'Kira',amount:9000},
                {id:5,date:shift(today,0,7),category:'Fatura',amount:900}]};
    }
    function handle(path,method,body) {
        const [route,query] = path.split('?');
        const params = new URLSearchParams(query);
        if (route==='dashboard') return dashboard(params.get('month'));
        if (route==='dashboard/transactions') return rows(params.get('month'),params.get('kind')==='expense');
        const [type,key,operation] = route.split('/');
        const list = {accounts,cards,incomes,expenses,'budget-limits':budgets}[type];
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

function demoImport() {
    page(element('p','Hesap oluşturup giriş yaptıktan sonra PDF veya CSV ekstrelerini ve PNG ya da JPG fişlerini yükleyebilirsin. İşlemleri kaydetmeden önce inceleyip onaylarsın.'),
        element('p','Demoda eklediğin kayıtlar hesabına taşınmaz.'),
        actions(action('Demoya dön',closeFlow),action('Hesap oluştur',()=>{
            logout();
            setRegistration(true);
            $('login').elements.namedItem('name').focus();
        },true)));
}
