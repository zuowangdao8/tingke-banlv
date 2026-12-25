// The tab handoff and the final paper check must agree on the course title.
(() => {
  const visible = el => el.getClientRects().length > 0 &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
  const formal = /^\/exam\/getExamNew\/?$/i.test(location.pathname);
  globalThis.isFormalExamPage = formal;
  const matches = course => {
    const clean = s => s.replace(/\s/g,'').replace(/^(?:考试科目|课程名称|科目|课程)[:：]/,'').replace(/[《》]/g,'');
    const name = clean(course);
    const exact = s => !!name && [name,name+'考试',name+'试卷',name+'在线考试',name+'课程考试'].includes(clean(s));
    if (formal) {
      // The heading can be ordinary centred text, not a heading element.
      // Only match the title between the online exam banner and section one.
      const body = document.body?.innerText.replace(/\s/g,'') || '';
      const heading = body.match(/在线考试[:：](.{1,180}?)一[、.．](?:单项?选择?题|多项?选择?题|判断题)/);
      if (heading) return exact(heading[1]);
      const first = document.querySelector('input[type=radio],input[type=checkbox]');
      if (first && [...document.querySelectorAll('b,strong,font,center,h4,p,span,div,td')].some(el=>
          !el.contains(first) && (el.compareDocumentPosition(first)&Node.DOCUMENT_POSITION_FOLLOWING) &&
          visible(el) && exact(el.innerText))) return true;
    }
    return [...document.querySelectorAll('h1,h2,h3,.course-name,.exam-title,.paper-title,[data-course-name]')]
      .some(el=>visible(el) && exact(el.innerText));
  };
  globalThis.matchesExamCourse = matches;
  globalThis.watchExamPage = (course,token,expires) => {
    globalThis.stopExamWatch?.();
    const cancel = msg => {
      if (msg.type==='cancelExamWatch' && msg.token===token) stop();
    };
    const stop = () => {
      clearInterval(timer);
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(cancel);
      delete globalThis.stopExamWatch;
    };
    const check = () => {
      if (!chrome.runtime?.id || Date.now()>=expires) return stop();
      if (!matches(course) || [...document.querySelectorAll('video')].some(visible)) return;
      const options = document.querySelectorAll('input[type=radio],input[type=checkbox]');
      if ([...options].filter(visible).length<2) return;
      stop();
      chrome.runtime.sendMessage({type:'courseFlow',action:'examReady',token}).catch(()=>{});
    };
    const timer = setInterval(check,500);
    globalThis.stopExamWatch = stop;
    chrome.runtime.onMessage.addListener(cancel);
    check();
  };
})();
