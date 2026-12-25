import {providers,endpoint,solve,getGoModels,goCatalog} from './solver.js';
import {loadKey,saveKey,forgetKey} from './keys.js';
import {examClient} from './exam.js';
import {correction} from './review.js';
import {search,searchUrl,matchSearch} from './search.js';

const $ = id => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));
const ticket = new URLSearchParams(location.search).get('queue');
const exam = ticket && examClient(tabId,ticket);
let paper, controller, job, savedKey, book = [], stage, lastPlan;
const cards = new Map();
const continuous = () => $('auto').checked && $('continuous').checked;
const submissionAvailable = () => !exam && !!paper?.total && !paper.blocked &&
  paper.scrollablePaper && !!stage?.course && ['paper','confirm'].includes(stage.stage);
const autoSubmit = () => submissionAvailable() && $('autoSubmit').checked;
let paused, resume;

async function showBook() {
  book = (await chrome.storage.local.get('mistakeBook')).mistakeBook || [];
  $('bookTitle').textContent = '本机错题本 · '+book.length+' 条记录';
  $('clearBook').hidden = !book.length || !!exam;
  $('mistakes').textContent = book.length ? '' : '队列交卷后，网校在结果页显示的错题会保存在这里。';
  if (!$('notebook').open) return;
  for (const item of book) {
    const card = document.createElement('article');
    for (const value of [item.course+' · '+new Date(item.at).toLocaleString(),item.stem,
      '作答：'+(item.mine.join('、') || '未识别'),'网校答案：'+(item.correct.join('、') || '未公布或未识别')]) {
      const line = document.createElement('p');
      line.textContent = value;
      card.append(line);
    }
    $('mistakes').append(card);
  }
}
$('notebook').ontoggle = showBook;
$('clearBook').onclick = async () => {
  if (!confirm('清空这台电脑上记录的所有错题和答案？')) return;
  await chrome.storage.local.remove('mistakeBook');
  await showBook();
};

function status(message,error = false,pausing = false) {
  if (paused && !error) return;
  $('status').textContent = message;
  $('status').dataset.error = error;
  if (exam && job && !error && message) exam.progress(message,!!controller,pausing);
}

function destination() {
  const count = paper?.questions.length || 0;
  const web = $('web').checked;
  $('settings').hidden = web || job?.mode==='submit' || job?.mode==='confirm';
  $('run').textContent = continuous() ? (web ? '开始连续搜题' : '开始 AI 连续做题') :
    web ? '开始搜题' : '开始 AI 做题';
  if (autoSubmit()) $('run').textContent = (web?'搜题':'做题')+'并自动交卷';
  $('redo').textContent = autoSubmit() ? '重新做一遍并交卷' : '重新做一遍';
  const scope = continuous() ? '当前及后续页面（本页 '+count+' 道待答题）' : '下方 '+count+' 道题';
  if (web) {
    $('destination').textContent = '将用'+scope+'的题干和选项向 '+searchUrl.host+' 搜索。不调用模型，无需密钥。找不到明确答案或答案冲突时留空。';
    return;
  }
  try {
    $('destination').textContent = '只把'+scope+'的题干、题型和选项发往 '+endpoint($('url').value).host+'，可能产生 API 费用。';
  } catch {
    $('destination').textContent = '请先配置可信的 AI 接口。';
  }
}

function preset() {
  const name = $('provider').value;
  $('url').readOnly = name !== 'custom';
  $('url').value = providers[name].url;
  $('model').value = providers[name].model;
  $('goHelp').hidden = name !== 'opencode-go';
  $('catalog').hidden = name !== 'opencode-go';
  clearInput();
}

function listModels(names) {
  $('goModels').replaceChildren(new Option('选择模型…',''),...names.map(name=>new Option(name,name)));
  if (names.includes($('model').value)) $('goModels').value = $('model').value;
}
listModels(['kimi-k3','glm-5.3','glm-5.3-flash']);
$('goModels').onchange = () => {
  if ($('goModels').value) $('model').value = $('goModels').value;
  connection('');
};
$('model').oninput = () => { $('goModels').value = $('model').value; };
$('loadModels').onclick = async () => {
  const label = $('modelStatus');
  $('loadModels').disabled = true;
  label.textContent = '正在读取公开目录…';
  try {
    const ok = await chrome.permissions.request({origins:[new URL(goCatalog).origin+'/*']});
    if (!ok) throw Error('未获得 OpenCode 网站权限');
    const names = await getGoModels();
    if (!names.length) throw Error('没有找到兼容模型');
    listModels(names);
    label.textContent = '已读取 '+names.length+' 个兼容模型。选择后请保存设置。';
  } catch (e) {
    label.textContent = (/[\u4e00-\u9fff]/.test(e.message) ? e.message : '目录请求失败，请检查网络')+'。可手动填写模型名称。';
  } finally {
    $('loadModels').disabled = !!controller || !!exam || $('save').disabled;
  }
};

function connection(text,error=false) {
  $('connection').textContent = text;
  $('connection').dataset.error = error;
}
function refreshKeyHint() {
  const current = savedKey && savedKey.url===$('url').value;
  $('settingsTitle').textContent = '模型设置'+(current ? (savedKey.remember ? ' · 本机已记住密钥' : ' · 密钥临时有效') : '');
  $('key').placeholder = current ? '已保存，留空沿用，输入新密钥可替换' : '粘贴所选服务的密钥';
  $('keyHint').textContent = current
    ? (savedKey.remember ? '当前密钥已保存在本机。取消勾选并保存可改为临时使用。' : '当前密钥仅本次浏览器会话有效。')
    : '不勾选时仅本次浏览器会话有效。共用电脑请勿勾选。';
}
function clearInput() {
  $('key').value = '';
  $('remember').checked = !!savedKey?.remember && savedKey.url===$('url').value;
  refreshKeyHint();
  connection('');
  destination();
}
$('settings').addEventListener('input',event=>{
  if (event.target.id!=='remember') connection('');
});
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area==='session' && changes.quizKey && savedKey && changes.quizKey.newValue?.key!==savedKey.key) {
    savedKey = null;
    refreshKeyHint();
    connection('');
  }
});
$('provider').onchange = preset;
$('url').oninput = clearInput;
$('ai').onchange = $('web').onchange = () => {
  destination();
  chrome.storage.local.set({quizMode:$('web').checked ? 'web' : 'ai'});
};
$('auto').onchange = $('continuous').onchange = () => {
  if (!continuous()) $('autoSubmit').checked=false;
  destination();
  busy(false);
};
$('autoSubmit').onchange = () => {
  if ($('autoSubmit').checked) $('auto').checked = $('continuous').checked = true;
  destination();
  busy(false);
};

function config() {
  if ($('web').checked) return {web:true};
  const url = endpoint($('url').value);
  const model = $('model').value.trim();
  const key = $('key').value.trim() || (savedKey?.url===url.href ? savedKey.key : '');
  if (!model || !key || /\s/.test(key)) throw Error('请填写模型名称和有效的 API 密钥。');
  return {provider:$('provider').value,url,model,key,web:$('web').checked};
}

async function save(settings) {
  if (settings.web) return chrome.storage.local.set({quizMode:'web'});
  try {
    savedKey = await saveKey(settings,$('remember').checked);
  } catch {
    throw Error('未能保存密钥，请检查浏览器存储权限和可用空间。');
  }
  clearInput();
  $('settings').open = false;
}

$('save').onclick = async () => {
  busy(true);
  try {
    await save(config());
    status(savedKey?.remember ? '密钥已保存在本机，重启浏览器后自动使用。可以关闭设置窗口。' :
      '密钥已临时保存，重启浏览器后需重新填写。可以关闭设置窗口。');
  } catch (e) { connection(e.message,true); }
  finally { busy(false); }
};
$('forget').onclick = async () => {
  busy(true);
  savedKey = null;
  clearInput();
  try {
    await forgetKey();
    connection('已清除本机和本次会话的密钥。');
    status('已清除保存的密钥。');
  } catch { connection('未能完全清除密钥，请检查浏览器存储后重试。',true); }
  finally { busy(false); }
};
$('testConnection').onclick = async () => {
  if (exam || controller || $('web').checked) return;
  const test = new AbortController();
  controller = test;
  busy(true);
  $('pause').hidden = true;
  try {
    const settings = config();
    const origins = [settings.url.origin+'/*'];
    connection('正在测试 '+settings.url.host+'，请稍候…');
    const granted = await chrome.permissions.request({origins}).catch(()=>false);
    test.signal.throwIfAborted();
    if (!granted) throw Error('未获得服务访问权限，没有发起测试。');
    const [row] = await solve(settings,[{id:1,stem:'一加一等于几？',multi:false,options:['一','二','三']}],test.signal);
    test.signal.throwIfAborted();
    if (row.answer==='B') connection('测试成功，'+settings.model+' 正确回答了模拟题，插件能读取答案。');
    else connection('已连接，但模拟题回答错误或没有有效选项。请检查模型。',true);
  } catch (e) {
    connection(test.signal.aborted ? '测试已停止。' : e.message,!test.signal.aborted);
  } finally {
    controller = null;
    busy(false);
  }
};

function busy(value) {
  for (const el of document.querySelectorAll('input,select,button')) {
    if (el.id !== 'stop' && el.id !== 'pause') el.disabled = value || !!exam;
  }
  $('continuous').disabled = !!exam || value || !$('auto').checked;
  const submit = submissionAvailable();
  $('submitOptions').hidden = !submit;
  $('autoSubmit').parentElement.hidden = paper?.confirming || false;
  $('extra').hidden = !!exam || !!controller || !paper?.total || paper.blocked;
  $('redo').hidden = !!paper?.confirming;
  $('redo').disabled = value || !paper?.editable;
  $('handIn').hidden = !submit;
  $('handIn').textContent = paper?.confirming ? '核对并确认提交' : '核对并提交答案';
  $('run').hidden = !!paper?.confirming || job?.mode==='submit' || job?.mode==='confirm';
  $('run').disabled = !!exam || value || !paper?.total || paper.blocked || paper.used ||
    (!paper.questions.length && (!continuous() || submit));
  $('stop').hidden = $('pause').hidden = !controller;
}

function render(q,page) {
  const card = document.createElement('article');
  const add = (tag,content) => {
    const el = document.createElement(tag);
    el.textContent = content;
    card.append(el);
    return el;
  };
  add('b','第 '+page+' 页 · 第 '+q.id+' 题 · '+(q.multi ? '多选' : '单选 / 判断'));
  add('p',q.stem);
  const options = q.options.map((s,i) => add('div',String.fromCharCode(i+65)+'. '+s));
  cards.set(q.id,{options,result:add('strong',''),reason:add('div',''),links:add('div','')});
  $('list').append(card);
}

function showSources(card,sources,row) {
  card.links.replaceChildren();
  if (!sources.length) return;
  if (row?.quote) {
    const quote = document.createElement('blockquote');
    quote.textContent = '来源 '+row.source+' · “'+row.quote+'”';
    card.links.append(quote);
  }
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = '查看 '+sources.length+' 条网页来源';
  details.append(summary);
  sources.forEach(({title,url,excerpt},i) => {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = (i+1)+'. '+title+' · '+new URL(url).hostname;
    const p = document.createElement('p');
    p.textContent = excerpt;
    details.append(link,p);
  });
  card.links.append(details);
}

async function readFrame(origin) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !/^https:\/\/(?:[\w-]+\.)*chinaacc\.com\//i.test(tab.url)) {
    throw Error('请在正保网校的试题页打开此功能。');
  }
  if (origin && new URL(tab.url).origin !== origin) throw Error('网站已切换，已停止连续做题。');
  if (job?.paperId && new URL(tab.url).searchParams.get('examPaperID')!==job.paperId)
    throw Error('考试页的试卷编号已变化，已停止。');
  if (tab.status === 'loading') return null;
  const [frame] = await chrome.scripting.executeScript({target:{tabId},files:['exam-page.js','paper.js']}).catch(() => []);
  if (!frame?.result || !frame.documentId) return null;
  if (origin && frame.result.origin !== origin) throw Error('网站已切换，已停止连续做题。');
  return {...frame.result,documentId:frame.documentId};
}

async function scanPage(origin,previous,fromBottom=false) {
  const snapshot = await readFrame(origin);
  if (!snapshot?.scrollablePaper || snapshot.blocked ||
      (previous?.documentId===snapshot.documentId && previous.scrollablePaper && !previous.blocked)) return snapshot;
  // Drive the scroll from the extension window so pause/stop still work
  // while waiting for the page to render the next section.
  const preparing = !controller;
  if (preparing) {
    controller = new AbortController();
    busy(true);
  }
  const {signal} = controller;
  try {
    status(fromBottom ? '正在检查下方是否还有新题目…' : '正在从上往下读取整张试卷，等待下方题目加载…');
    let last, stable = 0;
    for (let step=0;step<120;step++) {
      await checkpoint(signal);
      const [frame] = await chrome.scripting.executeScript({
        target:{tabId,documentIds:[snapshot.documentId]},
        func:(token,mode)=>globalThis.lessonPaper?.scroll(token,mode),
        args:[snapshot.token,fromBottom?'bottom':step?'next':'top']
      }).catch(()=>[]);
      await checkpoint(signal);
      const state = frame?.result;
      if (!state) return null;
      stable = state.bottom && last?.bottom && state.height===last.height && state.count===last.count ? stable+1 : 0;
      if (stable >= (state.incomplete ? 14 : 4)) {
        const fresh = await readFrame(snapshot.origin);
        await checkpoint(signal);
        return fresh?.documentId===snapshot.documentId ? fresh : null;
      }
      last = state;
      await wait(200,signal);
    }
    throw Error('试卷一直未能滚到底部，已停止，请核对页面。');
  } finally {
    if (preparing) {
      controller = null;
      busy(true);
    }
  }
}

function prepareRedo(snapshot,skip=0) {
  if (!snapshot.editable || snapshot.confirming) throw Error('试题已锁定或正在确认提交，不能改动答案。');
  snapshot.redo = true;
  snapshot.questions = JSON.parse(snapshot.fingerprint).map((q,i)=>({id:i+1,...q})).slice(skip);
}
function display(snapshot,page) {
  paper = snapshot;
  const counts = globalThis.examAttempts.parse(snapshot.counts);
  $('attempts').hidden = !snapshot.total;
  $('attempts').textContent = (job ? '本轮第 '+job.round+' 次考试 · ' : '') +
    globalThis.examAttempts.label(counts.remaining!=null || counts.conflict || counts.unlimited ? counts : job?.attempts || counts);
  cards.clear();
  $('target').textContent = (stage?.course || new URL(paper.origin).hostname)+' · 第 '+page+' 页 · 识别 '+paper.total+
    (paper.redo?' 题，正在重新核对全部答案':' 题，读取时待答 '+paper.questions.length+' 题');
  paper.questions.forEach(q => render(q,page));
  destination();
}

async function read() {
  paper = null;
  stage = null;
  $('autoSubmit').checked = false;
  busy(true);
  cards.clear();
  $('list').replaceChildren();
  $('target').textContent = '正在读取…';
  status('');
  try {
    let snapshot = await scanPage();
    if (snapshot && !snapshot.total && !snapshot.blocked) {
      const [frame] = await chrome.scripting.executeScript({target:{tabId,documentIds:[snapshot.documentId]},files:['stage.js']});
      if (frame?.result?.stage==='loading') {
        status('正在等待网校加载试卷…');
        for (let i=0;i<16 && !snapshot?.total && !snapshot?.blocked;i++) {
          await new Promise(resolve=>setTimeout(resolve,400));
          snapshot = await scanPage();
          if (snapshot && snapshot.documentId!==frame.documentId) throw Error('考试页已更换，请重新读取。');
        }
      }
    }
    if (!snapshot) throw Error('页面尚未就绪，请稍后重新读取。');
    if (snapshot.scrollablePaper) {
      const [frame] = await chrome.scripting.executeScript({target:{tabId,documentIds:[snapshot.documentId]},files:['stage.js']});
      stage = frame?.result;
    }
    $('continueOption').hidden = !lastPlan?.exam || !lastPlan.names?.some(key=>JSON.parse(key)[0]===stage?.course);
    display(snapshot,1);
    if (paper.blocked) status('请先处理试题页上的弹窗，再重新读取本页。',true);
    else if (!paper.total) status('没有识别到选择题。请确认题目已加载，图片题、自定义控件和嵌入页面可能无法识别。');
    else if (paper.confirming) status('已到确认提交阶段。要修改答案，请先在试卷中取消提交，再重新读取。');
    else if (!paper.questions.length) status(paper.editable ? '已全部作答。可重新做一遍，或保留选择直接核对交卷。' : '试题已锁定，无法修改。');
    else status('已读取题目。'+(submissionAvailable() ? '可选择做完自动交卷，或只填写答案。' : '选择做题方式后即可开始。'));
  } catch (e) {
    $('target').textContent = /[\u4e00-\u9fff]/.test(e.message) ? e.message : '无法读取试题页，请在原标签页重新打开插件。';
  } finally {
    destination();
    busy(false);
  }
}
$('read').onclick = read;

async function apply(answers,signal) {
  if (paper.scrollablePaper) {
    const results = [];
    for (const {id,answer} of answers) {
      await checkpoint(signal);
      const [frame] = await chrome.scripting.executeScript({
        target:{tabId,documentIds:[paper.documentId]},
        func:(token,id,answer,redo)=>globalThis.lessonPaper?.revealAnswer(token,id,answer,redo),
        args:[paper.token,id,answer,!!paper.redo]
      }).catch(()=>[]);
      if (!frame?.result) {
        results.push(false);
        continue;
      }
      await wait(150,signal);
      await checkpoint(signal);
      results.push(...await applyVisible([{id,answer}]));
    }
    return results;
  }
  return applyVisible(answers);
}

async function applyVisible(answers) {
  const [frame] = await chrome.scripting.executeScript({
    target:{tabId,documentIds:[paper.documentId]},
    func:(token,rows,redo) => globalThis.lessonPaper?.apply(token,rows,redo),
    args:[paper.token,answers.map(({id,answer}) => ({id,answer})),!!paper.redo]
  }).catch(() => []);
  if (!frame?.result) throw Error('无法确认原页面，请检查弹窗或试题页是否发生变化。');
  return frame.result;
}

function pause(message) {
  if (paused) return;
  status(message,false,true);
  paused = new Promise(resolve => { resume = resolve; });
  $('pause').textContent = '继续';
}

function unpause() {
  resume?.();
  paused = resume = null;
  $('pause').textContent = '暂停';
}

async function checkpoint(signal) {
  while (paused) await paused;
  signal.throwIfAborted();
}

$('pause').onclick = () => {
  if (!paused) return pause('已暂停。已发出的请求可能计费，点“继续”后再勾选或翻页。');
  unpause();
  status('继续做题中…');
};
if (exam) chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.tab || message.type!=='quizControl' ||
      message.token!==ticket || !controller || controller.signal.aborted) return;
  if ((message.action==='pause' && !paused) || (message.action==='resume' && paused)) $('pause').click();
  reply({ok:true});
});
$('stop').onclick = () => {
  controller?.abort();
  exam?.stop();
  unpause();
};

async function advance(click) {
  const [frame] = await chrome.scripting.executeScript({
    target:{tabId,documentIds:[paper.documentId]},
    func:(token,click) => globalThis.lessonPaper?.advance(token,click),
    args:[paper.token,click]
  }).catch(() => []);
  return frame?.result || 'changed';
}

function wait(ms,signal) {
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort',finish);
      resolve();
    }
    const timer = setTimeout(finish,ms);
    signal.addEventListener('abort',finish,{once:true});
  });
}
async function nextPage(signal,seen) {
  const messages = {
    ambiguous:'找到多个翻页按钮，请手动核对。',
    unsafe:'翻页按钮可能提交表单或打开其他页面，已停止。',
    changed:'试题已变化，请重新读取本页。',
    unknown:'本页还有未识别的输入项，请手动核对。',
    blocked:'试题页出现弹窗，请先处理再重新读取。'
  };
  let click = false;
  for (;;) {
    await checkpoint(signal);
    const state = await advance(click);
    await checkpoint(signal);
    if (state === 'end') return null;
    if (state === 'clicked') break;
    if (state === 'blank' || (state === 'ready' && paper.unconfirmed)) {
      pause(state === 'blank' ? '本页还有空题。请在试题页补答，再点“继续”翻页。' :
        '本页有未确认的选择，请检查试题页，再点“继续”翻页。');
      paper.unconfirmed = false;
      click = false;
      continue;
    }
    if (state !== 'ready') throw Error(messages[state] || messages.changed);
    status('本页已选完，2 秒后翻页。可点“暂停”检查。');
    await wait(2000,signal);
    click = true;
  }

  // Wait for the same new question set twice, allowing both AJAX and full navigations.
  status('等待新试题加载…');
  let last;
  for (let i=0; i<30; i++) {
    await wait(400,signal);
    await checkpoint(signal);
    const snapshot = await scanPage(paper.origin,last);
    await checkpoint(signal);
    if (snapshot?.blocked) throw Error(messages.blocked);
    if (!snapshot?.total || snapshot.fingerprint === paper.fingerprint) {
      last = null;
      continue;
    }
    if (last?.documentId === snapshot.documentId && last.fingerprint === snapshot.fingerprint &&
        JSON.stringify(last.questions) === JSON.stringify(snapshot.questions)) {
      if (seen.has(snapshot.fingerprint)) throw Error('回到了已处理的试题页，已停止重复翻页。');
      return snapshot;
    }
    last = snapshot;
  }
  throw Error('翻页后未识别到新题目，已停止。请核对试题页。');
}

async function answerPage(settings,signal,auto,page,progress) {
  const questions = paper.questions;
  const batchSize = settings.web ? 1 : 5;
  for (let i=0; i<questions.length; i+=batchSize) {
    await checkpoint(signal);
    const items = questions.slice(i,i+batchSize);
    const known = job ? items.map(q=>correction(book,job.scope,q)).filter(Boolean) : [];
    const batch = items.filter(q=>!known.some(r=>r.id===q.id));
    if (settings.web && batch.length) {
      const q = batch[0];
      const card = cards.get(q.id);
      status('第 '+page+' 页 · 联网搜题中，正在查找第 '+(i+1)+' / '+questions.length+' 道题的依据…');
      const sources = await search(q,signal);
      await checkpoint(signal);
      showSources(card,sources);
      if (!sources.length) {
        card.result.textContent = '没有找到可用的网页摘要，已跳过';
        progress.processed++;
        continue;
      }
      batch[0] = {...q,sources};
    }
    if (!settings.web && batch.length) status('第 '+page+' 页 · AI 解题中，已处理 '+i+' / '+questions.length+' 题…');
    const rows = [...known];
    if (batch.length) rows.push(...(settings.web ? [matchSearch(batch[0],batch[0].sources)] : await solve(settings,batch,signal)));
    await checkpoint(signal);
    const valid = rows.filter(r => r.answer);
    for (const row of rows) {
      const card = cards.get(row.id);
      card.result.textContent = row.answer ? '建议选 '+row.answer : '未获得有效答案，请自己核对';
      card.reason.textContent = row.reason;
      if (settings.web && batch.length) showSources(card,batch[0].sources,row);
      card.options.forEach((el,j) => el.classList.toggle('chosen',row.answer.includes(String.fromCharCode(65+j))));
    }
    progress.answered += valid.length;
    progress.corrected += known.length;
    if (auto && valid.length) {
      const results = await apply(valid,signal);
      results.forEach((ok,j) => {
        if (ok) progress.filled++;
        else paper.unconfirmed = true;
        const before = paper.initial[valid[j].id-1];
        cards.get(valid[j].id).result.textContent += !ok ? ' · 未确认，请检查原题' :
          before ? (before===valid[j].answer ? ' · 原选择一致' : ' · 已从 '+before+' 改选') : ' · 已勾选';
      });
    }
    progress.processed += rows.length;
  }
}

// Some papers reveal the second section only after the first is filled.
// Accept only a complete, verified extension of the same question list.
async function readLowerSection(signal,page) {
  await checkpoint(signal);
  const fresh = await scanPage(paper.origin,null,true);
  await checkpoint(signal);
  if (!fresh || fresh.documentId!==paper.documentId || fresh.blocked ||
      JSON.stringify(JSON.parse(fresh.fingerprint).slice(0,paper.total))!==paper.fingerprint)
    throw Error('试卷发生变化，已停止，请核对原题。');
  const previous = paper;
  paper = fresh;
  if (fresh.total===previous.total) {
    fresh.redo = previous.redo;
    return false;
  }
  if (fresh.expected!==fresh.total || fresh.questions.some(q=>q.id<=previous.total))
    throw Error('未自动交卷。下方题目或已选答案无法核对，请检查试卷。');
  if (previous.redo) prepareRedo(fresh,previous.total);
  if (exam) await exam.check(fresh,previous.total);
  $('target').textContent = '第 '+page+' 页 · 共识别 '+fresh.total+' 题，下方新增 '+(fresh.total-previous.total)+' 题';
  for (const q of fresh.questions) render(q,page);
  return true;
}

// Hand over this exact window and document to the same guarded submission
// flow used by the course queue. Only a button click can initiate the handoff.
async function startSubmission(redo,only=false) {
  if (controller || !submissionAvailable()) return;
  busy(true);
  try {
    const settings = only ? null : config();
    const origins = settings ? [(settings.web ? searchUrl : settings.url).origin+'/*'] : [];
    const continuePlan = !$('continueOption').hidden && $('continuePlan').checked;
    if (continuePlan) origins.push('https://*.chinaacc.com/*');
    if (origins.length && !await chrome.permissions.request({origins})) throw Error('未获得所需的网站访问权限。');
    if (settings) await save(settings);
    const result = await chrome.runtime.sendMessage({type:'quizStart',id:tabId,stage:stage.stage,course:stage.course,
      documentId:paper.documentId,redo,continuePlan,exam:only ? (paper.confirming?'confirm':'submit') : settings.web?'web':'ai'});
    if (!result?.ticket) throw Error(result?.reason || '未能连接试卷，请检查是否已有课程队列在运行。');
    location.replace(chrome.runtime.getURL('quiz.html?tab='+tabId+'&queue='+result.ticket));
  } catch (e) {
    status(e.message,true);
    busy(false);
  }
}
async function run(redo=false) {
  if (controller || (!exam && (redo ? $('redo') : $('run')).disabled)) return;
  if (autoSubmit()) return startSubmission(redo);
  if (job?.mode==='confirm' || job?.mode==='submit') {
    controller = new AbortController();
    const {signal} = controller;
    busy(true);
    try {
      if (paper.questions.length) throw Error('仍有空题，已停止确认。请先补答。');
      await exam.check(paper);
      await exam.handIn(paper,{signal,checkpoint,wait,status,pause,confirmOnly:job.mode==='confirm'});
      window.close();
    } catch (e) {
      exam.stop();
      status(signal.aborted?'已停止。':e.message,true);
    } finally {
      controller = null;
      unpause();
      busy(false);
    }
    return;
  }
  let settings;
  try { settings = config(); }
  catch (e) {
    $('settings').open = true;
    if (exam) exam.stop();
    return status(e.message,true);
  }
  const auto = $('auto').checked;
  const follow = continuous();
  controller = new AbortController();
  const {signal} = controller;
  busy(true);
  const progress = {answered:0,corrected:0,filled:0,processed:0};
  const seen = new Set();
  const summary = () => (seen.size > 1 ? '共处理 '+seen.size+' 页。' : '')+
     (progress.corrected ? '错题本已匹配 '+progress.corrected+' 题，' : '')+
     (settings.web ? '搜题已匹配 ' : 'AI 已解答 ')+(progress.answered-progress.corrected)+' 题'+(auto ? '，确认勾选 '+progress.filled+' 题' : '')+'。';
  try {
    const origins = [(settings.web ? searchUrl : settings.url).origin+'/*'];
    const granted = await (exam ? chrome.permissions.contains({origins}) : chrome.permissions.request({origins})).catch(() => false);
    if (!granted) throw Error('未获得所选服务的访问权限，未发送题目。');
    if (!exam) await save(settings);
    if (redo) {
      const fresh = await scanPage(paper.origin);
      await checkpoint(signal);
      if (!fresh || fresh.documentId!==paper.documentId || fresh.blocked || fresh.fingerprint!==paper.fingerprint)
        throw Error('试卷已变化，请重新读取本页。');
      prepareRedo(fresh);
      cards.clear();
      $('list').replaceChildren();
      display(fresh,1);
    }
    for (;;) {
      await checkpoint(signal);
      if (exam) await exam.check(paper);
      seen.add(paper.fingerprint);
      await answerPage(settings,signal,auto,seen.size,progress);
      if (auto && paper.expected===-1 && !paper.unconfirmed && await readLowerSection(signal,seen.size)) {
        await answerPage(settings,signal,auto,seen.size,progress);
      }
      await checkpoint(signal);
      if (paper.redo && (progress.processed!==progress.answered || (auto && progress.filled!==progress.answered)))
        throw Error('重新做题时有答案未能确认，已停止。请检查未确认的题目，没有交卷。');
      if (!follow) break;
      const next = await nextPage(signal,seen);
      if (!next) break;
      if (redo || job?.redo) prepareRedo(next);
      display(next,seen.size+1);
    }
    if (exam) {
      await exam.handIn(paper,{signal,checkpoint,wait,status,pause});
      status(summary()+(job.singleExam && !job.continuing?'已交卷，请查看本次考试成绩。':'已交卷，正在核对是否通过。'));
      window.close();
      return;
    }
    status(summary()+(submissionAvailable() && auto ? '可直接核对并提交答案，或重新做一遍。' :
      '请回试题页核对。可点击“重新做一遍”。'));
  } catch (e) {
    unpause();
    exam?.stop();
    status(summary()+(signal.aborted ? '已停止。' : e.message),!signal.aborted);
  } finally {
    controller = null;
    unpause();
    if (progress.processed || progress.answered || seen.size > 1 || !paper.questions.length) paper.used = true;
    busy(false);
  }
}

$('run').onclick = ()=>run();
$('redo').onclick = ()=>run(true);
$('handIn').onclick = ()=>startSubmission(false,true);
busy(true);
async function init() {
  const {quizSettings,quizMode,lastCoursePlan} = await chrome.storage.local.get(['quizSettings','quizMode','lastCoursePlan']);
  lastPlan = lastCoursePlan;
  let restoreFailed = false;
  savedKey = await loadKey(quizSettings).catch(()=>{restoreFailed=true;return null;});
  let cancelled = false;
  job = exam && await exam.init(()=>{cancelled=true;controller?.abort();unpause();});
  await showBook();
  const model = job ? job.model : quizSettings;
  if (model && Object.hasOwn(providers,model.provider)) $('provider').value = model.provider;
  preset();
  if (model) {
    if ($('provider').value === 'custom') $('url').value = model.url;
    $('model').value = model.model;
    $('goModels').value = model.model;
    clearInput();
    if (savedKey?.url === $('url').value) $('settings').open = false;
    else if (restoreFailed || quizSettings?.remember)
      connection('未能读取本机密钥，请重新输入并保存。',true);
  }
  if ((job?.mode || quizMode) === 'web') $('web').checked = true;
  if (!job) return read();
  $('policy').textContent = job.continuing ? '《'+job.course+'》交卷通过后，将回到学习中心继续上次勾选的课程。' :
    job.singleExam ? '仅本课 · 《'+job.course+'》做完将自动交卷，保留成绩页。' :
    '课程队列 · 《'+job.course+'》做完将自动交卷。停止会结束整个队列。';
  $('read').hidden = true;
  if (job.mode==='confirm' || job.mode==='submit') {
    for (const id of ['settings','destination','run','auto','continuous','ai','web']) {
      const el = $(id);
      (el.closest('label') || el).hidden = true;
    }
  }
  $('target').textContent = '正在等待《'+job.course+'》试题…';
  destination();
  let last;
  const deadline = Date.now()+(job.paperId ? 90000 : 15000);
  while (Date.now()<deadline) {
    if (cancelled) throw Error('课程队列已停止。');
    const snapshot = await scanPage(undefined,last);
    if (cancelled) throw Error('课程队列已停止。');
    if (job.paperId) status(!snapshot ? '已找到对应的考试页，等待加载完成。' :
      snapshot.blocked ? '考试页有弹窗，请先查看网校提示。' :
      snapshot.total ? '已识别 '+snapshot.total+' 题，正在核对课程和选项。' : '已打开考试页，尚未识别出完整题目。');
    if (snapshot?.total && !snapshot.blocked && snapshot.fingerprint===last?.fingerprint &&
        JSON.stringify(snapshot.initial)===JSON.stringify(last.initial) &&
        snapshot.documentId===last.documentId) {
      if (job.documentId && snapshot.documentId!==job.documentId) throw Error('考试页面已更换，已停止操作。');
      if (job.redo || (job.redoFilled && snapshot.initial.every(Boolean) && !snapshot.confirming)) prepareRedo(snapshot);
      display(snapshot,1);
      return run();
    }
    last = snapshot;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw Error('未识别到试卷，请核对考试入口或网校弹窗。');
}
init().catch(e=>{
  exam?.stop();
  status(e.message,true);
});
