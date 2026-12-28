// Run after build-local.mjs with Node 24 and Chrome. Uses a disposable browser profile.
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,readdirSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {updateFixture,seedUpdateData,exerciseUpdate,updateState} from './test-device-update.mjs';
import {testDeviceDocuments} from './test-device-documents.mjs';
import {testDeviceBatches} from './test-device-batches.mjs';

const folder=mkdtempSync(join(tmpdir(),'finbudget-local-'));
const failures=[];
const wranglerPort=process.env.FINBUDGET_LOCAL_WRANGLER_PORT;
if(wranglerPort) assert.match(wranglerPort,/^[1-9]\d{3,4}$/);
const fixture=wranglerPort?null:{...updateFixture(),stage:'previous'};
const server=createServer((req,res)=>{
    const path=req.url.split('?')[0];
    if(path==='/activation') return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><link rel="icon" href="data:,"><title>Activation</title>');
    if(path.includes('/api/')) failures.push(path);
    if(fixture?.stage==='disconnected') return res.writeHead(503).end();
    if(fixture?.stage==='broken' && path==='/app/panel.css') {
        fixture.interrupted=true;
        return res.writeHead(503).end();
    }
    if(!/^\/app\/[\w.-]*$/.test(path)) return res.writeHead(404).end();
    if(path.endsWith('.html')) return res.writeHead(307,{Location:path.replace(/(index)?\.html$/,'')}).end();
    const page=path.slice(5);
    const name=page? (['privacy','terms'].includes(page)?page+'.html':page) : 'index.html';
    const type={'.js':'text/javascript','.css':'text/css','.html':'text/html','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'}[extname(name)];
    if(!type) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});
    const prior=fixture?.stage==='previous'?fixture.files.get(name):undefined;
    res.end(prior??readFileSync(new URL('../artifacts/local/'+name,import.meta.url)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=wranglerPort?'http://127.0.0.1:'+wranglerPort+'/':'http://127.0.0.1:'+server.address().port+'/app/';
const chrome=spawn(process.argv[2]||'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new','--no-first-run','--disable-background-networking','--remote-debugging-port=0',
        '--user-data-dir='+folder,'about:blank'],{windowsHide:true,stdio:'ignore'});
const exited=new Promise(resolve=>chrome.on('exit',resolve));
let ws,id=0;
const pending=new Map();
async function until(fn) {
    for(let i=0;i<160;i++) {
        const result=await fn();
        if(result) return result;
        await delay(80);
    }
    throw Error('timeout '+fn+' '+JSON.stringify(failures));
}
function send(method,params={}) {
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('timeout '+method)),15000);
        pending.set(++id,msg=>{
            clearTimeout(timer);
            if(msg.error) reject(Error(msg.error.message));
            else resolve(msg.result);
        });
        ws.send(JSON.stringify({id,method,params}));
    });
}
async function run(expression) {
    const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description||expression);
    return r.result.value;
}
const wait=expr=>until(()=>run(expr));
const ready=()=>wait("!!document.getElementById('vaultPassword')");
const submit=async(pass='synthetic-secure-pass')=>run("$('vaultPassword').value="+JSON.stringify(pass)+";if($('vaultRepeat')) $('vaultRepeat').value=$('vaultPassword').value;$('login').requestSubmit()");
const opened=()=>wait("!$('content').hidden && !$('panel').hidden && !$('content').inert");
const post=name=>"api('accounts','POST',{name:'"+name+"'},new AbortController().signal)";
try {
    const port=await until(()=>{try{return readFileSync(join(folder,'DevToolsActivePort'),'utf8').split('\n')[0];}catch{}});
    const tabs=await (await fetch('http://127.0.0.1:'+port+'/json')).json();
    ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise(resolve=>ws.onopen=resolve);
    ws.onmessage=event=>{
        const msg=JSON.parse(event.data);
        if(msg.id) { pending.get(msg.id)?.(msg); pending.delete(msg.id); }
        if(msg.method==='Runtime.exceptionThrown') failures.push(msg.params.exceptionDetails.exception?.description);
        if(msg.method==='Network.requestWillBeSent') {
            const {url,method}=msg.params.request;
            if(fixture?.stage==='current' && method==='GET' && url===new URL('/activation',base).href) return;
            if(/^https?:/.test(url) && (!url.startsWith(base) ||
                method!=='GET' || url.includes('/api/') || /privateNick|privateAlpha|synthetic-secure-pass/.test(url)))
                failures.push('unexpected network request: '+method+' '+new URL(url).pathname);
        }
    };
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:folder});
    if(wranglerPort) {
        const response=await fetch(base,{redirect:'error'});
        assert.equal(response.status,200);
        assert.equal(response.headers.get('x-frame-options'),'DENY');
        assert.equal(await response.text(),readFileSync(new URL('../artifacts/local/index.html',import.meta.url),'utf8'));
        for(const file of ['.env','appsettings.json','api/auth/session','_headers','wrangler.jsonc'])
            assert.equal((await fetch(base+file,{redirect:'manual'})).status,404,file);
    }
    await send('Page.navigate',{url:base});
    await ready();
    assert.equal(await run("document.documentElement.scrollWidth<=innerWidth"),true);
    await wait('!!navigator.serviceWorker.controller');
    await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    assert.equal(await run("$('deviceRemember').checked"),false);
    assert.equal(await run("$('deviceRememberHint').hidden && $('login').querySelector('.primary').getBoundingClientRect().bottom<=innerHeight"),true);
    await run("$('restoreVault').click()");
    assert.equal(await run("document.activeElement===$('vaultFile')"),true);
    await run("$('restoreVault').click()");
    assert.equal(await run("document.activeElement===$('vaultProfile')"),true);
    await run("$('vaultProfile').value='privateNick';$('deviceRemember').click()");
    assert.equal(await run("$('deviceRememberHint').hidden"),false);
    await submit();
    await opened();
    await wait("$('ledger').classList.contains('emptyLedger')");
    const privacyVisible=`document.querySelector('.legal a[href$="/privacy.html"]').getClientRects().length>0`;
    assert.equal(await run(privacyVisible),false);
    assert.equal(await run("$('themeToggle').hidden"),false);
    await run("setTheme('light');$('themeToggle').click()");
    assert.equal(await run("localStorage.getItem('finbudget.theme')"),'dark');
    await wait("!!$('payments').querySelector('.agendaActions')");
    assert.deepEqual(await run(`(()=>{
        const buttons=[...$('payments').querySelectorAll('button')];
        return [buttons.map(b=>b.textContent),$('plans').hidden,$('duePeriod').hidden,
            !$('due').textContent,!$('payments').querySelector('.subscriptions'),
            buttons.every(b=>b.offsetHeight>=44 && b.offsetTop===buttons[0].offsetTop && b.scrollWidth<=b.clientWidth+1)];
    })()`),[['Ödeme planla','Tüm ödemeler'],true,true,true,true,true]);
    await run("$('payments').querySelector('.agendaActions button:last-child').click()");
    await wait("flow.open && !session.busy");
    assert.deepEqual(await run("[...workspace.querySelectorAll('button[aria-pressed]')].map(b=>b.textContent)"),
        ['Bekleyen','Ödenen','Abonelikler','Düzenli','Geçmiş']);
    await run("$('flowClose').click()");
    await run("$('themeToggle').click()");
    assert.equal(await run("getComputedStyle(document.documentElement).colorScheme"),'light');
    assert.equal(await run("!$('search').getClientRects().length && !$('kinds').getClientRects().length"),true);
    assert.equal(await run("$('identity').textContent"),'privateNick');
    assert.ok(await run("localVault.expires>Date.now()+29*86400000"));
    assert.equal(await run("document.documentElement.scrollWidth<=innerWidth"),true);
    await run("$('addIncome').click()");
    await wait("$('editor').open && !$('save').disabled");
    assert.equal(await run("$('category').querySelectorAll('optgroup').length"),3);
    assert.equal(await run("$('category').querySelector('option[value=\"14\"]').text"),'Burs');
    assert.equal(await run("$('category').required"),false);
    await run("$('amount').value='345,67';$('save').click()");
    await wait("!$('editor').open && $('income').textContent.includes('345,67')");
    await wait("!!$('search').getClientRects().length && !!$('kinds').getClientRects().length");
    assert.equal(await run("!!$('ledgerSort').getClientRects().length"),true);
    await run("$('search').value='GELIR';$('search').dispatchEvent(new Event('input'))");
    assert.equal(await run("$('filterLabel').textContent==='Gelir '+money(345.67)"),true);
    await run("$('clearFilter').click()");
    await run("$('monthlySummary').open=true");
    await wait("document.querySelectorAll('.trendRow').length===6");
    await run("$('downloadReport').click()");
    const reportPath=join(folder,await until(()=>readdirSync(folder).find(name=>name.endsWith('.pdf'))));
    const reportBytes=readFileSync(reportPath);
    assert.ok(reportBytes.toString('ascii').startsWith('%PDF-1.4'));
    const pdfText=await run(`(async()=>{
        const lib=await import(new URL('./document-pdf.js',location.href).href);
        lib.GlobalWorkerOptions.workerSrc=new URL('./document-pdf-worker.js',location.href).href;
        async function read(bytes) {
            const task=lib.getDocument({data:bytes,useWasm:false,useWorkerFetch:false,isEvalSupported:false});
            try {
                const doc=await task.promise, pages=[];
                for(let n=1;n<=doc.numPages;n++){
                    const page=await doc.getPage(n);
                    pages.push((await page.getTextContent()).items.map(i=>i.str).join(' '));
                }
                return pages;
            } finally {await task.destroy()}
        }
        const file=Uint8Array.from(atob('${reportBytes.toString("base64")}'),s=>s.charCodeAt(0));
        const categories=Array.from({length:39},(_,i)=>({name:'Sağlık ve Ulaşım '+i,amount:100-i}));
        const multi=monthlyReport(month,{income:0,categories,installments:[{amount:33.34}]});
        return [await read(file),await read(new Uint8Array(await multi.arrayBuffer()))];
    })()`);
    assert.equal(pdfText[0].length,1);
    assert.match(pdfText[0][0],/345,67 TL/);
    assert.doesNotMatch(pdfText[0][0],/privateNick|ÖRNEK VERİ/);
    assert.equal(pdfText[1].length,2);
    assert.match(pdfText[1][0],/33,34 TL/);
    assert.match(pdfText[1][1],/Sağlık ve Ulaşım 38/);
    await run("$('monthlySummary').open=false");
    console.log('PASS offline PDF download, Turkish text, monthly share and pagination');
    await run("Promise.all(["+post('privateAlpha')+","+post('privateBeta')+"])");
    const get="api('accounts','GET',null,new AbortController().signal).then(x=>x.map(a=>a.name))";
    assert.deepEqual(await run(get),['privateAlpha','privateBeta']);
    const checkImported=await testDeviceDocuments(run,wait,opened);
    await testDeviceBatches(run,wait,opened);
    if(fixture) await seedUpdateData(run);
    await run("document.querySelector('[data-target=settings]').click()");
    await wait("!!$('downloadVault')");
    assert.equal(await run(privacyVisible),true);
    assert.equal(await run("$('themeToggle').hidden && !document.getElementById('themeChoice')"),true);
    await run("$('downloadVault').click()");
    const path=join(folder,await until(()=>readdirSync(folder).find(name=>name.endsWith('.finbudget'))));
    const raw=readFileSync(path,'utf8');
    await run("$('backupSaved').click()");
    assert.deepEqual(await run('[backupReminder(backupDate()+604799999),backupReminder(backupDate()+604800000)]'),[false,true]);
    assert.equal(await run(`new Promise(resolve=>{
        const req=indexedDB.open('finbudget:'+location.pathname);
        req.onsuccess=()=>{
            const read=req.result.transaction('vault').objectStore('vault').get('main');
            read.onsuccess=()=>{req.result.close();resolve(read.result);};
        };
    })`),raw);
    assert.deepEqual(Object.keys(JSON.parse(raw)),['format','version','salt','iv','data']);
    assert.doesNotMatch(raw+await run('JSON.stringify([localStorage,sessionStorage])'),/privateNick|privateAlpha|synthetic-secure-pass/);
    const initial=fixture && await exerciseUpdate({fixture,run,send,wait,until,opened,base,raw});
    const reload=async()=>{
        const old=await run('performance.timeOrigin');
        await send('Page.reload');
        await until(()=>run('performance.timeOrigin!=='+old+' && document.readyState==="complete"').catch(()=>false));
    };
    await reload();
    await opened();
    if(fixture) assert.match(await run("$('income').textContent"),/345,68/);
    assert.equal(await run("$('identity').textContent"),'privateNick');
    assert.deepEqual(await run(get),['privateAlpha','privateBeta']);
    await run(post('later'));
    const settings=async()=>{
        await run("document.querySelector('[data-target=settings]').click()");
        await wait("!!$('restoreFromSettings')");
        assert.equal(await run("$('logout').hidden && !Array.from(document.querySelectorAll('button')).some(b=>/^(Kilitle|Kasayı kilitle)$/.test(b.textContent))"),true);
    };
    await settings();
    await run("$('forgetSession').click()");
    await wait("!$('forgetSession') && !localVault.expires");
    assert.equal((await run(get)).length,3);
    await reload();
    await ready();
    await submit('incorrect-password');
    await wait("$('error').textContent.includes('yanlış')");
    await run("$('deviceRemember').click()");
    await submit();
    await opened();
    assert.equal((await run(get)).length,3);
    await run(`new Promise(resolve=>{
        const req=indexedDB.open('finbudget:'+location.pathname);
        req.onsuccess=()=>{
            const tx=req.result.transaction('vault','readwrite'), store=tx.objectStore('vault');
            const read=store.get('session');
            read.onsuccess=()=>store.put({...read.result,until:Date.now()-1},'session');
            tx.oncomplete=()=>{req.result.close();resolve(true);};
        };
    })`);
    await reload();
    await ready();
    await run("$('restoreVault').click();window.confirm=()=>true");
    const restore=async text=>{
        await run("{const dt=new DataTransfer();dt.items.add(new File(["+JSON.stringify(text)+"],'test.finbudget'));$('vaultFile').files=dt.files;}");
        await submit();
    };
    const bad=JSON.parse(raw);
    bad.data=(bad.data.startsWith('A')?'B':'A')+bad.data.slice(1);
    await restore(JSON.stringify(bad));
    await wait("$('error').textContent.includes('bozuk')");
    await run("$('restoreVault').click()");
    await submit();
    await opened();
    assert.equal((await run(get)).length,3);
    await settings();
    await run("window.confirm=()=>false;$('restoreFromSettings').click()");
    assert.equal((await run(get)).length,3);
    await run("window.confirm=()=>true;$('restoreFromSettings').click()");
    await wait("!!document.getElementById('vaultFile')");
    await run("window.confirm=text=>{window.preview=text;return false}");
    await restore(raw);
    await wait("window.preview?.includes('Mevcut kayıtlar') && !$('login').inert");
    assert.match(await run("window.preview"),/Yedek kayıtları.*Gider \d+.*Mevcut kayıtlar.*Gider \d+/s);
    await run("window.confirm=()=>true");
    await restore(raw);
    await opened();
    await checkImported();
    if(fixture) {
        assert.deepEqual(await updateState(run),{...initial,expires:0});
        console.log('PASS last edit survived activation, pre-update backup restored all records');
    }
    assert.equal(await run("$('identity').textContent"),'privateNick');
    assert.equal(await run("localVault.expires"),0);
    assert.match(await run("$('income').textContent"),/345,67/);
    await run(`(async()=>{
        const signal=new AbortController().signal;
        for(const categoryId of [36,37,38]) await api('budget-limits','POST',{categoryId,period:shift(month,-1),amount:50.01},signal);
        await api('budget-limits','POST',{categoryId:36,period:month,amount:90},signal);
        await api('recurring-payments','POST',{categoryId:37,amount:120.01,name:'Test yıllık',automatic:true,
            frequency:'yearly',importanceLevel:'medium',paymentMethodId:1,nextDueDate:shift(today,0,3)},signal);
        await load(month);
        goToSection('budgets');
    })()`);
    await wait("bodyView.textContent.includes('Önceki aydan kopyala')");
    await run("[...bodyView.querySelectorAll('button')].find(b=>b.textContent==='Önceki aydan kopyala').click()");
    await run(`(()=>{
        const rows=[...workspace.querySelectorAll('.formGrid > div')];
        for(const row of rows) {
            if(row.textContent.includes('Sigorta')) row.querySelector('input[type=text]').value='63,01';
            else row.querySelector('input[type=checkbox]').click();
        }
        workspace.querySelector('.primary').click();
    })()`);
    await wait('!flow.open');
    await opened();
    assert.deepEqual(await run("api('budget-limits','GET',null,new AbortController().signal).then(rows=>rows.filter(r=>r.period===month && [36,37,38].includes(r.categoryId)).map(r=>r.amount))"),[90,63.01]);
    await run("goToSection('panel')");
    await wait("!!document.querySelector('.subscriptions button')");
    await run("document.querySelector('.subscriptions button').click()");
    await wait("workspace.textContent.includes('Yıllık abonelik')");
    assert.ok(await run("workspace.textContent.includes(money(10)+' / ay')"));
    await run("[...workspace.querySelectorAll('article')].find(a=>a.textContent.includes('Test yıllık')).querySelector('button').click()");
    assert.equal(await run("workspace.querySelector('option[value=yearly]').selected"),true);
    await run("$('flowClose').click()");
    console.log('PASS selective budget copy and annual subscription UI');
    assert.deepEqual(await run(get),['privateAlpha','privateBeta']);
    await run(`new Promise(resolve=>{
        const req=indexedDB.open('finbudget:'+location.pathname);
        req.onsuccess=()=>{
            const tx=req.result.transaction('vault','readwrite');
            tx.objectStore('vault').put(${JSON.stringify(raw)},'main');
            tx.oncomplete=()=>{req.result.close();resolve(true);};
        };
    })`);
    assert.match(await run(post('stale')+'.catch(e=>e.message)'),/başka bir sekmede/);
    for(const page of ['privacy','terms']) {
        await send('Page.navigate',{url:base+page+'.html'});
        // The heading can exist before the deferred theme script has run.
        await until(()=>run("location.pathname.endsWith('/"+page+".html') && document.readyState==='complete' && !!document.querySelector('main h1')").catch(()=>false));
        assert.equal(await run("document.documentElement.scrollWidth<=innerWidth && !!document.querySelector('.infoBack')"),true);
        assert.equal(await run("getComputedStyle(document.documentElement).colorScheme"),'light');
        if(page==='privacy') {
            await run("document.querySelector('details summary').click()");
            assert.equal(await run("document.querySelector('details').open && !!document.getElementById('basvuru')"),true);
        }
    }
    assert.deepEqual(failures,[]);
    console.log('PASS Chrome mobile offline, profile, remember, forget, expiry, concurrent writes, wrong password, encrypted download, tamper rollback, settings restore, no API');
} finally {
    if(ws?.readyState===1) await send('Browser.close').catch(()=>{});
    ws?.close();
    if(!ws) chrome.kill();
    await Promise.race([exited,delay(10000,undefined,{ref:false})]);
    server.close();
    await rm(folder,{recursive:true,force:true,maxRetries:12,retryDelay:200});
}
