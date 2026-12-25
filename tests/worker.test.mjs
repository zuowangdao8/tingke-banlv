import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';

function setup(url) {
  const tab = {id:9, url, active:true};
  const state = {}, calls = [];
  const event = () => ({ addListener(fn) { this.fire = fn; } });
  const chrome = {
    storage:{session:{
      async get() { return state; },
      async set(values) { Object.assign(state, values); },
      async remove(key) { delete state[key]; }
    }},
    action:{async setBadgeText(){}, async setBadgeBackgroundColor(){}},
    runtime:{onMessage:event(),onInstalled:event(),getURL:path=>'chrome-extension://test/'+path},
    windows:{async create(){return {tabs:[{id:25}]};}},
    tabs:{
      onCreated:event(), onActivated:event(), onUpdated:event(), onRemoved:event(), async get() { return tab; },
      async sendMessage(id, message) { calls.push(message.type); }
    },
    scripting:{async executeScript({target, files}) {
      assert.equal(target.tabId,9);
      assert.equal(files.join(','),'play.js,assistant.js,start.js');
      calls.push('run');
    }}
  };
  runInNewContext(readFileSync(new URL('../extension/worker.js',import.meta.url),'utf8'), {chrome, URL,crypto:webcrypto,structuredClone});
  const send = (type, sender={}, more={}) => new Promise(resolve => chrome.runtime.onMessage.fire({id:9,type,...more},sender,resolve));
  const load = () => chrome.tabs.onUpdated.fire(9,{status:'complete'},tab);
  return {chrome, state, tab, calls, send, load};
}

test('手动清理只关闭核对无误的听课页，保留队列和检查期间换页的标签', async () => {
  const t = setup('https://jxjy.chinaacc.com/player');
  const tabs = [t.tab,...[10,11,12,13].map(id=>({id,url:t.tab.url+'?id='+id,windowId:2}))];
  const removed = [];
  t.state.courseFlow = {ids:[10],data:{view:'player'}};
  t.chrome.tabs.get = async id=>tabs.find(tab=>tab.id===id);
  t.chrome.tabs.query = async ()=>tabs;
  t.chrome.tabs.remove = async id=>removed.push(id);
  t.chrome.scripting.executeScript = async ({target:{tabId,documentIds}})=>[{
    documentId:tabId===11 && documentIds ? 'new' : String(tabId),
    result:{stage:'player',canClosePlayer:true,course:tabId===12 && documentIds ? '换课' : '课程'}
  }];
  assert.ok((await t.send('closeOtherLessons',{},{documentId:'stale'})).error);
  assert.deepEqual(removed,[]);
  const result = await t.send('closeOtherLessons',{},{documentId:'9'});
  assert.equal(result.closed,1);
  assert.deepEqual(removed,[13]);
});

test('仅在手动开启后启动，同站刷新保留，换站停止', async () => {
  const t = setup('https://nmg.chinaacc.com/lesson/1?extra=unrelated');
  await t.load();
  assert.equal((await t.send('status')).enabled,false);
  assert.deepEqual(t.calls,[]);
  assert.equal((await t.send('enable')).enabled,true);
  assert.deepEqual(Object.values(t.state),['https://nmg.chinaacc.com']);
  t.tab.url = 'https://nmg.chinaacc.com/lesson/2';
  await t.load();
  t.tab.url = 'https://www.chinaacc.com/';
  await t.load();
  assert.deepEqual(t.calls,['run','run','stop']);
  assert.deepEqual(t.state,{});
});
test('未勾选考试时拒绝进入，勾选后仅允许指定扩展窗口为当前课程交卷一次', async () => {
  for (const exam of [null,'web']) {
    const t = setup('https://nmg.chinaacc.com/centre');
    t.chrome.scripting.executeScript = async () => [{documentId:'exam-document'}];
    await t.send('queueStart',{},{exam});
    const q = t.state.courseFlow;
    const sender = {tab:t.tab,frameId:0,url:t.tab.url};
    const result = await t.send('courseFlow',sender,{action:'push',token:q.token,
      data:{view:'exam',course:'甲',courseKey:'a',names:['a'],done:['a']}});
    if (!exam) {
      assert.equal(result.error,true);
      continue;
    }
    assert.ok(result.ok);
    await t.load();
    assert.ok((await t.send('courseFlow',sender,{action:'examReady',token:q.token})).ok);
    const panel = {tab:{id:25},frameId:0,url:'chrome-extension://test/quiz.html?tab=9'};
    const action = (name,from=panel) => t.send('examAction',from,{action:name,token:q.token});
    assert.ok((await action('init',sender)).error);
    assert.ok((await action('init')).ok);
    assert.ok((await action('finished')).error);
    assert.ok((await action('reserve')).ok);
    assert.ok((await action('reserve')).error);
    assert.ok((await action('init')).error);
    await t.chrome.tabs.onRemoved.fire(25);
    assert.ok((await action('reserve')).error);
  }
});
test('只接收当前交卷的成绩提示一次，刷新原学习中心，分数不能代替通过状态',async()=>{
  const t = setup('https://jxjy.chinaacc.com/exam/getExamNew?examPaperID=101');
  const centre = {id:6,url:'https://jxjy.chinaacc.com/learningCenter',windowId:2};
  const panel = {id:25,url:'chrome-extension://test/quiz.html?tab=9&queue=test'};
  const sender = {frameId:0,url:panel.url,tab:panel};
  const source = {frameId:0,url:t.tab.url,tab:t.tab,documentId:'current'};
  const q=t.state.courseFlow={ids:[6,9],token:'test',centreUrl:centre.url,exam:{mode:'web'},
    data:{view:'exam',course:'甲',courseKey:'a'},paperId:'101',panelId:25,examStarted:true};
  const actions=[], forwarded=[], notices=[];
  t.chrome.tabs.get=async id=>[t.tab,centre,panel].find(tab=>id===tab.id);
  t.chrome.tabs.update=async (id,options)=>actions.push(['activate',id,options.active]);
  t.chrome.tabs.reload=async (id,options)=>actions.push(['reload',id,options.bypassCache]);
  t.chrome.tabs.remove=async id=>actions.push(['close',id]);
  t.chrome.windows.update=async ()=>{};
  const win=new EventTarget();
  const original=win.alert=message=>forwarded.push(message);
  t.chrome.scripting.executeScript=async ({target,func,args,world})=>{
    assert.equal(target.documentIds[0],'current');
    const chrome={runtime:{sendMessage:async message=>notices.push(message)}};
    runInNewContext('('+func.toString()+')(...args)',{args,chrome,window:win,location:{href:t.tab.url},
      setTimeout:()=>1,clearTimeout:()=>{},Event,CustomEvent});
    if (world==='MAIN') assert.notEqual(win.alert,original);
    return [{result:true}];
  };
  assert.ok((await t.send('examAction',sender,{action:'reserve',token:'test',documentId:'current'})).ok);
  for (const other of ['请完成本人验证','答案提交失败','是否确认提交？','答案提交成功，您的得分是100.0分，请重新登录'])
    win.alert(other);
  assert.equal(forwarded.length,4);
  assert.equal(notices.length,0);
  win.alert('答案提交成功，您的得分是100.0分');
  assert.equal(win.alert,original);
  assert.equal(notices.length,1);
  const signal=notices[0];
  for (const change of [{documentId:'changed'},{frameId:2},{tab:{id:8}},{url:centre.url}])
    assert.ok((await t.send('scoreNotice',{...source,...change},signal)).error);
  assert.ok((await t.send('scoreNotice',source,{...signal,name:'other'})).error);
  assert.ok((await t.send('scoreNotice',source,signal)).ok);
  assert.ok((await t.send('scoreNotice',source,signal)).error);
  assert.deepEqual(actions,[['activate',9,true],['activate',6,true],['reload',6,true],['close',25]]);
  assert.equal(q.data.view,'centre');
  assert.equal(q.data.verify,'a');
  assert.equal(q.data.review.score,'100.0');
  assert.equal(q.data.review.outcome,'unknown');
});
test('新试卷可慢于开页时限加载，拒绝其它标签页和重复通知',async()=>{
  const t = setup('https://nmg.chinaacc.com/player');
  const q = t.state.courseFlow = {ids:[9,9],token:'t',until:Date.now()+12000,exam:{mode:'web'},
    handoff:{tabs:[],expires:Date.now()+90000,noOpenerUntil:Date.now()+3000,windowId:3},data:{view:'exam',course:'甲'}};
  const watched = [];
  const url = 'https://jxjy.chinaacc.com/paper';
  const tab = id=>({id,windowId:3,url});
  t.chrome.tabs.get = async id=>tab(id);
  t.chrome.scripting.executeScript = async ({files,target})=>{
    if (files) watched.push(target.tabId);
    return [{documentId:'paper'}];
  };
  const ready = (id,token='t')=>t.send('courseFlow',{tab:tab(id),url,frameId:0},{action:'examReady',token});
  await t.chrome.tabs.onCreated.fire({...tab(11),openerTabId:47});
  await t.chrome.tabs.onCreated.fire({...tab(12),windowId:4});
  await t.chrome.tabs.onCreated.fire(tab(13));
  await t.chrome.tabs.onCreated.fire({...tab(14),openerTabId:9});
  q.until=Date.now()-1;
  await t.chrome.tabs.onCreated.fire({...tab(15),openerTabId:9});
  for (const id of [10,11,12,13,14,15]) await t.chrome.tabs.onUpdated.fire(id,{status:'complete'},tab(id));
  assert.deepEqual(watched,[13,14]);
  for (const id of [10,11,12,15]) assert.ok((await ready(id)).error);
  assert.ok((await ready(13,'old')).error);
  await t.chrome.tabs.onRemoved.fire(9);
  assert.ok((await ready(13)).ok);
  assert.deepEqual(q.ids,[13,13]);
  assert.ok((await ready(14)).error);
  assert.ok((await ready(13)).error);
});
test('延迟创建的标签页只跟随已知正式考试地址，不接管旧页和其他域名',async()=>{
  const t = setup('https://nmg.chinaacc.com/player');
  t.state.courseFlow = {ids:[9,9],token:'t',until:Date.now()-1,exam:{mode:'web'},
    handoff:{tabs:[],formalOnly:[],expires:Date.now()+60000,windowId:1},data:{view:'exam',course:'甲'}};
  const watched = [];
  t.chrome.scripting.executeScript = async ({files,target})=>{
    if (files) watched.push(target.tabId);
    return [{documentId:'paper'}];
  };
  for (const id of [11,12,13]) await t.chrome.tabs.onCreated.fire({id,windowId:1});
  const complete = (id,host,path='/exam/getExamNew')=>t.chrome.tabs.onUpdated.fire(id,{status:'complete'},
    {id,windowId:1,url:'https://'+host+path+'?example=1'});
  await complete(10,'jxjy.chinaacc.com');
  await complete(11,'other.chinaacc.com');
  await complete(12,'jxjy.chinaacc.com','/exam/getExamNewExtra');
  await complete(13,'jxjy.chinaacc.com');
  assert.deepEqual(watched,[13]);
});
test('复用试卷标签页时按编号打开一次，重新显示只聚焦原窗口，换卷不可交卷',async()=>{
  const t = setup('https://jxjy.chinaacc.com/exam/getExamNew?examPaperID=101&Ran=changed');
  t.tab.windowId=3;
  const q = t.state.courseFlow = {ids:[1,2],token:'t',exam:{mode:'web'},data:{view:'exam',course:'甲'},
    handoff:{tabs:[],expires:Date.now()+90000,windowId:3,paperId:'101'}};
  const panel = {id:25,windowId:5};
  let opened=0,focused=0;
  t.chrome.tabs.get=async id=>id===25?panel:t.tab;
  t.chrome.windows.create=async ({url})=>{
    assert.match(url,/quiz\.html\?tab=9&queue=t$/);
    opened++;
    return {tabs:[panel]};
  };
  t.chrome.windows.update=async id=>{assert.equal(id,5);focused++;};
  t.chrome.tabs.update=async id=>assert.equal(id,25);
  for (const url of [t.tab.url.replace('101','102'),t.tab.url.replace('jxjy.','www.'),t.tab.url+'&examPaperID=101']) {
    await t.chrome.tabs.onUpdated.fire(9,{status:'complete'},{...t.tab,url});
  }
  assert.equal(opened,0);
  assert.equal((await t.send('status')).showExam,true);
  await t.chrome.tabs.onActivated.fire({tabId:9});
  await t.load();
  assert.equal(q.panelId,25);
  assert.ok((await t.send('showExam')).ok);
  assert.equal(opened,1);
  assert.equal(focused,1);
  const sender = {tab:panel,frameId:0,url:'chrome-extension://test/quiz.html?tab=9&queue=t'};
  const action = name=>t.send('examAction',sender,{action:name,token:'t'});
  assert.equal((await action('init')).paperId,'101');
  t.tab.url=t.tab.url.replace('101','102');
  assert.ok((await action('reserve')).error);
});
test('等待超时后只能手动显示对应的试卷，独立窗口失败则使用新标签页',async()=>{
  const t = setup('https://jxjy.chinaacc.com/exam/getExamNew?examPaperID=102');
  t.tab.windowId=3;
  const q = t.state.courseFlow = {ids:[1,2],token:'t',exam:{mode:'web'},data:{view:'exam',course:'甲'},
    handoff:{tabs:[],expires:Date.now()-1,windowId:3,paperId:'101'}};
  t.chrome.windows.create=async()=>{throw Error('popup unavailable');};
  t.chrome.tabs.create=async()=>({id:25});
  assert.ok((await t.send('showExam')).error);
  t.tab.url=t.tab.url.replace('102','101');
  await t.load();
  assert.ok(!q.panelId);
  assert.ok((await t.send('showExam')).ok);
  assert.equal(q.panelId,25);
});
test('安装后只给已打开的正式考试页补上浮窗，不刷新试卷或启动做题',async()=>{
  const t=setup('https://jxjy.chinaacc.com/exam/getExamNew?examPaperID=101');
  t.chrome.tabs.query=async()=>[t.tab,{id:10,url:t.tab.url.replace('getExamNew','getExamNewExtra')}];
  const injected=[];
  t.chrome.scripting.executeScript=async ({target,files})=>injected.push([target.tabId,files[0]]);
  await t.chrome.runtime.onInstalled.fire();
  assert.deepEqual(injected,[[9,'exam-overlay.js']]);
  const sender={tab:t.tab,url:t.tab.url,frameId:0};
  const result=await t.send('examOverlay',sender,{action:'attach'});
  assert.equal(result.state.title,'单独做题');
  assert.deepEqual(t.state,{});
});
test('试卷页浮窗只控制本页的考试，重新连接不重复开窗或传出配置',async()=>{
  const t=setup('https://jxjy.chinaacc.com/exam/getExamNew?examPaperID=101');
  const q=t.state.courseFlow={ids:[1,9],token:'secret-token',exam:{mode:'web',model:'private-model'},
    data:{view:'exam',course:'甲'},paperId:'101',panelId:25,examStarted:true,
    overlay:{running:true,message:'正在核对试卷',canPause:true}};
  const sender={tab:t.tab,url:t.tab.url,frameId:0};
  const command=(action,source=sender)=>t.send('examOverlay',source,{action});
  for (const wrong of [{...sender,frameId:1},{...sender,tab:{id:12}},{...sender,url:sender.url.replace('101','102')}]) {
    await command('stop',wrong);
    assert.equal(t.state.courseFlow,q);
  }
  const result=await command('attach');
  assert.equal(result.state.message,'正在核对试卷');
  assert.doesNotMatch(JSON.stringify(result),/secret-token|private-model/);
  assert.equal(q.panelId,25);
  await command('stop');
  assert.deepEqual(t.state,{});
  assert.ok(t.calls.includes('examOverlayState'));
});
test('等待新试卷时可以停止，超时或停止后不会恢复考试',async()=>{
  const t = setup('https://nmg.chinaacc.com/player');
  const q = t.state.courseFlow = {ids:[9,9],token:'t',exam:{mode:'web'},data:{view:'exam'},
    handoff:{tabs:[12],expires:Date.now()-1}};
  const ready = ()=>t.send('courseFlow',{tab:{id:12},url:t.tab.url,frameId:0},{action:'examReady',token:'t'});
  assert.ok((await ready()).error);
  assert.match((await t.send('status')).summary,/超时/);
  q.handoff.expires=Date.now()+60000;
  await t.send('queueStop');
  assert.ok((await ready()).error);
  assert.deepEqual(t.state,{});
});
test('队列只接受当前网校标签页指令，停止后不能恢复旧队列', async () => {
  const t = setup('https://nmg.chinaacc.com/centre');
  t.chrome.scripting.executeScript = async ({files}) => assert.equal(files.join(','),'attempts.js,play.js,queue.js');
  assert.equal((await t.send('queueStart')).queued,true);
  const sender = {tab:t.tab,frameId:0,url:t.tab.url};
  const step = {action:'push',data:{view:'directory'},token:t.state.courseFlow.token};
  for (const wrong of [{...sender,frameId:1},{...sender,tab:{id:10}},{...sender,url:'https://invalid.example'}]) {
    assert.equal((await t.send('courseFlow',wrong,step)).error,true);
  }
  assert.equal((await t.send('courseFlow',sender,step)).ok,true);
  assert.equal((await t.send('courseFlow',sender,step)).error,true);
  assert.equal((await t.send('queueStop')).queued,undefined);
  assert.equal((await t.send('courseFlow',sender,step)).error,true);
  assert.deepEqual(t.state,{});
});
test('通过后只关闭本轮独立成绩页一次，保留学习中心、固定页和换过内容的标签', async () => {
  for (const scenario of ['normal','same','pinned','newUrl','newDocument','failed']) {
    const t = setup('https://nmg.chinaacc.com/centre');
    const sender = {tab:t.tab,url:t.tab.url,frameId:0};
    const url = 'https://jxjy.chinaacc.com/exam/result';
    const closed = [];
    t.state.courseFlow = {ids:[9],token:'t',data:{view:'centre',verify:'a',
      review:{outcome:scenario==='failed'?'failed':'unknown'}},
      resultTab:{id:scenario==='same'?9:21,documentId:'result',url,courseKey:'a'}};
    t.chrome.tabs.get = async id=>({id,pinned:scenario==='pinned',url:scenario==='newUrl'?url+'2':url});
    t.chrome.scripting.executeScript = async ({target})=>{
      assert.equal(target.documentIds[0],'result');
      return scenario==='newDocument'?[]:[{result:true}];
    };
    t.chrome.tabs.remove = async id=>closed.push(id);
    const passed = courseKey=>t.send('courseFlow',sender,{action:'passed',token:'t',courseKey});
    assert.ok((await passed('b')).error);
    assert.deepEqual(closed,[]);
    await passed('a');
    await passed('a');
    assert.deepEqual(closed,scenario==='normal'?[21]:[]);
  }
});
test('同页连播只接受已播完的相邻讲次，刷新后仍跟随新讲次', async () => {
  const t = setup('https://nmg.chinaacc.com/player');
  const sender = {tab:t.tab,url:t.tab.url,frameId:0};
  const sequence = ['第01讲甲','第02讲乙','第03讲丙'];
  const q = t.state.courseFlow = {ids:[9,9,9],token:'t',
    data:{view:'player',course:'课程A',sequence,lesson:sequence[0]}};
  const mark = (i,ended)=>t.send('courseFlow',sender,{action:'lessonProgress',token:'t',lesson:sequence[i],ended});
  assert.ok((await mark(1,false)).error);
  assert.ok((await mark(0,true)).ok);
  assert.ok((await mark(2,false)).error);
  assert.ok((await mark(1,false)).ok);
  assert.ok((await mark(0,true)).error);
  assert.deepEqual(q.ids,[9,9,9]);
  t.chrome.scripting.executeScript = async ()=>{};
  let restored;
  t.chrome.tabs.sendMessage = async (_,msg)=>{ if (msg.type==='queueShow') restored=msg.data; };
  await t.load();
  assert.equal(restored.lesson,sequence[1]);
  assert.equal(restored.ended,false);
});
test('播放页的完成提示只能进入所选课程的首次考试，原令牌不能重复使用', async () => {
  const t = setup('https://nmg.chinaacc.com/player');
  const sender = {tab:t.tab,url:t.tab.url,frameId:0};
  const course = {courseKey:'a',course:'甲',names:['a','b']};
  const q = t.state.courseFlow = {ids:[9,9,9],token:'t',centreUrl:'https://nmg.chinaacc.com/centre',
    data:{view:'player',...course,done:[]}};
  const push = more=>t.send('courseFlow',sender,{action:'push',token:'t',
    data:{...course,view:'exam',fromCompletion:true,done:['a'],...more}});
  assert.ok((await push()).error);
  q.exam = {attempted:[]};
  assert.ok((await push({fromCompletion:false})).error);
  assert.ok((await push({courseKey:'b',course:'乙',done:['b']})).error);
  assert.ok((await push({attempts:{remaining:0}})).error);
  assert.ok((await push()).ok);
  assert.equal(q.ids.length,2);
  assert.equal(q.centreUrl,'https://nmg.chinaacc.com/centre');
  assert.ok((await push()).error);
  assert.deepEqual(q.exam.attempted,['a']);
});
test('课程结束时原标签页已关闭、不可读或换了内容，仍从本课程进入考试且不覆盖其他页面', async () => {
  for (const mode of ['closed','hidden','moved','intact','directory']) {
    const t = setup('https://nmg.chinaacc.com/player');
    const centreUrl = 'https://nmg.chinaacc.com/centre';
    const directoryUrl = 'https://nmg.chinaacc.com/directory';
    const course = {courseKey:'a',course:'甲',names:['a','b']};
    const q = t.state.courseFlow = {ids:[5,mode==='directory'?5:8,9],token:'t',centreUrl,directoryUrl,
      exam:{mode:'web',attempted:[]},data:{view:'player',...course,done:[]}};
    t.chrome.tabs.get = async id=>{
      if (id===5 && mode==='closed') throw Error('tab removed');
      return {id,url:{intact:centreUrl,moved:'https://nmg.chinaacc.com/other',directory:directoryUrl}[mode]};
    };
    if (mode==='closed') await t.chrome.tabs.onRemoved.fire(5);
    const sender = {tab:t.tab,url:t.tab.url,frameId:0};
    const push = token=>t.send('courseFlow',sender,{action:'push',token,
      data:{view:'exam',...course,fromCompletion:true,done:['a'],attempts:{unlimited:true}}});
    assert.ok((await push('old')).error);
    assert.ok((await push('t')).ok);
    const parent = mode==='directory' || mode==='intact';
    assert.equal(q.ids[0],parent ? 5 : 9);
    assert.equal(q.returnUrl,parent ? mode==='directory'?directoryUrl:centreUrl : t.tab.url);
    assert.equal(q.centreUrl,centreUrl);
    assert.ok((await push('t')).error);
    assert.deepEqual(q.exam.attempted,['a']);
  }
});
test('从学习中心停止队列时，每个关联标签页只收到一次停止和暂停指令', async () => {
  for (const fromPanel of [true,false]) {
    const t = setup('https://nmg.chinaacc.com/centre');
    t.state.courseFlow = {ids:[9,9,14],token:'t',data:{view:'player'}};
    t.chrome.tabs.sendMessage = async (id,msg) => t.calls.push([id,msg.type,msg.pauseVideo]);
    if (fromPanel) {
      await t.send('courseFlow',{tab:t.tab,url:t.tab.url,frameId:0},{action:'stop'});
    } else {
      await t.send('queueStop');
    }
    assert.deepEqual(t.calls,[[9,'queueDestroy',true],[14,'queueDestroy',true]]);
    assert.equal(t.state.courseFlow,undefined);
  }
});
test('地区入口按正保域名判断，不限内蒙古站点', async () => {
  for (const url of ['https://chinaacc.com/','https://nmg.chinaacc.com/','https://region.jxjy.chinaacc.com/']) {
    const t = setup(url);
    assert.equal((await t.send('status')).supported,true);
    assert.equal((await t.send('enable')).enabled,true);
  }
});
test('非网校或非 HTTPS 页面不可开启', async () => {
  for (const url of ['https://notchinaacc.com','http://nmg.chinaacc.com','https://chinaacc.com.invalid',undefined]) {
    const t = setup(url);
    assert.equal((await t.send('enable')).supported,false);
    assert.deepEqual(t.calls,[]);
  }
});
test('浮窗、工具栏和关闭标签页均可停止', async () => {
  const t = setup('https://jxjy.chinaacc.com/');
  await t.send('enable');
  await t.send('close',{tab:t.tab});
  await t.load();
  await t.send('enable');
  await t.send('disable');
  await t.load();
  await t.send('enable');
  await t.chrome.tabs.onRemoved.fire(9);
  assert.deepEqual(t.calls,['run','stop','run','stop','run']);
  assert.deepEqual(t.state,{});
});
test('页面不允许加载时回退到关闭状态', async () => {
  const t = setup('https://jxjy.chinaacc.com/');
  t.chrome.scripting.executeScript = async () => { throw Error('restricted'); };
  assert.equal((await t.send('enable')).error,true);
  assert.deepEqual(t.state,{});
});
