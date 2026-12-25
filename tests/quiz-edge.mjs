// Exercise the actual extension UI in a disposable profile with a loopback school and AI.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,cpSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const temp = mkdtempSync(join(tmpdir(),'lesson-quiz-'));
const folder = join(temp,'extension');
cpSync('extension',folder,{recursive:true});
const id = [...createHash('sha256').update(folder,'utf16le').digest('hex').slice(0,32)]
  .map(c => String.fromCharCode(97+parseInt(c,16))).join('');
const get = name => readFileSync(join(folder,name),'utf8');
const put = (name,value) => writeFileSync(join(folder,name),value);
let hold, result;
const preview = process.argv.includes('--preview');
const cancel = process.argv.includes('--cancel');
const web = process.argv.includes('--web');
const flow = process.argv.find(s => s.startsWith('--flow='))?.slice(7) || '';
// Explicit opt-in. Only the fixed public trivia question below leaves the machine.
const live = process.argv.includes('--live-search');
const catalog = process.argv.includes('--live-models');
const credentials = process.argv.includes('--credentials');
const searches = [];

const requests = [];
const server = createServer(async (req,res) => {
  const path = req.url;
  if (path === '/hold') { hold = res; return; }
  if (flow && ['/school','/last'].includes(path)) {
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
    return res.end(`<body><form onsubmit="event.preventDefault();window.submitted=true">
      <fieldset><legend id="stem">测试题一</legend>
        <label><input name="q" type="radio">甲</label>
        <label><input name="q" type="radio">乙</label>
      </fieldset>
      <div id="nav"></div>
      <button>交卷</button>
    </form>
    <script>
      const stem = document.querySelector('#stem'), nav = document.querySelector('#nav');
      function show(page) {
        stem.textContent = ['测试题一','测试题二','测试题三'][page];
        document.querySelectorAll('input').forEach(el=>el.checked=false);
        nav.innerHTML = [
          '<button type="button" onclick="flip()">下一题</button>',
          '<a href="${flow==='loop'?'/school':'/last'}">下一页</a>',
          '<button type="button" disabled>下一页</button>'
        ][page];
      }
      function flip() {
        if (!document.querySelectorAll('input')[1].checked) window.submitted=true;
        setTimeout(()=>show(1),120);
      }
      show(${path==='/last'?2:0});
      if (${flow==='unsafe'}) nav.innerHTML='<button>下一页</button>';
      if (${flow==='ambiguous'}) nav.innerHTML+=nav.innerHTML;
      if (${flow==='modal'}) document.querySelectorAll('input')[1].onchange=()=>document.body.insertAdjacentHTML('beforeend','<dialog open>请确认</dialog>');
    </script></body>`);
  }
  if (path === '/school') {
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
    return res.end(`<body>学员姓名不应发送
    <form onsubmit="event.preventDefault();window.submitted=true">
      <fieldset><legend>1、购买商品应支付多少？</legend>
        <label><input type="radio" name="a">A. 100元</label>
        <label><input type="radio" name="a">B. 200元</label>
      </fieldset>
      <div class="question"><div class="question-title">可选哪些</div>
        <ul><li><input type="checkbox">A、甲</li><li><input type="checkbox">B、乙</li><li><input type="checkbox">C、丙</li></ul>
      </div>
      <div class="question"><p>判断题</p><input name="b" id="yes" type="radio"><label for="yes">正确</label><input name="b" id="no" type="radio"><label for="no">错误</label></div>
      <div class="question"><p>已答题</p><label><input type="checkbox" checked>已选</label><label><input type="checkbox">未选</label></div>
      <div class="question"><p>锁定题</p><label><input type="checkbox" disabled>甲</label><label><input type="checkbox">乙</label></div>
      <div class="question"><p>手动改答题</p><label><input id="manual" type="checkbox">甲</label><label><input type="checkbox">乙</label></div>
      <div class="question"><p id="stale">动态变化题</p><label><input type="checkbox">甲</label><label><input type="checkbox">乙</label></div>
      <div class="question"><p>无效回复题</p><label><input type="checkbox">甲</label><label><input type="checkbox">乙</label></div>
      <div class="question" hidden><p>隐藏题</p><label><input type="checkbox">甲</label><label><input type="checkbox">乙</label></div>
      <button>交卷</button>
    </form></body>`);
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  if (path === '/mcp') {
    const query = JSON.parse(body).params.arguments.query;
    searches.push({query,auth:req.headers.authorization});
    if (cancel) await new Promise(resolve=>setTimeout(resolve,1800));
    const excerpt = query.startsWith('购买商品') ? '购买商品应支付多少？A.200元 B.100元 正确答案：A' :
      query.startsWith('可选哪些') ? '可选哪些 A.甲 B.乙 C.丙 参考答案：AC' :
      query.startsWith('手动改答题') || flow ? query.split(' ')[0]+'答案：乙' : '无明确答案';
    const text = query.includes('动态变化') ? 'No search results found.' :
      'Title: 测试来源\nURL: https://example.org/test\nHighlights:\n'+excerpt;
    return res.end('event: message\ndata: '+JSON.stringify({id:1,result:{content:[{type:'text',text}]}})+'\n\n');
  }
  if (path === '/chat/completions') {
    const data = JSON.parse(JSON.parse(body).messages[1].content);
    requests.push({data,auth:req.headers.authorization,model:JSON.parse(body).model});
    if (credentials && requests.at(-1).model==='unauthorized') {
      res.writeHead(401);
      return res.end('Do not echo a fake-key');
    }
    if (cancel) await new Promise(resolve=>setTimeout(resolve,1800));
    const answers = data.map(q => ({id:q.id,answer:({1:'B',2:'AC',3:'A',8:'Z'})[q.id] || 'B',reason:'模拟依据'}));
    if (credentials && requests.at(-1).model==='incorrect') answers[0].answer='C';
    if (flow==='blank' && data[0].stem==='测试题一') answers[0].answer='';

    res.setHeader('Content-Type','application/json');
    return res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({answers})}}]}));
  }
  if (path === '/done') {
    result = JSON.parse(body);
    hold?.end();
  }
  res.end();
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port;
const manifest = JSON.parse(get('manifest.json'));
manifest.host_permissions = ['http://127.0.0.1/*'];
if (live) manifest.host_permissions.push('https://mcp.exa.ai/*');
if (catalog) manifest.host_permissions.push('https://opencode.ai/*');
put('manifest.json',JSON.stringify(manifest));
put('paper.js',get('paper.js').replace(/if \(location.protocol.*return;/,"if (location.origin !== '"+base+"') return;"));
put('solver.js',get('solver.js').replace("url.protocol !== 'https:'","url.origin !== '"+base+"'")
  .replace('https://opencode.ai/inference/go/openai/v1',base));
if (!live) put('search.js',get('search.js').replace('https://mcp.exa.ai',base));
// Synthetic clicks cannot open a permission dialog. Check the pre-granted loopback origin instead.
put('quiz.js',get('quiz.js').replace(/if \(!tab.url .*\{/, "if (!tab.url.startsWith('"+base+"/')) {")
  .replace('wait(2000,',flow==='timing' ? 'wait(2000,' : 'wait(450,')
  .replace('wait(400,',flow==='timing' ? 'wait(400,' : 'wait(100,')
  .replaceAll('chrome.permissions.request','chrome.permissions.contains'));
put('test.html','<!doctype html><meta charset="utf-8"><img src="'+base+'/hold"><iframe></iframe><script src="test.js"></script>');
put('test.js',`
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const done = result => fetch('${base}/done',{method:'POST',body:JSON.stringify(result)});
(async()=>{
  if (${live}) {
    const {search} = await import('./search.js');
    const sources = await search({stem:'地球的天然卫星叫什么名字？',options:['月球','火星']},new AbortController().signal);
    return done({domains:sources.map(s=>new URL(s.url).hostname)});
  }
  const tab = await chrome.tabs.create({url:'${base}/school',active:false});
  while ((await chrome.tabs.get(tab.id)).status !== 'complete') await wait(80);
  const frame = document.querySelector('iframe');
  const phase = location.search.slice(1);
  if (phase==='restore' || phase==='temporary' || phase==='cleared') {
    if ((await chrome.storage.session.get('quizKey')).quizKey) throw Error('not a fresh session');
    frame.src='popup.html';
    await new Promise(resolve=>frame.onload=resolve);
    for(let i=0;i<60 && frame.contentDocument.getElementById('quiz').disabled;i++) await wait(50);
    const restored = (await chrome.storage.session.get('quizKey')).quizKey?.key;
    if (restored!==(phase==='restore'?'fake-key':undefined)) throw Error('popup restore failed');
  }
  frame.src = 'quiz.html?tab='+tab.id;
  await new Promise(resolve => frame.onload = resolve);
  const el = id => frame.contentDocument.getElementById(id);
  for (let i=0;i<80 && el('read').disabled;i++) await wait(50);
  if (el('run').disabled) throw Error(el('target').textContent+el('status').textContent);
  if (${credentials}) {
    const click = async id=>{
      el(id).click();
      for(let i=0;i<100 && el(id).disabled;i++) await wait(50);
      if(el(id).disabled) throw Error(id+' timed out');
    };
    const probe = async (model,expected)=>{
      el('model').value=model;
      await click('testConnection');
      const msg=el('connection').textContent;
      if (!msg.includes(expected) || msg.includes('fake-key')) throw Error('unexpected status for '+model);
    };
    if (phase==='save') {
      el('provider').value='custom';
      el('provider').dispatchEvent(new Event('change'));
      el('url').value='${base}/chat/completions';
      el('key').value='fake-key';
      el('remember').checked=true;
      await probe('unauthorized','401');
      await probe('incorrect','回答错误');
      await probe('test','测试成功');
      if ((await chrome.storage.session.get('quizKey')).quizKey || (await chrome.storage.local.get('quizSettings')).quizSettings)
        throw Error('connection test saved credentials');
      await click('save');
      if(!el('status').textContent.includes('已保存在本机') || el('key').value) throw Error('save failed');
    } else if (phase==='restore') {
      if (!el('remember').checked || el('key').value || !el('settingsTitle').textContent.includes('本机已记住密钥')) throw Error('remember state');
      el('settings').open=true;
      await probe('test','测试成功');
      el('url').value='${base}/other/chat/completions';
      await probe('test','请填写');
      el('url').value='${base}/chat/completions';
      el('remember').checked=false;
      await click('save');
      if(!el('status').textContent.includes('临时保存')) throw Error('uncheck failed');
      const {loadKey}=await import('./keys.js');
      const {quizSettings}=await chrome.storage.local.get('quizSettings');
      if ((await loadKey(quizSettings))?.key!=='fake-key') throw Error('missing temporary key');
    } else if (phase==='temporary') {
      const {loadKey}=await import('./keys.js');
      const {quizSettings}=await chrome.storage.local.get('quizSettings');
      if (quizSettings.remember || await loadKey({...quizSettings,remember:true})) throw Error('stale stored record');
      el('remember').checked=true;
      el('key').value='fake-key';
      await click('save');
      if(!el('status').textContent.includes('已保存在本机')) throw Error('second save failed');
      await click('forget');
      if ((await chrome.storage.session.get('quizKey')).quizKey ||
          await loadKey({...quizSettings,remember:true})) throw Error('clear failed');
    } else {
      if(el('remember').checked || el('key').value) throw Error('forgotten key restored');
      await probe('test','请填写');
    }
    const [{result:untouched}] = await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',
      func:()=>!window.submitted && document.querySelectorAll('input:checked').length===1 && document.querySelectorAll('input')[7].checked});
    return done({phase,untouched,persisted:JSON.stringify(await chrome.storage.local.get(null)).includes('fake-key')});
  }
  if (${catalog}) {
    el('provider').value='opencode-go';
    el('provider').dispatchEvent(new Event('change'));
    el('loadModels').click();
    for(let i=0;i<150 && el('loadModels').disabled;i++) await wait(100);
    const names=[...el('goModels').options].slice(1).map(o=>o.value);
    el('goModels').selectedIndex=1;
    el('goModels').dispatchEvent(new Event('change'));
    return done({names,selected:el('model').value,status:el('modelStatus').textContent});
  }
  el('provider').value = ${web} ? 'opencode-go' : 'custom';
  el('provider').dispatchEvent(new Event('change'));
  if (${web}) el('web').click();
  else {
    el('url').value = '${base}/chat/completions';
    el('model').value = 'mock';
  }
  if (!${web}) {
    el('key').value = 'fake-key';
    el('save').click();
  }
  await wait(120);
  if (!${!!flow}) await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
    document.querySelector('#manual').click();
    document.querySelector('#stale').textContent='题干已更换';
  }});
  if (${preview}) el('auto').click();
  if (${flow==='off'}) el('continuous').click();
  el('run').click();
  if (${flow==='changed'}) {
    for (let i=0;i<60 && !el('status').textContent.includes('秒后翻页');i++) await wait(30);
    await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
      const b = document.querySelector('#nav button');
      b.replaceWith(b.cloneNode(true));
    }});
  }
  if (${['blank','pause','stop'].includes(flow)}) {
    for (let i=0;i<60 && !/空题|秒后翻页/.test(el('status').textContent);i++) await wait(40);
    if (${flow==='stop'}) el('stop').click();
    else {
      if (${flow==='pause'}) el('pause').click();
      await wait(750);
      if (el('pause').textContent!=='继续') throw Error('没有暂停');
      const [check] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:blank=>{
        if (blank) document.querySelectorAll('input')[1].click();
        return document.querySelector('#stem').textContent;
      },args:[${flow==='blank'}]});
      if (check.result!=='测试题一') throw Error('暂停期间翻页');
      el('pause').click();
    }
  }
  if (${cancel}) { await wait(500); el('stop').click(); }
  for (let i=0;i<240 && !el('stop').hidden;i++) await wait(50);
  const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:()=>({
    submitted:!!window.submitted,
    checked:[...document.querySelectorAll('input')].flatMap((el,i)=>el.checked?[i]:[])
  })});
  await done({...result,status:el('status').textContent,target:el('target').textContent,
    cards:el('list').querySelectorAll('article').length,
    links:el('list').querySelectorAll('a').length,quotes:el('list').querySelectorAll('blockquote').length,
    persisted:JSON.stringify(await chrome.storage.local.get(null)).includes('fake-key')});
})().catch(e=>done({error:e.message}));
`);
let deadline;
try {
  for (const phase of credentials ? ['save','restore','temporary','cleared'] : ['']) {
    result=hold=undefined;
    deadline = setTimeout(()=>hold?.end(),17000);
    const child = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
      '--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
      '--user-data-dir='+join(temp,'profile'),'--load-extension='+folder,'--dump-dom',
      'chrome-extension://'+id+'/test.html?'+phase
    ],{windowsHide:true,timeout:25000});
    child.stdout.resume();
    child.stderr.on('data',d=>{if (/CONSOLE|FATAL/.test(String(d))) console.log(String(d).slice(0,350));});
    await new Promise((resolve,reject)=>child.on('error',reject).on('close',resolve));
    console.log(result);
    assert.ok(result && !result.error);
    assert.ok(!result.persisted && !result.submitted);
    clearTimeout(deadline);
    if (credentials) {
      assert.equal(result.phase,phase);
      assert.equal(result.untouched,true);
      assert.equal(requests.length,phase==='save'?3:4);
      assert.ok(requests.every(r=>r.auth==='Bearer fake-key' && r.data.length===1 && r.data[0].stem==='一加一等于几？'));
    }
  }
  if (credentials) assert.equal(searches.length,0);
  else if (catalog) {
    assert.match(result.status,/已读取/);
    assert.equal(result.names[0],result.selected);
    assert.ok(result.names.length && !requests.length && !searches.length);
  } else if (live) {
    assert.ok(result.domains.length > 0);
  } else if (flow) {
    const count = ['unsafe','ambiguous','modal','changed','off','stop'].includes(flow) || preview ? 1 : flow==='loop' ? 2 : 3;
    assert.deepEqual(requests.map(r=>r.data[0].stem),web ? [] : ['测试题一','测试题二','测试题三'].slice(0,count));
    assert.equal(searches.length,web ? count : 0);
    assert.equal(result.cards,count);
    assert.deepEqual(result.checked,preview || flow==='loop' ? [] : [1]);
    const message = {unsafe:/提交表单/,ambiguous:/多个翻页/,loop:/重复翻页/,modal:/弹窗/,changed:/已变化/,stop:/已停止/,off:/请回/};
    assert.match(result.status,preview ? /请回/ : message[flow] || /共处理 3 页/);
  } else if (web) {
    assert.equal(searches.length,cancel ? 1 : 6);
    assert.ok(searches.every(s=>!s.auth && !s.query.includes('学员姓名')));
    assert.ok(searches[0].query.includes('购买商品'));
    assert.equal(requests.length,0);
    assert.equal(result.links,cancel ? 0 : 5);
    assert.equal(result.quotes,cancel ? 0 : 3);
    assert.match(result.status,cancel ? /已停止/ : preview ? /搜题已匹配 3 题。请回/ : /确认勾选 2 题/);
    assert.deepEqual(result.checked,preview || cancel ? [7,11] : [1,2,4,7,11]);
  } else {
    assert.equal(searches.length,0);
    assert.deepEqual(requests.map(r=>r.data.map(q=>q.id)),cancel ? [[1,2,3,6,7]] : [[1,2,3,6,7],[8]]);
    assert.ok(requests.every(r=>r.auth === 'Bearer fake-key'));
    assert.deepEqual(requests[0].data[0].options,['A. 100元','B. 200元']);
    assert.ok(!JSON.stringify(requests).includes('学员姓名'));
    assert.match(result.status,cancel ? /已停止/ : preview ? /AI 已解答 5 题。请回/ : /确认勾选 3 题/);
    assert.deepEqual(result.checked,preview || cancel ? [7,11] : [1,2,4,5,7,11]);
  }
} finally {
  clearTimeout(deadline);
  server.close();
  server.closeAllConnections();
  if (temp.startsWith(join(tmpdir(),'lesson-quiz-'))) rmSync(temp,{recursive:true,force:true,maxRetries:5});
}
