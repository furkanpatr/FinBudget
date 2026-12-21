'use strict';

function localDocumentScreen() {
    const file=control('file','',{accept:'.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'});
    const read=action('Önizle',()=>{
        if(!file.reportValidity()) return;
        const item=file.files[0];
        runFlow('Belge cihazda okunuyor…',async()=>{
            const signal=session.controller.signal;
            const cancel=action('Vazgeç',closeFlow);
            $('flowInfo').append(' ',cancel);
            const {documentId,rows,warnings,isStatement,pdf,unrecognized}=await readLocalDocument(item,signal);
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
            if(!rows.length) throw Error(warnings.join(' '));
            const [history,rowIds]=await Promise.all([
                api('document-expenses/'+documentId),localDocumentRowIds(documentId,rows)
            ]);
            signal.throwIfAborted();
            reviewLocalDocument(documentId,rows,warnings,history,rowIds,isStatement,pdf);
        });
    },true);
    page(element('p','Banka ekstresi, fiş veya fatura seç. Belgen cihazında okunur. Yalnızca onayladığın giderler kaydedilir.'),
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
        const result=parseLocalDocument(pages);
        if(table.channelTable && table.tlAccount && (result.rows.length || result.unrecognized)) {
            result.warnings=[result.rows.length
                ? 'Hesap hareketleri okundu. Para çekme, transfer, gelen para ve belirsiz satırlar atlandı. Ödeme yöntemini kontrol et.'
                : 'Bu hesapta tanınan bir alışveriş veya banka masrafı bulunamadı. Para çekme ve transferler gider sayılmaz.'];
        }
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

function reviewLocalDocument(documentId,rows,warnings,history,rowIds,isStatement,pdf) {
    const list=block(),summary=element('b');
    const save=action('Seçilenleri kaydet',submit,true);
    const data=session.data;
    const models=[];
    const other=data.expenseCategories.find(c=>c.name==='Diğer');
    const suggestedCategory=place=>{
        if(!isStatement) return other.id;
        const name=localMerchantCategory(place);
        return data.expenseCategories.find(c=>c.name===name)?.id ?? other.id;
    };
    const method=choice(data.paymentMethods,pdf ? data.paymentMethods.find(m=>m.name==='Kredi Kartı')?.id : null,'Yöntem seç');
    const all=control('checkbox','',{required:false});
    const toggle=field('',all);
    toggle.className='pick';
    toggle.append(element('span','Hepsini seç'));
    all.onchange=()=>{
        for(const m of models) {
            if(m.box.checked===all.checked) continue;
            m.box.checked=all.checked;
            m.showFields();
        }
        update();
    };
    method.onchange=()=>{
        for(const m of models) if(m.method) m.method.value=method.value;
    };
    const key=(date,amount)=>date+'|'+Math.round(amount*100);
    const existing=new Set(history.existing.map(e=>key(e.date,e.amount)));
    function update() {
        const seen=new Set(existing);
        let count=0,cents=0;
        for(const m of models) {
            if(!m.box.checked) continue;
            const value=Number(m.amount.value.replace(',','.'));
            const id=key(m.date.value,value);
            m.warning.hidden=!seen.has(id);
            m.repeat.disabled=m.warning.hidden;
            if(m.last!==id || m.warning.hidden) m.repeat.checked=false;
            m.last=id;
            seen.add(id);
            count++;
            if(m.amount.validity.valid) cents+=Math.round(value*100);
        }
        summary.textContent=count+' gider · '+money(cents/100);
        all.checked=count>0 && count===models.length;
        all.indeterminate=count>0 && count<models.length;
        all.disabled=!models.length;
        save.disabled=!count;
    }
    rows.forEach(({date,amount,place},index)=>{
        const row=index+1,rowId=rowIds[index],done=history.imported.includes(rowId);
        const box=control('checkbox','',{required:false,disabled:done});
        const title=field('',box);
        title.className='pick';
        const caption=element('span',place),price=element('b',money(amount));
        title.append(caption,price);
        const card=element('article');
        const match=existing.has(key(date,amount));
        const detail=element('p',displayDate(date)+(done?' · Daha önce aktarıldı':match?' · Benzer gider var':''));
        card.append(title,detail);
        list.append(card);
        if(done) return;
        const m={box,row,rowId};
        models.push(m);
        m.showFields=()=>{
            if(!m.fields) {
                m.place=control('text',place,{maxLength:100,required:false,placeholder:'Boşsa kategori adı kullanılır'});
                m.amount=amountField(amount);
                m.date=dateField(date);
                m.category=choice(data.expenseCategories,suggestedCategory(place));
                m.category.required=false;
                let manual=false;
                m.category.onchange=()=>{manual=true;};
                m.place.oninput=()=>{
                    if(!manual && m.place.value.trim()) m.category.value=suggestedCategory(m.place.value);
                };
                m.method=choice(data.paymentMethods,method.value,'Yöntem seç');
                m.repeat=control('checkbox');
                m.warning=field('',m.repeat);
                m.warning.className='pick';
                m.warning.append('Aynı tarih ve tutarda gider var. Bu ayrı bir alışveriş.');
                const grid=block(field('Tutar (₺)',m.amount),field('Tarih',m.date),
                    field('Kategori (isteğe bağlı)',m.category),field('Ödeme yöntemi',m.method));
                grid.className='formGrid';
                m.fields=block(field('Harcama yeri',m.place),grid,m.warning);
                m.fields.oninput=()=>{
                    const value=Number(m.amount.value.replace(',','.'));
                    const similar=existing.has(key(m.date.value,value));
                    caption.textContent=m.place.value.trim() || (m.category.value?m.category.selectedOptions[0].text:other.name);
                    price.textContent=m.amount.validity.valid && value>0 ? money(value) : 'Tutarı kontrol et';
                    detail.textContent=m.date.validity.valid
                        ? displayDate(m.date.value)+(similar?' · Benzer gider var':'') : 'Tarihi kontrol et';
                    update();
                };
                card.append(m.fields);
            }
            m.fields.hidden=!box.checked;
            m.repeat.checked=false;
        };
        box.onchange=()=>{
            m.showFields();
            update();
        };
    });
    function submit() {
        const chosen=[];
        for(const m of models.filter(m=>m.box.checked)) {
            if(!valid(m.fields)) return;
            chosen.push({row:m.row,rowId:m.rowId,place:m.place.value.trim() || (m.category.value?m.category.selectedOptions[0].text:other.name),date:m.date.value,amount:amountOf(m.amount),
                categoryId:Number(m.category.value || other.id),paymentMethodId:Number(m.method.value),separatePurchase:m.repeat.checked});
        }
        if(chosen.length) runFlow('Giderler kaydediliyor…',async()=>{
            const result=await api('document-expenses','POST',{documentId,rows:chosen});
            completed(result.createdCount+' gider kaydedildi.',chosen[0].date);
        });
    }
    const bar=actions(summary,save);
    bar.classList.add('confirmBar');
    page(actions(element('b',rows.length+' gider adayı'),action('Başka belge seç',localDocumentScreen)),
        element('p','Yalnızca TL harcamalarını seç. Tarih, iş yeri ve tutarı belgenle karşılaştırıp düzeltebilirsin.'),
        ...warnings.map(w=>element('p',w)),
        ...(models.length>1?[field('Tüm giderler için ödeme yöntemi',method)]:[]),
        toggle,list,bar);
    update();
}
