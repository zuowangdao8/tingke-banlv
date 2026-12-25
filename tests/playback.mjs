// End-to-end smoke test on a loopback-only copy of the demonstration page.
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const background = process.argv.includes('--background');
const restricted = process.argv.includes('--restricted');
const demo = readFileSync(new URL('../先试一下.html', import.meta.url),'utf8');
const page = restricted ? demo.replace(' muted playsinline',' playsinline')
  .replace('createLessonHelper(() => helper.destroy());','createLessonHelper(() => helper.destroy(),true);') :
  background ? demo.replace(' muted playsinline',' playsinline') : demo;
const script = readFileSync(new URL('../extension/assistant.js', import.meta.url));
const video = readFileSync(new URL(background || restricted ? './sound.webm' : '../demo/countdown.webm', import.meta.url));
const guards = readFileSync(new URL('./guards.js', import.meta.url),'utf8');
let hold;
const server = createServer((req,res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/work') return res.end('<title>Other tab</title>');
  if (url.pathname === '/extension/play.js') {
    res.setHeader('Content-Type','text/javascript');
    return res.end(readFileSync(new URL('../extension/play.js',import.meta.url)));
  }
  if (url.pathname === '/extension/assistant.js') {
    res.setHeader('Content-Type','text/javascript');
    return res.end(script);
  }
  if (url.pathname === '/demo/countdown.webm') {
    res.setHeader('Content-Type','video/webm');
    res.setHeader('Content-Length',video.length);
    return res.end(video);
  }
  if (url.pathname === '/hold') {
    hold = res;
    const timeout = setTimeout(() => res.end(),31000);
    res.on('close',()=>clearTimeout(timeout));
    return;
  }
  if (url.pathname === '/finished') {
    hold?.end();
    return res.end();
  }
  if (url.pathname !== '/') return res.writeHead(404).end();
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(page.replace('<script src=', `<script>
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (opts) {
      const root = attach.call(this, opts);
      window.testPanel = root;
      return root;
    };
  </script><script src=`).replace('  const video =', () => guards + '\n  const video =').replace('</html>', `<img hidden src="/hold">
  <output id="trace"></output>
  <output id="status"></output>
  <script>
    const pollStatus = setInterval(() => {
      const message = testPanel.querySelector('p').textContent;
      document.getElementById('status').textContent = message;
      const audio = testPanel.querySelector('#audio');
      if (${restricted} && message.includes('静音播放中') && video.muted && video.currentTime>0 && !audio.hidden && audio.textContent==='开启声音')
        document.body.dataset['muted'+lesson]='yes';
      if (message.includes('未找到唯一可用')) {
        clearInterval(pollStatus);
        fetch('/finished');
      }
    }, 250);
    const trace = document.querySelector('#trace');
    const log = s => trace.textContent += s+' ';
    log('focus='+document.hasFocus());
    for (const name of ['playing','ended','error']) video.addEventListener(name, () => log(lesson+':'+name));
    if (${background}) video.addEventListener('playing', () => setTimeout(() => window.open('/work','_blank'),500),{once:true});
    if (${background}) next.addEventListener('click', () => log(document.visibilityState + ':' + document.hasFocus()));
    next.addEventListener('click', () => log('clicked'));
    if (!${restricted}) video.play().catch(e => log(e.name));
  </script></html>`));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const profile = mkdtempSync(join(tmpdir(), 'lesson-smoke-'));
try {
  const exe = process.argv.slice(2).find(a => !a.startsWith('--')) || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const child = spawn(exe, ['--headless','--window-size=800,600','--disable-background-networking','--no-first-run',
    '--no-default-browser-check','--user-data-dir='+profile,'--dump-dom',
    ...(restricted ? ['--autoplay-policy=document-user-activation-required'] :
      background ? ['--disable-popup-blocking','--mute-audio','--autoplay-policy=no-user-gesture-required'] : []),
    'http://127.0.0.1:'+server.address().port+'/'], {windowsHide:true,timeout:35000});
  let html = '';
  child.stdout.setEncoding('utf8').on('data', s => html += s);
  child.stderr.on('data', data => { if (String(data).includes('FATAL')) console.error(String(data)); });
  await new Promise((resolve,reject) => child.on('error',reject).on('close',resolve));
  const trace = html.match(/<output id="trace">([^<]*)</)?.[1];
  const status = html.match(/<output id="status">([^<]*)</)?.[1];
  console.log(exe, trace, status);
  assert.equal(html.match(/data-checks="([^"]*)"/)?.[1], '31');
  if (restricted) for (const lesson of [1,2]) assert.ok(html.includes('data-muted'+lesson+'="yes"'));
  // Buffering can cause multiple playing events for a single lesson.
  if (background) {
    assert.match(trace, /1:ended hidden:false clicked /);
    assert.ok(html.includes('<title>【请查看课程】'), 'missing background reminder');
  }
  assert.match(trace?.replace('hidden:false ','').trim(), /^focus=true (1:playing )+1:ended clicked (2:playing )+2:ended$/);
  assert.match(status, /未找到唯一可用/);
} finally {
  server.close();
  server.closeAllConnections();
  if (profile.startsWith(join(tmpdir(), 'lesson-smoke-'))) rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
