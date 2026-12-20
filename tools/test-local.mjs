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

const folder=mkdtempSync(join(tmpdir(),'finbudget-local-'));
const failures=[];
const wranglerPort=process.env.FINBUDGET_LOCAL_WRANGLER_PORT;
if(wranglerPort) assert.match(wranglerPort,/^[1-9]\d{3,4}$/);
const fixture=wranglerPort?null:{...updateFixture(),stage:'previous'};
const server=createServer((req,res)=>{
    const path=req.url.split('?')[0];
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
    await run("$('vaultProfile').value='privateNick';$('deviceRemember').click()");
    await submit();
    await opened();
    assert.equal(await run("$('identity').textContent"),'privateNick');
    assert.ok(await run("localVault.expires>Date.now()+29*86400000"));
    assert.equal(await run("document.documentElement.scrollWidth<=innerWidth"),true);
    await run("$('addIncome').click()");
    await wait("$('editor').open && !$('save').disabled");
    await run("$('amount').value='345,67';$('category').selectedIndex=1;$('save').click()");
    await wait("!$('editor').open && $('income').textContent.includes('345,67')");
    await run("Promise.all(["+post('privateAlpha')+","+post('privateBeta')+"])");
    const get="api('accounts','GET',null,new AbortController().signal).then(x=>x.map(a=>a.name))";
    assert.deepEqual(await run(get),['privateAlpha','privateBeta']);
    if(fixture) await seedUpdateData(run);
    await run("document.querySelector('[data-target=settings]').click()");
    await wait("!!$('downloadVault')");
    await run("$('downloadVault').click()");
    const path=join(folder,await until(()=>readdirSync(folder).find(name=>name.endsWith('.finbudget'))));
    const raw=readFileSync(path,'utf8');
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
    await run("$('logout').click()");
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
    await run("$('logout').click()");
    await ready();
    await run("$('restoreVault').click();window.confirm=()=>true");
    await restore(raw);
    await opened();
    if(fixture) {
        assert.deepEqual(await updateState(run),{...initial,expires:0});
        console.log('PASS last edit survived activation, pre-update backup restored all records');
    }
    assert.equal(await run("$('identity').textContent"),'privateNick');
    assert.equal(await run("localVault.expires"),0);
    assert.match(await run("$('income').textContent"),/345,67/);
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
        await until(()=>run("location.pathname.endsWith('/"+page+".html') && !!document.querySelector('main h1')").catch(()=>false));
    }
    assert.deepEqual(failures,[]);
    console.log('PASS Chrome mobile offline, profile, remember, expiry, concurrent writes, lock, wrong password, encrypted download, tamper rollback, restore, no API');
} finally {
    if(ws?.readyState===1) await send('Browser.close').catch(()=>{});
    ws?.close();
    if(!ws) chrome.kill();
    await Promise.race([exited,delay(10000,undefined,{ref:false})]);
    server.close();
    await rm(folder,{recursive:true,force:true,maxRetries:12,retryDelay:200});
}
