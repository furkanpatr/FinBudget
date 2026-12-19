// Run with Node 24, OpenSSL and Chrome. Only the disposable localhost certificate is pinned.
import {createServer} from 'node:https';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {X509Certificate,createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const dir=mkdtempSync(join(tmpdir(),'finbudget-mobile-'));
const browser=process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ssl=process.argv[3] || 'openssl';
const asset=name=>readFileSync(new URL('../wwwroot/'+name,import.meta.url));
const cookie='__Host-finbudget=synthetic';
const session={id:1,email:'test@example.invalid',remembered:true};
let server,phase,restores=0;

async function scenario() {
    const wait=async predicate=>{
        for(let i=0;i<200;i++) {
            if(predicate()) return;
            await new Promise(resolve=>setTimeout(resolve,20));
        }
        throw Error('timeout');
    };
    const step=location.search.slice(1);
    if(step==='peer') return;
    await wait(()=>$('opening').hidden);
    if(step==='login' || step==='switch'){
        if ($('rememberLabel').hidden || !$('remember').checked) throw Error('remember option');
        $('login').elements.email.value='test@example.invalid';
        $('loginPassword').value='synthetic-password';
        $('login').requestSubmit();
    }
    if(step==='closed' || step==='locked'){
        if(token || $('welcome').hidden) throw Error('logout failed');
    } else {
        await wait(()=>!!token && !$('panel').hidden);
        if(document.cookie.includes('finbudget') || JSON.stringify(localStorage).includes(token))
            throw Error('exposed credential');
        if(step==='offline'){
            Storage.prototype.setItem=()=>{throw new DOMException('Storage full','QuotaExceededError');};
            const realFetch=window.fetch;
            window.fetch=(url,opts)=>url==='/api/auth/logout'?Promise.reject(Error('offline')):realFetch(url,opts);
            $('logout').click();
            await signingOut;
            if(token || !pendingLogout() || !document.cookie.includes('__Host-fb-logout=1')) throw Error('lost logout lock');
        }
        if(step==='switch'){
            const peer=document.createElement('iframe');
            peer.src='/?peer';
            const loaded=new Promise(resolve=>peer.onload=resolve);
            document.body.append(peer);
            await loaded;
            const other=peer.contentWindow;
            await wait(()=>other.document.getElementById('opening').hidden);
            const login=other.document.getElementById('login');
            login.elements.email.value='second@example.invalid';
            login.elements.password.value='synthetic-password';
            startFlow('Test',null,()=>workspace.append(element('p','private')));
            login.requestSubmit();
            await wait(()=>other.document.getElementById('identity').textContent==='second@example.invalid' && !token);
            if(!$('panel').hidden || $('identity').textContent || flow.open || workspace.textContent)
                throw Error('previous account still visible');
        }
        if(step==='reopen'){
            const controller=new AbortController();
            const values=await Promise.all([1,2].map(()=>api('probe','GET',null,controller.signal)));
            if(values.some(v=>!v.ok)) throw Error('renewal');
            $('logout').click();
            await signingOut;
        }
    }
    document.body.dataset.mobile='PASS';
}

try {
    execFileSync(ssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
        '-addext','subjectAltName=IP:127.0.0.1','-keyout','key.pem','-out','cert.pem'],{cwd:dir,windowsHide:true,stdio:'pipe'});
    const cert=readFileSync(join(dir,'cert.pem'));
    const pin=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
    server=createServer({cert,key:readFileSync(join(dir,'key.pem'))},(req,res)=>{
        const path=req.url.split('?')[0];
        const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
        const action=req.headers['x-finbudget-session'];
        const known=req.headers.cookie?.includes(cookie);
        if(path==='/api/auth/login' && action==='remember'){
            res.setHeader('Set-Cookie',cookie+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000');
            const current=phase==='switch' && known ? {...session,id:2,email:'second@example.invalid'} : session;
            return json(200,{...current,token:'login-access-token'});
        }
        if(path==='/api/auth/session' && action==='restore'){
            if(!known || req.url.includes('peer')) return json(401,{});
            return json(200,{...session,token:'restored-token-'+(++restores)});
        }
        if(path==='/api/auth/logout' && action==='logout' && known){
            res.setHeader('Set-Cookie','__Host-finbudget=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
            return json(204,{});
        }
        if(path==='/api/probe') return json(req.headers.authorization==='Bearer restored-token-2'?200:401,{ok:true});
        if(path.startsWith('/api/')) return json(200,{});
        if(path==='/'){
            res.setHeader('Content-Type','text/html; charset=utf-8');
            return res.end(asset('index.html').toString().replace('<head>','<head><script src="/mode.js"></script>')
                .replace('</head>','<script defer src="/test.js"></script></head>'));
        }
        if(path.endsWith('.js')) res.setHeader('Content-Type','text/javascript; charset=utf-8');
        if(path==='/mode.js') return res.end('Object.defineProperty(navigator,"standalone",{value:true})');
        if(path==='/test.js') return res.end('window.addEventListener("DOMContentLoaded",()=>('+scenario.toString()+')().catch(e=>document.body.dataset.mobile=e.message))');
        if(!/^\/[a-z0-9.-]+\.(js|css|png|svg|webmanifest)$/.test(path)) return json(404,{});
        if(path.endsWith('.css')) res.setHeader('Content-Type','text/css');
        try {res.end(asset(path.slice(1)));} catch {json(404,{});}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    for(phase of ['login','reopen','closed','login','offline','locked','closed','switch']){
        const {stdout}=await promisify(execFile)(browser,['--headless','--no-first-run','--window-size=390,844',
            '--user-data-dir='+join(dir,'profile'),'--ignore-certificate-errors-spki-list='+pin,
            '--virtual-time-budget=12000','--dump-dom','https://127.0.0.1:'+server.address().port+'/?'+phase],
            {timeout:60000,windowsHide:true});
        assert.equal(stdout.match(/data-mobile="([^"]+)"/)?.[1],'PASS',phase);
        if(phase==='locked') assert.equal(restores,3,'restored after offline logout');
    }
    assert.equal(restores,4);
    console.log('Mobile session PASS');
} finally {
    server?.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:5});
}
