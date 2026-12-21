'use strict';

function localBankLabel(s) {
    return s.toUpperCase().replace(/İ/g,'I').replace(/Ş/g,'S').replace(/Ç/g,'C')
        .replace(/Ğ/g,'G').replace(/Ü/g,'U').replace(/Ö/g,'O').replace(/\s+/g,' ').trim();
}
// Match whole merchant tokens only. Conflicting signals need human review.
const localMerchantRules=[
    ['Market',/\b(?:MIGROS(?:JET)?(?! YEMEK\b)|BIM|A ?101|SOK|CARREFOUR ?SA|MACROCENTER|TARIM KREDI MARKET|HAKMAR|(?:SUPER|HIPER)?MARKET(?:I|LERI)?|BAKKAL)\b/],
    ['Eczane',/\bECZANE(?:SI)?\b/],
    ['Sağlık',/\b(?:HASTANE(?:SI)?|POLIKLINIGI|KLINIK|DIS KLINIGI|TIP MERKEZI)\b/],
    ['Yemek',/\b(?:YEMEK ?SEPETI|GETIR ?YEMEK|TRENDYOL YEMEK|MIGROS YEMEK)\b/],
    ['Kafe ve restoran',/\b(?:KAFE|CAFE|KAHVECISI|KAHVE DUNYASI|COFFEE|STARBUCKS|RESTORAN|RESTAURANT|LOKANTA(?:SI)?|BURGER KING|MCDONALD ?S|PIZZA|KEBAP|DONER|PASTANE(?:SI)?)\b/],
    ['Yakıt',/\b(?:AKARYAKIT|BENZIN ISTASYONU|PETROL OFISI|SHELL|OPET|AYTEMIZ|SUNPET)\b/],
    ['Ulaşım',/\b(?:ISTANBUL ?KART|ANKARA ?KART|IZMIRIM KART|BITAKSI|TAKSI|UBER|TCDD|IETT)\b/],
    ['Otopark ve geçiş',/\b(?:ISPARK|OTOPARK(?:I)?|HGS|OGS|OTOYOL)\b/],
    ['Giyim',/\b(?:LC WAIKIKI|LCW|DEFACTO|KOTON|BOYNER|ZARA|MAVI GIYIM|GIYIM|AYAKKABI)\b/],
    ['Kişisel',/\b(?:GRATIS|WATSONS|ROSSMANN|KUAFOR|BERBER|KOZMETIK)\b/],
    ['Teknoloji',/\b(?:TEKNOSA|MEDIA ?MARKT|VATAN BILGISAYAR)\b/],
    ['Dijital abonelikler',/\b(?:NETFLIX|SPOTIFY|YOUTUBE PREMIUM|DISNEY PLUS|AMAZON PRIME|BLUTV|EXXEN)\b/],
    ['İnternet',/\b(?:TURKNET|SUPERONLINE|KABLONET|TTNET)\b/],
    ['Elektrik',/\b(?:ELEKTRIK|ENERJISA|BEDAS)\b/],
    ['Doğal gaz',/\b(?:DOGAL ?GAZ|IGDAS|BASKENTGAZ)\b/],
    ['Su',/\b(?:ISKI|ASKI|IZSU|BUSKI|SU IDARESI)\b/],
    ['Evcil hayvan',/\b(?:PET ?SHOP|VETERINER)\b/],
    ['Kültür ve hobi',/\b(?:KITABEVI|KITAPCI|KITAP YURDU|KITAPYURDU)\b/],
    ['Tatil ve seyahat',/\b(?:OTEL|HOTEL|AIRBNB|TURK HAVA YOLLARI|PEGASUS HAVA)\b/],
    ['Spor',/\b(?:MACFIT|SPOR SALONU)\b/],
    ['Sigorta',/\bSIGORTA\b/]
];
function localMerchantCategory(place) {
    const label=localBankLabel(place.normalize('NFKC')).replace(/[^A-Z0-9]+/g,' ').trim();
    const matches=localMerchantRules.filter(([,pattern])=>pattern.test(label));
    return matches.length===1 ? matches[0][0] : 'Diğer';
}
const bankMonths=['OCAK','SUBAT','MART','NISAN','MAYIS','HAZIRAN','TEMMUZ','AGUSTOS','EYLUL','EKIM','KASIM','ARALIK'];
const localForeignCurrency=/[$€£¥]|\b(?:USD|EUR|GBP|CHF|JPY|CAD|AUD|DOLAR|EURO)\b/;
function localBankDates(text) {
    return text.replace(/\b(\d{1,2})\s+([a-zçğıöşüİ]{3,7})\.?\s+(\d{4})\b/giu,(all,day,name,year)=>{
        const label=localBankLabel(name);
        const i=bankMonths.findIndex(m=>m===label || m.slice(0,3)===label);
        return i<0 ? all : day.padStart(2,'0')+'.'+String(i+1).padStart(2,'0')+'.'+year;
    }).replace(/(?<![\d.,])\b(\d{1,2})([./-])(\d{1,2})\2(\d{4})\b/g,
        (_,d,sep,m,y)=>d.padStart(2,'0')+sep+m.padStart(2,'0')+sep+y);
}

// Some PDF generators print the two halves of the header on separate baselines.
function localBankHeading(top,bottom) {
    if(!bottom || !/^ISLEM\b/.test(localBankLabel(top[0].text)) ||
        !/^TARIH/.test(localBankLabel(bottom[0].text)) || bottom.some(w=>/\d/.test(w.text))) return;
    const cells=top.map(w=>({...w}));
    for(const part of bottom) {
        const nearest=cells.reduce((best,c)=>Math.abs(c.x-part.x)<Math.abs(best.x-part.x)?c:best);
        if(Math.abs(nearest.x-part.x)>24) return;
        nearest.text+=' '+part.text;
    }
    return cells;
}

// In channel statements the description can contain the cash amount, and
// the last number is the balance. Only the penultimate column is a debit.
function localAccountMovement(line,columns) {
    const date=line[0].text;
    if(!/^\d{2}\/\d{2}\/\d{4}$/.test(date)) return '';
    if(!columns || line.length!==5) return date;
    const [,channel,description,amount,balance]=line;
    const [start,via,,value,remaining]=columns;
    if(Math.abs(line[0].x-start)>10 || Math.abs(channel.x-via)>15 ||
        description.x<=channel.x || description.x>=value ||
        amount.x<value-28 || amount.x+amount.width>remaining ||
        balance.x<remaining-12 || balance.x<=amount.x+amount.width) return date;
    const decimal=/^-?(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2})\.\d{2}$/;
    if(!decimal.test(amount.text) || !amount.text.startsWith('-') || !decimal.test(balance.text)) return date;
    const label=localBankLabel(description.text);
    if(localForeignCurrency.test(label) || /\b(?:IADE|IPTAL|TAKSIT)\w*/.test(label)) return date;
    let place;
    if(/^(?:MEVDUAT|TRANSFER) ISLEMLERI - BSMV(?: TAHSILATI)?$/.test(label)) place='BSMV';
    else if(label==='TRANSFER ISLEMLERI - KOMISYON TAHSILATI') place='Banka komisyonu';
    else if(/^MEVDUAT ISLEMLERI - ATM\b.* PARA CEKME KOMISYONU$/.test(label)) place='ATM komisyonu';
    else if(/^(?:POS|ALISVERIS|KARTLI ALISVERIS) - /.test(label))
        place=description.text.slice(description.text.indexOf(' - ')+3).trim();
    if(!place || /PARA CEKME|NAKIT AVANS/.test(localBankLabel(place))) return date;
    return date+' '+place+' '+amount.text.replace(/,/g,'').replace('.',',');
}

// Preserve column geometry until the TL cell is known. A blank amount must
// never shift a reward, a balance or a foreign amount into the expense.
function localBankTable(lines,state) {
    const out=[];
    const header=/^(?:ISLEM )?TARIH(?:I)? (?:DONEM ICI ISLEMLER|ISLEMLER|(?:ISLEM )?ACIKLAMA(?:SI)?) /;
    const column=/KALAN (?:BORC|TUTAR)|(?:USD|EUR) TUTAR|(?:TL |ISLEM )?TUTAR(?:I)?\b|PARAFPARA|(?:WORLD)?PUAN|BONUS|BANKKART LIRA|CHIP[- ]?PARA|BAKIYE/g;
    const text=words=>words.map(w=>w.text).join(' ');
    for(let n=0;n<lines.length;n++) {
        const merged=localBankHeading(lines[n],lines[n+1]);
        const line=merged || lines[n];
        if(merged) n++;
        const raw=text(line);
        const label=localBankLabel(raw);
        if(/^HESAP\b/.test(label) && /\bVADESIZ HESAP\b/.test(label)) {
            state.tlAccount=/\bTL VADESIZ HESAP\b/.test(label) && !localForeignCurrency.test(label);
            if(!state.tlAccount) state.columns=null;
        }
        if(/^ISLEM TARIHI KANAL\*? ISLEM ACIKLAMASI TUTAR BAKIYE$/.test(label)) {
            state.channelTable=true;
            state.slots=null;
            state.columns=state.tlAccount && line.length===5 ? line.map(w=>w.x) : null;
            out.push('İşlem Tarihi');
            continue;
        }
        if(state.channelTable && !header.test(label)) {
            if(/^\d{2}\/\d{2}\/\d{4}\b/.test(raw)) out.push(localAccountMovement(line,state.columns));
            continue;
        }
        state.channelTable=false;
        if(header.test(label) && /TUTAR|BAKIYE|PUAN|BONUS|PARAFPARA|BANKKART/.test(label)) {
            const offsets=new Map();
            let pos=0;
            for(const w of line) {
                offsets.set(pos,w);
                pos+=localBankLabel(w.text).length+1;
            }
            const slots=Array.from(label.matchAll(column),m=>({
                x:offsets.get(m.index)?.x,
                width:offsets.get(m.index)?.width || 0,
                kind:/^(?:ISLEM |TL )?TUTAR/.test(m[0])?'amount':
                    m[0]==='BAKIYE'?'balance':/^(KALAN|USD|EUR)/.test(m[0])?'excluded':'reward'
            }));
            // Enpara card statements show credits as negatives. Only accept
            // purchases with an empty installment cell and explicit TL amount.
            if(label==='ISLEM TARIHI ACIKLAMA TAKSIT TUTAR') {
                const installment=offsets.get(label.indexOf('TAKSIT'));
                slots.unshift({kind:'installment',x:installment?.x,width:installment?.width});
            }
            const multiple=slots.length>1 || /USD|EUR|TAKSIT|BAKIYE|PUAN|BONUS|PARAFPARA|BANKKART/.test(label);
            state.slots=multiple ? slots : null;
            // Only separately located USD/EUR columns can be discarded safely.
            // All other foreign currency headings apply to the whole table.
            const foreign=localForeignCurrency.test(label.replace(/\b(?:USD|EUR) TUTAR\b/g,''));
            if(foreign || (multiple &&
                (slots.length<2 || slots.filter(s=>s.kind==='amount').length!==1 ||
                 slots.some((s,i)=>!Number.isFinite(s.x) || (i && s.x-slots[i-1].x<16)))))
                state.slots=[];
            for(let i=1;i<slots.length;i++) {
                const prev=slots[i-1];
                slots[i].boundary=(Math.min(prev.x+prev.width,slots[i].x)+slots[i].x)/2;
            }
            out.push('İşlem Tarihi');
            continue;
        }
        if(/^(?:ISLEM )?TARIH(?:I)?\b/.test(label) &&
            (localForeignCurrency.test(label) || /PUAN|BAKIYE|KALAN|BONUS|PARAFPARA|BANKKART|CHIP[- ]?PARA/.test(label)))
            state.slots=[];
        const slots=state.slots;
        const full=localBankDates(raw);
        const date=full.match(/^(?:\d{4}-\d\d-\d\d|\d\d[./-]\d\d[./-](?:\d{4}|\d\d))\b/)?.[0];
        if(!slots || !date) {
            out.push(raw);
            continue;
        }
        const cells=slots.map(()=>[]);
        const prefix=[];
        let invalid=!slots.length;
        for(const word of line) {
            if(!slots.length) break;
            const center=word.x+word.width/2;
            if(word.x<slots[0].x-12 && center<slots[0].x-4) {
                prefix.push(word);
                continue;
            }
            let i=0;
            while(i+1<slots.length && center>=slots[i+1].boundary) i++;
            if((i+1<slots.length && word.x+word.width>slots[i+1].x+3) ||
                (i && word.x<slots[i-1].x+slots[i-1].width-3) ||
                word.x<slots[i].x-35 || word.x>slots[i].x+slots[i].width+24) invalid=true;
            cells[i].push(word);
        }
        let value='';
        for(const [i,slot] of slots.entries()) {
            const field=text(cells[i]);
            if(slot.kind==='amount') value=field;
            else if(slot.kind==='installment' && field) invalid=true;
            else if(slot.kind==='excluded' && !/^(?:-|0[.,]00)?$/.test(field)) invalid=true;
            else if(slot.kind==='reward' && field && !/^(?:-|[\d.,]+(?: TL)?)$/i.test(field)) invalid=true;
            else if(slot.kind==='balance' && !/^-?[\d.,]+(?: TL)?$/i.test(field)) invalid=true;
        }
        // Account balances alone do not establish debit direction.
        if(slots.some(s=>s.kind==='balance') && !/^[-−]/.test(value)) invalid=true;
        if(slots[0]?.kind==='installment' && !/^[\d.]+,\d{2}\s*TL$/i.test(value)) invalid=true;
        if(!/^[-−]?\s*(?:TL\s*|₺\s*)?[\d.,]+(?:\s*(?:TL|TRY|₺))?$/i.test(value)) invalid=true;
        out.push(invalid ? date : text(prefix)+' '+value);
    }
    return out.join('\n');
}

// Thermal printers often space out headings. Restrict OCR substitutions to
// labels; never infer a missing separator, replace a digit or join two amounts.
function receiptLabel(label) {
    return label
        .replace(/^(?:G ?E ?N ?E ?L ?)?T ?[O0] ?P ?L ?A ?M(?=[ :*₺(]|$)/,
            s=>s.startsWith('G')?'GENEL TOPLAM':'TOPLAM')
        .replace(/^(S ?A ?T ?I ?S|P ?O ?S|B ?I ?L ?G ?I) F ?I ?S(?: ?I)?\b/,
            (_,kind)=>kind.replace(/ /g,'')+' FIS')
        .replace(/^F ?I ?S(?: ?I)?\b/,'FIS')
        .replace(/^T ?O ?P ?K ?D ?V\b/,'TOPKDV')
        .replace(/^T ?A ?R ?I ?H\b/,'TARIH')
        .replace(/^(?:I ?A ?D ?E|I ?P ?T ?A ?L|T ?A ?K ?S ?I ?T)\b/,s=>s.replace(/ /g,''))
        .replace(/\b(\d{1,2}) ?([./-]) ?(\d{1,2}) ?\2 ?(\d{4}|\d\d)\b/g,
            (_,d,sep,m,y)=>d.padStart(2,'0')+sep+m.padStart(2,'0')+sep+y);
}

// Only propose rows. Never save raw OCR text, skipped lines or account identifiers.
function parseLocalDocument(pages) {
    const fail = reason=>({rows:[],warnings:[reason]});
    if (!Array.isArray(pages) || !pages.length || pages.some(p=>typeof p!=='string') ||
        pages.reduce((sum,p)=>sum+p.length,0)>524288)
        return fail('Belgedeki metin boş veya çok uzun. Daha kısa bir belge seç.');
    const lines = pages.join('\n').normalize('NFKC').split(/[\r\n\f]/)
        .map(s=>localBankDates(s.trim().replace(/\s+/g,' '))).filter(Boolean);
    if (!lines.length || lines.some(s=>s.length>1024))
        return fail('Belgenin satırları okunamadı. Daha net bir belge seç.');
    const fold = localBankLabel;
    const dates = /\b(?:\d{4}-\d\d-\d\d|\d\d[./-]\d\d[./-](?:\d{4}|\d\d))\b/g;
    function dateOf(s) {
        const d = /^(\d\d)([./-])(\d\d)\2(\d{4}|\d\d)$/.exec(s);
        const iso = d ? (d[4].length===2?'20':'')+d[4]+'-'+d[3]+'-'+d[1] : s;
        const day = new Date(iso+'T00:00:00Z');
        if (iso>='0002-01-01' && iso<='9998-12-31' && Number.isFinite(+day) &&
            day.toISOString().slice(0,10)===iso) return iso;
    }
    // A grouped amount requires a decimal comma. Never round or guess "1.234".
    function moneyOf(s,statement) {
        const match = /^(-?)(?:₺|TL|TRY)?\s*(\d{1,8}|\d{1,2}(?:\.\d{3}){1,2})(?:,(\d\d?)|\.(\d\d?))?\s*(?:TL|TRY|₺)?$/.exec(s);
        if (!match || (!statement && match[1]) || (match[2].includes('.') && !match[3])) return;
        const cents = Number(match[2].replace(/\./g,''))*100 + Number((match[3]||match[4]||'').padEnd(2,'0'));
        if (cents>0 && cents<=9999999999) return cents/100;
    }
    const skip = /\b(?:IADE\w*|IPTAL\w*|ALACAK\w*|GELEN|GIRIS\w*|GELIR\w*|MAAS(?:I|INIZ)?|SALARY|PAYROLL|YATAN|TAHSILAT\w*|REFUND\w*|CREDIT|CR|INCOMING|ODEMENIZ\w*|KART\w* (?:BORC\w*|ODEME\w*)|BORC\w* ODEME\w*|DEVREDEN|BAKIYE\w*|TOPLAM\w*|EFT|HAVALE|FAST|TRANSFER\w*|VIRMAN|TAKSIT\w*)\b|\d\s*\/\s*\d|[+()]/;
    function merchant(s) {
        const name = s.replace(/^[012]\d:[0-5]\d(?::[0-5]\d)? /, '').trim();
        if (name.length>100 || !/[A-Z]{2}/.test(fold(name)) ||
            /[\p{Cc}\p{Cf}<>@]|(?:\d[ -]?){10}|(?:\*|X){4} *\d{4}|\bTR *\d{2}/iu.test(name)) return;
        return name;
    }
    const labels = lines.map(s=>receiptLabel(fold(s)));
    const pos=labels.some(s=>/^(?:POS|SATIS) FISI?\b/.test(s));
    const statement=labels.some(s=>/\b(?:EKSTRE\w*|HESAP OZETI|HESAP HAREKETLERI)\b/.test(s) ||
        /^ISLEM TARIHI (?:ACIKLAMA|ISLEM|DONEM|TUTAR)/.test(s) || (!pos && s==='ISLEM TARIHI'));
    const receipt=labels.some(s=>/^(?:E[- ]?ARSIV|E[- ]?FATURA|FATURA\w*|FISI?|(?:BILGI|SATIS|POS) FISI?|ODENECEK|TOPKDV|ARA TOPLAM|GENEL TOPLAM)\b/.test(s));
    const transaction=labels.some(s=>s.startsWith(s.match(dates)?.[0]+' ') && / [A-Z].* \S*\d[.,]\d\d?(?: ?TL)?$/.test(s));
    const total=/^(?:(?:TOPLAM )?ODENECEK(?: (?:TOPLAM(?: TUTARI?)?|TUTARI?|MIKTAR))?|(?:VERGILER|KDV) DAHIL TOPLAM(?: TUTARI?)?|(?:GENEL ?)?TOPLAM(?: TUTARI?)?|FATURA TUTARI)(?=[ :*₺(]|$)/;
    if(!statement && (receipt || (!transaction && labels.some(s=>total.test(s))))) {
        if(pages.filter(p=>p.trim()).length>1)
            return fail('Fiş ve faturalar için tek sayfa seç. Çok sayfalı belgelerde yalnızca banka ekstresi okunabilir.');
        if(labels.some(s=>localForeignCurrency.test(s) || /\b(?:IADE\w*|IPTAL\w*|TAKSIT\w*|REFUND)\b/.test(s)))
            return fail('İade, iptal, taksit veya döviz içeren belgeyi elle kontrol et.');
        const payable=new Set(), final=new Set(), plain=new Set();
        const issueDates=new Set(), otherDates=new Set(), sellers=new Set();
        const seller=/^(?:SATICI|FIRMA|IS ?YERI|MAGAZA)(?: (?:ADI|UNVANI|TICARI UNVANI))?\s*(?::|$)\s*/;
        const issue=/^(?:FATURA(?: KESIM| DUZENLEME)?|DUZENLEME|FIS|BELGE|ISLEM|SATIS) TARIHI?\b/;
        const unrelated=/\b(?:SON ODEME|VADE\w*|DONEM\w*|OKUMA|TESLIM\w*|SIPARIS|SEVK|HIZMET TARIHI|SON KULLANMA)\b/;
        for(const [i,s] of labels.entries()) {
            const heading=s.match(total)?.[0] || (pos && s.match(/^(?:ISLEM )?TUTARI?\b/)?.[0]);
            // Ignore tax, quantity and discount summaries, including "TOPLAM KDV".
            if(heading && !/^TOPLAM (?:KDV|VERGI\w*|INDIRIM\w*|ISKONTO\w*|MIKTAR|ADET|URUN|MATRAH\w*|HIZMET)\b/.test(s)) {
                const group=heading.includes('ODENECEK')?payable:heading.startsWith('TOPLAM')?plain:final;
                const rest=s.slice(heading.length).replace(/^[: ]*(?:\((?:TL|TRY|₺)\))?[:* ]*/,'');
                const value=(rest || labels[i+1] || '').replace(/^\*+\s*/,'')
                    .replace(/(\d) ?([.,]) ?(?=\d)/g,'$1$2')
                    // A faint crossbar on the printed T can turn TL into İL.
                    .replace(/([.,]\d{2}) IL$/,'$1 TL');
                group.add(moneyOf(value,false));
            }
            if(issue.test(s)) {
                const field=s.replace(issue,'').replace(/^[: ]*/,'') || labels[i+1] || '';
                const issued=field.split(unrelated)[0].match(dates);
                if(issued?.length===1) issueDates.add(dateOf(issued[0]));
                else issueDates.add(undefined);
            } else if(!unrelated.test(s) && !(i && unrelated.test(labels[i-1]) && !labels[i-1].match(dates))) {
                for(const token of s.match(dates)||[]) otherDates.add(dateOf(token));
            }
            const tag=s.match(seller)?.[0];
            if(tag) sellers.add(lines[i].slice(tag.length).trim() || lines[i+1] || '');
        }
        const totals=[payable,final,plain];
        const amounts=totals.find(group=>group.size) || plain;
        const unique=issueDates.size?issueDates:otherDates;
        const [amount]=amounts,[date]=unique;
        if(!amount || amounts.size!==1) return fail('Tek bir TL toplamı okunamadı. Ödenecek tutarı kontrol et.');
        if(!date || unique.size!==1) return fail('Fiş veya fatura tarihi okunamadı. Son ödeme tarihi kullanılmaz.');
        const buyer=/^(?:SAYIN|ALICI|MUSTERI|ABONE|TESLIMAT|FATURA ADRESI|AD SOYAD|ADI SOYADI)\b/;
        const metadata=/^(?:(?:E[- ]?)?(?:FATURA\w*|ARSIV\w*|FIS\w*)|(?:SATIS|PERAKENDE SATIS|BILGI|POS|YAZAR KASA) FISI?|(?:ELEKTRIK|SU|DOGAL ?GAZ|INTERNET|TELEFON) FATURASI|TARIH\w*|SAAT|KDV|TOPKDV|VKN|VERGI\w*|TCKN|TEL\w*|ETTN|TOPLAM\w*|GENEL TOPLAM|ODENECEK|ADRES|KASA|KASIYER|BELGE|ISLEM|DONEM\w*|DUZENLEME|MERSIS|IBAN|SUBE|SERI|NAKIT|PARA USTU|KREDI KARTI|ODEME|ARA TOPLAM)\b/;
        const candidates=sellers.size?[...sellers]:lines.slice(0,8);
        if(sellers.size>1) return fail('Birden çok satıcı bulundu. Tek bir belge seç.');
        for(const line of candidates) {
            const label=receiptLabel(fold(line));
            if(buyer.test(label)) break;
            if(metadata.test(label) || label.match(dates) || /\d ?[.,] ?\d/.test(line)) continue;
            const place=merchant(line);
            if(place) {
                const warnings=totals.some(group=>[...group].some(n=>n && n!==amount))
                    ? [payable.size?'Ödenecek tutar diğer toplamlardan farklı. Kaydetmeden önce kontrol et.':
                        'Belgede farklı toplamlar var. Genel toplamı kontrol et.'] : [];
                return {rows:[{date,place,amount}],warnings};
            }
        }
        return fail('Satıcı adı okunamadı. İş yerinin göründüğü bir belge seç.');
    }
    const rows = [];
    let skipped = 0;
    let uncertain=false;
    for (const line of lines) {
        const label=fold(line);
        if(/^(?:ISLEM )?TARIH(?:I)?\b/.test(label) && !line.match(dates))
            uncertain=localForeignCurrency.test(label) || /TAKSIT|BAKIYE|BONUS|PUAN|PARAFPARA|BANKKART|KALAN BORC|KALAN TUTAR|CHIP[- ]?PARA/.test(label);
        const tokens = line.match(dates);
        if (!tokens) continue;
        const date = dateOf(tokens[0]);
        const body = line.slice(tokens[0].length).trim().replace(/−/g,'-');
        const parts = /^(.*?) (-? ?(?:TL ?|TRY ?|₺ ?)?[\d.,]+ ?(?:TL|TRY|₺)?)$/i.exec(body);
        const place = parts && merchant(parts[1]);
        const amount = parts && moneyOf(fold(parts[2]),true);
        if (uncertain || !line.startsWith(tokens[0]+' ') || tokens.length!==1 || !date || !place || !amount ||
            skip.test(fold(body)) || localForeignCurrency.test(fold(body)) ||
            /(?:\d[.,]\d| \d+$|[-−:₺]$|₺|\b(?:TL|TRY)\b)/i.test(place)) {
            skipped++;
            continue;
        }
        rows.push({date,place,amount});
        if (rows.length>500) return fail('En fazla 500 işlem okunabilir. Daha kısa bir ekstre seç.');
    }
    if (!rows.length) return {...fail('Güvenle ayrıştırılabilen TL harcaması bulunamadı. Tarih, iş yeri ve tutarı kontrol et.'),unrecognized:true};
    const warnings = skipped ? ['Tarih içeren '+skipped+' satır atlandı. İade, taksit, döviz ve belirsiz sütunları belgede kontrol et.'] : [];
    return {rows,warnings,isStatement:true};
}
