import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

// Synthetic PDF with independent columns and a valid cross-reference table.
function pdf(commands,jpeg,width=460,height=250,scale=2) {
    const stream=jpeg?`q ${width} 0 0 ${height} 0 0 cm /Scan Do Q ${commands}`:'BT /F1 14 Tf '+commands+' ET';
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 550 600] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
    if(jpeg) {
        objects[2]=objects[2].replace('550 600',width+' '+height);
        objects[2]=objects[2].replace('/Resources <<','/Resources << /XObject << /Scan 6 0 R >>');
        const hex=Buffer.from(jpeg,'base64').toString('hex')+'>';
        objects.push(`<< /Type /XObject /Subtype /Image /Width ${width*scale} /Height ${height*scale} /ColorSpace /DeviceRGB `+
            '/BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length '+hex.length+' >>\nstream\n'+hex+'\nendstream');
    }
    const count=objects.length+1;
    let file='%PDF-1.4\n',xref='xref\n0 '+count+'\n0000000000 65535 f \n';
    objects.forEach((body,i)=>{
        xref+=String(file.length).padStart(10,'0')+' 00000 n \n';
        file+=(i+1)+' 0 obj\n'+body+'\nendobj\n';
    });
    return file+xref+'trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n'+file.length+'\n%%EOF';
}

// Layout tests only. These are synthetic tables, not customer statements.
function statementPdf(rows) {
    const columns=[15,110,245,355,470];
    const commands=['/F1 9 Tf'];
    rows.forEach((cells,i)=>{
        assert.equal(cells.length,columns.length);
        cells.forEach((cell,j)=>{
            if(cell) commands.push('1 0 0 1 '+columns[j]+' '+(550-25*i)+' Tm ('+
                cell.replace(/[()\\]/g,'\\$&')+') Tj');
        });
    });
    return pdf(commands.join(' '));
}

async function testStatementLayouts(read) {
    assert.deepEqual(await read(statementPdf([
        ['Hesap turu : TL Vadesiz Hesap','','','',''],
        ['Islem Tarihi','Kanal*','Islem Aciklamasi','Tutar','Bakiye'],
        ['04/03/2020','ATM','Mevduat Islemleri - BSMV','-0.01','1,234.56'],
        ['05/03/2020','ATM','Para cekme','-1,000.00','234.56'],
        ['06/03/2020','M','POS - Market','-200.05','34.51']
    ])),[{date:'2020-03-04',place:'BSMV',amount:0.01,fee:true},
        {date:'2020-03-06',place:'Market',amount:200.05}],'channel account, debit vs balance');
    assert.deepEqual(await read(statementPdf([
        ['Islem Tarihi','Aciklama','Tutar (TL)','Kalan Borc (TL)/Taksit','ParafPara (TL)'],
        ['05.12.2020','Ornek Market','1.234,56','','3,25'],
        ['06.12.2020','Iade','20,00','',''],
        ['07.12.2020','Ornek Mobilya','150,00','450,00 / 3',''],
        ['08.12.2020','Ornek Magaza','','','2,00']
    ])),[{date:'2020-12-05',place:'Ornek Market',amount:1234.56}],'Paraf');
    assert.deepEqual(await read(statementPdf([
        ['Islem Tarihi','Donem Ici Islemler','Kalan Borc / Taksit','Bonus (TL)','Tutar (TL)'],
        ['05 Aralik 2020','Ornek Kitap','','2,10','250,01'],
        ['06.12.2020','Ornek Mobilya','200,00 / 2','','100,00'],
        ['07.12.2020','Ornek Magaza','','3,00',''],
        ['08.12.2020','Ornek Iade','','','+12,45']
    ])),[{date:'2020-12-05',place:'Ornek Kitap',amount:250.01}],'Bonus');
    assert.deepEqual(await read(statementPdf([
        ['Islem Tarihi','Islemler','Tutar(TL)','Kalan Tutar/Taksit','Puan'],
        ['05.12.2020','Ornek Kafe','65,75','','120'],
        ['06.12.2020','Ornek Firin','10,00','',''],
        ['07.12.2020','Ornek Mobilya','300,00','600,00 / 2','45'],
        ['08.12.2020','Ornek Magaza','','','999']
    ])),[{date:'2020-12-05',place:'Ornek Kafe',amount:65.75},
        {date:'2020-12-06',place:'Ornek Firin',amount:10}],'World');
    assert.deepEqual(await read(statementPdf([
        ['Islem Tarihi','Islem Aciklamasi','TL Tutar','USD Tutar','Bankkart Lira'],
        ['05.12.2020','Ornek Spor','425,50','','0,85'],
        ['06.12.2020','Ornek Otel','','125,00',''],
        ['07.12.2020','Ornek Market','','','5,00'],
        ['08.12.2020','Kart Borcu Odemesi','600,00','','']
    ])),[{date:'2020-12-05',place:'Ornek Spor',amount:425.50}],'Bankkart');
    assert.deepEqual(await read(statementPdf([
        ['Islem','Aciklama','Tutar','Kalan Borc','ParafPara'],
        ['Tarihi','','(TL)','(TL)/Taksit','(TL)'],
        ['5.1.2020','Ornek Market','345,76','','5,50'],
        ['7.1.2020','Ornek Kafe','','','32,00']
    ])),[{date:'2020-01-05',place:'Ornek Market',amount:345.76}],'multi-line header');
    assert.deepEqual(await read(statementPdf([
        ['Tarih','Aciklama','Islem Tutari','Bakiye',''],
        ['18.03.2020','Ornek Market','-125,90','3.970,45',''],
        ['19.03.2020','Gelen Para','100,00','4.070,45',''],
        ['20.03.2020','Ornek Otel','','4.070,45','']
    ])),[{date:'2020-03-18',place:'Ornek Market',amount:125.90}],'running balance');
    console.log('PASS synthetic PDF column layouts: Paraf, Bonus, World, Bankkart, multi-line header and running balance');
}

async function testInvoiceLayouts(read) {
    const invoice=lines=>pdf('30 550 Td '+lines.map(s=>'('+s+') Tj').join(' 0 -32 Td '));
    assert.deepEqual(await read(invoice([
        'e-Arsiv Fatura','Satici: ORNEK TEKNO','Fatura Tarihi: 8.3.2020','Son Odeme Tarihi: 18.03.2020',
        'Mal Hizmet Toplam Tutari 100,00','Vergiler Dahil Toplam Tutar 120,00 TL','Odenecek Tutar 115,50 TL'
    ])),[{date:'2020-03-08',place:'ORNEK TEKNO',amount:115.50}],'e-archive payable amount');
    const electricity=['DEMO ENERJI','ELEKTRIK FATURASI','Donem: 01.04.2020 - 30.04.2020',
        'Fatura Tarihi: 02.05.2020','Son Odeme Tarihi: 12.05.2020','Odenecek Tutar','246,09 TL'];
    assert.deepEqual(await read(invoice(electricity)),[
        {date:'2020-05-02',place:'DEMO ENERJI',amount:246.09}
    ],'utility issue date and split amount');
    assert.deepEqual(await read(invoice([
        'DEMO ENERJI','FATURA','Son Odeme Tarihi: 12.05.2020','Odenecek Tutar 246,09 TL'
    ])),[],'due date alone must not create an expense');
}

function receiptImage(run,type,lines,includeScan=false,shadow=false) {
    return run(`(async()=>{
        const lines=${JSON.stringify(lines)};
        const canvas=document.createElement('canvas');canvas.width=920;canvas.height=120+lines.length*95;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle='black';ctx.font='48px Arial';
        lines.forEach((s,i)=>ctx.fillText(s,50,90+i*95));
        if(${shadow}) {
            const light=ctx.createLinearGradient(0,0,canvas.width,0);
            light.addColorStop(0,'rgba(90,90,90,.82)');
            light.addColorStop(1,'rgba(250,250,250,.82)');
            ctx.fillStyle=light;ctx.fillRect(0,0,canvas.width,canvas.height);
        }
        const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/${type}'));
        const result=await readLocalDocument(image,new AbortController().signal);
        if(${includeScan}) result.jpeg=canvas.toDataURL('image/jpeg').split(',')[1];
        return result;
    })()`);
}

// Identical Turkish content across native PDF text, two image decoders and PDF rasterization.
async function testReceiptFiles(run,read) {
    const failures=[];
    const water=readFileSync(new URL('./fixtures/receipts/water.jpg',import.meta.url)).toString('base64');
    const numbered=pdf('BT /F1 9 Tf 320 17 Td (Sayfa 1 / 1) Tj ET',water,390,336,3);
    assert.deepEqual(await read(numbered),[{date:'2026-03-05',place:'Örnek Su',amount:12.01}],'scan with selectable page number');
    for(const [name,place,amount,w,h] of [
        ['pos','Örnek Büfe',19.99,326,240],
        ['fuel','Örnek Yakıt',1785.09,326,272],
        ['water','Örnek Su',12.01,390,336],
        ['internet','Örnek İnternet',89.90,490,304]
    ]) {
        const expected=[{date:'2026-03-05',place,amount}];
        for(const ext of ['pdf','png','jpg','scan']) {
            const file=name+'.'+(ext==='scan'?'jpg':ext);
            const bytes=readFileSync(new URL('./fixtures/receipts/'+file,import.meta.url)).toString('base64');
            const rows=ext==='scan'?await read(pdf('',bytes,w,h,3)):await run(`
                readLocalDocument(new File([Uint8Array.from(atob('${bytes}'),c=>c.charCodeAt(0))],'${file}',
                    {type:'${ext==='pdf'?'application/pdf':ext==='jpg'?'image/jpeg':'image/png'}'}),
                    new AbortController().signal).then(d=>d.rows)`);
            try { assert.deepEqual(rows,expected); }
            catch { failures.push({name,ext,rows,expected}); }
        }
    }
    assert.deepEqual(failures,[]);
    console.log('PASS 16 Turkish receipt/invoice cases: POS, fuel, water, internet x PDF, PNG, JPG, scanned PDF + numbered scan');
}

export async function testDeviceDocuments(run,wait,opened) {
    const file=pdf('30 550 Td (Kart Ekstresi) Tj 0 -32 Td (05.12.2020 Yeni Kitabevi) Tj '+
        '0 -32 Td (09.12.2020 Kent Eczanesi) Tj 0 -32 Td (12.12.2020 Iade +60,00 TL) Tj '+
        '310 64 Td (425,50 TL) Tj 0 -32 Td (210,40 TL) Tj');
    const invoice=pdf('30 550 Td (DEMO SERVIS) Tj 0 -32 Td (FATURA) Tj 0 -32 Td (Tarih 18.12.2020) Tj 0 -32 Td (GENEL TOPLAM 750,00 TL) Tj');
    const id=createHash('sha256').update(file).digest('hex');
    const history=()=>run("api('document-expenses/"+id+"','GET',null,new AbortController().signal)");
    const read=body=>run("readLocalDocument(new File(["+JSON.stringify(body)+"],'test.pdf'),new AbortController().signal).then(d=>d.rows)");
    assert.deepEqual(await read(invoice),[{date:'2020-12-18',place:'DEMO SERVIS',amount:750}]);
    await testStatementLayouts(read);
    await testInvoiceLayouts(read);
    await testReceiptFiles(run,read);
    await assert.rejects(read('not a PDF'),/Geçerli/);
    for(const type of ['png','jpeg']) {
        const result=await receiptImage(run,type,['DEMO MARKET','Tarih 16.12.2020','Peynir 325,75 TL','TOPLAM 325,75 TL'],type==='jpeg');
        assert.deepEqual(result.rows,[{date:'2020-12-16',place:'DEMO MARKET',amount:325.75}],result.warnings.join());
        if(type==='jpeg') assert.deepEqual(await read(pdf('',result.jpeg)),result.rows);
    }
    const faded=await receiptImage(run,'jpeg',['DEMO MARKET','Tarih 16.12.2020','TOPLAM 325,75 TL'],false,true);
    assert.deepEqual(faded.rows,[{date:'2020-12-16',place:'DEMO MARKET',amount:325.75}],faded.warnings.join());
    const market=await receiptImage(run,'png',['DEMO MARKET','Tarih 17.12.2020','TOPKDV 12,50 TL',
        'TOPLAM 137,50 TL','NAKIT 200,00 TL','PARA USTU 62,50 TL']);
    assert.deepEqual(market.rows,[{date:'2020-12-17',place:'DEMO MARKET',amount:137.50}],market.warnings.join());
    const cafe=await receiptImage(run,'jpeg',['DEMO LOKANTA','Tarih 19.12.2020','ARA TOPLAM 250,00 TL',
        'KDV 25,00 TL','SERVIS 15,00 TL','GENEL TOPLAM 290,00 TL']);
    assert.deepEqual(cafe.rows,[{date:'2020-12-19',place:'DEMO LOKANTA',amount:290}],cafe.warnings.join());
    console.log('PASS e-archive, utility invoice, due date rejection, market and restaurant OCR');
    await run(`(async()=>{
        $('importFile').click();
        const canvas=document.createElement('canvas');
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#eee';ctx.fillRect(0,0,canvas.width,canvas.height);
        const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
        const dt=new DataTransfer();
        dt.items.add(new File([image],'blank.jpg',{type:'image/jpeg'}));
        workspace.querySelector('input[type=file]').files=dt.files;
        workspace.querySelector('.primary').click();
    })()`);
    await wait("!session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await run("[...workspace.querySelectorAll('button')].find(b=>b.textContent==='Gideri elle gir').click()");
    await wait("$('editor').open && !$('save').disabled");
    await run("$('cancel').click()");
    await wait("!$('editor').open");
    const preview=async(source=file,count=2)=>{
        await run(`{
            $('importFile').click();
            const dt=new DataTransfer();
            dt.items.add(new File([${JSON.stringify(source)}],'example.pdf',{type:'application/pdf'}));
            workspace.querySelector('input[type=file]').files=dt.files;
            workspace.querySelector('.primary').click();
        }`);
        await wait("!session.busy");
        assert.equal(await run("$('flowError').textContent"),'');
        assert.equal(await run("workspace.querySelectorAll('article').length"),count);
        if(count) assert.equal(await run("workspace.querySelector('.primary').disabled"),true);
    };
    const header=[
        ['Hesap turu : TL Vadesiz Hesap','','','',''],
        ['Islem Tarihi','Kanal*','Islem Aciklamasi','Tutar','Bakiye']
    ];
    const cash=['02/03/2020','ATM','Para cekme','-100.00','200.00'];
    await preview(statementPdf([...header,cash]),0);
    assert.match(await run("workspace.querySelector('.skippedRows li').textContent"),/Sayfa 1 · Satır .*çek/i);
    await run("$('flowClose').click()");
    const own=['02/03/2020','M','Transfer Islemleri - Alici: EFT','-95.12','104.88'];
    await preview(statementPdf([...header,cash,own,
        ['02/03/2020','M','Transfer Islemleri - Komisyon Tahsilati','-1.02','103.86'],
        ['02/03/2020','M','Mevduat Islemleri - BSMV','-0.06','103.80']
    ]),3);
    assert.deepEqual(await run(`(()=>{
        const type=workspace.querySelector('[data-group=out] article select');
        type.value='internal';type.dispatchEvent(new Event('change'));
        workspace.querySelector('input[type=checkbox]').click();
        const fees=[...workspace.querySelectorAll('[data-group=fee] article')];
        const defaults=fees.map(c=>[...c.querySelectorAll('select')].slice(0,2).map(s=>s.selectedOptions[0].text));
        const bar=workspace.querySelector('.confirmBar').textContent;
        workspace.querySelector('[data-group=fee]>input').click();
        return [defaults,bar.includes('Gider '+money(1.08)),bar.includes('1 iç transfer'),workspace.querySelectorAll('.skippedRows li').length];
    })()`),[[['Banka masrafları','Banka Transferi'],['Vergi ve harç','Banka Transferi']],true,true,1]);
    await run("workspace.querySelector('.primary').click()");
    await wait("!flow.open || !session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await opened();
    assert.equal(await run("api('internal-transfers','GET',null,new AbortController().signal).then(a=>a.some(t=>t.amount===95.12 && !t.income))"),true);
    await preview(statementPdf([...header,own]),1);
    await run("workspace.querySelector('input[type=checkbox]').click()");
    assert.equal(await run("!!workspace.querySelector('article input:invalid') && workspace.textContent.includes('eşleşen bir kayıt')"),true);
    await run("$('flowClose').click()");
    const transfers=statementPdf([
        ['Hesap turu : TL Vadesiz Hesap','','','',''],
        ['Islem Tarihi','Kanal*','Islem Aciklamasi','Tutar','Bakiye'],
        ['03/03/2020','M','Mevduat Islemleri - BSMV','-0.01','91.00'],
        ['03/03/2020','M','Transfer Islemleri - Gonderen: EFT','100.01','191.01'],
        ['03/03/2020','M','Transfer Islemleri - Alici: Havale','-100.01','91.00'],
        ['04/03/2020','M','Transfer Islemleri - Alici: EFT','25.10','116.10']
    ]);
    await preview(transfers,4);
    assert.deepEqual(await run(`(()=>{
        const group=id=>workspace.querySelector('[data-group="'+id+'"]');
        const card=group('review').querySelector('article');
        const box=card.querySelector('input');
        const type=card.querySelector('select');
        const change=value=>{type.value=value;type.dispatchEvent(new Event('change'))};
        const totals=['income','out','fee','review'].map((id,i)=>
            group(id).querySelector('summary span').textContent===money([100.01,100.01,0.01,25.10][i]));
        const blocked=box.disabled;
        change('income');
        group('income').querySelector('input').click();
        const added=box.checked && group('income').querySelector('summary span').textContent.includes(money(125.11));
        change('out');
        const moved=group('out').contains(card) && box.checked && card.querySelectorAll('select')[1].selectedOptions[0].text==='Banka Transferi';
        change('skip');
        const excluded=!box.checked && box.disabled;
        change('review');
        workspace.querySelector('input[type=checkbox]').click();
        if(workspace.querySelector('input[type=checkbox]').checked) workspace.querySelector('input[type=checkbox]').click();
        return [totals,blocked,added,moved,excluded,flow.scrollWidth<=flow.clientWidth+1];
    })()`),[[true,true,true,true],true,true,true,true,true]);
    assert.deepEqual(await run(`(()=>{
        const bulk=workspace.querySelector('input[type=checkbox]');
        const cards=[...workspace.querySelectorAll('article')];
        const boxes=cards.map(c=>c.querySelector('input'));
        bulk.click();
        const initial=boxes.map(b=>b.checked);
        bulk.click();
        const cleared=boxes.every(b=>!b.checked);
        bulk.click();boxes[2].click();
        return [initial,cleared,bulk.indeterminate,cards[0].querySelectorAll('select').length,
            cards[1].querySelectorAll('select')[1].selectedOptions[0].text,
            workspace.querySelector('.confirmBar').textContent.includes('Gelir '+money(100.01)+' · Gider '+money(100.01))];
    })()`),[[true,true,true,false],true,true,2,'Banka Transferi',true]);
    await run("workspace.querySelector('.primary').click()");
    await wait("!flow.open || !session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await opened();
    await preview(transfers,4);
    assert.deepEqual(await run("[...workspace.querySelectorAll('article')].map(c=>c.querySelector('input').disabled)"),[false,true,true,true]);
    await run("workspace.querySelector('input[type=checkbox]').click()");
    assert.deepEqual(await run("[...workspace.querySelectorAll('article')].map(c=>c.querySelector('input').checked)"),[true,false,false,false]);
    await run(`{
        workspace.querySelector('input[type=checkbox]').click();
        const type=workspace.querySelector('[data-group=review] article select');
        type.value='income';
        type.dispatchEvent(new Event('change'));
        workspace.querySelector('[data-group=income] article input').click();
        workspace.querySelector('.primary').click();
    }`);
    await wait("!flow.open || !session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await opened();
    await preview(transfers,4);
    assert.equal(await run("workspace.querySelectorAll('[data-group=done] article').length"),3);
    assert.equal(await run("workspace.querySelector('[data-group=review]').hidden"),true);
    await run("$('flowClose').click()");
    await preview();
    assert.deepEqual((await history()).imported,[]);
    assert.deepEqual(await run(`(()=>{
        const all=workspace.querySelector('input[type=checkbox]');
        const method=workspace.querySelector('select');
        all.click();
        const cards=[...workspace.querySelectorAll('article')];
        const selected=()=>cards.filter(c=>c.querySelector('input').checked).length;
        const count=selected();
        const defaultCard=method.selectedOptions[0].text==='Kredi Kartı' &&
            cards.every(c=>c.querySelectorAll('select')[1].value===method.value);
        cards[0].querySelector('input').click();
        const partial=all.indeterminate;
        all.click();
        all.click();
        const cleared=selected();
        method.selectedIndex=1;
        method.dispatchEvent(new Event('change'));
        all.click();
        return [defaultCard,count,partial,cleared,selected(),cards.every((c,i)=>{
            const [category,payment]=c.querySelectorAll('select');
            return !category.required && category.selectedOptions[0].text===['Kültür ve hobi','Eczane'][i] && payment.value===method.value;
        })];
    })()`),[true,2,true,0,2,true]);
    assert.deepEqual(await run(`(()=>{
        const card=workspace.querySelector('article');
        const edit=(selector,value)=>{
            const input=card.querySelector(selector);
            input.value=value;
            input.dispatchEvent(new Event('input',{bubbles:true}));
        };
        const category=card.querySelector('select');
        edit('input[maxlength="100"]','Yeni Yer');
        const fallback=category.selectedOptions[0].text;
        category.value=session.data.expenseCategories.find(c=>c.name==='Eğitim').id;
        category.dispatchEvent(new Event('change'));
        edit('input[maxlength="100"]','Yeni Market');
        const manual=category.selectedOptions[0].text;
        edit('input[maxlength="100"]','Yeni Yer');
        card.querySelector('.formGrid .pick input').click();
        edit('input[inputmode="decimal"]','429,01');
        edit('input[type="date"]','2020-12-11');
        return [fallback,manual,card.querySelector('.pick span').textContent,card.querySelector('.pick b').textContent===money(429.01),
            card.querySelector('p').textContent===displayDate('2020-12-11')];
    })()`),['Diğer','Eğitim','Yeni Yer',true,true]);
    assert.equal(await run("flow.scrollWidth<=flow.clientWidth+1"),true);
    assert.match(await run("workspace.querySelector('.confirmBar').textContent"),/639,41/);
    await run("workspace.querySelector('.primary').click()");
    await wait("!flow.open || !session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await opened();
    const check=async()=>{
        const h=await history();
        assert.deepEqual(h.merchantRules,[['YENİ YER',24]]);
        assert.equal(new Set(h.imported).size,2);
        assert.ok(h.imported.every(key=>/^[a-f0-9]{64}$/.test(key)));
        assert.equal(h.existing.filter(e=>e.place==='Yeni Yer' && e.amount===429.01 && e.date==='2020-12-11').length,1);
        assert.equal(h.existing.filter(e=>e.place==='Kent Eczanesi' && e.amount===210.40).length,1);
    };
    await check();
    await preview(pdf('30 550 Td (Kart Ekstresi) Tj 0 -32 Td (07.12.2020 Yeni Yer) Tj 310 0 Td (123,45 TL) Tj'),1);
    await run("workspace.querySelector('input[type=checkbox]').click()");
    assert.equal(await run("workspace.querySelector('article select').value"),'24');
    await run("$('flowClose').click()");
    await preview();
    assert.equal(await run("workspace.querySelectorAll('article input:disabled').length"),2);
    assert.equal(await run("workspace.querySelector('input[type=checkbox]').disabled"),true);
    await run("$('flowClose').click();$('month').click()");
    await wait("month===current && !$('content').inert");
    console.log('PASS offline PDF statement, invoice, PNG/JPEG OCR, preview, commit and duplicate prevention');
    return check;
}
