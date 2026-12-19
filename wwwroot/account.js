'use strict';

function setupWelcome(show) {
    const area=$('firstSteps');
    area.replaceChildren();
    area.hidden=!show;
    if (!show) return;
    const details=element('details');
    const header=element('summary','FinBudget’a başla');
    details.open=true;
    const steps=element('ol');
    const addStep=(text,label,handler)=>{
        const item=element('li');
        item.append(element('span',text),action(label,handler));
        steps.append(item);
    };
    addStep('Gelir, gider veya belge eklemek için + düğmesini kullan.','İşlem ekle',()=>{
        $('addAction').scrollIntoView({block:'nearest'});
        $('addAction').click();
    });
    addStep('Harcama sınırını kategoriye göre belirle.','Bütçeler',()=>goToSection('budgets'));
    addStep(token?'Şifreni unutursan kullanmak için bir kurtarma kodu sakla.':
        'Örnek verileri indir veya demoyu sıfırla. Kurtarma kodu için hesap gerekir.',
        token?'Kurtarma kodu':'Ayarlar',async()=>{
            const account=!!token;
            const loading=showView('settings');
            await loading;
            if (activeView==='settings') $(account?'recoverySettings':'accountControls')?.scrollIntoView({block:'center'});
        });
    details.append(header,steps);
    const dismiss=action('Kapat',()=>setupWelcome(false));
    dismiss.setAttribute('aria-label','Başlangıç rehberini kapat');
    area.append(details,dismiss);
}

function accountControls() {
    const group=element('article');
    group.id='accountControls';
    const guide=action('Rehberi aç',()=>{
        setupWelcome(true);
        goToSection('panel');
        $('firstSteps').scrollIntoView({block:'center'});
    });
    const download=action('Verilerimi indir',()=>accountDialog(false));
    const remove=action(token?'Hesabımı sil':'Demoyu sıfırla',()=>accountDialog(true));
    remove.className='late';
    group.append(element('h2',token?'Hesap ve veriler':'Demo ve veriler'),
        element('p',token?'Tüm ayları tek dosyada sakla veya hesabını yönet.':
            'Yalnızca bu oturumdaki örnek veriler kullanılır. Hesap silme ve kurtarma kodu gerçek hesaplarda kullanılabilir.'),
        actions(download,guide,remove));
    return group;
}

function accountDialog(remove) {
    const demo=!token;
    const title=remove?(demo?'Demoyu sıfırla':'Hesabımı sil'):'Verilerimi indir';
    startFlow(title,viewData,()=>{
        const form=element('form');
        form.className='accountForm';
        form.append(element('p',remove ? (demo?
            'Bu oturumda yaptığın değişiklikler silinecek. Başlangıçtaki örnek veriler geri gelecek.':
            'Hesabın, işlemlerin, bütçelerin, ödeme geçmişin, kart ve hesap adların kalıcı olarak silinecek. Oturumların ve ödeme bildirimlerin kapatılacak. Bu işlemi geri alamazsın.'):
            'Tüm ayları JSON olarak veya gelir ve giderlerini CSV olarak indir. Dosyanı güvenli bir yerde sakla.'));
        if (remove && !demo) form.append(element('p','Önceden indirilen dosyalar ve mevcut yedekler etkilenmez.'),
            action('Önce verilerimi indir',()=>{closeFlow();accountDialog(false);}));
        let password,confirmation;
        if (!demo) {
            password=control('password','',{autocomplete:'current-password'});
            form.append(field('Mevcut şifre',password));
            if (remove) {
                confirmation=control('text','',{autocomplete:'off',maxLength:3,spellcheck:false});
                form.append(field('Onaylamak için SİL yaz',confirmation));
            }
        }
        const submit=element('button',remove?(demo?'Örnek verilere dön':'Kalıcı olarak sil'):'Dosyaları hazırla');
        submit.className=remove?'deleteAccount':'primary';
        form.append(actions(action('Vazgeç',closeFlow),submit));
        form.onsubmit=event=>{
            event.preventDefault();
            runFlow('İşlem sürüyor…',async()=>{
                if (demo && remove) {
                    closeFlow();
                    $('demo').click();
                    $('panel').focus({preventScroll:true});
                    window.scrollTo(0,0);
                    return;
                }
                const body=demo?{}:{password:password.value};
                if (remove) {
                    body.confirmationText=confirmation.value.toLocaleUpperCase('tr-TR');
                    if (body.confirmationText!=='SİL') throw Error('Onay alanına SİL yaz.');
                    await api('account/delete','POST',body);
                    notifications.forget();
                    logout('Hesabın silindi.');
                } else {
                    const data=await api('account/export','POST',body);
                    if (!data?.incomes || !data.expenses) throw Error('Dosyalar hazırlanamadı.');
                    showDownloads(data);
                }
            });
        };
        page(form);
    });
}

function transactionCsv(data) {
    const quote=value=>{
        let text=String(value ?? '');
        if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text="'"+text;
        return '"'+text.replaceAll('"','""')+'"';
    };
    const rows=[['Tarih','Tür','Kategori','Toplam (TL)','Taksit','Harcama yeri','Açıklama','Hesap','Kart','Ödeme yöntemi']];
    const name=(list,id)=>list?.find(item=>item.id===id)?.name ?? '';
    for (const expense of [false,true]) {
        for (const row of expense?data.expenses:data.incomes) {
            rows.push([row.date,expense?'Gider':'Gelir',
                expense?name(data.expenseCategories,row.category_id ?? row.categoryId):
                    name(data.incomeCategories,row.income_category_id ?? row.incomeCategoryId),
                row.amount.toFixed(2).replace('.',','),expense?(row.installment_count ?? row.installmentCount ?? 1):'',
                row.place,row.description,name(data.accounts,row.account_id ?? row.accountId),
                name(data.cards,row.card_id ?? row.cardId),name(data.paymentMethods,row.payment_method_id ?? row.paymentMethodId)]);
        }
    }
    return '\ufeff'+rows.map(row=>row.map(quote).join(';')).join('\r\n');
}

function showDownloads(data) {
    const links=element('div');
    links.className='downloadLinks';
    for (const [label,ext,type,contents] of [
        ['Tüm veriler','json','application/json',JSON.stringify(data,null,2)],
        ['Gelir ve giderler','csv','text/csv',transactionCsv(data)]
    ]) {
        const link=element('a',label+' · '+ext.toUpperCase());
        link.download=(data.demo?'finbudget-demo-':'finbudget-')+today+'.'+ext;
        link.href=URL.createObjectURL(new Blob([contents],{type:type+';charset=utf-8'}));
        session.controller.signal.addEventListener('abort',()=>URL.revokeObjectURL(link.href),{once:true});
        links.append(link);
    }
    page(element('p',data.incomes.length+' gelir ve '+data.expenses.length+' gider hazır. CSV’de taksitli alışverişler ilk tarihte toplam tutarıyla bir kez yer alır.'),links);
}

function savingsPanel(data,net) {
    const goal=Math.round((data.savingsGoal||0)*100);
    const box=element('section');
    box.className='goalPanel';
    const title=heading('Tasarruf hedefi');
    title.append(action(goal?'Hedefi düzenle':'Hedef belirle',()=>editView('Tasarruf hedefi',data,()=>{
        const amount=amountField(data.savingsGoal??undefined);
        paymentForm($('month').textContent,[field('Aylık hedef (₺)',amount)],'Kaydet',async()=>{
            await api('savings-goals/'+month,'PUT',{amount:amountOf(amount)});
            completed('Tasarruf hedefi kaydedildi.');
        });
        if (goal) workspace.append(action('Hedefi kaldır',()=>verifyAction('Hedefi kaldır',
            'Yalnızca seçili ayın hedefi kaldırılacak.','Kaldırmayı onayla',async()=>{
                await api('savings-goals/'+month,'DELETE');
                completed('Hedef kaldırıldı.');
            })));
    })));
    box.append(title);
    if (goal) {
        const bar=element('progress');
        bar.max=goal;
        bar.value=Math.min(goal,Math.max(0,net));
        bar.setAttribute('aria-label','Aylık tasarruf hedefi');
        box.append(bar,element('p','Aylık net '+money(net/100)+' · Hedef '+money(goal/100)),
            element('strong',net>=goal?'Hedefe ulaştın!':money((goal-net)/100)+' kaldı'));
    } else box.append(element('p','Bu ay gelirinden ne kadarını ayırmak istiyorsun?'));
    return box;
}

function setTheme(theme) {
    document.documentElement.dataset.theme=theme;
    try { localStorage.setItem('finbudget.theme',theme); } catch {}
}
try { document.documentElement.dataset.theme=localStorage.getItem('finbudget.theme')||'system'; } catch {}
function themeSettings() {
    const theme=element('select');
    theme.id='themeChoice';
    theme.add(new Option('Cihaz ayarı','system'));
    theme.add(new Option('Açık','light'));
    theme.add(new Option('Koyu','dark'));
    theme.value=document.documentElement.dataset.theme||'system';
    theme.onchange=()=>setTheme(theme.value);
    const box=element('article');
    box.append(field('Görünüm',theme));
    return box;
}
