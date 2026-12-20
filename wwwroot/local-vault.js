'use strict';

// Fingerprint the original candidate before the user edits the form. A new parser
// may recognize additional rows, so the index in the preview is not an identity.
async function localDocumentRowIds(documentId,rows) {
    const counts=new Map(), encoder=new TextEncoder();
    return Promise.all(rows.map(async ({date,amount,place})=>{
        const source=JSON.stringify([documentId,date,Math.round(amount*100),
            place.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleUpperCase('tr-TR')]);
        const ordinal=(counts.get(source)||0)+1;
        counts.set(source,ordinal);
        const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(source+'#'+ordinal));
        return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    }));
}

// Stage every selected row in one private ledger. Only a completed batch reaches commit().
async function localDocumentExpenses(ledger,saved,path,method,body) {
    const reading=method==='GET';
    const documentId=reading ? path.slice('document-expenses/'.length) : body?.documentId;
    if(typeof documentId!=='string' || !/^[a-f0-9]{64}$/i.test(documentId) ||
        (reading ? path!=='document-expenses/'+documentId : method!=='POST' || path!=='document-expenses'))
        throw Error('Belge kimliği geçersiz.');
    // The existing request log survives edits, deletion, and encrypted backup/restore.
    const prefix='document/'+documentId.toLowerCase()+'/';
    const imported=new Set();
    for(const [key] of saved.requests) {
        if(!key.startsWith('expenses/'+prefix)) continue;
        const identity=key.slice(('expenses/'+prefix).length);
        // Older snapshots only have candidate numbers. Edits and deletion make
        // it impossible to reconstruct their original source reliably.
        if(!/^[a-f0-9]{64}$/.test(identity))
            throw Error('Bu belgeden eski sürümde aktarım yapıldı. Tekrar kaydı önlemek için eksik giderleri elle ekle.');
        imported.add(identity);
    }
    if(reading) return {
        imported:[...imported],
        existing:saved.expenses.map(({date,amount,place})=>({date,amount,place}))
    };
    if(!Array.isArray(body.rows) || !body.rows.length || body.rows.length>500)
        throw Error('1–500 satır seç.');
    const match=({date,amount})=>date+'/'+amount;
    const seen=new Set(saved.expenses.map(match));
    const numbers=new Set();
    for(const item of body.rows) {
        const {row,rowId,date,amount,place,categoryId,paymentMethodId,separatePurchase}=item ?? {};
        if(!Number.isSafeInteger(row) || row<1 || typeof rowId!=='string' || !/^[a-f0-9]{64}$/.test(rowId))
            throw Error('Belge satırı geçersiz.');
        if(imported.has(rowId) || numbers.has(row)) throw Error(row+'. satır zaten aktarıldı veya iki kez seçildi.');
        if(typeof place!=='string' || !place.trim() || place.length>100)
            throw Error(row+'. satır için 1–100 karakterlik bir harcama yeri gir.');
        if(seen.has(match(item)) && separatePurchase!==true)
            throw Error(row+'. satır için aynı tarih ve tutarda gider var. Ayrı bir alışveriş olduğunu doğrula.');
        await ledger('expenses','POST',{date,amount,place:place.trim(),categoryId,paymentMethodId},prefix+rowId);
        imported.add(rowId);
        numbers.add(row);
        seen.add(match(item));
    }
    return {createdCount:body.rows.length};
}

// One immutable encrypted snapshot. Publish the next state only after IndexedDB commits.
const localVault = (()=>{
    const encoder=new TextEncoder(), aad=encoder.encode('FinBudget/1');
    const limit=24*1024*1024;
    const name='finbudget:'+new URL('.',location.href).pathname;
    const random=n=>crypto.getRandomValues(new Uint8Array(n));
    let db, envelope, key, snapshot, locked=false, tail=Promise.resolve();
    function serialize(fn) {
        const result=tail.then(fn);
        tail=result.catch(()=>{});
        return result;
    }
    function encode(bytes) {
        let s='';
        for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
        return btoa(s);
    }
    function decode(value) {
        if(typeof value!=='string') throw Error();
        const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
        if(encode(bytes)!==value) throw Error();
        return bytes;
    }
    async function derive(password,salt) {
        if(password.length<12 || password.length>256 || !password.trim()) throw Error('12–256 karakterlik bir parola kullan.');
        const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
        return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
            material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    }
    async function open(raw,password,deviceKey) {
        try {
            if(!raw || raw.length>limit) throw Error();
            const record=JSON.parse(raw);
            if(record.format!=='FinBudget' || record.version!==1 || Object.keys(record).length!==5) throw Error();
            const salt=decode(record.salt), iv=decode(record.iv);
            if(salt.length!==16 || iv.length!==12) throw Error();
            const secret=deviceKey ?? await derive(password,salt);
            const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},secret,decode(record.data));
            const json=new TextDecoder('utf-8',{fatal:true}).decode(clear);
            const saved=JSON.parse(json);
            if(!saved || typeof saved!=='object' || Array.isArray(saved)) throw Error();
            if(saved.profile!==undefined && (typeof saved.profile!=='string' || saved.profile.length>40)) throw Error();
            createDemo(current,saved);
            return {secret,json};
        } catch {
            throw Error('Parola yanlış veya kasa dosyası bozuk ya da uyumsuz.');
        }
    }
    function transaction(next) {
        return new Promise((resolve,reject)=>{
            const tx=db.transaction('vault',next?'readwrite':'readonly');
            const store=tx.objectStore('vault'), read=store.get('main');
            let stale=false;
            read.onsuccess=()=>{
                if(!next) return;
                if(read.result!==envelope) {
                    stale=true;
                    tx.abort();
                } else {
                    if(!key) store.delete('session');
                    store.put(next,'main');
                }
            };
            tx.oncomplete=()=>resolve(read.result);
            tx.onabort=()=>reject(Error(stale?'Kasa başka bir sekmede değişti. Sayfayı yenile.':'Kayıt yapılamadı. Cihazın boş alanını ve tarayıcı izinlerini kontrol et.'));
        });
    }
    async function commit(json,secret,salt) {
        // Reject invalid state before replacing the last readable snapshot.
        createDemo(current,JSON.parse(json));
        const iv=random(12);
        const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},secret,encoder.encode(json));
        const next=JSON.stringify({format:'FinBudget',version:1,salt,iv:encode(iv),data:encode(new Uint8Array(data))});
        if(next.length>limit) throw Error('Kasa 24 MiB sınırını aşıyor. Değişiklik kaydedilmedi.');
        await transaction(next);
        if(locked) throw Error('Kasa kilitli.');
        envelope=next;
        key=secret;
        snapshot=json;
    }
    async function init() {
        if(!window.isSecureContext || !crypto.subtle || !window.indexedDB) throw Error();
        db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open(name,1);
            req.onupgradeneeded=()=>req.result.createObjectStore('vault');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
        db.onversionchange=()=>db.close();
        envelope=await transaction();
        return envelope!==undefined;
    }
    // The optional key stays in this browser profile, outside the portable backup.
    const lifetime=30*86400000;
    let expires=0;
    function deviceSession(mode) {
        return new Promise((resolve,reject)=>{
            const tx=db.transaction('vault','readwrite');
            const store=tx.objectStore('vault');
            const read=store.get('session'), main=store.get('main');
            let result;
            main.onsuccess=()=>{
                try {
                    if(mode==='clear') return store.delete('session');
                    if(main.result!==envelope) return tx.abort();
                    if(mode==='save') {
                        result={secret:key,until:Date.now()+lifetime};
                        store.put(result,'session');
                    } else {
                        result=read.result;
                        if(result && (!Number.isSafeInteger(result.until) || result.until<=Date.now() ||
                            result.until>Date.now()+lifetime || !result.secret || result.secret.extractable!==false)) {
                            result=undefined;
                            store.delete('session');
                        }
                    }
                } catch { tx.abort(); }
            };
            tx.oncomplete=()=>resolve(result);
            tx.onabort=()=>reject(Error('Cihaz oturumu güncellenemedi.'));
        });
    }
    async function resume() {
        const saved=await deviceSession('read');
        if(!saved) return false;
        try {
            const {json}=await open(envelope,null,saved.secret);
            if((await deviceSession('read'))?.until!==saved.until) return false;
            key=saved.secret;
            snapshot=json;
            expires=saved.until;
            return true;
        } catch {
            await deviceSession('clear');
            return false;
        }
    }
    function enter(password,file,profile='',remember=false) {
        return serialize(async()=>{
            if(key) throw Error('Zaten giriş yaptın.');
            if(file) {
                if(file.size>limit) throw Error('Yedek 24 MiB sınırını aşıyor.');
                const {json}=await open(await file.text(),password);
                if(envelope!==undefined && !confirm('Mevcut kasanın tamamı bu yedekle değiştirilecek. Güncel yedeğini aldın mı? Devam edilsin mi?')) return false;
                const salt=random(16);
                await commit(json,await derive(password,salt),encode(salt));
            } else if(envelope===undefined) {
                const salt=random(16);
                const fresh=createDemo(current,null).snapshot();
                fresh.profile=profile.trim();
                if(!fresh.profile || fresh.profile.length>40) throw Error('1–40 karakterlik bir kullanıcı adı gir.');
                await commit(JSON.stringify(fresh),await derive(password,salt),encode(salt));
            } else {
                const {secret,json}=await open(envelope,password);
                if(await transaction()!==envelope) throw Error('Kasa değişti. Sayfayı yenile.');
                key=secret;
                snapshot=json;
            }
            if(remember) {
                try { expires=(await deviceSession('save')).until; }
                catch { expires=0; }
            }
            return true;
        });
    }
    function request(path,method,body,signal,requestKey) {
        return serialize(async()=>{
            signal.throwIfAborted();
            if(!key) throw Error('Kasa kilitli.');
            const saved=JSON.parse(snapshot);
            const ledger=createDemo(current,saved);
            const result=path==='document-expenses' || path.startsWith('document-expenses/')
                ? await localDocumentExpenses(ledger,saved,path,method,body)
                : await ledger(path,method,body,requestKey);
            const json=JSON.stringify({...ledger.snapshot(),profile:saved.profile});
            if(json!==snapshot) await commit(json,key,JSON.parse(envelope).salt);
            return result;
        });
    }
    function backup() {
        return serialize(async()=>{
            if(!key || await transaction()!==envelope) throw Error('Kasa değişti. Sayfayı yenile.');
            return new Blob([envelope],{type:'application/octet-stream'});
        });
    }
    async function lock() {
        locked=true;
        snapshot=key=undefined;
        await deviceSession('clear');
        db.close();
    }
    async function forgetSession() {
        await deviceSession('clear');
        expires=0;
    }
    return {init,enter,resume,request,backup,lock,forgetSession,get expires(){return expires;},
        get identity(){return JSON.parse(snapshot).profile || 'Bu cihaz';}};
})();
