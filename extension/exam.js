import {readResult,collectMistakes,recordMistakes} from './review.js';

// Queue-only actions. Standalone quiz windows never request an exam ticket.
export function examClient(tabId,token) {
  const send = async (action,extra={}) => {
    const result = await chrome.runtime.sendMessage({type:'examAction',action,id:tabId,token,...extra});
    if (!result?.ok) throw Error('考试队列已停止或失效，请核对学习中心。');
    return result;
  };
  const call = async (paper,func,...args) => {
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId,documentIds:[paper.documentId]},func,args:[paper.token,...args]
    }).catch(()=>[]);
    return frame?.result;
  };
  let course, scope, total = 0, origin, finished = false;
  const questions = [];
  return {
    async init(stop) {
      const ticket = await send('init');
      course = ticket.course;
      scope = ticket.scope;
      chrome.storage.onChanged.addListener((updates,area)=>{
        if (area!=='session' || !updates.courseFlow || finished) return;
        const {oldValue,newValue} = updates.courseFlow;
        if (newValue?.token===token) return;
        if (oldValue?.token===token && oldValue.reserved && newValue?.data.view==='centre' && newValue.data.review) {
          // The worker received the native score and owns the centre refresh.
          finished = true;
          window.close();
          return;
        }
        stop();
      });
      return ticket;
    },
    stop() { send('stop').catch(()=>{}); },
    progress(message,canPause,paused) {
      send('progress',{message,canPause,paused}).catch(()=>{});
    },
    async check(paper,alreadyCounted=0) {
      origin ||= paper.origin;
      if (paper.origin!==origin || !await call(paper,(t,name)=>globalThis.lessonPaper?.checkCourse(t,name),course)) {
        throw Error('无法确认试卷课程为《'+course+'》，请核对课程名、试题和弹窗。');
      }
      total += paper.total-alreadyCounted;
      questions.push(...JSON.parse(paper.fingerprint).slice(alreadyCounted));
    },
    async handIn(paper,{signal,checkpoint,wait,status,pause,confirmOnly=false}) {
      const submit = step => call(paper,(t,name,n,step,only)=>globalThis.lessonPaper?.submit(t,name,n,step,only),course,total,step,confirmOnly);
      for (;;) {
        await checkpoint(signal);
        let state;
        if (paper.scrollablePaper) {
          status('正在滚到试卷底部，核对答题情况和提交按钮…');
          for (let i=0;i<15;i++) {
            await checkpoint(signal);
            if (!await call(paper,t=>globalThis.lessonPaper?.scroll(t,'bottom'))) break;
            await wait(250,signal);
            await checkpoint(signal);
            state = await submit('check');
            if (state!=='button') break;
          }
        } else state = await submit('check');
        await checkpoint(signal);
        if (state==='blank' || (state==='ready' && paper.unconfirmed)) {
          pause('请先补答空题或核对未确认的选择，再点“继续”进入交卷倒计时。');
          paper.unconfirmed = false;
          continue;
        }
        if (state!=='ready') {
          const reason = {count:'题数、分值或未答题提示与已核对的题目不一致。',
            unknown:'页面还有未识别的答题框，请逐题核对。',button:'未找到唯一可用的交卷按钮。'};
          throw Error('未自动交卷。'+(reason[state] || '请核对课程名、试题和弹窗。'));
        }
        break;
      }
      for (let n=5;n>0;n--) {
        await checkpoint(signal);
        status('《'+course+'》已核对 '+total+' 题，'+n+' 秒后自动交卷。可暂停或停止。');
        await wait(1000,signal);
      }
      await checkpoint(signal);
      await send('reserve',{documentId:paper.documentId});
      await checkpoint(signal);
      const state = await submit('click');
      if (state && !['clicked','confirmed'].includes(state)) throw Error('试卷或交卷按钮已变化，已停止交卷。');
      status('正在等待网校确认交卷。若有验证或其他提示，请本人处理。');
      let confirmed = state==='confirmed';
      let resultDocument;
      for (let i=0;i<90;i++) {
        await wait(1000,signal);
        await checkpoint(signal);
        const [review] = await chrome.scripting.executeScript({
          target:{tabId},func:readResult,args:[origin,course,!!paper.scrollablePaper]
        }).catch(()=>[]);
        await checkpoint(signal);
        if (review?.result) {
          // Allow a success banner to redirect and the result details to load.
          if (resultDocument!==review.documentId) {
            resultDocument = review.documentId;
            continue;
          }
          const {outcome,counts,feedback,url} = review.result;
          const attempts = globalThis.examAttempts.parse(counts);
          const rows = collectMistakes(feedback,questions);
          await recordMistakes(scope,course,rows);
          await checkpoint(signal);
          finished = true;
          await send('finished',{outcome,attempts,recorded:rows.length,resultDocument,resultUrl:url});
          return;
        }
        resultDocument = null;
        if (confirmed) continue;
        const [frame] = await chrome.scripting.executeScript({target:{tabId},func:(site,name,paperToken,count)=>{
          if (location.origin!==site) return false;
          const text = document.body.innerText.replace(/\s/g,'');
          if (!text.includes(name)) return false;
          const visible = el => el.getClientRects().length && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
          const dialogs = [...document.querySelectorAll('dialog[open],[aria-modal=true],[role=dialog],.layui-layer,.el-dialog,.ant-modal')].filter(visible);
          if (!dialogs.length) {
            if (!paperToken) return false;
            return globalThis.lessonPaper?.submit(paperToken,name,count,'confirm');
          }
          if (dialogs.length!==1) return false;
          const dialog = dialogs[0], msg = dialog.innerText.replace(/\s/g,'');
          if (!/^(?:提示|确认提示)?(?:您)?(?:确定|确认|是否)(?:要|现在)?(?:交卷|提交试卷|提交答案)(?:吗)?[?？]?(?:取消|确认交卷|确认|确定)+$/.test(msg) ||
              dialog.querySelector('input,textarea,iframe')) return false;
          const buttons = [...dialog.querySelectorAll('button,[role=button]')].filter(el=>
            visible(el) && !el.disabled && !el.closest('[aria-disabled=true],a,form') && /^(确定|确认|确认交卷)$/.test(el.innerText.trim()));
          if (buttons.length!==1) return false;
          buttons[0].click();
          return 'confirmed';
        },args:[origin,course,paper.scrollablePaper && state==='clicked' ? paper.token : null,total]}).catch(()=>[]);
        if (frame?.result==='confirmed') {
          confirmed = true;
          status('已点击确认，正在等待网校返回交卷结果。');
        } else if (typeof frame?.result==='string' && frame.result!=='waiting') {
          throw Error('试卷、已选答案或确认按钮发生变化，已停止自动确认。请核对页面。');
        }
      }
      throw Error('未确认交卷结果，已停止队列。请手动核对，插件不会重复交卷。');
    }
  };
}
