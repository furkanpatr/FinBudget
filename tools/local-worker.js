'use strict';
// The packager supplies the exact public URLs and digests for this build.
const assets = __FINBUDGET_ASSETS__;
const prefix = 'finbudget-local:' + encodeURIComponent(self.registration.scope) + ':';
const current = prefix + '__FINBUDGET_VERSION__';
const absolute = path => new URL(path, self.registration.scope).href;
const urls = new Set(Object.keys(assets).map(absolute));

async function loadAsset(url, digest) {
    // Cloudflare canonicalizes /index.html to / and /privacy.html to /privacy.
    // Restrict redirects to this origin and verify the final bytes, even for HTML.
    const html = url.endsWith('.html');
    const response = await fetch(url, {
        cache: 'reload', credentials: 'omit', mode:'same-origin',
        redirect: html ? 'follow' : 'error', referrerPolicy: 'no-referrer',
        integrity: 'sha256-' + digest
    });
    if (!response.ok || (response.redirected && response.url !== url.replace(/(index)?\.html$/, '')))
        throw new Error('Uygulama dosyası alınamadı.');
    // Navigation requests cannot use a cached response with a redirect chain.
    if(response.redirected) return new Response(response.body,{headers:response.headers});
    return response;
}

self.addEventListener('install', event => event.waitUntil((async () => {
    const cache = await caches.open(current);
    await Promise.all(Object.entries(assets).map(async ([path, digest]) => {
        const url = absolute(path);
        await cache.put(url, await loadAsset(url, digest));
    }));
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
    for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== current) await caches.delete(key);
    }
    await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
    const aliases = new Map([[self.registration.scope,'index.html'],[absolute('privacy'),'privacy.html'],[absolute('terms'),'terms.html']]);
    const url = aliases.has(event.request.url) ? absolute(aliases.get(event.request.url)) : event.request.url;
    if (event.request.method !== 'GET' || !urls.has(url)) {
        event.respondWith(Response.error());
        return;
    }
    event.respondWith((async () => {
        const cache = await caches.open(current);
        const hit = await cache.match(url, {ignoreVary: true});
        if (hit) return hit;
        const path = url.slice(self.registration.scope.length);
        return loadAsset(url, assets[path]);
    })());
});
