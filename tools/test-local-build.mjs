// Run after node tools/build-local.mjs. Exercise the actual generated worker, without a network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const output = new URL('../artifacts/local/', import.meta.url);
const read = name => readFile(new URL(name, output));
const html = (await read('index.html')).toString();
const privacy=(await read('privacy.html')).toString();
assert(privacy.includes('id="basvuru"') && !privacy.includes('<!--device-contact-->'));
const contacts=[...privacy.matchAll(/<a class="privacyLink" href="mailto:([^"]+)">([^<]+)<\/a>/g)];
assert(contacts.length===1 || (!contacts.length && privacy.includes('deneme kurulumunda')));
if(contacts.length) assert(contacts[0][1]===contacts[0][2]);
if(process.argv.includes('--release')) assert(contacts.length===1,'Başvuru adresi eksik.');
const manifest = JSON.parse(await read('manifest.webmanifest'));
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert(!manifest.id);
assert(manifest.icons.every(icon => icon.src.startsWith('./')));
assert(html.includes('name="finbudget-mode" content="local"'));
assert(html.includes('id="welcome" hidden'));
assert(html.includes("form-action 'none'"));
assert(html.includes("connect-src 'none'"));
assert(!html.match(/(?:src|href)="\//));
const scope = 'https://example.invalid/FinBudget/';
const listeners = {};
const cache = new Map();
let active, offline = false, interrupted = false, full = false;
const deleted = [];
const context = {
    URL,
    Response, Headers,
    self: {
        registration: {scope},
        clients: {claim() {}},
        addEventListener(event, handler) { listeners[event] = handler; }
    },
    caches: {
        has: name => name === active,
        async open(name) {
            active ??= name;
            assert.equal(name, active);
            return {put: (key, value) => {
                if (full) throw Error('Quota exceeded');
                cache.set(key,value);
            }, match: key => cache.get(key)};
        },
        keys: () => [active, active.replace(/:[a-f0-9]+$/, ':old'), active.replace('FinBudget', 'Other'), 'unrelated'],
        delete: name => {
            deleted.push(name);
            if (active === name) {
                cache.clear();
                active = undefined;
            }
        }
    },
    async fetch(url, opts) {
        assert(!offline);
        assert(url.startsWith(scope));
        assert.equal(opts.credentials, 'omit');
        assert.equal(opts.mode,'same-origin');
        assert.equal(opts.redirect, url.endsWith('.html')?'follow':'error');
        const name = url.slice(scope.length).split('?')[0];
        if (interrupted && name === 'panel.css') throw Error('Interrupted');
        const data = await read(name);
        assert.equal(opts.integrity, 'sha256-' + createHash('sha256').update(data).digest('base64'));
        return {ok: true, name, clone() { return {...this}; }};
    }
};
runInNewContext((await read('local-worker.js')).toString(), context);
async function lifecycle(event) {
    let ready;
    listeners[event]({waitUntil(promise) { ready = promise; }});
    assert(ready);
    await ready;
}
interrupted = true;
await assert.rejects(lifecycle('install'), /Interrupted/);
assert.equal(cache.size,0);
assert.equal(active,undefined);
const failedKey=deleted.pop();
interrupted = false;
await lifecycle('install');
assert.equal(failedKey,active);
interrupted = true;
await assert.rejects(lifecycle('install'), /Interrupted/);
assert.deepEqual(deleted,[]);
assert.ok(cache.has(scope+'document-pdf.js'));
interrupted = false;
await lifecycle('activate');
assert.deepEqual(deleted, [active.replace(/:[a-f0-9]+$/, ':old')]);
assert.deepEqual([...cache.values()].map(x => x.name).sort(),
    (await readdir(output)).filter(name => !['.nojekyll', 'local-worker.js','_headers'].includes(name)).sort());
const headers=(await read('_headers')).toString();
assert.match(headers,/frame-ancestors 'none'/);
assert.match(headers,/Referrer-Policy: no-referrer/);
const config=JSON.parse(await readFile(new URL('../../wrangler.jsonc',output),'utf8'));
assert.equal(config.name,'app');
assert.equal(config.workers_dev,true);
assert.equal(config.preview_urls,false);
assert.equal(config.observability.enabled,false);
assert.deepEqual(config.assets,{directory:'./artifacts/local',html_handling:'auto-trailing-slash',not_found_handling:'none'});
assert(!config.main && !config.routes && !config.route);
offline = true;
function request(path, method = 'GET') {
    let response;
    listeners.fetch({request: {url: new URL(path, scope).href, method}, respondWith(result) { response = result; }});
    return response;
}
assert.equal((await request('./')).name, 'index.html');
assert.equal((await request('document-pdf.js')).name,'document-pdf.js');
const missing = 'document-pdf.js';
assert.ok(cache.delete(scope+missing));
offline = false;
full = true;
assert.equal((await request(missing)).name,missing);
assert.ok(!cache.has(scope+missing));
full = false;
const repaired = await request(missing);
assert.ok(cache.has(scope+missing));
assert.notEqual(cache.get(scope+missing),repaired);
offline = true;
assert.equal((await request(missing)).name,missing);
for(const path of ['document-ocr.js','document-pdf-worker.js'])
    assert.match((await request(path)).headers.get('Content-Security-Policy'),/connect-src 'none'/);
for(const page of ['privacy','terms']) assert.equal((await request(page)).name,page+'.html');
for (const match of html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
    assert((await request(match[1]))?.ok, match[1]);
}
for (const path of ['../', './api/account', 'index.html?private=1', 'backup.json', 'https://example.org/']) {
    assert.equal((await request(path)).type, 'error');
}
assert.equal((await request('./', 'POST')).type, 'error');
console.log('Yerel paket, dosya bütünlüğü, alt dizin ve çevrimdışı önbellek testleri geçti.');
