// Local checks only. No deployment, database, staging, commit or push.
import {execFileSync} from 'node:child_process';
import {lstatSync,readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const run=(bin,args,opts={})=>execFileSync(bin,args,{stdio:'inherit',...opts});
const git=(...args)=>run('git',args,{encoding:'utf8',stdio:'pipe'});
const node=(tool,...args)=>run(process.execPath,['tools/'+tool+'.mjs',...args]);
const release=process.argv.includes('--release')?['--release']:[];
const chrome=process.argv.slice(2).find(arg=>!arg.startsWith('--'))||process.env.CHROME_BIN;
assert(Number(process.versions.node.split('.')[0])>=24,'Node.js 24 veya üstü gerekir.');
run('git',['diff','--check','HEAD']);
node('sync-privacy','--check');
node('test-local-ledger');
node('test-document-parser');
node('build-local',...release);
node('test-local-build',...release);
const files=git('ls-files','-z','--cached','--others','--exclude-standard').split('\0').filter(Boolean);
const source=[];
for(const path of files) {
    if(!existsSync(path)) continue;
    assert(lstatSync(path).isFile(),'Bağlantı veya özel dosya: '+path);
    if(path==='appsettings.Development.json') {
        const settings=JSON.parse(readFileSync(path,'utf8'));
        assert.deepEqual(Object.keys(settings),['Logging']);
        assert.deepEqual(Object.keys(settings.Logging),['LogLevel']);
        for(const level of Object.values(settings.Logging.LogLevel))
            assert.match(level,/^(Trace|Debug|Information|Warning|Error|Critical|None)$/);
        source.push(Buffer.from(JSON.stringify(settings)+'\n'));
        continue;
    }
    assert(!/(^|\/)(?:\.secrets|\.wrangler|artifacts|\.env(?!\.example$)|secrets\.json|appsettings\.Development\.json)(?:\/|$)|\.(?:finbudget|backup|dump|pfx|key|pem|pgpass)$/i.test(path),
        'Yayın dışı tutulması gereken dosya: '+path);
    const data=readFileSync(path);
    if(!data.includes(0)) source.push(data,Buffer.from('\n'));
}
const flags=['--redact=100','--no-banner'];
run('gitleaks',['git',...flags,'--log-opts=--all -m','.']);
run('gitleaks',['stdin',...flags],{input:Buffer.concat(source),stdio:['pipe','inherit','inherit']});
run('gitleaks',['dir',...flags,'artifacts/local']);
for(const size of ['390,844','1280,900']) node('test-panel',chrome || '',size);
node('test-local',...(chrome?[chrome]:[]));
const changes=git('status','--porcelain').trimEnd();
console.log('Cihaz sürümü yerel kontrolleri geçti. Yayın yapılmadı.');
if(changes) console.warn('Çalışma ağacında henüz commit edilmemiş dosyalar var. Test edilen paket HEAD ile aynı olmayabilir.');
