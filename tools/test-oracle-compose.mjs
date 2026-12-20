// Offline. No daemon, real .env, live DNS, certificate or database required.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {devNull} from 'node:os';
import {fileURLToPath} from 'node:url';

const cwd=fileURLToPath(new URL('../',import.meta.url));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    !/^(COMPOSE_|FINBUDGET_)/i.test(key)));
const host='fixture.duckdns.org';
env.FINBUDGET_PUBLIC_HOST=host;
env.FINBUDGET_LE_ROOT=cwd.replaceAll('\\','/')+'fixture-certs';
for(const key of ['POSTGRES_PASSWORD','MIGRATOR_PASSWORD','RUNTIME_PASSWORD','JWT_KEY','DP_CERT_PASSWORD','PROFILE_KEY'])
    env['FINBUDGET_'+key]=randomBytes(32).toString('hex');
const args=['compose','--env-file',devNull,'-f','compose.yaml','-f','compose.tls.yaml',
    '-f','compose.oracle.yaml','config','--format','json'];
function config(overrides={}){
    return JSON.parse(execFileSync('docker',args,{cwd,env:{...env,...overrides},encoding:'utf8'}));
}
for(const bind of [undefined,'10.0.0.12']){
    const {name,services:s,networks}=config(bind?{FINBUDGET_TLS_BIND:bind}:{});
    assert.equal(name,'finbudget-oracle');
    assert.equal(networks.default.internal,true);
    for(const [key,service] of Object.entries(s)){
        assert.equal(service.platform,'linux/arm64');
        if(key!=='proxy') assert.equal(service.ports?.length??0,0);
    }
    assert.equal(s.proxy.ports.length,1);
    const port=s.proxy.ports[0];
    assert.equal(port.host_ip,bind??'127.0.0.1');
    assert.equal(String(port.published),'443');
    assert.equal(port.target,443);
    assert.equal(s.api.environment.Publication__TrustedProxy,s.proxy.networks.edge.ipv4_address);
    assert.equal(s.api.environment.Publication__Host,host);
    assert.equal(s.api.environment.ASPNETCORE_ENVIRONMENT,'Production');
    assert.equal(s.api.environment.Publication__Enabled,'true');
    assert.equal(s.api.environment.FINBUDGET_DB_PASSWORD,env.FINBUDGET_RUNTIME_PASSWORD);
    assert.equal(s.api.environment.FINBUDGET_PROFILE_KEY,env.FINBUDGET_PROFILE_KEY);
    assert.equal(s.migrations.environment.FINBUDGET_PROFILE_KEY,env.FINBUDGET_PROFILE_KEY);
    assert.equal(s.db.environment.FINBUDGET_PROFILE_KEY,undefined);
    assert.equal(s.api.environment.FINBUDGET_MIGRATOR_PASSWORD,undefined);
    assert.equal(s.api.depends_on.verify.condition,'service_completed_successfully');
    assert.equal(s.db.restart,'unless-stopped');
    assert.deepEqual(Object.keys(s.db.networks),['default']);
    for(const [service,path] of [[s.db,'/var/lib/postgresql'],[s.api,'/app/DataProtection-Keys']])
        assert.ok(service.volumes.some(v=>v.type==='volume' && v.target===path));
    for(const [dir,target] of [['live','/etc/nginx/tls'],['archive','/etc/archive/'+host]]){
        const mounts=s.proxy.volumes.filter(v=>v.target===target);
        assert.equal(mounts.length,1);
        const [v]=mounts;
        assert.ok(v.read_only && !v.bind?.create_host_path);
        assert.ok(v.source.replaceAll('\\','/').endsWith('/'+dir+'/'+host));
    }
}
console.log('Oracle Compose PASS');
