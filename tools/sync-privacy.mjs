// PRIVACY.md is the single source for the repository and the static panel.
import {readFileSync,writeFileSync} from 'node:fs';
const read = url=>readFileSync(url,'utf8').replaceAll('\r\n','\n');
const source = read(new URL('../PRIVACY.md',import.meta.url));
const target = new URL('../wwwroot/privacy.html',import.meta.url);
const body=source.trim().split(/\n\n+/).map(block=>{
    const tag=block.startsWith('# ')?'h1':block.startsWith('## ')?'h2':'p';
    const text=block.replace(/^#{1,2} /,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const contact=block==='## Sorular ve başvurular'?'\n<!--privacy-contact-->':'';
    return '<'+tag+'>'+text+'</'+tag+'>'+contact;
}).join('\n');
const html=`<!doctype html>
<html lang="tr"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>FinBudget · Gizlilik</title>
<style>
:root{color-scheme:light dark}
body{font:17px/1.65 system-ui,sans-serif;background:light-dark(#f1f5fc,#172139);color:light-dark(#172139,#eef4ff);margin:auto;max-width:44rem;padding:max(24px,env(safe-area-inset-top)) 6% max(48px,env(safe-area-inset-bottom))}
h1,h2{line-height:1.25;letter-spacing:-.025em}h1{font-size:2em}h2{font-size:1.3em;margin-top:2em}
a{color:light-dark(#225bd1,#a7caff);font-weight:600;text-underline-offset:4px}
</style></head>
<body><a href="/">← FinBudget</a><main>
${body}
</main><a href="/">FinBudget’a dön</a></body></html>
`;
if(process.argv.includes('--check')){
    if(read(target)!==html) throw Error('Run node tools/sync-privacy.mjs');
} else writeFileSync(target,html);
