import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = name => readFile(join(root, name));
const contactFile = join(root,'.secrets','device-contact.txt');
async function contactAddress() {
    if (process.env.FINBUDGET_PRIVACY_EMAIL !== undefined) return process.env.FINBUDGET_PRIVACY_EMAIL.trim();
    try {
        if (!(await lstat(dirname(contactFile))).isDirectory() || !(await lstat(contactFile)).isFile())
            throw Error('Başvuru adresi için normal bir dosya kullan.');
        return (await readFile(contactFile,'utf8')).trim();
    } catch(error) {
        if (error.code==='ENOENT') return '';
        throw error;
    }
}
const email=await contactAddress();
if (email && (email.length>254 || email.split('@')[0].length>64 ||
    !/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email)))
    throw Error('FINBUDGET_PRIVACY_EMAIL geçersiz.');
if (process.argv.includes('--release') && (!email || /@(?:example\.(?:org|net|com)|.+\.(?:invalid|test|example))$/i.test(email)))
    throw Error('Yayın için gerçek bir başvuru adresi ayarla.');
const digest = (data, format = 'base64') => createHash('sha256').update(data).digest(format);
const scripts = [
    'install', 'theme', 'demo', 'panel', 'insights', 'monthly-report', 'workflow', 'transactions', 'imports', 'payments',
    'account', 'views', 'notifications', 'push', 'local-vault', 'local-ui', 'local-document-parser', 'local-documents'
].map(name => name + '.js');

// Only allow individually reviewed public files. Never walk the project tree.
const files = new Map();
const assets = {};
// All document engines are installed with the app, never from a CDN at read time.
const library = name => read('tools/document-libs/node_modules/'+name);
files.set('document-pdf.js',await library('pdfjs-dist/legacy/build/pdf.min.mjs'));
files.set('document-pdf-worker.js',await library('pdfjs-dist/legacy/build/pdf.worker.min.mjs'));
const tur=await library('@tesseract.js-data/tur/4.0.0_best_int/tur.traineddata.gz');
files.set('document-ocr.js',Buffer.concat([
    await library('tesseract.js-core/tesseract-core-lstm.wasm.js'),
    Buffer.from('\nconst language="'+tur.toString('base64')+'";\n'),
    await read('tools/document-ocr.js')
]));
files.set('document-licenses.js','/*\n'+await read('tools/document-libs/NOTICE')+'\n'+
    await library('tesseract.js-core/LICENSE')+'\n*/');
for (const name of [...scripts, 'panel.css', 'brand.svg', 'apple-touch-icon.png']) {
    const data = await read('wwwroot/' + name);
    files.set(name, data);
    const path = /\.(css|js)$/.test(name) ? name + '?v=' + digest(data, 'hex').slice(0, 16) : name;
    assets[path] = digest(data);
}
const paths = new Map(Object.keys(assets).map(path => [path.split('?')[0], path]));
const manifest = JSON.parse(await read('wwwroot/manifest.webmanifest'));
delete manifest.id;
manifest.start_url = manifest.scope = './';
for (const icon of manifest.icons) icon.src = '.' + icon.src;
files.set('manifest.webmanifest', JSON.stringify(manifest, null, 2) + '\n');

const policy = "default-src 'self'; connect-src 'none'; worker-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";
for (const name of ['index', 'terms', 'privacy']) {
    const source = name === 'index' ? 'wwwroot/index.html' : 'tools/local-' + name + '.html';
    let input = (await read(source)).toString();
    if (name==='privacy') {
        const marker='<!--device-contact-->';
        if (input.split(marker).length!==2) throw Error('Başvuru alanını kontrol et.');
        const contact=email
            ? '<a class="privacyLink" href="mailto:'+email+'">'+email+'</a>'
            : '<p>Bu deneme kurulumunda iletişim adresi tanımlanmamış.</p>';
        input=input.replace(marker,contact);
    }
    if (name === 'index') {
        input = input.replace('<section id="welcome">', '<section id="welcome" hidden>')
            .replace('<body>', '<body spellcheck="false" autocorrect="off">')
            .replace('<head>', '<head>\n<meta name="referrer" content="no-referrer">')
            .replace('</head>', ['local-vault','local-ui','local-document-parser','local-documents']
                .map(name=>'<script defer src="/'+name+'.js"></script>\n').join('')+'</head>');
        if (!input.includes('<section id="welcome" hidden>') || !input.includes('<form id="login">')) {
            throw new Error('Giriş formunu ve karşılama ekranını kontrol edin.');
        }
    } else {
        input = input.replace('</head>', '<link rel="icon" href="./brand.svg"><script defer src="./theme.js"></script></head>');
    }
    const html = input.replace(/<meta charset="utf-8">/gi, '')
        .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/gi, '')
        .replace(/<head>/i, '<head>\n<meta charset="utf-8">\n<meta name="finbudget-mode" content="local">\n<meta http-equiv="Content-Security-Policy" content="' + policy + '">')
        .replace(/\b(src|href)=(["'])(?:\.?\/)?([\w.-]*)(?:\?v=[\w.-]+)?\2/g,
            (_, attr, quote, file) => attr + '="' + './' + (paths.get(file) ?? file) + '"');
    if (!html.includes('name="finbudget-mode"')) throw new Error('Eksik head: ' + source);
    if (name === 'index') {
        for (const script of scripts) {
            if (!html.includes('src="./' + paths.get(script) + '"')) throw new Error('Eksik script: ' + script);
        }
    }
    files.set(name + '.html', html);
}
for (const [name, data] of files) {
    if (!paths.has(name)) assets[name] = digest(data);
}
const template = (await read('tools/local-worker.js')).toString();
const headers = `/*
  Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Cache-Control: no-cache, no-transform
`;
const version = digest(template + headers + JSON.stringify(assets), 'hex');
const worker = template.replace('__FINBUDGET_ASSETS__', JSON.stringify(assets))
    .replace('__FINBUDGET_VERSION__', version);
files.set('local-worker.js', worker);
files.set('_headers', headers);
files.set('.nojekyll', '');

// Refuse unrelated directories, links and edited outputs on subsequent builds.
const artifacts = join(root, 'artifacts');
const output = join(artifacts, 'local');
for (const dir of [artifacts, output]) {
    await mkdir(dir, {recursive: true});
    if (!(await lstat(dir)).isDirectory()) throw new Error('Geçersiz çıktı dizini: ' + dir);
}
const marker = join(artifacts, '.local-build.json');
const info = await lstat(marker).catch(error => {
    if (error.code !== 'ENOENT') throw error;
});
if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('Geçersiz çıktı kaydı.');
const previous = info ? JSON.parse(await readFile(marker)) : {};
if (info && !previous['local-worker.js']) throw new Error('Geçersiz çıktı kaydı.');
const present = new Set(await readdir(output));
for (const name of present) {
    const target = join(output, name);
    const stat = await lstat(target);
    if (!files.has(name) || !stat.isFile() || stat.nlink !== 1 || previous[name] !== digest(await readFile(target))) {
        throw new Error('Beklenmeyen veya değiştirilmiş dosya korunuyor: ' + name);
    }
}
const record = Object.fromEntries([...files].map(([name, data]) => [name, digest(data)]));
for (const [name, data] of files) {
    if (present.has(name) && record[name] === previous[name]) continue;
    await writeFile(join(output, name), data, {flag: present.has(name) ? 'w' : 'wx'});
}
await writeFile(marker, JSON.stringify(record), {flag: info ? 'w' : 'wx'});
console.log('FinBudget yerel paket hazır — artifacts/local/ ' + version.slice(0, 12));
