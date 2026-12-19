'use strict';
// Only intercept the entry page. Financial responses and credentials never enter Cache Storage.
self.addEventListener('fetch',event=>{
    const request=event.request;
    if (request.mode!=='navigate' || request.method!=='GET' || new URL(request.url).pathname!=='/') return;
    event.respondWith(fetch(request).catch(()=>new Response(`<!doctype html>
        <html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>FinBudget · Bağlantı yok</title>
        <style>body{background:#ecf3ff;color:#172139;font:16px/1.5 system-ui;margin:20vh auto;padding:24px;max-width:360px}
        strong{color:#225bd1}a{display:inline-block;padding:12px 20px;background:#225bd1;color:white;border-radius:12px;text-decoration:none}</style>
        <strong>FinBudget</strong><h1>Bağlantı yok</h1>
        <p>Bütçeni görüntülemek için internete bağlanıp tekrar dene.</p><a href="/">Tekrar dene</a></html>`,
        {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
