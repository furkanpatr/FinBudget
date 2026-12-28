'use strict';

// A4, PDF points. Keep the file ASCII by hex-encoding all text, including
// category names. The six Turkish letters missing in WinAnsi use glyph names.
function monthlyReport(period,data,example=false) {
    const glyphs='ĞğİıŞş';
    const encode=text=>Array.from(String(text),c=>{
        const index=glyphs.indexOf(c);
        const value=index>=0?128+index:c.charCodeAt(0);
        const byte=index>=0 || (value>=32 && value<=126) || (value>=160 && value<=255)?value:63;
        return byte.toString(16).padStart(2,'0');
    }).join('');
    const ink='0.08 0.15 0.27', blue='0.12 0.32 0.76', muted='0.30 0.37 0.47';
    const pale='0.93 0.96 1', white='1 1 1', teal='0.01 0.43 0.36';
    const amount=cents=>(cents/100).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})+' TL';
    const label=dateLabel(period,{month:'long',year:'numeric'});
    const figures=dashboardFigures(data);
    const categories=[...(data.categories||[])].sort((a,b)=>b.amount-a.amount);
    const pages=[];
    let stream='';
    function rect(x,y,w,h,color) {
        stream+=color+' rg '+x+' '+(842-y-h)+' '+w+' '+h+' re f\n';
    }
    function text(x,y,size,value,color=ink,bold=false) {
        stream+='BT /F'+(bold?2:1)+' '+size+' Tf '+color+' rg '+x+' '+(842-y)+' Td <'+encode(value)+'> Tj ET\n';
    }
    let offset=0;
    do {
        stream='';
        const first=offset===0;
        rect(0,0,595,105,ink);
        text(38,35,12,example?'FinBudget   /   ÖRNEK VERİ':'FinBudget',white,true);
        text(38,79,24,'Aylık finans raporu',white,true);
        text(414,78,14,label,white,true);
        if (first) {
            rect(36,128,523,75,pale);
            for (const [i,[name,cents]] of [['Gelir',figures.income],['Gider',figures.expense],['Aylık net',figures.net]].entries()) {
                const x=48+i*174;
                text(x,152,11,name,muted);
                const value=amount(cents);
                text(x,182,Math.min(17,Math.floor(244/value.length)),value,i===2?blue:ink,true);
            }
            text(38,232,11,'Tasarruf oranı',muted);
            text(164,232,11,figures.income?figures.rate:'Gelir yok',ink,true);
            text(295,232,11,'Gidere dahil taksit',muted);
            text(415,232,11,amount(figures.installments),ink,true);
            const goal=Math.round((data.savingsGoal||0)*100);
            text(38,257,11,'Birikim hedefi',muted);
            text(164,257,11,goal?amount(goal)+'   /   %'+goalProgress(figures.net,goal).percent:'Belirlenmedi',ink,true);
            const prev=data.previousMonth;
            if (prev && (prev.income || prev.expense)) {
                const delta=figures.expense-Math.round(prev.expense*100);
                text(38,284,11,delta?'Önceki aya göre gider '+amount(Math.abs(delta))+(delta>0?' arttı.':' azaldı.'):'Gider önceki ayla aynı.',blue);
            }
        }
        let y=first?333:149;
        text(38,y,16,'Kategoriye göre giderler',ink,true);
        text(415,y,10,'AYLIK TUTAR',muted,true);
        y+=32;
        if (!categories.length) text(38,y,11,'Bu ay kayıtlı gider yok.',muted);
        while (offset<categories.length && y<760) {
            const item=categories[offset++];
            const name=Array.from(item.name);
            text(38,y,11,name.length>30?name.slice(0,27).join('')+'...':item.name);
            rect(244,y-8,143,7,pale);
            rect(244,y-8,Math.round(143*item.amount/categories[0].amount),7,teal);
            text(415,y,11,amount(Math.round(item.amount*100)),ink,true);
            y+=25;
        }
        rect(38,778,519,1,pale);
        text(38,800,10,'Yalnız kayıtlı işlemler ve aya düşen taksitler dahil. Bekleyen ödemeler hariç.',muted);
        text(509,800,10,'S. '+(pages.length+1),muted);
        pages.push(stream);
    } while (offset<categories.length);

    const encoding='/Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [128 /Gbreve /gbreve /Idotaccent /dotlessi /Scedilla /scedilla] >>';
    const objects=[
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(5+2*i)+' 0 R').join(' ')+'] >>',
        ...['Helvetica','Helvetica-Bold'].map(font=>'<< /Type /Font /Subtype /Type1 /BaseFont /'+font+' '+encoding+' >>')
    ];
    for (const page of pages) {
        objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>',
            '<< /Length '+page.length+' >>\nstream\n'+page+'endstream');
    }
    let pdf='%PDF-1.4\n';
    const offsets=[];
    for (const obj of objects) {
        offsets.push(pdf.length);
        pdf+=offsets.length+' 0 obj\n'+obj+'\nendobj\n';
    }
    const start=pdf.length;
    pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
    for (const pos of offsets) pdf+=String(pos).padStart(10,'0')+' 00000 n \n';
    pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
    return new Blob([pdf],{type:'application/pdf'});
}

function reportButton(period,data) {
    const button=action('PDF indir',()=>{
        const url=URL.createObjectURL(monthlyReport(period,data,!!demoSession && !localMode));
        const link=element('a');
        link.href=url;
        link.download='FinBudget-'+period.slice(0,7)+'.pdf';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
    });
    button.id='downloadReport';
    return button;
}
