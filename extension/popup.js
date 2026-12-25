import {loadKey} from './keys.js';
const button = document.getElementById('switch');
const queue = document.getElementById('queue');
const quiz = document.getElementById('quiz');
const showExam = document.getElementById('showExam');
document.getElementById('version').textContent = 'v'+chrome.runtime.getManifest().version;
const tip = document.getElementById('tip');
const state = document.getElementById('state');
const chain = document.getElementById('chain');
const web = document.getElementById('web');
const direct = document.getElementById('direct');
const course = document.getElementById('course');
const resume = document.getElementById('resume');
const closeOthers = document.getElementById('closeOthers');
const cleanup = document.getElementById('cleanup');
const retry = document.getElementById('retry');
const labels = {
  centre:['学习中心','按课程列表连播','选择要继续的课程。已学完的课程会跳过。'],
  directory:['课程目录','从未完成的讲次继续','直接读取本课目录，跳过已完成的讲次。'],
  player:['正在听课','从当前视频继续','沿用网页当前播放位置，无需重新选课。'],
  completion:['课程已完成','进入本课考试并自动交卷','直接进入本课考试。如果整卷已选完，会重新做一遍再提交。'],
  paper:['正在答题','继续答题并自动交卷','保留已有选择，只补答空题。核对后自动交卷。'],
  confirm:['待确认提交','核对试卷并确认提交','只核对题数和是否漏答，不改答案。倒计时结束后确认提交，交卷不可撤回。'],
  result:['考试结果','返回学习中心','本次考试已返回结果。请核对网校成绩，已通过的课程会跳过。'],
  loading:['试卷加载中','重新识别','等待题目加载后点重新识别。']
};
let model, hasKey, promptDocument, stage, pageInfo, savedPlan;
const examStage = ()=>['completion','paper','confirm'].includes(stage);
function plan() {
  const here = !!promptDocument;
  const study = ['directory','player'].includes(stage);
  document.getElementById('redoOption').hidden = !here || stage!=='paper';
  document.getElementById('continueOption').hidden = !here || !examStage() || !savedPlan?.exam ||
    !savedPlan.names?.some(key=>JSON.parse(key)[0]===course.value.trim());
  if (here && stage==='paper') {
    const redo = document.getElementById('redo').checked;
    direct.textContent = redo ? '重新做一遍并自动交卷' : labels.paper[1];
    tip.textContent = redo ? '重新解答全部可修改的题目，核对后自动交卷。' : labels.paper[2];
  }
  direct.hidden = !here;
  document.getElementById('current').hidden = !here || !(study || examStage());
  document.getElementById('chainOption').hidden = here && !study;
  document.getElementById('chainText').textContent = here && study ?
    '本课学完后自动考试并交卷' : '每科学完自动考试、交卷并继续下一科';
  document.getElementById('retryOption').hidden = here;
  document.getElementById('method').hidden = stage==='confirm' || (!examStage() && !chain.checked);
  queue.hidden = here && !queued;
  button.hidden = here;
  document.getElementById('notice').textContent = (web.checked ?
    '题干和选项会发送给 Exa 搜索，不调用 AI。' :
    hasKey ? '题目会发送给 '+new URL(model.url).host+'，可能收费。' : '请先在下方做题设置中保存 AI 密钥。')+
    (here ? '会消耗真实考试机会，交卷不可撤回。' : '交卷不可撤回。只有考试通过后才继续下一科。');
  if (!queued) queue.textContent = chain.checked ? '选择听课和考试科目' : '按课程列表连播';
}
document.getElementById('plan').onchange = plan;
let enabled = false;
let queued = false;
let id;
async function update(type,exam) {
  promptDocument = null;
  closeOthers.hidden = cleanup.hidden = true;
  showExam.hidden = true;
  button.disabled = true;
  queue.disabled = true;
  quiz.disabled = true;
  try {
    if (id === undefined) id = (await chrome.tabs.query({active:true, currentWindow:true}))[0].id;
    const result = await chrome.runtime.sendMessage({type, id,exam,retry:!!exam && document.getElementById('retry').checked});
    if (result.error) throw Error();
    quiz.disabled = false;
    enabled = result.enabled;
    queued = !!result.queued;
    document.getElementById('plan').hidden = queued || enabled;
    queue.textContent = queued ? '停止课程队列' : '按课程列表连播';
    queue.disabled = enabled || (!result.supported && !queued);
    resume.hidden = true;
    const [frame] = result.supported ? await chrome.scripting.executeScript({target:{tabId:id},files:['stage.js']}).catch(()=>[]) : [];
    pageInfo = frame?.result;
    stage = pageInfo?.stage;
    if (frame?.documentId && ['player','completion','directory'].includes(stage)) {
      closeOthers.hidden = cleanup.hidden = false;
      closeOthers.classList.toggle('conflict',!!pageInfo.conflict);
      closeOthers.textContent = pageInfo.conflict ? '关闭其他听课页并重试' : '关闭其他听课页';
      cleanup.textContent = pageInfo.conflict ? '网校提示不能同时学习多门课程。关闭其他听课页后，若提示仍在，会刷新本页一次。' :
        '保留本页和当前队列，关闭其他窗口和标签页中可识别的正保听课页。';
      closeOthers.onclick = async ()=>{
        closeOthers.disabled = true;
        cleanup.textContent = '正在检查其他听课页…';
        try {
          const ok = await chrome.permissions.request({origins:['https://*.chinaacc.com/*']});
          if (!ok) throw Error('需要网校访问权限才能检查其他听课页。');
          const result = await chrome.runtime.sendMessage({type:'closeOtherLessons',id,documentId:frame.documentId});
          if (!result?.ok) throw Error(result?.reason || '检查失败，请回到当前听课页重试。');
          cleanup.textContent = result.closed ? '已关闭 '+result.closed+' 个其他听课页。'+(result.reloaded?'正在刷新当前课程。':'') :
            '没有找到可关闭的其他听课页。请检查固定标签页、未保存的笔记或其他设备。';
        } catch (e) { cleanup.textContent = e.message; }
        finally { closeOthers.disabled = false; }
      };
    }
    const finishedLesson = stage==='completion' && result.canFinishHere;
    if (result.supported && (!enabled || stage==='completion') && (!queued || result.canStartHere || finishedLesson)) {
      if (labels[stage] && stage!=='centre' && frame.documentId) {
        promptDocument = frame.documentId;
        course.value = pageInfo.course || '';
        state.textContent = labels[stage][0];
        direct.textContent = labels[stage][1];
        tip.textContent = (pageInfo.unlimited?'网校提示考试次数不限。':'')+labels[stage][2];
        if (finishedLesson) tip.textContent = '点击后将结束原听课队列，只考当前这一科。交卷后保留成绩页。';
        document.getElementById('plan').hidden = ['result','loading'].includes(stage);
        plan();
        return;
      }
    }
    plan();
    if (queued) {
      showExam.hidden = !result.showExam;
      resume.hidden = !result.canResume;
      state.textContent = labels[stage]?.[0] || '课程队列';
      tip.textContent = result.summary || '请在学习中心勾选要听的课程。';
      return;
    }
    const stopped = type==='queueStop' || type==='disable';
    state.textContent = enabled ? '后台连播已开' : stopped ? '已停止' : '未开启';
    if (stopped) {
      chain.checked = false;
      document.getElementById('retry').checked = false;
      plan();
    }
    if (!result.supported) {
      tip.textContent = '请先打开正保网校的学习中心、视频或试题页。也可以先配置 AI。';
      return;
    }
    tip.textContent = stopped && !enabled ? '已停止自动操作。需要继续时，请重新开启连播。' : enabled
      ? '看到“已识别下一讲”后可以切到其他窗口。若网校暂停或要求验证，请回到听课页处理。'
      : '在学习中心选好年度和分类。助手会自动翻页汇总课程，等你勾选后再开始。只听一科也可在视频页单独开启。';
    button.textContent = enabled ? '关闭后台连播' : '开启后台连播';
    if (!enabled && stage==='centre') {
      state.textContent = '学习中心';
      tip.textContent = savedPlan?.names?.length ? '已记住上次勾选的课程。重新读取后将勾选其中尚未学完的课程。' : labels.centre[2];
    }
  } catch {
    state.textContent = '连接失败';
    tip.textContent = '请刷新听课页，确认扩展可以访问当前网站，再重试。';
    button.textContent = '重新检查';
    button.disabled = false;
    return;
  }
  button.disabled = false;
}
button.onclick = () => update(button.textContent === '重新检查' ? 'status' : enabled ? 'disable' : 'enable');
resume.onclick = async ()=>{
  const result = await chrome.runtime.sendMessage({type:'resumeHere',id}).catch(()=>null);
  if (result?.ok) return window.close();
  tip.textContent = '请在队列当前停留的页面继续。';
};
showExam.onclick = async () => {
  showExam.disabled = true;
  const result = await chrome.runtime.sendMessage({type:'showExam',id}).catch(()=>null);
  if (result?.ok) return window.close();
  tip.textContent = '无法显示当前试卷的做题窗口。请核对科目、网校访问权限和队列状态。';
  showExam.disabled = false;
};
async function start(here) {
  if (!here && queued) return update('queueStop');
  if (here && stage==='loading') return update('status');
  if (here && stage==='result') {
    const result = await chrome.runtime.sendMessage({type:'returnCentre',id,documentId:promptDocument}).catch(()=>null);
    if (result?.ok) return window.close();
    tip.textContent = '没有找到已打开的学习中心或返回链接。请从下方网校入口进入学习中心。';
    return;
  }
  if (here && stage==='player' && !chain.checked && !queued) return update('enable');
  const name = course.value.replace(/\s/g,'');
  if (here && (!name || !promptDocument)) {
    tip.textContent = '请核对并填写当前课程名称，不含老师姓名。';
    course.focus();
    return;
  }
  const origins = ['https://*.chinaacc.com/*'];
  const exam = here && stage==='confirm' ? 'confirm' :
    ((here && examStage()) || chain.checked ? (web.checked ? 'web' : 'ai') : null);
  if (exam === 'ai' && !hasKey) {
    tip.textContent = '请打开下方做题设置，选择 AI 做题并保存密钥。';
    return;
  }
  if (exam && exam!=='confirm') origins.push(exam === 'web' ? 'https://mcp.exa.ai/*' : new URL(model.url).origin+'/*');
  direct.disabled = true;
  try {
    const ok = await chrome.permissions.request({origins});
    if (ok && here) {
      const result = await chrome.runtime.sendMessage({type:'startHere',id,stage,exam,course:name,documentId:promptDocument,
        redo:stage==='paper' && document.getElementById('redo').checked,
        continuePlan:!document.getElementById('continueOption').hidden && document.getElementById('continuePlan').checked});
      if (result?.ok) return window.close();
      tip.textContent = result?.reason || '未能连接当前页面。请检查网校访问权限，再重新打开插件。';
      return;
    }
    if (ok) return update('queueStart',exam);
  } catch {
    tip.textContent = '无法连接当前页面，请检查插件的网站访问权限。';
    return;
  } finally { direct.disabled = false; }
  tip.textContent = '跟随课程打开的网校页面需要网站访问权限。也可在视频页单独开启后台连播。';
}
queue.onclick = ()=>start(false);
direct.onclick = ()=>start(true);
quiz.onclick = async () => {
  if (!showExam.hidden) return showExam.click();
  try {
    await chrome.windows.create({
      url: chrome.runtime.getURL('quiz.html?tab=' + id),
      type:'popup', width:480, height:740
    });
    window.close();
  } catch {
    tip.textContent = '无法打开解题窗口，请重新打开扩展。';
  }
};
async function init() {
  const {quizSettings,quizMode,lastCoursePlan} = await chrome.storage.local.get(['quizSettings','quizMode','lastCoursePlan']);
  savedPlan = lastCoursePlan;
  chain.checked = !!savedPlan?.exam;
  retry.checked = !!savedPlan?.retry;
  const quizKey = await loadKey(quizSettings).catch(()=>null);
  model = quizSettings;
  hasKey = !!quizKey?.key && model?.url === quizKey.url;
  if ((quizMode || savedPlan?.exam) === 'web') web.checked = true;
  await update('status');
  plan();
}
init();
