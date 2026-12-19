// Test offline with no permission changes and no network calls.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';

for(const mode of ['account','demo']) {
    const events={}, displayed=[], opened=[];
    const self={
        location:{href:'https://example.invalid/push-worker.js?mode='+mode},
        addEventListener:(key,fn)=>events[key]=fn,
        registration:{showNotification:async(title,options)=>displayed.push({title,...options})},
        clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}
    };
    runInNewContext(readFileSync(new URL('../wwwroot/push-worker.js',import.meta.url),'utf8'),{self,URL});
    let wait;
    const waitUntil=task=>wait=task;
    events.push({waitUntil});
    await wait;
    assert.equal(displayed.length,1);
    assert.doesNotMatch(displayed[0].body,/₺|[0-9]|@/);
    assert.equal(displayed[0].tag,mode==='demo'?'finbudget-test':'finbudget-payment');
    events.notificationclick({waitUntil,notification:{close(){}}});
    await wait;
    assert.deepEqual(opened,[mode==='demo'?'/?reminder=demo':'/?reminder=payment']);
    const actions=[];
    self.clients.matchAll=async()=>[{
        url:'https://example.invalid/',focus:async()=>actions.push('focus'),postMessage:m=>actions.push(m.type)
    }];
    events.notificationclick({waitUntil,notification:{close:()=>actions.push('closed')}});
    await wait;
    assert.deepEqual(actions,['closed','focus',mode==='demo'?'demo-reminder':'payment-reminder']);
    assert.equal(opened.length,1);
}
console.log('Push worker PASS');
