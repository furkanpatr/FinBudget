import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../wwwroot/local-document-parser.js',import.meta.url),'utf8');
const parser = runInNewContext(source+'\nparseLocalDocument');
const table=runInNewContext(source+'\nlocalBankTable');
const category=runInNewContext(source+'\nlocalMerchantCategory');
for(const [merchant,expected] of [
    ['POS*BİM A.Ş. 001','Market'],['A-101 / Ankara','Market'],['şok marketlerİ','Market'],
    ['Kent Eczanesi','Eczane'],['Yeni Kitabevi','Kültür ve hobi'],['OPET 001','Yakıt'],
    ['Migros Yemek','Yemek'],['İSPARK','Otopark ve geçiş'],['İstanbulkart','Ulaşım'],
    ['NETFLIX.COM','Dijital abonelikler'],['Kahve Dünyası','Kafe ve restoran'],
    ['BİMTAŞ','Diğer'],['Örnek Ltd. Şti.','Diğer'],['Market Kafe','Diğer'],
    ['Trendyol','Diğer'],['','Diğer']
]) assert.equal(category(merchant),expected,merchant);
const parse = (...pages)=>structuredClone(parser(pages));
function rejected(text) {
    const {rows,warnings} = parse(text);
    assert.equal(rows.length,0,text.slice(0,60));
    assert.ok(warnings.length);
    assert.ok(!warnings.join('').includes('Gizli'));
}
const statement = parse(
    'DEMO BANKA / Kart ekstresi\n05.12.2026 Yeni Kitabevi 425,50 TL\n09.12.2026 Kent Eczanesi 210,40 TL',
    '12.12.2026 Kitap iade +60,00 TL\nNet toplam 575,90 TL');
assert.deepEqual(statement.rows,[
    {date:'2026-12-05',place:'Yeni Kitabevi',amount:425.5},
    {date:'2026-12-09',place:'Kent Eczanesi',amount:210.4}
]);
assert.ok(statement.warnings.length);
const receipt = 'DEMO MARKET\nTarih 16.12.2026\nZeytin 180,00 TL\nPeynir 145,75 TL\nNakit 325,75 TL\nTOPLAM *325,75 TL';
assert.deepEqual(parse(receipt).rows,[{date:'2026-12-16',place:'DEMO MARKET',amount:325.75}]);
for(const pages of [[receipt,receipt.replace('DEMO MARKET','BAŞKA MARKET')],
    ['Fatura\nMarket\nFatura Tarihi: 05.03.2026','Firma: Kafe\nÖdenecek Tutar 50,00 TL']]) {
    const result=parse(...pages);
    assert.deepEqual(result.rows,[]);
    assert.match(result.warnings[0],/tek sayfa/);
}
assert.deepEqual(parse(receipt,'  ').rows,parse(receipt).rows);
const shortTotal='Market\nTarih 05.03.2026\nToplam 12,00 TL\nÖdenecek: ';
assert.deepEqual(parse(shortTotal+'50,00 TL').rows,[{date:'2026-03-05',place:'Market',amount:50}]);
assert.match(parse(shortTotal+'50,00 TL').warnings[0],/Ödenecek/);
for(const bad of ['','0,00 TL','50,001 TL','50,00 TL\nÖdenecek: 55,00 TL']) rejected(shortTotal+bad);
for(const income of ['Maaş Ödemesi','Emekli Maaşı','MAAŞINIZ','Payroll','Salary'])
    rejected('01.01.2026 '+income+' 100,00 TL');
const invoice = 'DEMO BİSİKLET\nFATURA F-001\nTarih 18.12.2026\nBakım 600,00 TL\nParça 150,00 TL\nGENEL TOPLAM 750,00 TL';
assert.deepEqual(parse(invoice).rows,[{date:'2026-12-18',place:'DEMO BİSİKLET',amount:750}]);
const issued = 'e-Arşiv Fatura\nÖrnek Enerji\nFatura Tarihi: 29/02/2024\nSon Ödeme Tarihi 10.03.2024\nÖdenecek Tutar: 1.204,09 TL';
assert.deepEqual(parse(issued).rows,[{date:'2024-02-29',place:'Örnek Enerji',amount:1204.09}]);
const receiptCases=[
    ['POS FİŞİ\nÖrnek Fırın\nİşlem Tarihi\n05 / 03 / 2026\nİşlem Tutarı * 12 , 34 TL','Örnek Fırın',12.34],
    ['S A T I Ş F İ Ş İ\nÖrnek Kafe\nTARİH : 05 . 03 . 2026 SAAT 08:30\nTOP KDV *1,23\nT O P L A M * 12 , 31 TL','Örnek Kafe',12.31],
    ['FİŞ NO: 0332\nÖrnek Büfe\n05/ 03 /26\nT0PLAM*1. 234, 56 TL','Örnek Büfe',1234.56],
    ['Örnek Fırın\nTARİH:5 / 3 / 2026\nTOPLAM : * 0 , 01 TL','Örnek Fırın',.01],
    ['Örnek Gıda\n05.03.2026\nG E N E L  T O P L A M :\n**15 ,25 TL','Örnek Gıda',15.25],
    ['POS FİŞİ\nİş Yeri Adı: Örnek Büfe\nİşlem Tarihi: 05.03.2026\nİşlem Tutarı: (TL) 19,99','Örnek Büfe',19.99],
    ['BİLGİ FİŞİ\nÖrnek Market\nFiş Tarihi 5.3.2026 11:12\nTOPLAM KDV *5,00\nTOPLAM *301,25\nNAKİT 400,00\nPARA ÜSTÜ 98,75','Örnek Market',301.25],
    ['Örnek Mutfak\nİşlem Tarihi: 05/03/26\nARA TOPLAM 200,00\nServis 20,00\nGENEL TOPLAM: 220,00 TL\nKredi Kartı 220,00','Örnek Mutfak',220],
    ['SATIŞ FİŞİ\nÖrnek Yakıt\n05-03-2026 12:10\nLİTRE 40,00\nTOPKDV 75,30\nTOPLAM TUTAR (TL) 1.785,09','Örnek Yakıt',1785.09],
    ['e-Arşiv Fatura\nSAYIN\nAlıcı Adı\nSatıcı: Örnek Teknik\nFatura Tarihi: 5 Mart 2026\nMal Hizmet Toplam Tutarı 100,00\nToplam İskonto 10,00\nVergiler Dahil Toplam Tutar 108,00\nÖdenecek Tutar 100,50 TRY','Örnek Teknik',100.50],
    ['Örnek Enerji\nFatura Dönemi 01.02.2026 - 28.02.2026\nFatura Tarihi:\n5.3.2026\nSon Ödeme Tarihi 12.03.2026\nÖDENECEK TUTAR\n₺ 305,05','Örnek Enerji',305.05],
    ['E-FATURA\nFirma Ünvanı: Örnek İnternet\nDüzenleme Tarihi: 05.03.2026 Son Ödeme Tarihi: 17.03.2026\nKDV Dahil Toplam Tutar: 89,90 TL','Örnek İnternet',89.90],
    ['Örnek Su\nFatura Kesim Tarihi: 05.03.2026\nİlk Okuma 01.02.2026\nSon Okuma 01.03.2026\nToplam Ödenecek Tutar: 12,01','Örnek Su',12.01],
    ['E-Arşiv Fatura\nSatıcı\nÖrnek Kitap\nBelge Tarihi 2026-03-05\nVergiler Dahil Toplam Tutar 0,01 TL','Örnek Kitap',.01]
];
for(const [body,place,amount] of receiptCases)
    assert.deepEqual(parse(body).rows,[{date:'2026-03-05',place,amount}],place);
for(const body of [
    'Tarih 05 . 03 . 2026\nT O P L A M 15 , 255',
    'Tarih 05 . 03 . 2026\nT O P L A M 15 , 25 50 , 00',
    'Tarih 05 . 03 . 2026\nT O P L A M 15 , 25 USD',
    'Tarih 05 . 03 . 2026\nT O P L A M 15 , 25\nTOPLAM 20,01',
    'Tarih 05 . 03 . 2026\nT O P L A M 15 , 25\nTarih 06.03.2026',
    'Tarih 05 . 03 . 2026\nT O P L A M KDV * 15 , 25',
    'Tarih 05 . 03 . 2026\nT O P L A M * 15 , 2O',
    'Tarih 05 . 03 . 2026\nT O P L A M * 15 , 25\nİ A D E F İ Ş İ',
    'Son Ödeme Tarihi 05.03.2026\nÖdenecek Tutar 99,00 TL',
    'Fatura Dönemi 05.03.2026\nÖdenecek Tutar 99,00 TL',
    'Fatura Tarihi 05.03.2026\nToplam KDV 99,00 TL',
    'Fiş Tarihi 05.03.2026\nAra Toplam 90,00\nToplam İndirim 5,00\nNakit 100,00',
    'Fatura Tarihi 05.03.2026\nGenel Toplam 125,00\nÖdenecek Tutar 99,999 TL',
    'Fatura Tarihi 05.03.2026\nÖdenecek Tutar 95,00\nÖdenecek Tutar 96,00',
    'Fatura Tarihi 05.03.2026\nVergiler Dahil Toplam 123,00\nÖdenecek Tutar 0,00 TL',
    'Fatura Tarihi 05.03.2026\nToplam 110,00\nİPTAL FİŞİ',
    'Fatura Tarihi 05.03.2026\nÖdenecek Tutar 12,00 EUR',
    'Fiş Tarihi 05.03.2026\nTOPLAM 999,00\nFiş Tarihi 06.03.2026\nTOPLAM 999,00'
]) rejected('Gizli Market\n'+body);
rejected('E-FATURA\nSAYIN\nGizli Alıcı\nFatura Tarihi: 05.03.2026\nÖdenecek Tutar: 125,00');
rejected('E-FATURA\nAD SOYAD: Gizli Alıcı\nFatura Tarihi: 05.03.2026\nÖdenecek Tutar: 125,00');
rejected('E-FATURA\nGizli Firma\nFatura Tarihi: 05.03.2026\n05.03.2026 Deneme Hizmeti 499,00 TL');
rejected('POS FİŞİ\nİş Yeri: Gizli\nİşlem Tarihi: 05.03.2026\nİşlem Tutarı 50,00\nİPTAL');
assert.match(parse(receiptCases.find(([,place])=>place==='Örnek Teknik')[0]).warnings[0],/Ödenecek tutar/);
for (const [value,amount] of [['0,01',.01],['-1.234,56 TL',1234.56],['99.999.999,99',99999999.99],['₺ 9,5',9.5],['450',450],['25.02',25.02]]) {
    assert.deepEqual(parse('29.02.24 Market '+value).rows,[{date:'2024-02-29',place:'Market',amount}]);
}
for (const value of ['1,005','0','0,00','1.234','0.001','1,2,3','100000000','999.999.999,00','1.000.00','+15,00','1,23 USD','20,01 45,00','200 300,20']) {
    rejected('01.01.2026 Gizli '+value);
}
for (const name of ['İade','İPTAL','ALACAK','Gelen EFT','KART BORCU ÖDEMESİ','Kredi Kartı Ödeme','Taksit 1/6','3 / 9','USD','Gizli 1111 2222 3333 4444','<script>','Havale','Gelir']) {
    rejected('01.01.2026 '+name+' 20,01 TL');
}
for (const text of ['',receipt+'\nTOPLAM 99,00',receipt+'\n17.12.2026',invoice+'\nİade',invoice.replace('750,00','750,001'),
    '31.02.2026 Market 22,50','01.01.2026 Gizli İADE 20,00\nTOPLAM 50,00\nİade 20,00',
    '2027-02-29 Market 0,01','01.01.2026 Market 12,00\n'.repeat(501),'x'.repeat(524289)]) rejected(text);
assert.equal(parse('2026-01-01 Market 1,00\n'.repeat(500)).rows.length,500);
const cells=(...values)=>values.map((text,i)=>typeof text==='string'
    ? {text,x:[10,105,260,350,475][i],width:text.length*5} : text).filter(w=>w?.text);
const columns={};
const channelHeader=cells('İşlem Tarihi','Kanal*','İşlem Açıklaması','Tutar','Bakiye');
const account={};
const debit=(label,amount='-1.01',balance='9,999.99')=>cells('12/03/2025','ATM',label,amount,balance);
const accountPage=table([
    cells('Hesap türü : TL Vadesiz Hesap'),channelHeader,
    debit("Mevduat İşlemleri - ATM'den 1,000.00 TL para çekme komisyonu",'-10.01'),
    debit("Mevduat İşlemleri - ATM'den Para Çekme",'-1,000.00'),
    debit('Transfer İşlemleri - Havale'),debit('Transfer İşlemleri - Komisyon Tahsilatı','-0.01'),
    debit('Mevduat İşlemleri - BSMV','0.99'),debit('Transfer İşlemleri - BSMV Tahsilatı','-0.50'),
    debit('Mevduat İşlemleri - BSMV','','-3.00'),debit('Mevduat İşlemleri - BSMV','-1.234'),
    debit('POS - İade'),debit('POS - Dükkan USD'),debit('POS - Kafe','-12.00','')
],account);
const accountNext=table([debit('POS - Market','-1,234.56'),debit('Mevduat İşlemleri - BSMV','-1.00')],account);
const accountResult=structuredClone(parser([accountPage,accountNext],account));
assert.equal(accountResult.account,true);
assert.equal(accountResult.skippedRows.length,8);
assert.deepEqual(accountResult.skippedRows[0],{page:1,row:4,date:'12/03/2025',reason:'Nakit çekimi.'});
assert.match(accountResult.skippedRows.find(s=>s.row===5).reason,/Transfer/);
assert.match(accountResult.skippedRows.find(s=>s.row===11).reason,/İade/);
assert.match(accountResult.skippedRows.find(s=>s.row===12).reason,/Döviz/);
const omitted={};
const omittedPages=[table([cells('Hesap türü : TL Vadesiz Hesap'),channelHeader,
    debit('ATM Para Çekme Gizli','-53.55')],omitted),table([
    debit('Transfer İşlemleri - Gönderen: Gizli','0.00'),
    debit('POS - İptal Gizli','-53.55'),
    cells('Gizli','ATM','POS - Gizli','-53.55','9,999.99')
],omitted)];
const noRows=structuredClone(parser(omittedPages,omitted));
assert.equal(noRows.account,true);
assert.equal(noRows.rows.length,0);
assert.deepEqual(noRows.skippedRows.map(r=>[r.page,r.row]),[[1,3],[2,1],[2,2],[2,3]]);
assert.equal(noRows.skippedRows[3].date,undefined);
assert.doesNotMatch(JSON.stringify(noRows),/Gizli|53.55|9,999/);
const unsigned=parse('Hesap Hareketleri\n01.02.2020 Market 10,00');
assert.equal(unsigned.account,true);
assert.deepEqual(unsigned.rows,[]);
assert.deepEqual(unsigned.skippedRows,[{page:1,row:2,date:'01.02.2020',reason:'Borç yönü doğrulanamadı.'}]);
const signed=parse('Hesap Hareketleri\n01.02.2020 Market -10,00',
    '02.02.2020 Gizli 10,01 TL\n03.02.2020 Kafe −10,02 TL\n04.02.2020 Gizli +10,03');
assert.deepEqual(signed.rows.map(r=>r.amount),[10,10.02]);
assert.deepEqual(signed.skippedRows.map(r=>[r.page,r.row]),[[2,1],[2,3]]);
assert.doesNotMatch(JSON.stringify(signed),/Gizli|10,01|10,03/);
const unsignedCard=parse('Kredi Kartı Hesap Özeti\n01.02.2020 Market 10,00');
assert.equal(unsignedCard.account,false);
assert.deepEqual(unsignedCard.rows,[{date:'2020-02-01',place:'Market',amount:10}]);
const textStatement=parse('Tarih Açıklama Tutar Bakiye\r\n11/03/2025 Gizli 42,00 88,00');
assert.equal(textStatement.account,true);
assert.equal(textStatement.skippedRows[0].row,2);
assert.doesNotMatch(JSON.stringify(textStatement),/Gizli|42,00|88,00/);
const mixed={};
const movement=(details,value)=>debit('Transfer İşlemleri - '+details,value);
const wrapped=movement('Alıcı: Örnek','-20.25');
const [description]=wrapped.splice(2,1);
Object.assign(wrapped[0],{y:90,h:8});
const transferPages=[table([cells('Hesap türü : TL Vadesiz Hesap'),channelHeader,
    movement('Gönderen: Örnek EFT','1,200.01'),movement('Alıcı: Örnek Havale','-1,200.01'),
    movement('Gönderen: İade','1.00'),movement('Gönderen: Örnek','-2.00'),
    movement('Alıcı: Örnek','2.00'),movement('Gönderen: Örnek','0.00'),
    movement('Gönderen: Örnek USD','50.00'),movement('Alıcı: Örnek','-1.234'),
    movement('Alıcı: İade','100.00'),movement('Gönderen: Örnek USD','-10.00'),
    movement('Gönderen: Alıcı: Örnek','-0.01'),movement('Alıcı: Örnek','0.00'),
    movement('Alıcı: Örnek','12.345'),movement('Alıcı: Örnek','12.00').slice(0,4),
    movement('Gönderen: Örnek','2.02').slice(0,4)
],mixed),table([[{...description,y:95}],wrapped,[{text:'Mobil',x:description.x,y:85}],
    debit('Kart İşlemleri - Gön: Örnek ATM Para Transferi','0.01')
],mixed)];
const movements=structuredClone(parser(transferPages,mixed)).rows;
assert.deepEqual(movements.filter(r=>r.review),[
    {date:'2025-03-12',amount:2,place:'Transfer',transfer:true,review:true,credit:false},
    {date:'2025-03-12',amount:2,place:'Transfer',transfer:true,review:true,credit:true}
]);
assert.deepEqual(movements.filter(r=>!r.review).map(r=>[r.place,r.amount,!!r.income,r.transfer]),[
    ['Gelen EFT',1200.01,true,true],['Giden havale',1200.01,false,true],
    ['Giden transfer',20.25,false,true],['Gelen transfer',0.01,true,true]
]);
assert.deepEqual(structuredClone(parser([accountPage,accountNext],account)).rows.map(r=>[r.place,r.amount,!!r.fee]),[
    ['ATM komisyonu',10.01,true],['Banka komisyonu',0.01,true],['BSMV',0.50,true],['BSMV',1,true],['Market',1234.56,false]
]);
const merchantState={};
const merchantPage=table([cells('Hesap türü : TL Vadesiz Hesap'),channelHeader,debit('POS - BSMV')],merchantState);
assert.equal(parser([merchantPage],merchantState).rows[0].fee,undefined);
assert.equal(table([debit('Mevduat İşlemleri - BSMV')],merchantState),'İşlem Tarihi');
for(const currency of ['USD','EUR','']) rejected(table([
    cells('Hesap türü : '+currency+' Vadesiz Hesap'),channelHeader,debit('Mevduat İşlemleri - BSMV')
],{}));
const cardState={};
const cardHeader=cells('İşlem tarihi','Açıklama','Taksit','Tutar');
const cardFirst=table([
    cardHeader,
    cells('11/03/2025','Kitapçı','','1.234,56 TL'),
    cells('11/03/2025','Market','','- 20,00 TL'),
    cells('11/03/2025','Kafe','','−5,00 TL'),
    cells('11/03/2025','Mağaza','1/2','59,99 TL'),
    cells('11/03/2025','Boş','30,00 TL',''),
    cells('11/03/2025','Döviz','','19,00 EUR'),
    cells('11/03/2025','Belirsiz','','19,00'),
    cells('11/03/2025','Hassas','','19,001 TL')
],cardState);
const cardNext=table([
    cells('12/03/2025','Büfe','','0,01 TL'),
    cardHeader,
    cells('13/03/2025','Fırın','','25,00 TL')
],cardState);
const cardResult=structuredClone(parser([cardFirst,cardNext],cardState));
assert.equal(cardResult.account,false);
assert.equal(cardResult.skippedRows.length,7);
assert.match(cardResult.skippedRows.find(r=>r.row===5).reason,/Taksit/);
assert.deepEqual(parse(cardFirst,cardNext).rows,[
    {date:'2025-03-11',place:'Kitapçı',amount:1234.56},
    {date:'2025-03-12',place:'Büfe',amount:.01},
    {date:'2025-03-13',place:'Fırın',amount:25}
]);
rejected('İşlem tarihi Açıklama Taksit Tutar\n11/03/2025 Market - 20,00 TL');
rejected(table([cells('İşlem tarihi Açıklama Taksit Tutar'),cells('11/03/2025','Market','','20,00 TL')],{}));
const first=table([
    cells('İşlem','Açıklama','Tutar','Kalan Borç','ParafPara'),
    cells('Tarihi','','(TL)','(TL)/Taksit','(TL)'),
    cells('5 Şubat 2026','Örnek Market',{text:'12.345,67',x:242,width:52},'','1,00'),
    cells('6.2.2026','Eksik','','','10,00')
],columns);
const next=table([cells('07 Mar. 2026','Kitap','12,34','','0,03')],columns);
assert.deepEqual(parse(first,next).rows,[
    {date:'2026-02-05',place:'Örnek Market',amount:12345.67},
    {date:'2026-03-07',place:'Kitap',amount:12.34}
]);
assert.deepEqual(parse(table([
    cells('Tarih','Açıklama','İşlem Tutarı','Bakiye'),
    cells('18.3.2026','12:17:34 Market','−125,90','3.970,45'),
    cells('18.3.2026','Maaş','100,00','4.070,45'),
    cells('18.3.2026','Boş','','4.070,45'),
    cells('18.3.2026','Gelen EFT','-200,00','3.870,45')
],{})).rows,[{date:'2026-03-18',place:'Market',amount:125.90}]);
rejected('İşlem Tarihi Açıklama Tutar (TL) Puan\n15.05.2025 Gizli 300');
rejected(table([cells('İşlem Tarihi Açıklama Tutar (TL) Puan'),cells('01.05.2026','Market','','90')],{}));
rejected(table([cells('İşlem Tarihi','Açıklama','Tutar (USD)'),cells('01.05.2026','Market','70')],{}));
for(const currency of ['CHF','JPY','GBP','CAD','AUD','USD','EUR','€','$','£','¥']) {
    const heading='Tutar ('+currency+')';
    rejected('İşlem Tarihi Açıklama '+heading+'\n01.01.2026 Market 100,00');
    rejected(table([cells('İşlem Tarihi','Açıklama',heading),cells('01.01.2026','Market','100,00')],{}));
}
assert.deepEqual(parse(table([
    cells('İşlem Tarihi','İşlem Açıklaması','TL Tutar','USD Tutar','Bankkart Lira'),
    cells('01.01.2026','Market','99,99','','1,00'),
    cells('02.01.2026','Kafe','','10,00','')
],{})).rows,[{date:'2026-01-01',place:'Market',amount:99.99}]);
rejected('05 Aralık 2026 Gizli 120,50 45,00');
rejected('29 Şubat 2025 Gizli 100,00');
console.log('Local document parser tests passed');
