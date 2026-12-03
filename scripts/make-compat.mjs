import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../dist/', import.meta.url);
const source = await readFile(new URL('index.html', root), 'utf8');
const css = source.match(/href="(\/assets\/[^\"]+\.css)"/)?.[1];
const polyfills = source.match(/id="vite-legacy-polyfill" src="([^\"]+)"/)?.[1];
const entry = source.match(/id="vite-legacy-entry" data-src="([^\"]+)"/)?.[1];
if (!css || !polyfills || !entry) throw new Error('Legacy assets missing from Vite build');
await writeFile(new URL('compat.html', root), `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>СБЕР Бизнес</title><link rel="stylesheet" href="${css}"></head><body style="margin:0">
<div id="status" style="padding:16px;background:#eef6f7;color:#111;font:16px sans-serif">Загружаем приложение…</div>
<div id="root"></div><script>
var statusBox=document.getElementById('status');
function failure(message){statusBox.style.display='block';statusBox.textContent='Ошибка загрузки: '+message;}
window.addEventListener('error',function(e){failure(e.message||'Файл не загрузился');},true);
var script=document.createElement('script');script.src='${polyfills}';
script.onerror=function(){failure('Не загрузились полифилы');};
script.onload=function(){System.import('${entry}').then(function(){setTimeout(function(){
if(document.getElementById('root').hasChildNodes()){statusBox.style.display='none';}
else{failure('Приложение не отрисовалось');}},1500);}).catch(function(e){failure(String(e));});};
document.body.appendChild(script);
</script></body></html>`);
