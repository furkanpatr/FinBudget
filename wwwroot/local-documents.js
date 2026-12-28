'use strict';

// Match overlapping exports independently of file bytes, page order and user edits.
// The digest is a similarity signal, not proof that two payments are identical.
async function statementSourceIds(rows) {
    const encoder=new TextEncoder();
    return Promise.all(rows.map(async r=>{
        const label=localBankLabel(r.place.normalize('NFKC')).replace(/[^\p{L}\p{N}]/gu,'');
        const source=[r.date,Math.round(r.amount*100),!!(r.income || r.credit),label];
        const hash=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(source)));
        return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    }));
}

function skippedStatementRows(rows) {
    if(!rows?.length) return [];
    const details=element('details');
    details.className='skippedRows';
    details.append(element('summary','Atlanan satırlar ('+rows.length+')'));
    const entries=element('ol');
    let shown=0;
    const more=action('Devamını göster',show);
    function show() {
        for(const item of rows.slice(shown,shown+30)) {
            const location=[item.page && 'Sayfa '+item.page,item.row && 'Satır '+item.row,item.date].filter(Boolean);
            entries.append(element('li',[...location,item.reason].join(' · ')));
            shown++;
        }
        more.hidden=shown>=rows.length;
    }
    show();
    details.append(entries,more);
    return [details];
}

function localDocumentScreen() {
    const file=control('file','',{accept:'.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'});
    const read=action('Önizle',()=>{
        if(!file.reportValidity()) return;
        const item=file.files[0];
        runFlow('Belge cihazda okunuyor…',async()=>{
            const signal=session.controller.signal;
            const cancel=action('Vazgeç',closeFlow);
            $('flowInfo').append(' ',cancel);
            const result=await readLocalDocument(item,signal);
            const {documentId,rows,warnings,isStatement,pdf,unrecognized,skippedRows}=result;
            signal.throwIfAborted();
            if(!pdf && !rows.length) {
                const data=session.data;
                const reason=unrecognized
                    ? 'Fotoğrafta fiş bilgileri okunamadı.' : warnings[0];
                page(element('b',reason),
                    element('p','Fişin tamamını düz ve iyi aydınlatılmış bir zeminde çek. Tarih ve toplam net görünsün.'),
                    actions(action('Başka fotoğraf seç',localDocumentScreen,true),
                        action('Gideri elle gir',()=>{closeFlow();openEntry(true,data);})));
                return;
            }
            if(!rows.length && skippedRows?.length) {
                page(element('b','Aktarılabilecek işlem bulunamadı.'),...skippedStatementRows(skippedRows),
                    action('Başka belge seç',localDocumentScreen));
                return;
            }
            if(!rows.length) throw Error(warnings.join(' '));
            const [history,rowIds,sourceIds]=await Promise.all([
                api('document-expenses/'+documentId),localDocumentRowIds(documentId,rows),
                isStatement ? statementSourceIds(rows) : []
            ]);
            signal.throwIfAborted();
            reviewLocalDocument(result,history,rowIds,sourceIds);
        });
    },true);
    page(element('p','Hesap hareketleri, banka ekstresi, fiş veya fatura seç. Belgen cihazında okunur. Yalnızca onayladığın işlemler kaydedilir.'),
        field('PDF, JPG veya PNG · En fazla 8 MB',file),
        element('p','En fazla 20 sayfa, taranmış belgelerde 3 sayfa. Fotoğrafta tarih ve toplam net görünsün.'),
        actions(read));
}

// PDF text is often stored by column rather than in reading order.
function localPdfLines(items,table) {
    const lines=[];
    const words=items.filter(i=>i.str?.trim()).map(i=>({
        x:i.transform[4],y:i.transform[5],width:i.width,h:Math.abs(i.height),text:i.str.trim()
    })).sort((a,b)=>b.y-a.y);
    for(const word of words) {
        let line=lines.at(-1);
        if(!line || line[0].y-word.y>Math.max(1,Math.min(line[0].h,word.h)*0.35))
            lines.push(line=[]);
        line.push(word);
    }
    return localBankTable(lines.map(line=>line.sort((a,b)=>a.x-b.x)),table);
}

async function readLocalDocument(file,signal) {
    if(!file?.size || file.size>8*1024*1024) throw Error('Dolu ve en fazla 8 MB bir belge seç.');
    if(!navigator.serviceWorker?.controller)
        throw Error('Çevrimdışı kurulum henüz hazır değil. Kurulum tamamlanınca tekrar dene.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const starts=(...a)=>a.every((b,i)=>bytes[i]===b);
    const pdf=starts(37,80,68,70,45);
    if(!pdf && !starts(255,216,255) && !starts(137,80,78,71,13,10,26,10))
        throw Error('Geçerli bir PDF, JPG veya PNG seç.');
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    const documentId=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
    const pages=[];
    const table={};
    let worker,task,scans=0,timeout,rejectRead;
    const stop=new Promise((_,reject)=>{rejectRead=reject;});
    const cancel=()=>rejectRead(Error('Belge okuma durduruldu.'));
    signal.throwIfAborted();
    signal.addEventListener('abort',cancel,{once:true});
    async function scan(source,enhance=false) {
        if(++scans>3) throw Error('En fazla 3 taranmış sayfa seç.');
        const canvas=element('canvas');
        const image=source?null:await createImageBitmap(file);
        try {
            const {width,height}=source?source.getViewport({scale:1}):image;
            const scale=Math.min(source?3:enhance?2:1,2600/Math.max(width,height),Math.sqrt(4200000/(width*height)));
            canvas.width=Math.round(width*scale);
            canvas.height=Math.round(height*scale);
            const ctx=canvas.getContext('2d',{alpha:false});
            ctx.fillStyle='white';
            ctx.fillRect(0,0,canvas.width,canvas.height);
            if(source) await source.render({canvasContext:ctx,viewport:source.getViewport({scale})}).promise;
            else ctx.drawImage(image,0,0,canvas.width,canvas.height);
            if(enhance) enhanceReceipt(ctx,canvas.width,canvas.height);
            const png=await new Promise(resolve=>canvas.toBlob(resolve));
            const buffer=await png.arrayBuffer();
            signal.throwIfAborted();
            if(!rejectRead) throw Error();
            worker??=new Worker('./document-ocr.js');
            return await new Promise((resolve,reject)=>{
                worker.onmessage=({data})=>data.error?reject(Error()):resolve(data.text);
                worker.onerror=()=>reject(Error());
                worker.postMessage(buffer,[buffer]);
            });
        } finally {
            image?.close();
            canvas.width=canvas.height=0;
        }
    }
    async function extract() {
        if(!pdf) {
            const first=await scan();
            pages.push(first);
            const result=parseLocalDocument(pages);
            // Only retry missing text/labels. Never override a rejected amount,
            // refund, currency or conflicting date with another OCR guess.
            if(!result.rows.length && (!first.trim() || result.unrecognized) &&
                !localForeignCurrency.test(localBankLabel(first)) &&
                !/IADE|IPTAL|TAKSIT|REFUND|EKSTRE|HESAPOZETI/.test(localBankLabel(first).replace(/\s/g,''))) {
                const second=await scan(null,true);
                const retry=parseLocalDocument([second]);
                if(!retry.isStatement && retry.rows.length===1) pages[0]=second;
            }
            return;
        }
        const lib=await import('./document-pdf.js');
        if(!rejectRead) throw Error();
        lib.GlobalWorkerOptions.workerSrc=new URL('./document-pdf-worker.js',location.href).href;
        task=lib.getDocument({data:bytes,isEvalSupported:false,useWasm:false,useWorkerFetch:false,
            disableFontFace:true,enableXfa:false,maxImageSize:20000000});
        task.onPassword=()=>rejectRead?.(Error('Parolalı PDF açılamıyor. Parolasız bir kopya seç.'));
        const doc=await task.promise;
        if(doc.numPages>20) throw Error('En fazla 20 sayfalık bir PDF seç.');
        let size=0;
        for(let n=1;n<=doc.numPages;n++) {
            if(!rejectRead) throw Error();
            const pdfPage=await doc.getPage(n);
            const text=localPdfLines((await pdfPage.getTextContent()).items,table);
            // A scanner may add a searchable page counter over a full-page image.
            const counter=/^(?:(?:sayfa|page)\s*:?\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$/i;
            const content=(!text || counter.test(text.trim())) ? await scan(pdfPage) : text;
            size+=content.length;
            if(size>524288) throw Error('Belge çok uzun. Daha kısa bir bölüm seç.');
            pages.push(content);
            pdfPage.cleanup();
        }
    }
    try {
        timeout=setTimeout(()=>rejectRead(Error('Okuma süresi doldu. Daha küçük bir belge seç.')),90000);
        await Promise.race([extract(),stop]);
        const result=parseLocalDocument(pages,table);
        return {documentId,pdf,...result};
    } catch(error) {
        if(/^(Parolalı|En fazla|Belge çok|Okuma süresi|Belge okuma)/.test(error.message)) throw error;
        throw Error('Belge okunamadı. Daha net bir fotoğraf veya parolasız PDF dene.');
    } finally {
        rejectRead=null;
        clearTimeout(timeout);
        signal.removeEventListener('abort',cancel);
        worker?.terminate();
        await task?.destroy().catch(()=>{});
    }
}

// Compare each pixel to its local paper brightness to compensate for shadows.
function enhanceReceipt(ctx,w,h) {
    const frame=ctx.getImageData(0,0,w,h), pixels=frame.data;
    const gray=new Uint8Array(w*h), columns=new Int32Array(w);
    const radius=Math.max(12,Math.round(Math.min(w,h)*.025));
    for(let i=0;i<gray.length;i++)
        gray[i]=(77*pixels[4*i]+150*pixels[4*i+1]+29*pixels[4*i+2])>>8;
    // Sliding window avoids allocating a second full-size RGBA image.
    for(let y=-radius;y<h;y++) {
        for(let x=0;x<w;x++) {
            if(y+radius<h) columns[x]+=gray[(y+radius)*w+x];
            if(y>radius) columns[x]-=gray[(y-radius-1)*w+x];
        }
        if(y<0) continue;
        const height=Math.min(h,y+radius+1)-Math.max(0,y-radius);
        let sum=0;
        for(let x=-radius;x<w;x++) {
            if(x+radius<w) sum+=columns[x+radius];
            if(x>radius) sum-=columns[x-radius-1];
            if(x<0) continue;
            const width=Math.min(w,x+radius+1)-Math.max(0,x-radius);
            const i=y*w+x;
            pixels[4*i]=pixels[4*i+1]=pixels[4*i+2]=255+(gray[i]-sum/(width*height)+4)*9;
        }
    }
    ctx.putImageData(frame,0,0);
}

function reviewLocalDocument(result,history,rowIds,sourceIds) {
    const {documentId,rows,warnings,isStatement,pdf,skippedRows}=result;
    const list=block(),summary=element('b');
    const save=action('Seçilenleri kaydet',submit,true);
    const data=session.data;
    const models=[];
    const account=result.account || rows.some(r=>r.transfer);
    const bank=data.paymentMethods.find(m=>m.name==='Banka Transferi');
    const cardMethod=data.paymentMethods.find(m=>m.name==='Kredi Kartı');
    const other=data.expenseCategories.find(c=>c.name==='Diğer');
    const incomeOther=data.incomeCategories.find(c=>c.name==='Diğer');
    const rules=new Map(history.merchantRules);
    const suggestedCategory=(place,kind)=>{
        const preferred=rules.get(merchantKey(place));
        if(preferred) return preferred;
        if(!isStatement) return other.id;
        if(kind==='fee') {
            const tax=/\b(?:BSMV|KKDF|VERGI\w*|HARC)\b/.test(localBankLabel(place));
            return data.expenseCategories.find(c=>c.name===(tax?'Vergi ve harç':'Banka masrafları'))?.id ?? other.id;
        }
        const name=localMerchantCategory(place);
        return data.expenseCategories.find(c=>c.name===name)?.id ?? other.id;
    };
    const method=choice(data.paymentMethods,account ? bank?.id : pdf ? cardMethod?.id : null,'Yöntem seç');
    const methodField=field(account?'Transfer dışı giderlerin ödeme yöntemi':'Tüm giderler için ödeme yöntemi',method);
    const all=control('checkbox','',{required:false});
    const toggle=field('',all);
    toggle.className='pick';
    toggle.append(element('span','Tümünü seç'));
    function selectRows(checked,group) {
        for(const m of models) {
            if(m.box.disabled || (group && m.kind!==group) || m.box.checked===checked) continue;
            m.box.checked=checked;
            m.showFields();
        }
        update();
    }
    all.onchange=()=>selectRows(all.checked);
    method.onchange=()=>{
        for(const m of models) if(m.method && !m.bankPayment) m.method.value=method.value;
    };
    const key=(date,amount,m)=>(m.internal?'own':'')+(m.income?'in':'out')+'|'+date+'|'+Math.round(amount*100);
    const existing=new Set(history.existing.map(e=>key(e.date,e.amount,e)));
    const priorSources=new Set(history.sourceIds);
    const types=[
        {id:'income',name:'Gelen para'},{id:'out',name:'Giden para'},
        {id:'fee',name:'Banka masrafları'},{id:'internal',name:'Kendi hesaplarım'},
        {id:'review',name:'İncelenmesi gereken'},
        {id:'skip',name:'Hariç tutulanlar'},{id:'done',name:'Daha önce aktarılanlar'}
    ];
    const groups=new Map();
    if(isStatement) for(const {id,name} of types) {
        const box=control('checkbox','',{required:false});
        box.setAttribute('aria-label',name+' grubunun tümünü seç');
        box.onchange=()=>selectRows(box.checked,id);
        const heading=element('b'),total=element('span');
        const disclosure=element('summary');
        disclosure.append(heading,total);
        const details=element('details');
        details.open=id==='review' || (!account && id==='out');
        details.append(disclosure);
        const section=block(box,details);
        section.className='statementGroup';
        section.dataset.group=id;
        list.append(section);
        groups.set(id,{section,details,box,heading,total,name});
    }
    function syncBox(box,count,size) {
        box.checked=count>0 && count===size;
        box.indeterminate=count>0 && count<size;
        box.disabled=!size;
    }
    function update() {
        const seen=new Set(existing);
        const seenSources=new Set(priorSources);
        let count=0,cents=0,received=0,available=0,bulkExpenses=0,internal=0;
        for(const g of groups.values()) {
            g.size=g.selected=g.sum=g.available=0;
            g.invalid=false;
        }
        for(const m of models) {
            const g=groups.get(m.kind);
            const value=m.amount?Number(m.amount.value.replace(',','.')):m.original.amount;
            const validAmount=!m.amount || (m.amount.validity.valid && value>0);
            if(g) {
                g.size++;
                if(validAmount) g.sum+=Math.round(value*100);
                else g.invalid=true;
            }
            if(m.box.disabled) continue;
            available++;
            if(g) g.available++;
            if(!m.bankPayment && !m.income && !m.internal) bulkExpenses++;
            if(!m.box.checked) continue;
            if(g) g.selected++;
            const id=key(m.date.value,value,m);
            const sameSource=m.sourceId && seenSources.has(m.sourceId);
            m.warning.hidden=!sameSource && !seen.has(id);
            m.reason.textContent=sameSource?'Ekstredeki özgün işlemle eşleşen bir kayıt var. Ayrı bir işlem olduğunu onaylıyorum.'
                :'Aynı tarih ve tutarda '+(m.internal?'transfer':m.income?'gelir':'gider')+' var. Bu ayrı bir işlem.';
            m.repeat.disabled=m.warning.hidden;
            if(m.last!==id || m.warning.hidden) m.repeat.checked=false;
            m.last=id;
            seen.add(id);
            if(m.sourceId) seenSources.add(m.sourceId);
            count++;
            if(m.internal) {internal++;continue;}
            if(validAmount) {
                if(m.income) received+=Math.round(value*100);
                else cents+=Math.round(value*100);
            }
        }
        for(const g of groups.values()) {
            g.section.hidden=!g.size;
            g.box.hidden=!g.available;
            syncBox(g.box,g.selected,g.available);
            g.heading.textContent=g.name+' · '+g.size;
            g.total.textContent=(g.invalid?'Tutarı kontrol et':money(g.sum/100))+
                (g.selected?' · '+g.selected+' seçili':'');
        }
        methodField.hidden=bulkExpenses<2;
        summary.textContent=isStatement
            ? count+' işlem · Gelir '+money(received/100)+' · Gider '+money(cents/100)+(internal?' · '+internal+' iç transfer':'')
            : count+' gider · '+money(cents/100);
        syncBox(all,count,available);
        save.disabled=!count;
    }
    rows.forEach((original,index)=>{
        const {date,amount,place,transfer,review,credit,fee}=original;
        const row=index+1,rowId=rowIds[index],done=history.imported.includes(rowId);
        const namedFee=isStatement && !account && /^(?:(?:KART|BANKA|ATM|EFT|HAVALE|FAST) (?:UCRETI|KOMISYONU|AIDATI)|BSMV|KKDF|BANKA MASRAFI|KOMISYON)$/.test(localBankLabel(place));
        const kind=done?'done':review?'review':fee || namedFee?'fee':original.income?'income':'out';
        const box=control('checkbox','',{required:false,disabled:done || review===true});
        const title=field('',box);
        title.className='pick';
        const caption=element('span',place),price=element('b',money(amount));
        title.append(caption,price);
        const card=element('article');
        const detail=element('p');
        card.append(title,detail);
        const m={box,row,rowId,kind,original,income:kind==='income',bankPayment:!!transfer,sourceId:sourceIds[index]};
        models.push(m);
        (groups.get(kind)?.details || list).append(card);
        if(done) {
            detail.textContent=displayDate(date)+' · Daha önce aktarıldı';
            return;
        }
        const defaultPlace=()=>transfer && !review && m.income!==!!original.income
            ? place.replace(/^(Gelen|Giden)/,m.income?'Gelen':'Giden') : place;
        function refresh() {
            const value=m.amount?Number(m.amount.value.replace(',','.')):amount;
            const day=m.date?.value ?? date;
            const similar=!box.disabled && existing.has(key(day,value,m));
            caption.textContent=m.place ? m.place.value.trim() || m.category?.selectedOptions[0]?.text || defaultPlace() : defaultPlace();
            price.textContent=!m.amount || (m.amount.validity.valid && value>0) ? money(value) : 'Tutarı kontrol et';
            detail.textContent=(m.date && !m.date.validity.valid?'Tarihi kontrol et':displayDate(day))+
                (priorSources.has(m.sourceId)?' · Başka aktarımda eşleşme var':
                    similar?(m.internal?' · Benzer transfer var':m.income?' · Benzer gelir var':' · Benzer gider var'):'');
        }
        refresh();
        if(review) card.append(element('p',credit
            ? 'Tutar pozitif, açıklamada alıcı yazıyor. İşlem türünü doğrula.'
            : 'Tutar negatif, açıklamada gönderen yazıyor. İşlem türünü doğrula.'));
        function buildOptions() {
            m.repeat=control('checkbox');
            m.reason=element('span');
            m.warning.replaceChildren(m.repeat,m.reason);
            m.method=null;
            if(m.internal) {
                m.category=null;
                m.options.replaceChildren(element('p','Bu transfer gelir ve gider toplamlarını değiştirmez.'));
                return;
            }
            m.category=m.income ? choice(data.incomeCategories,incomeOther.id)
                : choice(data.expenseCategories,suggestedCategory(m.place.value,m.kind));
            m.category.required=false;
            m.category.onchange=()=>{m.manual=true;};
            m.manual=false;
            m.options.replaceChildren(field('Kategori (isteğe bağlı)',m.category));
            if(!m.income) {
                m.method=choice(data.paymentMethods,m.bankPayment?bank?.id:method.value,'Yöntem seç');
                m.remember=control('checkbox','',{required:false});
                const remember=field('Bu işletme için kategoriyi hatırla',m.remember);
                remember.className='pick';
                m.options.append(field('Ödeme yöntemi',m.method),remember);
            }
        }
        m.showFields=()=>{
            if(!m.fields) {
                m.place=control('text',defaultPlace(),{maxLength:100,required:false,placeholder:'Boşsa kategori adı kullanılır'});
                m.amount=amountField(amount);
                m.date=dateField(date);
                m.place.oninput=()=>{
                    if(!m.income && !m.internal && !m.manual && m.place.value.trim()) m.category.value=suggestedCategory(m.place.value,m.kind);
                };
                m.warning=element('label');
                m.warning.className='pick';
                const grid=block(field('Tutar (₺)',m.amount),field('Tarih',m.date));
                m.options=block();
                grid.className=m.options.className='formGrid';
                buildOptions();
                m.fields=block(field(isStatement?'Açıklama':'Harcama yeri',m.place),grid,m.options,m.warning);
                m.fields.oninput=()=>{refresh();update();};
                card.insertBefore(m.fields,m.typeField || null);
            }
            m.fields.hidden=!box.checked;
            m.repeat.checked=false;
        };
        box.onchange=()=>{m.showFields();update();};
        if(!isStatement) return;
        const options=types.filter(t=>t.id!=='done' && (review || t.id!=='review'))
            .map(t=>({id:t.id,name:({income:'Gelir',out:'Gider',fee:'Banka masrafı',internal:'Kendi hesaplarım',review:'Tür seç',skip:'Hariç tut'})[t.id]}));
        const type=choice(options,kind);
        m.typeField=field('İşlem türü',type);
        card.append(m.typeField);
        type.onchange=()=>{
            const oldPlace=defaultPlace();
            m.kind=type.value;
            box.disabled=m.kind==='review' || m.kind==='skip';
            if(box.disabled) box.checked=false;
            else {
                m.internal=m.kind==='internal';
                m.income=m.internal ? !!(original.income || credit) : m.kind==='income';
                if(m.fields) {
                    if(m.place.value===oldPlace) m.place.value=defaultPlace();
                    buildOptions();
                }
            }
            if(m.fields) m.fields.hidden=!box.checked;
            const target=groups.get(m.kind).details;
            target.open=true;
            target.append(card);
            refresh();
            update();
            type.focus({preventScroll:true});
            card.scrollIntoView({block:'nearest'});
        };
    });
    function submit() {
        const chosen=[],preferences=new Map();
        for(const m of models.filter(m=>!m.box.disabled && m.box.checked)) {
            if(isStatement && m.fields.querySelector(':invalid')) groups.get(m.kind).details.open=true;
            if(!valid(m.fields)) return;
            const item={row:m.row,rowId:m.rowId,sourceId:m.sourceId,date:m.date.value,amount:amountOf(m.amount),
                place:m.place.value.trim() || m.category?.selectedOptions[0]?.text || 'Kendi hesaplarım',
                separatePurchase:m.repeat.checked};
            if(m.income) item.income=true;
            if(m.internal) item.internal=true;
            else {
                item.categoryId=Number(m.category.value || (m.income?incomeOther:other).id);
                if(!m.income) {
                    item.paymentMethodId=Number(m.method.value);
                    if(m.remember.checked) {
                        const name=merchantKey(m.place.value);
                        if(!name || (preferences.has(name) && preferences.get(name)!==item.categoryId)) {
                            $('flowError').textContent='Hatırlanacak işletme için bir ad ve tek bir kategori seç.';
                            m.place.focus();
                            return;
                        }
                        preferences.set(name,item.categoryId);
                        item.remember=true;
                    }
                }
            }
            chosen.push(item);
        }
        if(chosen.length) runFlow('İşlemler kaydediliyor…',async()=>{
            const result=await api('document-expenses','POST',{documentId,rows:chosen});
            completed(result.createdCount+' işlem kaydedildi.',chosen[0].date);
        });
    }
    const bar=actions(summary,save);
    bar.classList.add('confirmBar');
    page(actions(element('b',rows.length+(isStatement?' işlem':' gider adayı')),action('Başka belge seç',localDocumentScreen)),
        element('p',account
            ? 'Hesap hareketleri · Kendi hesapların arasındaki işlemler için “Kendi hesaplarım” seç. Bu tutarlar bütçeye eklenmez.'
            : 'Yalnızca TL harcamalarını seç. Tarih, iş yeri ve tutarı belgenle karşılaştırıp düzeltebilirsin.'),
        ...(skippedRows?.length?[]:warnings.map(w=>element('p',w))),...skippedStatementRows(skippedRows),methodField,toggle,list,bar);
    update();
}
