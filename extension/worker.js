const session = chrome.storage.session;
const key = id => 'lesson-' + id;
const read = async id => (await session.get(key(id)))[key(id)];

function school(url) {
  if (!url) return null;
  const {protocol, hostname, origin} = new URL(url);
  return protocol === 'https:' && /(^|\.)chinaacc\.com$/i.test(hostname) ? origin : null;
}

async function stop(id,pauseVideo=false) {
  await session.remove(key(id));
  await Promise.all([
    sendTab(id,{type:'stop',pauseVideo}),
    chrome.action.setBadgeText({tabId:id,text:''}).catch(()=>{})
  ]);
}

async function start(id, origin) {
  try {
    await chrome.scripting.executeScript({
      target: {tabId: id}, files: ['play.js', 'assistant.js', 'start.js']
    });
    if (await read(id) !== origin) return stop(id);
    await chrome.action.setBadgeBackgroundColor({tabId: id, color: '#087466'});
    await chrome.action.setBadgeText({tabId: id, text: '开'});
  } catch (error) {
    await stop(id);
    throw error;
  }
}

// One course list per browser session. The stack tracks the centre, catalogue and
// player tabs. An in-place navigation pushes the same tab ID again.
const flow = async () => (await session.get('courseFlow')).courseFlow;
const last = q => q.ids.at(-1);
const save = courseFlow => session.set({courseFlow});
async function sendTab(id, data) {
  return chrome.tabs.sendMessage(id,data).catch(() => null);
}
async function inspectLesson(tab,documentId) {
  if (!tab || tab.pendingUrl || tab.discarded || !school(tab.url) ||
      /^\/(?:exam(?:\/|$)|learningCenter\/?$)/i.test(new URL(tab.url).pathname)) return;
  const target = {tabId:tab.id};
  if (documentId) target.documentIds = [documentId];
  const [frame] = await chrome.scripting.executeScript({target,files:['stage.js']}).catch(()=>[]);
  if (!frame?.documentId || !frame.result || (documentId && frame.documentId!==documentId)) return;
  return {...frame.result,documentId:frame.documentId};
}
async function closeLesson(ref,keep) {
  if (!ref?.documentId || keep.has(ref.id)) return false;
  const tab = await chrome.tabs.get(ref.id).catch(()=>null);
  if (!tab || tab.pinned || tab.url!==ref.url) return false;
  const page = await inspectLesson(tab,ref.documentId);
  if (!page?.canClosePlayer || page.course!==ref.course) return false;
  const current = await chrome.tabs.get(ref.id).catch(()=>null);
  if (!current || current.pinned || current.pendingUrl || current.url!==ref.url) return false;
  return chrome.tabs.remove(ref.id).then(()=>true,()=>false);
}
// Only a user action can close lessons outside this queue. A reference saved
// by the queue is restricted to its original tab, document, URL and course.
async function closeOtherLessons(tab,documentId,q) {
  const here = await inspectLesson(tab,documentId);
  if (!documentId || !['player','completion','directory'].includes(here?.stage))
    return {error:true,reason:'当前页面已变化，请回到要保留的听课页重试。'};
  const keep = new Set([tab.id,...(q?.ids || []),q?.resumePlan?.tabId,q?.resultTab?.id,q?.panelId]);
  let closed = 0;
  for (const other of await chrome.tabs.query({})) {
    if (keep.has(other.id) || other.pinned || other.incognito!==tab.incognito) continue;
    const page = await inspectLesson(other);
    if (page?.canClosePlayer && await closeLesson({id:other.id,url:other.url,
        documentId:page.documentId,course:page.course},keep)) closed++;
  }
  if (closed && here.conflict) {
    const latest = await chrome.tabs.get(tab.id).catch(()=>null);
    if (latest?.url===tab.url && (await inspectLesson(latest,documentId))?.conflict) {
      await chrome.tabs.reload(tab.id);
      return {ok:true,closed,reloaded:true};
    }
  }
  return {ok:true,closed};
}
async function clearFlow(q,pauseVideo=false,completed=false) {
  await session.remove('courseFlow');
  if (!q) return;
  disarmScore(q);
  if (q.data.view==='exam') {
    const state = completed ? {title:'本次考试已交卷',message:(q.score!=null?'网校提示得分 '+q.score+' 分。':'')+'本次自动操作已结束，请核对网校公布的成绩。'} :
      {title:'队列已停止',message:'自动操作已停止。需要查看试卷时可单独打开做题窗口。',canOpen:true};
    await sendTab(last(q),{type:'examOverlayState',state});
  }
  cancelExamWatch(q);
  await Promise.all([...new Set(q.ids)].flatMap(id=>[
    sendTab(id,{type:'queueDestroy',pauseVideo}),
    chrome.action.setBadgeText({tabId:id,text:''}).catch(()=>{})
  ]));
}
async function showFlow(q,documentId) {
  const id = last(q);
  const target = {tabId:id};
  if (documentId) target.documentIds = [documentId];
  await chrome.scripting.executeScript({target,files:['attempts.js','play.js','queue.js']});
  const response = await sendTab(id,{type:'queueShow',token:q.token,data:q.data,examMode:q.exam?.mode,retry:q.exam?.retry});
  if (q.singleExam && !response?.ok) throw Error('无法连接课程完成页');
  await chrome.action.setBadgeBackgroundColor({tabId:id,color:'#087466'});
  await chrome.action.setBadgeText({tabId:id,text:'课'});
}

// Remember creation separately from completion. The destination can start
// blank, redirect, or take much longer than the interval for opening a tab.
function pendingExam(q) {
  return q?.data.view==='exam' && q.exam && !q.panelId && q.handoff?.expires>Date.now();
}
function candidate(q,id) {
  return pendingExam(q) && (last(q)===id || q.handoff.tabs.includes(id));
}
function formalExam(url) {
  return school(url)==='https://jxjy.chinaacc.com' && /^\/exam\/getExamNew\/?$/i.test(new URL(url).pathname);
}
function paperNumber(url) {
  if (!formalExam(url)) return null;
  const ids = new URL(url).searchParams.getAll('examPaperID');
  return ids.length===1 && /^\d{1,24}$/.test(ids[0]) ? ids[0] : null;
}
function linkedPaper(q,tab) {
  return !!q?.handoff?.paperId && paperNumber(tab.url)===q.handoff.paperId &&
    (tab.windowId===q.handoff.windowId || tab.openerTabId===last(q));
}
function canShowExam(q,tab) {
  if (q?.data.view!=='exam' || !q.exam) return false;
  if (q.panelId) return true;
  if (!q.handoff || q.reserved || !formalExam(tab.url)) return false;
  return q.handoff.paperId ? linkedPaper(q,tab) : q.handoff.tabs.includes(tab.id) || last(q)===tab.id;
}
async function findOpenPaper(q) {
  if (!pendingExam(q) || !q.handoff.paperId) return false;
  const tabs = await chrome.tabs.query({windowId:q.handoff.windowId,active:true}).catch(()=>[]);
  const matches = tabs.filter(tab=>linkedPaper(q,tab));
  if (matches.length!==1) return false;
  await openExam(q,matches[0].id);
  return true;
}
function cancelExamWatch(q) {
  if (!q.handoff) return;
  for (const id of [last(q),...q.handoff.tabs]) {
    sendTab(id,{type:'cancelExamWatch',token:q.token});
  }
}
async function watchExam(q,id) {
  const [frame] = await chrome.scripting.executeScript({
    target:{tabId:id},files:['exam-page.js'],injectImmediately:true
  }).catch(()=>[]);
  if (!frame?.documentId) return;
  await chrome.scripting.executeScript({
    target:{tabId:id,documentIds:[frame.documentId]},injectImmediately:true,
    func:(...args)=>globalThis.watchExamPage(...args),
    args:[q.data.course,q.token,q.handoff.expires]
  }).catch(()=>{});
}
async function createQuizWindow(url) {
  let panel;
  const win = await chrome.windows.create({type:'popup',width:480,height:740,focused:true,url}).catch(()=>null);
  if (win) {
    panel = win.tabs?.[0] || (await chrome.tabs.query({windowId:win.id}))[0];
  } else {
    // Some browser configurations disallow a separate extension window.
    panel = await chrome.tabs.create({active:true,url});
  }
  if (!panel?.id) throw Error('无法创建做题窗口');
  return panel;
}
async function focusQuiz(id) {
  const panel = await chrome.tabs.get(id);
  await chrome.tabs.update(id,{active:true});
  await chrome.windows.update(panel.windowId,{focused:true});
}
async function openExam(q,id,existingPanel) {
  if (q.panelId || q.reserved || !q.handoff) return;
  const panel = existingPanel || await createQuizWindow(chrome.runtime.getURL('quiz.html?tab='+id+'&queue='+q.token));
  cancelExamWatch(q);
  const source = last(q);
  if (q.handoff.closed && q.ids[0]===source) q.ids[0]=id;
  q.ids[q.ids.length-1]=id;
  if (source!==id && source!==q.ids[0] && !q.handoff.closed) {
    await sendTab(source,{type:'queueDestroy'});
    await chrome.action.setBadgeText({tabId:source,text:''}).catch(()=>{});
  }
  q.panelId = panel.id;
  q.paperId = q.handoff.paperId;
  q.summary = q.data.course+' · 已打开做题窗口，正在核对试题。';
  q.overlay = {title:['confirm','submit'].includes(q.exam.mode)?'核对交卷':q.exam.mode==='web'?'联网搜题':'AI 做题',
    message:'已连接课程队列，正在核对试卷。',running:true,canOpen:true};
  delete q.handoff;
  q.until = 0;
  await save(q);
  await sendTab(id,{type:'examOverlayState',state:q.overlay});
  if (source!==id && source===q.ids[0]) await sendTab(source,{type:'queueExamOpened',token:q.token});
}

// Only the top-level paper page can control its own queue. Never send the
// queue token, settings, question text or credentials to the overlay.
async function examOverlay(msg,sender) {
  const tab = sender.tab;
  if (!tab || sender.frameId!==0 || !formalExam(sender.url)) return {error:true};
  const id = tab.id;
  const q = await flow();
  const own = q?.data.view==='exam' && q.exam && (q.panelId ?
    last(q)===id && (!q.paperId || paperNumber(sender.url)===q.paperId) :
    canShowExam(q,{...tab,url:sender.url}));
  if (!own) {
    const standalone = !q?.exam;
    if (standalone && msg.action==='show') {
      await createQuizWindow(chrome.runtime.getURL('quiz.html?tab='+id));
      return {ok:true};
    }
    return {state:{title:standalone?'单独做题':'此页未关联课程队列',canOpen:standalone,
      message:standalone?'可在做题窗口重新做一遍，或选择自动核对并交卷。':'请核对队列中的课程和试卷。此页不会自动交卷。'}};
  }
  if (msg.action==='stop') {
    await clearFlow(q,true);
    return {ok:true};
  }
  if (msg.action==='show') {
    if (q.panelId) await focusQuiz(q.panelId);
    else await openExam(q,id);
  } else if (msg.action==='attach' && pendingExam(q) && linkedPaper(q,tab)) {
    await openExam(q,id);
  } else if (['pause','resume'].includes(msg.action) && q.overlay?.canPause && !q.reserved) {
    const reply = await chrome.runtime.sendMessage({type:'quizControl',token:q.token,action:msg.action}).catch(()=>null);
    return {ok:!!reply?.ok};
  }
  return {state:q.overlay || {title:'课程队列',message:'正在等待对应试卷。若未打开窗口，请点下方按钮。',running:true,canOpen:true}};
}

// A native alert blocks the page before the result can be read. Arm only for
// the reserved submission in this document. The page never gets the queue token.
async function armScore(q,tab,documentId) {
  const target = {tabId:tab.id,documentIds:[documentId]};
  const name = 'lesson-score-'+crypto.randomUUID();
  await chrome.scripting.executeScript({target,func:name=>{
    const stop = () => {
      window.removeEventListener(name,receive);
      window.removeEventListener(name+'-stop',stop);
      clearTimeout(timer);
    };
    const receive = event=>{
      if (typeof event.detail!=='string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(event.detail)) return;
      stop();
      chrome.runtime.sendMessage({type:'scoreNotice',name,score:event.detail}).catch(()=>{});
    };
    const timer = setTimeout(stop,95000);
    window.addEventListener(name,receive);
    window.addEventListener(name+'-stop',stop);
  },args:[name]});
  await chrome.scripting.executeScript({target,world:'MAIN',func:name=>{
    const original = window.alert;
    const url = location.href;
    function restore() {
      if (window.alert===notice) window.alert=original;
      window.removeEventListener(name+'-stop',restore);
      window.removeEventListener('pagehide',restore);
      clearTimeout(timer);
    }
    function notice(message) {
      const match = typeof message==='string' && message.replace(/\s/g,'').match(
        /^答案提交成功[，,！!。]您的得分(?:是|为|[：:])(\d{1,3}(?:\.\d{1,2})?)分[。！!]?$/);
      if (!match || Number(match[1])>100 || location.href!==url) return original.apply(window,arguments);
      restore();
      window.dispatchEvent(new CustomEvent(name,{detail:match[1]}));
    }
    const timer = setTimeout(restore,95000);
    window.addEventListener(name+'-stop',restore);
    window.addEventListener('pagehide',restore);
    window.alert=notice;
  },args:[name]});
  q.scoreWatch = {name,documentId,url:tab.url,expires:Date.now()+95000};
}
function disarmScore(q) {
  if (!q.scoreWatch) return;
  const {name,documentId}=q.scoreWatch;
  delete q.scoreWatch;
  chrome.scripting.executeScript({target:{tabId:last(q),documentIds:[documentId]},
    func:name=>window.dispatchEvent(new Event(name+'-stop')),args:[name]}).catch(()=>{});
}
// A score notification only triggers a fresh check at the centre. It cannot
// mark a course passed, choose a course, or authorize another submission.
async function checkAfterSubmit(q,score) {
  const id = last(q), panelId = q.panelId, token = q.token;
  const watch = q.scoreWatch;
  const tab = await chrome.tabs.get(id).catch(()=>null);
  if (typeof score==='string') q.score = score;
  const same = tab && tab.url===watch.url && !tab.pendingUrl;
  const result = await finishExam(q,{id,outcome:'unknown',syncOnly:score==null,
    resultUrl:same ? watch.url : null,resultDocument:same ? watch.documentId : null},same ? tab : null);
  const panel = await chrome.tabs.get(panelId).catch(()=>null);
  if (result?.ok && panel?.url===chrome.runtime.getURL('quiz.html?tab='+id+'&queue='+token) && !panel.pendingUrl)
    await chrome.tabs.remove(panelId).catch(()=>{});
  return result;
}
// Only the dedicated extension window for this course can reserve a submission
// or return to the centre. Never hand the model key to a school content script.
async function examAction(q,msg,sender) {
  if (!q?.exam || q.data.view !== 'exam' || q.token !== msg.token ||
      sender.tab?.id !== q.panelId || sender.frameId !== 0 ||
      !sender.url?.startsWith(chrome.runtime.getURL('quiz.html?')) || last(q) !== msg.id) return {error:true};
  if (msg.action === 'stop') {
    await clearFlow(q,true);
    return {ok:true};
  }
  const tab = await chrome.tabs.get(msg.id);
  if (!school(tab.url)) return {error:true};
  if (q.paperId && msg.action!=='finished' && paperNumber(tab.url)!==q.paperId) return {error:true};
  if (msg.action === 'init' && !q.examStarted) {
    q.examStarted = true;
    await save(q);
    return {ok:true,course:q.data.course,mode:q.exam.mode,model:q.exam.model,paperId:q.paperId,singleExam:!!q.singleExam,
      documentId:q.directPaper,redo:!!q.exam.redo,redoFilled:!q.singleExam || !!q.data.fromCompletion,
      continuing:!!q.resumePlan,scope:JSON.stringify([q.resumePlan?.year ?? q.data.year,q.resumePlan?.key ?? q.data.courseKey]),
      attempts:q.data.attempts,round:q.data.round};
  }
  if (!q.examStarted) return {error:true};
  if (msg.action==='progress' && !q.reserved && typeof msg.message==='string') {
    const state = {...q.overlay,message:msg.message.slice(0,160),canPause:!!msg.canPause,paused:!!msg.paused};
    if (JSON.stringify(state)!==JSON.stringify(q.overlay)) {
      q.overlay=state;
      await save(q);
      await sendTab(msg.id,{type:'examOverlayState',state});
    }
    return {ok:true};
  }
  if (msg.action === 'reserve' && !q.reserved) {
    q.reserved = true;
    if (formalExam(tab.url) && msg.documentId) {
      await armScore(q,tab,msg.documentId).catch(()=>{});
      await chrome.tabs.update(tab.id,{active:true}).catch(()=>{});
      await chrome.windows.update(tab.windowId,{focused:true}).catch(()=>{});
    }
    q.summary = q.data.course+' · 正在核对交卷结果，不会重复提交。';
    q.overlay = {...q.overlay,message:q.summary,canPause:false};
    await save(q);
    await sendTab(msg.id,{type:'examOverlayState',state:q.overlay});
    return {ok:true};
  }
  if (msg.action !== 'finished' || !q.reserved || q.ids.length !== 2) return {error:true};
  if ((msg.resultUrl && msg.resultUrl!==tab.url) ||
      (q.paperId && paperNumber(tab.url) && paperNumber(tab.url)!==q.paperId)) return {error:true};
  return finishExam(q,msg,tab);
}
async function finishExam(q,msg,tab) {
  disarmScore(q);
  if (q.singleExam && q.resumePlan && msg.outcome!=='failed') {
    const plan = q.resumePlan;
    const parent = await chrome.tabs.get(plan.tabId).catch(()=>null);
    if (parent && !parent.pendingUrl && parent.url===plan.url && await isPlanCentre(parent,plan)) {
      const source = q.ids[0];
      if (source!==msg.id && source!==parent.id) {
        await sendTab(source,{type:'queueDestroy'});
        await chrome.action.setBadgeText({tabId:source,text:''}).catch(()=>{});
      }
      q.ids[0] = parent.id;
      q.centreUrl = parent.url;
      q.data = {course:q.data.course,courseKey:plan.key,year:plan.year,resumeNames:plan.names,done:[]};
      q.exam = {mode:plan.mode,model:q.exam.model,attempted:[plan.key],retry:false};
      delete q.singleExam;
      delete q.directPaper;
      delete q.resumePlan;
    }
  }
  if (q.singleExam) {
    await clearFlow(q,false,true);
    return {ok:true};
  }
  let centre = q.ids[0];
  let parent = await chrome.tabs.get(centre).catch(()=>null);
  if (!parent || parent.pendingUrl || (centre!==msg.id && parent.url!==(q.returnUrl || q.centreUrl)) ||
      (centre===msg.id && (!school(parent.url) || !tab || tab.url!==parent.url))) {
    // The school may close the tab that previously hosted the centre. Never
    // overwrite a tab that the user has since navigated elsewhere.
    if (!school(q.centreUrl) || !/^\/learningCenter\/?$/i.test(new URL(q.centreUrl).pathname)) return {error:true};
    const matches = (await chrome.tabs.query({})).filter(t=>t.url===q.centreUrl && !t.pendingUrl);
    if (matches.length>1) return {error:true};
    parent = matches[0] || await chrome.tabs.create({active:true,url:'about:blank'});
    q.ids[0] = centre = parent.id;
    q.returnUrl = matches.length ? q.centreUrl : 'about:blank';
  }
  q.ids.pop();
  q.token = crypto.randomUUID();
  const outcome = ['passed','failed'].includes(msg.outcome) ? msg.outcome : 'unknown';
  const review = {outcome,attempts:msg.attempts,recorded:msg.recorded || 0,score:q.score,syncOnly:msg.syncOnly};
  delete q.score;
  if (centre!==msg.id && tab && !tab.pinned && msg.resultDocument && msg.resultUrl===tab.url) {
    q.resultTab = {id:msg.id,documentId:msg.resultDocument,url:tab.url,courseKey:q.data.courseKey};
  }
  q.data = {...q.data,view:'centre',verify:q.data.courseKey,review};
  q.summary = q.data.course+' · '+(review.score!=null?'网校提示得分 '+review.score+' 分。':'')+'正在刷新学习中心核对成绩。';
  delete q.panelId;
  delete q.overlay;
  delete q.paperId;
  delete q.examStarted;
  delete q.reserved;
  const navigateHome = centre===msg.id || (q.returnUrl && q.returnUrl!==q.centreUrl);
  delete q.returnUrl;
  await save(q);
  if (tab) await sendTab(msg.id,{type:'examOverlayState',state:{title:'核对成绩',message:q.summary}});
  if (parent.windowId!=null) await chrome.windows.update(parent.windowId,{focused:true}).catch(()=>{});
  if (navigateHome) await chrome.tabs.update(centre,{url:q.centreUrl,active:true});
  else {
    await chrome.tabs.update(centre,{active:true});
    await chrome.tabs.reload(centre,{bypassCache:true});
  }
  return {ok:true};
}
// A result tab may have been closed, pinned, or reused while the centre loaded.
async function closeResult(q) {
  const result = q.resultTab;
  delete q.resultTab;
  await save(q);
  if (q.ids.includes(result.id)) return;
  const tab = await chrome.tabs.get(result.id).catch(()=>null);
  if (!tab || tab.pinned || tab.pendingUrl || tab.url!==result.url || !school(tab.url)) return;
  const [frame] = await chrome.scripting.executeScript({
    target:{tabId:result.id,documentIds:[result.documentId]},
    func:url=>location.href===url,args:[result.url]
  }).catch(()=>[]);
  if (frame?.result) await chrome.tabs.remove(result.id).catch(()=>{});
}
async function route(q, msg, sender) {
  const id = sender.tab.id;
  if (!q) return {error:true,reason:'课程队列已结束，请从学习中心重新启动。'};
  if (sender.frameId !== 0 || !school(sender.url)) return {error:true,reason:'无法核对当前网校页面。'};
  if (msg.action==='examReady') {
    if (!candidate(q,id) || msg.token!==q.token) return {error:true};
    const tab = await chrome.tabs.get(id);
    if (!school(tab.url) || tab.url!==sender.url) return {error:true};
    if (q.handoff.paperId && !linkedPaper(q,tab)) return {error:true};
    await openExam(q,id);
    return {ok:true};
  }
  if (!q.ids.includes(id)) return {error:true,reason:'当前标签页未关联到正在运行的课程队列。'};
  if (msg.action === 'stop') {
    await clearFlow(q,true);
    return {ok:true};
  }
  if (last(q) !== id || msg.token !== q.token) return {error:true,reason:'队列已切换页面，请查看最新的课程页或试卷。'};
  if (msg.action==='examWatch' && pendingExam(q)) {
    if (!await findOpenPaper(q)) await watchExam(q,id);
    return {ok:true};
  }
  if (q.data.view === 'exam') return {error:true};
  if (msg.action==='closeOtherLessons' && q.data.view==='player')
    return closeOtherLessons(sender.tab,sender.documentId,q);
  if (msg.action==='passed') {
    if (q.data.view!=='centre' || !q.data.review || q.data.review.outcome==='failed' ||
        !msg.courseKey || msg.courseKey!==q.data.verify) return {error:true};
    if (q.resultTab?.courseKey===msg.courseKey) await closeResult(q);
    if (q.finishedPlayer?.course===q.data.course) {
      await closeLesson(q.finishedPlayer,new Set(q.ids));
      delete q.finishedPlayer;
      await save(q);
    }
    return {ok:true};
  }
  // The school can change lessons without opening a new tab or directory.
  // Keep the last confirmed transition for a page reload, without pushing a tab.
  if (msg.action==='lessonProgress') {
    const d = q.data;
    if (d.view!=='player' || !d.lesson || !msg.lesson) return {error:true};
    const index = d.sequence?.indexOf(d.lesson) ?? -1;
    if (msg.ended===true && msg.lesson===d.lesson) d.ended = true;
    else if (msg.ended===false && d.ended && ((index>=0 && d.sequence[index+1]===msg.lesson) ||
      (q.singleExam && d.fromVideo && msg.lesson==='第'+(Number(d.lesson?.match(/\d+/)?.[0])+1)+'讲'))) {
      d.lesson = msg.lesson;
      d.ended = false;
    } else return {error:true};
    await save(q);
    return {ok:true};
  }
  if (msg.action === 'summary') {
    q.summary = msg.summary;
    await save(q);
    return {ok:true};
  }
  if (!['push','back','retry'].includes(msg.action)) return {error:true};
  if (msg.action==='push' && q.data.view==='centre' && msg.data?.view==='directory') {
    q.centreUrl = sender.url;
    if (msg.data.names?.length) await chrome.storage.local.set({lastCoursePlan:{
      names:msg.data.names,year:msg.data.year,origin:school(sender.url),exam:q.exam?.mode,retry:!!q.exam?.retry
    }}).catch(()=>{});
  }
  if (msg.action==='push' && q.data.view==='directory' && msg.data?.view==='player') q.directoryUrl = sender.url;
  if (msg.data?.view === 'exam') {
    const key = msg.data.courseKey;
    const direct = msg.data.fromCompletion===true;
    if (!q.exam || msg.action !== 'push' ||
        (!q.singleExam && (!msg.data.names?.includes(key) || !msg.data.done?.includes(key))))
      return {error:true,reason:'未启用自动考试或当前课程不在已选队列中。'};
    const previous = q.exam.attempted.filter(k=>k===key).length;
    if (q.singleExam) {
      if (!direct || previous || !['completion','player'].includes(q.data.view) ||
          (q.data.view==='completion' && q.startDocument!==sender.documentId) ||
          q.data.courseKey!==key || q.data.course!==msg.data.course)
        return {error:true,reason:'当前课程或页面已变化，请重新打开插件核对。'};
      for (const parent of new Set(q.ids)) {
        if (parent===id) continue;
        await sendTab(parent,{type:'queueDestroy'});
        await chrome.action.setBadgeText({tabId:parent,text:''}).catch(()=>{});
      }
      q.ids = [id];
    } else if (direct) {
      if (previous) return {error:true,reason:'本轮已进入过该科考试，请先核对考试结果。'};
      if (!school(q.centreUrl)) return {error:true,reason:'学习中心地址已失效，请从学习中心重新启动队列。'};
      if (q.data.view!=='player' || q.ids.length!==3 ||
          q.data.courseKey!==key || q.data.course!==msg.data.course || !q.data.names.includes(key) ||
          q.data.done.includes(key)) return {error:true,reason:'当前播放的课程与队列记录不一致，已暂停进入考试。'};
    } else if (q.data.view!=='centre' || q.ids.length!==1) return {error:true};
    const left = msg.data.attempts?.remaining;
    if (left===0 || msg.data.attempts?.conflict) return {error:true,reason:'考试机会已用完或次数不一致，请核对。'};
    if (previous && (!q.exam.retry || q.data.verify!==key || !q.data.review ||
        q.data.review.outcome==='passed' || !msg.data.failed ||
        !Number.isInteger(left) || left<=0 || (q.data.attempts?.remaining!=null && left>=q.data.attempts.remaining))) return {error:true};
    if (direct && sender.documentId)
      q.finishedPlayer = {id,documentId:sender.documentId,url:sender.url,course:q.data.course};
    msg.data.round = previous+1;
    // Keep the source active when Edge assigns the new tab's opener.
    if (!sender.tab.active && !msg.manualClick && !msg.paperId) await chrome.tabs.update(id,{active:true});
    delete q.resultTab;
    q.exam.attempted.push(key);
    if (direct && !q.singleExam) {
      // The centre, directory and player can reuse one tab or occupy three.
      // Return straight to the original centre after the exam in either case.
      const [centre,directory] = q.ids;
      // The original tab can close, lose site access, or be reused while the
      // lesson plays. In that case return via the verified player tab instead.
      const parent = centre!==id && await chrome.tabs.get(centre).catch(()=>null);
      const useParent = parent && !parent.pendingUrl && school(parent.url) &&
        (parent.url===q.centreUrl || (centre===directory && parent.url===q.directoryUrl));
      q.returnUrl = useParent ? parent.url : sender.url;
      if (directory!==centre && directory!==id) {
        await sendTab(directory,{type:'queueDestroy'});
        await chrome.action.setBadgeText({tabId:directory,text:''}).catch(()=>{});
      }
      q.ids = [useParent ? centre : id];
      delete q.directoryUrl;
    } else if (!q.singleExam) q.centreUrl = sender.url;
    q.handoff = {tabs:[],formalOnly:[],expires:Date.now()+90000,noOpenerUntil:Date.now()+3000,windowId:sender.tab.windowId};
    if (typeof msg.paperId==='string' && /^\d{1,24}$/.test(msg.paperId)) q.handoff.paperId=msg.paperId;
  }
  const before = structuredClone(q);
  q.token = crypto.randomUUID();
  q.summary = msg.summary;
  q.data = msg.data;
  q.until = 0;
  if (msg.action === 'push') {
    q.ids.push(id);
    q.until = Date.now() + 12000;
    await save(q);
    if (q.data.view==='exam' && await findOpenPaper(q)) return {ok:true,token:q.token,found:true};
    return {ok:true,token:q.token};
  }
  if (msg.action === 'retry') {
    await save(q);
    return {ok:true,token:q.token};
  }
  if (q.ids.length < 2) return {error:true};
  q.ids.pop();
  try {
    await save(q);
    if (last(q) === id) return {ok:true,back:true,token:q.token};
    else {
      const ready = await sendTab(last(q),{type:'queueParent',view:q.data.view});
      if (!ready?.ok) throw Error('Parent no longer available');
      await chrome.tabs.reload(last(q));
      await sendTab(id,{type:'queueDestroy'});
      await chrome.action.setBadgeText({tabId:id,text:''});
      if (before.data.view==='player' && q.data.view==='directory')
        await closeLesson({id,documentId:sender.documentId,url:sender.url,course:before.data.course},new Set(q.ids));
    }
    return {ok:true};
  } catch {
    await save(before);
    return {error:true};
  }
}

async function isPlanCentre(tab,plan) {
  if (tab.discarded || school(tab.url)!==plan.origin ||
      (!plan.year && !/^\/learningCenter\/?$/i.test(new URL(tab.url).pathname))) return false;
  const [page] = await chrome.scripting.executeScript({target:{tabId:tab.id},files:['stage.js']}).catch(()=>[]);
  return page?.result?.stage==='centre' && page.result.year===plan.year;
}
async function matchPlan(tab,course,exam) {
  const plan = (await chrome.storage.local.get('lastCoursePlan')).lastCoursePlan;
  if (!plan?.exam || !plan.names?.length) return;
  const matches = plan.names.filter(key=>JSON.parse(key)[0]===course);
  if (matches.length!==1) return;
  const mode = ['submit','confirm'].includes(exam.mode) ? plan.exam : exam.mode;
  if (mode==='ai' && !exam.model) {
    const {quizSettings} = await chrome.storage.local.get('quizSettings');
    const {quizKey} = await session.get('quizKey');
    if (!quizKey?.key || quizKey.url!==quizSettings?.url) return;
    exam.model = quizSettings;
  }
  const centres = [];
  for (const other of await chrome.tabs.query({windowId:tab.windowId})) {
    if (other.id!==tab.id && !other.pendingUrl && await isPlanCentre(other,plan)) centres.push(other);
  }
  if (centres.length!==1) return;
  return {origin:plan.origin,year:plan.year,names:plan.names,key:matches[0],mode,tabId:centres[0].id,url:centres[0].url};
}
async function handle(message, sender, quizPanel) {
  if (message.type==='scoreNotice') {
    const q = await flow();
    const watch = q?.scoreWatch;
    if (!watch || !q.reserved || q.data.view!=='exam' || q.ids.length!==2 ||
        sender.frameId!==0 || sender.tab?.id!==last(q) || sender.documentId!==watch.documentId ||
        sender.url!==watch.url || watch.name!==message.name || watch.expires<Date.now() ||
        typeof message.score!=='string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(message.score) ||
        Number(message.score)>100) return {error:true};
    return checkAfterSubmit(q,message.score);
  }
  if (message.type==='quizStart') {
    if (!sender.tab || sender.frameId!==0 || !Number.isInteger(message.id) ||
        sender.url!==chrome.runtime.getURL('quiz.html?tab='+message.id) ||
        !['paper','confirm'].includes(message.stage)) return {error:true};
    return handle({...message,type:'startHere'}, {}, sender.tab);
  }
  if (message.type==='examOverlay') return examOverlay(message,sender);
  if (message.type === 'examAction') return examAction(await flow(),message,sender);
  if (sender.tab && message.type === 'courseFlow') return route(await flow(),message,sender);
  if (sender.tab && message.type === 'close') return stop(sender.tab.id,true);
  if (sender.tab || !Number.isInteger(message.id)) return;
  const id = message.id;
  const tab = await chrome.tabs.get(id);
  const origin = school(tab.url);
  let q = await flow();
  if (message.type==='closeOtherLessons' && origin)
    return closeOtherLessons(tab,message.documentId,q);
  if (message.type==='showExam') {
    if (!canShowExam(q,tab)) return {error:true};
    if (q.panelId) await focusQuiz(q.panelId);
    else await openExam(q,id);
    return {ok:true};
  }
  if (message.type === 'queueStop') {
    await clearFlow(q,true);
    q = null;
  }
  // A mistaken "start from centre" on a player has no selected courses yet.
  // It may be replaced in this tab, but never replace a running lesson or paper.
  const canStartHere = !!q && last(q)===id && q.data.view==='centre' && !q.data.names && q.ids.length===1;
  const canFinishHere = !!q && last(q)===id && !q.exam && q.data.view==='player';
  const canResume = !!q && last(q)===id && q.data.view!=='exam';
  if (message.type==='resumeHere' && canResume) {
    const response = await sendTab(id,{type:'queueResume',token:q.token});
    if (!response) await showFlow(q);
    return {ok:!response || !!response.ok};
  }
  if (message.type==='returnCentre' && origin && (!q || canStartHere)) {
    const [page] = await chrome.scripting.executeScript({target:{tabId:id,documentIds:[message.documentId]},files:['stage.js']});
    if (page?.result?.stage!=='result') return {error:true};
    const tabs = await chrome.tabs.query({windowId:tab.windowId});
    for (const other of tabs) {
      if (other.id===id || !school(other.url) || other.discarded) continue;
      const [frame] = await chrome.scripting.executeScript({target:{tabId:other.id},files:['stage.js']}).catch(()=>[]);
      if (frame?.result?.stage==='centre') {
        await chrome.tabs.update(other.id,{active:true});
        return {ok:true};
      }
    }
    if (!school(page.result.homeUrl)) return {error:true};
    await chrome.tabs.create({url:page.result.homeUrl,active:true});
    return {ok:true};
  }
  const here = message.type==='startHere';
  const replace = canStartHere || (canFinishHere && message.stage==='completion');
  if (here && (q && !replace || !origin || !message.documentId ||
      !['completion','paper','confirm','directory','player'].includes(message.stage) ||
      (!message.exam && !['directory','player'].includes(message.stage)) ||
      typeof message.course!=='string' || !message.course.trim() || message.course.length>120))
    return {error:true,reason:'请确认当前科目，并先停止其他正在运行的队列。'};
  if ((message.type==='queueStart' || here) && origin && (!q || (here && replace)) && (here || !await read(id))) {
    const previous = q;
    q = {ids:[id],token:crypto.randomUUID()};
    if (here) {
      const [frame] = await chrome.scripting.executeScript({
        target:{tabId:id,documentIds:[message.documentId]},files:['stage.js']
      }).catch(()=>[]);
      if (frame?.result?.stage!==message.stage) return {error:true,reason:'页面阶段已变化，请重新打开插件。'};
      const course = message.course.trim();
      const courseKey = JSON.stringify(['single',origin,course]);
      q.singleExam = true;
      q.startDocument = message.documentId;
      q.data = {view:message.stage,course,courseKey,local:true};
      if (['paper','confirm'].includes(message.stage)) {
        if (!formalExam(tab.url)) return {error:true};
        if (quizPanel && frame.result.course!==course) return {error:true,reason:'课程名称已变化，请重新读取。'};
        q.directPaper = message.documentId;
        q.ids.push(id);
        q.data.view = 'exam';
        q.data.round = 1;
        q.handoff = {tabs:[],windowId:tab.windowId,expires:Date.now()+90000,paperId:paperNumber(tab.url)};
      } else if (['player','directory'].includes(message.stage)) {
        Object.assign(q.data,{names:[courseKey],done:[],fromVideo:message.stage==='player',lesson:frame.result.lesson});
      }
      q.summary = '正在核对《'+course+'》。';
    } else {
      q.centreUrl = tab.url;
      q.data = {view:'centre'};
      const plan = (await chrome.storage.local?.get('lastCoursePlan'))?.lastCoursePlan;
      if (plan?.origin===origin) q.data.plan = {year:plan.year,names:plan.names};
      q.summary = '正在读取学习中心的课程，请等翻页完成后再勾选。';
    }
    if (message.exam) {
      if (!['web','ai'].includes(message.exam) && !(here && message.stage==='confirm' && message.exam==='confirm') &&
          !(quizPanel && message.stage==='paper' && message.exam==='submit'))
        return {error:true};
      q.exam = {mode:message.exam,attempted:[],retry:!here && message.retry===true};
      if (here && message.redo && message.stage==='paper' && ['ai','web'].includes(message.exam)) q.exam.redo = true;
      if (message.exam === 'ai') {
        const {quizSettings} = await chrome.storage.local.get('quizSettings');
        const {quizKey} = await session.get('quizKey');
        if (!quizKey?.key || quizSettings?.url !== quizKey.url) return {error:true};
        q.exam.model = quizSettings;
      }
      if (here && message.continuePlan && ['completion','paper','confirm'].includes(message.stage))
        q.resumePlan = await matchPlan(tab,q.data.course,q.exam);
    }
    if (previous) await clearFlow(previous);
    if (here && await read(id)) await stop(id);
    await save(q);
    try {
      if (q.data.view==='exam') await openExam(q,id,quizPanel);
      else await showFlow(q,q.startDocument);
    }
    catch (err) { await clearFlow(q); throw err; }
    if (quizPanel) return {ok:true,ticket:q.token};
    if (here) return {ok:true};
  }
  if (q && (message.type === 'status' || message.type === 'queueStart' || message.type === 'enable')) {
    if (linkedPaper(q,tab)) q.summary='已匹配《'+q.data.course+'》的试卷。若未弹出窗口，请点“显示做题窗口”。';
    else if (q.handoff && !pendingExam(q)) q.summary='等待试卷超时，未自动交卷。请核对考试页面并停止队列。';
    else if (pendingExam(q) && formalExam(tab.url)) {
      q.summary = candidate(q,id) ? '已打开正式考试页，正在核对《'+q.data.course+'》的课程标题和答题选项。' :
        '当前考试页未关联到《'+q.data.course+'》的队列，未自动交卷。';
    }
    return {supported:!!origin,queued:true,enabled:false,summary:q.summary,showExam:canShowExam(q,tab),canStartHere,canFinishHere,canResume};
  }
  if (message.type === 'disable') await stop(id,true);
  if (message.type === 'enable' && origin) {
    await session.set({[key(id)]:origin});
    await start(id, origin);
  }
  return {supported: !!origin, enabled: !!origin && await read(id) === origin};
}

let pending = Promise.resolve();
function ordered(fn) {
  const result = pending.then(fn);
  pending = result.catch(() => {});
  return result;
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  ordered(() => handle(message, sender)).then(reply, () => reply({error:true}));
  return true;
});

// Manifest content scripts cover new documents. Reattach to an already-open
// paper on installation/update without reloading the user's answers.
chrome.runtime.onInstalled.addListener(async ()=>{
  const tabs = await chrome.tabs.query({url:'https://jxjy.chinaacc.com/exam/getExamNew*'});
  await Promise.all(tabs.filter(t=>formalExam(t.url)).map(t=>
    chrome.scripting.executeScript({target:{tabId:t.id},files:['exam-overlay.js']}).catch(()=>{})));
});

chrome.tabs.onCreated.addListener(tab => ordered(async () => {
  const q = await flow();
  if (!pendingExam(q) || q.ids.includes(tab.id)) return;
  // A link with noopener may omit openerTabId. Only consider a freshly
  // created tab in the source window, never a previously open school page.
  if (tab.openerTabId!=null ? tab.openerTabId!==last(q) : tab.windowId!==q.handoff.windowId) return;
  // A delayed tab is eligible only on the known formal paper route.
  if (q.until<=Date.now() || (tab.openerTabId==null && Date.now()>q.handoff.noOpenerUntil)) {
    (q.handoff.formalOnly ||= []).push(tab.id);
  } else q.handoff.tabs.push(tab.id);
  await save(q);
}));
chrome.tabs.onActivated.addListener(({tabId})=>ordered(async()=>{
  const q = await flow();
  if (!pendingExam(q) || !q.handoff.paperId) return;
  const tab = await chrome.tabs.get(tabId).catch(()=>null);
  if (tab && linkedPaper(q,tab)) await openExam(q,tabId);
}));
chrome.tabs.onUpdated.addListener((id, change, tab) => ordered(async () => {
  if (change.status!=='complete' && !formalExam(change.url)) return;
  const q = await flow();
  if (pendingExam(q) && school(tab.url)) {
    // A named window can be reused, so there may be no new-tab event.
    // The panel checks the course and the paper before it can answer.
    if (linkedPaper(q,tab)) return openExam(q,id);
    if (formalExam(tab.url) && q.handoff.paperId) return;
    if (change.status!=='complete') return;
    if (formalExam(tab.url) && q.handoff.formalOnly?.includes(id)) {
      q.handoff.formalOnly = q.handoff.formalOnly.filter(t=>t!==id);
      q.handoff.tabs.push(id);
      await save(q);
    }
    if (candidate(q,id)) return watchExam(q,id);
  }
  if (change.status!=='complete') return;
  if (q && school(tab.url) && q.data.view!=='exam') {
    if (last(q) !== id && q.until > Date.now() && last(q) === tab.openerTabId && !q.ids.includes(id)) {
      q.ids[q.ids.length-1] = id;
    }
    if (last(q) === id) {
      q.until = 0;
      await save(q);
      await showFlow(q);
      return;
    }
  }
  const origin = await read(id);
  if (!origin) return;
  if (school(tab.url) !== origin) return stop(id);
  await start(id, origin).catch(() => {});
}));
chrome.tabs.onRemoved.addListener(id => ordered(async () => {
  await session.remove(key(id));
  const q = await flow();
  if (q?.scoreWatch && q.reserved && q.ids.length===2 && q.data.view==='exam' &&
      (id===last(q) || id===q.panelId) && q.scoreWatch.expires>Date.now()) {
    // A school script can close the exam immediately after alert() returns.
    // Closing the quiz window, by itself, is never evidence of passing.
    if (id===q.panelId) {
      const token = q.token;
      setTimeout(()=>ordered(async()=>{
        const current = await flow();
        if (current?.token===token && current.scoreWatch && current.reserved) {
          const result = await checkAfterSubmit(current).catch(()=>null);
          if (!result?.ok) await clearFlow(current);
        }
      }),4000);
      return;
    }
    const result = await checkAfterSubmit(q).catch(()=>null);
    if (result?.ok) return;
  }
  // Keep the active player and its course checks alive if a parent tab closes.
  // The saved centre URL lets the completion prompt return via the player.
  if (q?.exam && q.data.view==='player' && id!==last(q) && q.ids.includes(id) && school(q.centreUrl)) return;
  if (q?.data.view==='exam' && q.data.fromCompletion && q.panelId &&
      id===q.ids[0] && id!==last(q) && q.returnUrl!==q.centreUrl) {
    // The player reused the centre tab and closed after the paper was found.
    q.ids[0] = last(q);
    return save(q);
  }
  if (pendingExam(q)) {
    if (q.handoff.tabs.includes(id) || q.handoff.formalOnly?.includes(id)) {
      q.handoff.tabs = q.handoff.tabs.filter(t=>t!==id);
      q.handoff.formalOnly = q.handoff.formalOnly?.filter(t=>t!==id) || [];
      if (q.handoff.closed && !q.handoff.tabs.length && !q.handoff.formalOnly.length) return clearFlow(q);
      return save(q);
    }
    if (id===last(q) && (q.handoff.tabs.length || q.handoff.formalOnly?.length)) {
      q.handoff.closed = true;
      return save(q);
    }
  }
  if (q && (q.ids.includes(id) || q.panelId === id)) await clearFlow(q);
}));
