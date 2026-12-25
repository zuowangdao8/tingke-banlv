// Check the unpacked folder using an empty, disposable Edge profile.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const folder = resolve('extension');
const manifest = JSON.parse(readFileSync(join(folder,'manifest.json'),'utf8'));
const id = [...createHash('sha256').update(folder,'utf16le').digest('hex').slice(0,32)]
  .map(c => String.fromCharCode(97+parseInt(c,16))).join('');
const profile = mkdtempSync(join(tmpdir(),'lesson-load-'));
try {
  const html = execFileSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
    '--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--user-data-dir='+profile,'--load-extension='+folder,'--dump-dom',
    'chrome-extension://'+id+'/'+manifest.action.default_popup
  ], {encoding:'utf8',timeout:20000,windowsHide:true});
  console.log(folder, manifest.version, html.match(/<title>(.*?)<\/title>/)?.[1]);
  assert.ok(html.includes('开启后台连播') && html.includes('听课伴侣'));
} finally {
  if (profile.startsWith(join(tmpdir(),'lesson-load-'))) rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
