// Opening the toolbar must never click, play, scroll, or send question text.
(() => {
  const body = document.body?.innerText || '';
  const compact = s => s.replace(/\s/g,'');
  const page = compact(body);
  const shown = el=>el.getClientRects().length && !el.closest('[hidden]') &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
  const visible = selector=>[...document.querySelectorAll(selector)].filter(shown);
  const formal = /^\/exam\/getExamNew\/?$/i.test(location.pathname);
  const home = visible('a[href]').filter(el=>/^(?:返回|回到|进入)?学习中心$/.test(compact(el.innerText)) &&
    el.protocol==='https:' && /(^|\.)chinaacc\.com$/i.test(el.hostname));
  const homeUrl = home.length===1 ? home[0].href : null;
  const done = /已完成(?:本|该)?课程/.test(page) && page.includes('是否参加考试') &&
    page.includes('取消') && (page.includes('去考试') ||
      visible('input[type=button]').some(el=>compact(el.value)==='去考试'));
  if (!done && /学习状态/.test(page) && page.includes('考试状态') && page.includes('分钟') &&
      visible('tr,[role=row]').length) return {stage:'centre',year:page.match(/(20\d{2})年学习截止时间/)?.[1] || ''};
  if (!done && /^\/exam\//i.test(location.pathname) &&
      /交卷成功|提交成功|考试(?:结果|状态)?[:：]?(?:已通过|未通过|通过[！。]|合格|不合格)|(?:恭喜|祝贺|您已).{0,10}通过了?(?:本次|此次)?考试|考试成绩[:：为]?\d+分/.test(page) &&
      (!visible('input[type=radio]:enabled,input[type=checkbox]:enabled').length ||
        visible('dialog[open],[role=dialog],.layui-layer').length))
    return {stage:'result',homeUrl};
  if (formal && !done) {
    const inputs = visible('input[type=radio],input[type=checkbox]');
    if (!inputs.length) return {stage:'loading'};
    const name = page.match(/在线考试[:：](.{1,120}?)一[、.．](?:单项?选择?题|多项?选择?题|判断题)/)?.[1];
    const heading = visible('center,.paper-title,.exam-title,h1,h2').find(el=>
      (el.compareDocumentPosition(inputs[0])&Node.DOCUMENT_POSITION_FOLLOWING) && !el.contains(inputs[0]));
    const labels = visible('button,input[type=button],input[type=submit],a,[role=button]')
      .map(el=>compact(el.tagName==='INPUT'?el.value:el.innerText));
    const confirm = labels.includes('确认提交') && labels.includes('取消提交');
    return {stage:confirm?'confirm':'paper',course:name || compact(heading?.innerText || '')};
  }
  const directory = page.includes('课程目录') && page.includes('是否完成') && page.includes('视频总时长');
  const conflict = /不能同时学习多门课程/.test(page);
  const video = visible('video').length===1;
  if (!done && !directory && !video && !conflict) return {stage:'unknown'};
  const trail = body.match(/学习中心\s*[>＞›»]\s*([^\r\n]{1,160})/);
  const heading = [...document.querySelectorAll('.course-name,.course-title,h1')]
    .find(el=>el.getClientRects().length && el.innerText.trim());
  const candidate = trail?.[1] || heading?.innerText || document.title.split(/[-_｜|]正保/)[0];
  const course = compact(candidate.split(/\s+[-—–]\s+|[-—–](?=[\u4e00-\u9fff]{2,4}$)/)[0]);
  const name = course.length<=120 && !/^(学习中心|温馨提示|在线听课|正保会计网校)$/.test(course) ? course : '';
  const numbers = [...new Set(page.match(/第\d+讲/g) || [])];
  // A video alone could be a preview or an advertisement. Require a lesson
  // marker and leave notes, question forms and other site prompts untouched.
  const lesson = !!name && (numbers.length>0 || !!trail || (page.includes('讲义') && page.includes('目录')));
  const protectedPage = /^\/(?:exam(?:\/|$)|learningCenter\/?$)/i.test(location.pathname) ||
    document.querySelector('input[type=radio],input[type=checkbox]:checked,input[type=password],iframe[src*="captcha" i]') ||
    [...document.querySelectorAll('textarea,[contenteditable=true]')].some(el=>(el.value ?? el.textContent).trim()) ||
    (!done && !conflict && visible('dialog[open],[role=dialog],[aria-modal=true],.layui-layer,.el-dialog,.modal.show').length);
  const canClosePlayer = !directory && !protectedPage && lesson && (video || done);
  return {stage:done?'completion':directory?'directory':'player',course:name,
    canClosePlayer,conflict:conflict && !directory && !done && !protectedPage,
    lesson:numbers.length===1 ? numbers[0] : '',unlimited:/考试(?:机会|次数)(?:为|：)?不限/.test(page)};
})();
