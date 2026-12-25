// Exam entry is scoped to the selected course row or its completion prompt.
(() => {
  if (globalThis.courseQueue) return;
  const text = el => (el?.innerText || el?.textContent || '').replace(/\s+/g,'').trim();
  const shown = el => !!el?.isConnected && !!el.getClientRects().length &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
  const dialogs = 'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],.layui-layer,.el-dialog__wrapper,.ant-modal-wrap,.modal.show,.modal.in,.ui-dialog,.vjs-modal-dialog';
  const blocked = () => [...document.querySelectorAll(dialogs)].some(shown);
  function rows() {
    return [...document.querySelectorAll('tr,[role=row]')].filter(shown)
      .map(row => [...row.children].filter(el => el.matches('td,th,[role=cell],[role=gridcell]')));
  }
  const prohibited = /考试|答题|练习|提交|购买|支付|签到|验证|测验|报名|删除|退出/;
  function usable(el,exam = false) {
    if (!shown(el) || typeof el.click !== 'function' ||
        el.closest('[disabled],[aria-disabled=true],.disabled,.is-disabled,[inert],form,[contenteditable]')) return false;
    const a = el.closest('a[href]');
    if (a && (a.hasAttribute('download') || !((a.protocol === 'https:' && /(^|\.)chinaacc\.com$/i.test(a.hostname)) ||
        /^javascript:\s*(?:void\s*\(\s*0\s*\))?\s*;?$/i.test(a.href)))) return false;
    const description = [text(el),el.title,el.getAttribute('aria-label'),el.value].join('');
    if (exam === true) return /^(去考试|进入考试|开始考试|参加考试|重新考试|再次考试|重考|重新参加考试|再次参加考试)$/.test(text(el) || el.value?.trim()) &&
      !/补考|提交|交卷|支付|购买|付费|验证|签到|练习|模拟|删除|退出/.test(description);
    return !prohibited.test(description);
  }
  function centre() {
    const page = text(document.body);
    if (!page.includes('学习中心') || !page.includes('学习状态') || !page.includes('考试状态')) return [];
    const courses = [];
    for (const cells of rows()) {
      const values = cells.map(text);
      const i = values.findIndex(s => /^\d+\/\d+分钟$/.test(s));
      if (i < 1 || !/^\d+(?:\.\d+)?\/\d+(?:\.\d+)?学分$/.test(values[i+1])) continue;
      const name = values[i-1], exam = values.at(-1), study = values.at(-2);
      const [left,total] = values[i].match(/\d+/g).map(Number);
      const [earned,goal] = values[i+1].match(/\d+(?:\.\d+)?/g).map(Number);
      if (!name || !total || !goal || left > total || earned > goal) continue;
      const complete = earned >= goal || /^(已完成|已学完|学习完成|完成学习|已通过)$/.test(study);
      const passed = /^(?:考试(?:结果|状态)?[:：]?)?(?:已)?(?:通过|合格|及格)(?:$|剩余|考试次数|查看|[（(])/.test(exam);
      const failed = /考试未通过|未通过|不合格|未合格/.test(exam);
      const attempts = globalThis.examAttempts.parse(exam);
      let button = null;
      if (!complete && !passed && /^(开始学习|继续学习|进入学习|继续听课|开始听课)$/.test(study)) {
        const cell = cells.at(-2);
        const controls = [...cell.querySelectorAll('a,button,[role=button]')];
        const candidates = controls.length ? controls : [...cell.querySelectorAll('span,div'),cell];
        if (controls.length <= 1) button = candidates.find(el => text(el) === study && usable(el)) || null;
      }
      const teacher = i+2 < cells.length-2 ? values[i+2] : '';
      const key = JSON.stringify([name,teacher,total,goal]);
      const examButtons = [...cells.at(-1).querySelectorAll('a,button,[role=button]')].filter(el=>usable(el,true));
      const examButton = complete && !passed && examButtons.length===1 ? examButtons[0] : null;
      const retake = /重新|再次|重考/.test(text(examButton));
      const exempt = /^(无需考试|免考|不需考试|无考试)$/.test(exam);
      courses.push({name,teacher,key,left,total,earned,goal,complete,passed,failed,retake,attempts,button,examButton,exempt,row:cells[0].parentElement});
    }
    return courses;
  }
  // Restrict pagination to controls alongside the course table. Do not follow
  // unrelated "next" links, copy URLs or retain DOM nodes between pages.
  function pager(first) {
    const table = first.row.closest('table,[role=table],[role=grid]');
    const roots = '.pagination,.pager,.pages,.page,.pagebar,.pageBar,.page-list,.page-box,.pageBox,.pageNum,.page-nav,.pageNav,.page_wrap,.page-wrap,.el-pagination,.ant-pagination,.layui-laypage,.ui-pagination,#page,#pages,#pager,#pagination,nav[aria-label*="分页"],[role=navigation],[class*="pagination" i],[class*="paging" i]';
    const buttons = 'a,button,[role=button],input[type=button],li,span,[rel=next],[rel=prev],.btn-next,.btn-prev,[aria-label],[title]';
    const labels = el => [text(el),el.title,el.getAttribute('aria-label'),el.getAttribute('rel'),el.value]
      .filter(s => typeof s === 'string').map(s => s.replace(/\s/g,''));
    const direction = (el,scoped) => {
      const names = labels(el);
      if (names.some(s => /^(?:[>»›]*下一页[>»›]*|下页|nextpage)$/i.test(s))) return 1;
      if (names.some(s => /^(?:[<«‹]*上一页[<«‹]*|上页|previouspage)$/i.test(s))) return -1;
      if (!scoped) return 0;
      if (names.some(s => /^(?:next|[>›→])$/i.test(s)) || el.matches('.next,.btn-next,.ant-pagination-next,.layui-laypage-next')) return 1;
      if (names.some(s => /^(?:prev|previous|[<‹←])$/i.test(s)) || el.matches('.prev,.btn-prev,.ant-pagination-prev,.layui-laypage-prev')) return -1;
      return 0;
    };
    let area = null;
    for (let p = table?.parentElement; p; p = p.parentElement) {
      const found = [...p.querySelectorAll(roots)].filter(el => shown(el) && !el.contains(table) &&
        !el.closest('header,aside,footer') && (el.querySelector('[aria-current=page],.current,.active,.is-active,.layui-laypage-curr') ||
          [...el.querySelectorAll(buttons)].some(b => direction(b,true))));
      const outer = found.filter(el => !found.some(other => other !== el && other.contains(el)));
      if (outer.length > 1) return {error:'检测到多个分页栏，请保留一个课程列表。'};
      if (outer.length) { area = outer[0]; break; }
      const simple = [...p.querySelectorAll(buttons)].find(el => shown(el) && !el.closest('header,aside,footer,tr') && direction(el,false));
      if (simple) {
        area = simple.closest('a,button,li,[role=button]')?.parentElement || simple.parentElement;
        break;
      }
    }
    if (!area) return {number:0,numbers:new Map()};
    const isolated = !area.contains(table);
    const items = [...area.querySelectorAll(buttons)].filter(el => shown(el) && !table.contains(el));
    const active = '[aria-current=page],.current,.active,.is-active,.on,.cur,.selected,.layui-laypage-curr,.ant-pagination-item-active';
    const current = [...area.querySelectorAll(active)].find(el => shown(el) && /^(?:第)?\d+页?$/.test(text(el)) && !table.contains(el));
    const info = text(area);
    const fraction = isolated && info.match(/(?:第)?(\d+)(?:页?\/|页共)(\d+)页?/);
    const number = Number(text(current).match(/\d+/)?.[0] || fraction?.[1] || 0);
    const total = Number(info.match(/共(\d+)页/)?.[1] || fraction?.[2] || 0);
    const result = {number,total,numbers:new Map(),prev:null,next:null};
    const disabled = '[disabled],[aria-disabled=true],.disabled,.is-disabled,.disable,.layui-disabled,.ant-pagination-disabled,[inert]';
    for (const item of items) {
      const el = item.closest('a,button,[role=button],input[type=button]') || item;
      const dir = direction(item,isolated);
      const digit = isolated && /^\d+$/.test(text(item)) && !item.closest(active);
      if (!dir && !digit) continue;
      if (el.closest(disabled) || item.closest(disabled)) continue;
      if (el.tagName === 'SPAN' && !el.onclick && getComputedStyle(el).cursor !== 'pointer' && !el.closest('li')) continue;
      if (!usable(el) || (el.target && el.target !== '_self')) {
        if (dir) result.error = '分页按钮不能安全打开，请检查分页栏。';
        continue;
      }
      if (dir) result[dir > 0 ? 'next' : 'prev'] = el;
      else result.numbers.set(Number(text(item)),el);
    }
    if (number) {
      result.next ||= result.numbers.get(number+1);
      result.prev ||= result.numbers.get(number-1);
      if (number === 1) result.prev = null;
      if (total && number === total) result.next = null;
    }
    if (!result.next && number && (number < total || [...result.numbers.keys()].some(n => n > number))) {
      result.error = '网校还有其他页，但未找到可用的下一页按钮。';
    }
    if (!number && !result.prev && !result.next && result.numbers.size > 1) {
      result.error = '发现多个页码，但无法确认当前页。请核对网校分页栏。';
    }
    return result;
  }
  const fingerprint = courses => JSON.stringify(courses.map(c => c.key));
  const snapshot = courses => courses.map(({button,examButton,row,...course}) => ({...course,available:!!button}));
  function combine(pages) {
    const all = new Map();
    pages.forEach((page,i) => page.forEach(c => {
      if (!all.has(c.key)) all.set(c.key,{...c,page:i+1});
    }));
    return [...all.values()];
  }
  function catalogue(course) {
    const page = text(document.body);
    if (!page.includes(course) || !page.includes('课程目录') || !page.includes('是否完成') || !page.includes('视频总时长')) return [];
    const lessons = [];
    for (const cells of rows()) {
      const name = text(cells[0]);
      if (!/^第\d+讲/.test(name)) continue;
      const state = text(cells.at(-2));
      if (cells.length < 4 || !/^(已完成|已学完|完成|未完成|未学完|未学习|学习中|部分完成|进行中|未开始)$/.test(state)) return [];
      const last = cells.at(-1);
      const candidates = [...last.querySelectorAll('a,button,[role=button],input[type=button]')].filter(usable);
      const icon = last.querySelector('i,img,span,div');
      const target = candidates.length === 1 ? candidates[0] :
        (!candidates.length && !last.querySelector('a,button,input,[role=button]') ? icon || last : null);
      const button = usable(target) && /^(播放|听课|学习|继续播放|开始播放|[▶►]|[^\w\u4e00-\u9fff]*)$/.test(text(last)) ? target : null;
      lessons.push({name,button,done:/^(已完成|已学完|完成)$/.test(state)});
    }
    if (!lessons.every((l,i) => Number(l.name.match(/\d+/)[0]) === i+1)) return [];
    return lessons;
  }

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;top:12px;right:12px;z-index:2147483646';
  // Reloading an unpacked extension leaves the previous panel in the DOM.
  // Remove only our own old panel, never the site's completion prompt.
  for (const old of document.documentElement.children) {
    if (old.tagName!=='DIV' || old.style.cssText!==host.style.cssText) continue;
    const panel = chrome.dom?.openOrClosedShadowRoot?.(old);
    if (panel?.querySelector('header b')?.textContent==='听课伴侣 · 课程队列') old.remove();
  }
  const root = host.attachShadow({mode:'closed'});
  root.innerHTML = '<style>' +
    'section{font:14px/1.65 "Microsoft YaHei",sans-serif;color:#163f37;background:#f9fcf8;border-radius:15px;width:min(344px,calc(100vw - 24px));max-height:90vh;overflow:auto;box-shadow:0 5px 28px #123d3740;border:1px solid #c6dfd4}' +
    'header{display:flex;gap:8px;align-items:center;background:#123d37;color:#fff;padding:10px 14px}b{margin-right:auto}main{padding:14px}' +
    'button{font:inherit;border:0;background:#087466;color:white;border-radius:8px;padding:5px 10px;cursor:pointer}header button{background:#ffffff20;font-size:12px}button:disabled{opacity:.5;cursor:default}' +
    'p{margin:5px 0;color:#385951;overflow-wrap:anywhere}strong{font-size:15px}label{display:flex;gap:7px;align-items:start;border-bottom:1px solid #dfebe4;padding:9px 0}input{accent-color:#087466;margin-top:5px}small{display:block;color:#527369}aside{color:#855317;background:#fff2d4;padding:7px;border-radius:6px;margin:8px 0}' +
    'main div{max-height:46vh;overflow:auto}main button{width:100%;margin-top:10px;padding:8px}section.mini{width:auto}.mini main,[hidden]{display:none}' +
    '</style><section><header><b>听课伴侣 · 课程队列</b><button id="fold">收起</button><button id="stop">停止</button></header>' +
    '<main><strong></strong><p role="status"></p><button id="audio" hidden></button><aside hidden></aside><div></div><button id="go" hidden></button></main></section>';
  document.documentElement.append(host);
  const $ = s => root.querySelector(s);
  const title = $('strong'), status = $('p'), list = $('main div'), action = $('#go'), exams = $('aside');
  let data, token, timer, destroyed = false, mode = 'init', video, onEnd, playback, marker, examMode, retry, examClick;
  async function send(cmd,extra={}) {
    try { return await chrome.runtime.sendMessage({type:'courseFlow',action:cmd,token,...extra}); }
    catch { return {error:true,reason:'当前页面已与插件断开连接。请刷新学习中心，重新启动队列。'}; }
  }
  function alertTab(on) {
    if (!on && marker && document.title === marker) document.title = marker.slice('【请查看课程】'.length);
    if (!on) marker = null;
    if (on && !marker && (document.hidden || !document.hasFocus())) {
      marker = '【请查看课程】' + document.title;
      document.title = marker;
    }
  }
  function fold(value) {
    $('section').classList.toggle('mini',value);
    $('#fold').textContent = value ? '展开' : '收起';
  }
  $('#fold').onclick = () => fold(!$('section').classList.contains('mini'));
  function requestStop() {
    if (destroyed) return;
    // Cancel local actions immediately, even if the extension was reloaded.
    send('stop');
    destroy(true);
  }
  $('#stop').onclick = requestStop;
  function reset(pauseVideo=false) {
    clearInterval(timer);
    examClick?.abort();
    examClick = null;
    if (video && onEnd) video.removeEventListener('ended',onEnd,true);
    if (pauseVideo && data?.view==='player') {
      const media = video?.isConnected ? video : player(data);
      if (media && !media.ended) media.pause();
    }
    playback?.destroy();
    playback = null;
    video = onEnd = null;
    alertTab(false);
    action.hidden = exams.hidden = true;
    action.onclick = null;
    list.replaceChildren();
  }
  function showButton(label, fn) {
    action.textContent = label;
    action.onclick = fn;
    action.hidden = false;
  }
  function report(summary) {
    status.textContent = summary;
    send('summary',{summary});
  }
  function pause(reason) {
    reset();
    mode = 'paused';
    fold(false);
    alertTab(true);
    report(reason);
    showButton('处理后重新检查', () => start(data));
  }
  function poll(test, fail, limit = 15000) {
    const deadline = Date.now()+limit;
    const check = () => {
      if (handleCompletion()) return;
      if (blocked()) return pause('页面有弹窗。请本人处理后重新检查。');
      const found = test();
      if (found) {
        clearInterval(timer);
        found();
      } else if (Date.now() >= deadline) pause(fail);
    };
    timer = setInterval(check,500);
    check();
  }
  function delay(msg, fn, guard, onTick) {
    clearInterval(timer);
    fold(false);
    const end = Date.now()+5000;
    showButton('暂停队列', () => pause('队列已暂停。'));
    const check = () => {
      if (!guard && handleCompletion()) return;
      if (guard ? !guard() : blocked()) return pause('页面提示已变化，请本人核对。');
      if (onTick?.()) return;
      const n = Math.ceil((end-Date.now())/1000);
      if (n > 0) status.textContent = msg + ' · ' + n + ' 秒';
      else {
        clearInterval(timer);
        action.hidden = true;
        fn();
      }
    };
    timer = setInterval(check,500);
    check();
  }
  async function navigate(cmd, next, button, guard, manualClick=false) {
    if (mode === 'moving' || destroyed) return;
    const toExam = next.view === 'exam' && !!examMode;
    const ready = () => (guard ? guard() : !blocked()) && (cmd !== 'push' || usable(button,toExam));
    if (!ready()) return pause('请先检查弹窗和课程按钮。');
    mode = 'moving';
    reset();
    const summary = next.view === 'centre' ? '正在返回学习中心核对进度。' :
      next.course + ' · ' + (toExam ? '正在进入考试' : next.view === 'player' ? next.lesson : '正在核对课程目录');
    status.textContent = summary;
    const link = toExam && button?.closest('a[href]');
    const paperId = link && link.origin==='https://jxjy.chinaacc.com' && /^\/exam\/getExamNew\/?$/i.test(link.pathname)
      ? new URLSearchParams(link.search).get('examPaperID') : null;
    const result = await send(cmd,{data:next,summary,paperId,manualClick});
    if (destroyed) return;
    if (!result?.ok) return pause(result?.reason || (toExam ?
      '未能连接考试队列，请查看是否已有试卷打开。' : '无法返回原页面，请停止队列，从学习中心重新开始。'));
    if (result.back) {
      if (history.length < 2) return report('没有可返回的记录，请停止队列并回学习中心。');
      history.back();
      const until = Date.now()+12000;
      timer = setInterval(() => {
        if (Date.now() > until) {
          clearInterval(timer);
          status.textContent = '没有回到课程页，请停止队列，再从学习中心继续。';
        } else if (next.view === 'centre' ? centre().length : catalogue(next.course).length) {
          clearInterval(timer);
          token = result.token;
          start(next);
        }
      },500);
      return;
    }
    if (cmd === 'push') {
      if (!manualClick && !result.found) {
        if (!ready()) return report('按钮已变化。请停止队列并检查网校提示。');
        button.click();
      }
      if (destroyed) return;
      fold(true);
      if (toExam) {
        token = result.token;
        status.textContent = result.found ? '已找到对应试卷并打开做题窗口。' :
          '正在等待《'+next.course+'》试卷。若已打开，请在考试页的插件菜单中点“显示做题窗口”。';
        // The worker follows new tabs and full navigations. Also watch this
        // document in case the school replaces the player without navigating.
        if (!result.found) send('examWatch');
        return;
      }
      // Some sites replace their content without a full page navigation.
      const until = Date.now()+12000;
      timer = setInterval(() => {
        if (Date.now() > until) {
          clearInterval(timer);
          status.textContent = '请在新打开的课程页查看进度。若未打开，请停止队列，检查弹窗或手动选课。';
        } else if ((next.view === 'directory' && catalogue(next.course).length) ||
            (next.view === 'player' && player(next))) {
          clearInterval(timer);
          token = result.token;
          start(next);
        }
      },500);
    }
  }
  function summaryFor(courses) {
    const credits = text(document.body).match(/学习总学分进度[：:]?(\d+(?:\.\d+)?\/\d+(?:\.\d+)?)/);
    const done = courses.filter(c => c.complete || c.passed).length;
    title.textContent = '已读 ' + data.pages.length + ' 页 · 已学完 ' + done + ' / ' + courses.length + ' 科' + (credits ? '　网校学分 ' + credits[1] : '');
    if (data.review?.score!=null) title.textContent += ' · 《'+data.course+'》得分 '+data.review.score+' 分';
    const reminders = courses.filter(c => c.complete && !c.passed && !c.exempt).map(c => c.name);
    if (reminders.length) {
      exams.hidden = false;
      exams.textContent = '请核对考试状态并参加未通过的考试：' + reminders.join('、');
    }
    return reminders;
  }
  function select(courses) {
    const available = courses.filter(c => c.available);
    const previous = data.plan?.year===data.year && data.plan?.names;
    const restore = !!previous?.length;
    const checks = [];
    for (const c of courses) {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = c.available && (!restore || previous.includes(c.key));
      check.disabled = !c.available;
      check.onchange = update;
      const span = document.createElement('span');
      span.textContent = c.name;
      const small = document.createElement('small');
      small.textContent = '第 ' + c.page + ' 页 · ' + (c.teacher ? c.teacher+' · ' : '') +
        (c.passed ? '考试已通过' : c.complete ? '已学完' : c.available ? '剩余 '+c.left+' 分钟' : '请手动核对') +
        ' · ' + c.earned + '/' + c.goal + ' 学分' +
        (c.exempt || c.passed ? '' : ' · '+globalThis.examAttempts.label(c.attempts));
      span.append(small);
      label.append(check,span);
      list.append(label);
      checks.push({check,c});
    }
    const selected = () => checks.filter(v => v.check.checked).map(v => v.c);
    function update() {
      const items = selected();
      status.textContent = '已选 ' + items.length + ' 科 · 剩余约 ' + items.reduce((n,c) => n+c.left,0) + ' 分钟' +
        (examMode ? ' · 学完后'+(examMode==='web'?'搜题':'AI 做题')+'并自动交卷' : '');
      action.disabled = !items.length;
    }
    showButton('按列表顺序开始', () => {
      const names = selected().map(c => c.key);
      if (!names.length) return;
      start({view:'centre',names,done:[],year:data.year,pages:data.pages});
    });
    update();
    if (restore && available.length && !selected().length) status.textContent = '上次勾选的课程已完成或未出现在当前列表，请重新选择。';
    if (!available.length) report('当前列表没有可开始的课程。请查看学习和考试状态。');
  }
  function year() {
    return text(document.body).match(/(20\d{2})年学习截止时间/)?.[1] || '';
  }
  // Save the scan before every click. A full page load resumes through queueShow,
  // while a table updated in place is handled by the same polling loop.
  async function turn(button, move, summary) {
    if (!usable(button) || blocked()) return pause('分页栏不可用，请检查网校提示。');
    status.textContent = summary;
    const next = {...data,move};
    const result = await send('retry',{data:next,summary});
    if (destroyed) return;
    if (!result?.ok) return pause('未能保存翻页进度，请重新开启课程队列。');
    token = result.token;
    if (blocked() || !usable(button)) return pause('分页栏已变化，请重新检查。');
    button.click();
    if (!destroyed) start(next);
  }
  function readCentre() {
    let previous;
    if (data.move) status.textContent = '正在翻页 · 已收集 ' + combine(data.pages).length + ' 科';
    poll(() => {
      const items = centre();
      if (!items.length || document.querySelector('[aria-busy=true] table,table[aria-busy=true]')) {
        previous = null;
        return;
      }
      const sig = fingerprint(items);
      if (data.move?.from === sig) return;
      const pg = pager(items[0]);
      const state = JSON.stringify([sig,pg.number,pg.total,!!pg.next,!!pg.prev,pg.error]);
      if (previous !== state) { previous = state; return; }
      return () => processCentre(items,pg,sig);
    },data.move ? '翻页后课程没有更新，已暂停。请检查分页或网络，确认页面加载后重新检查。' :
      '请在“学习中心”打开课程列表。页面格式不匹配时可停用队列，改用单科连播。');
  }
  function processCentre(live,pg,sig) {
    if (pg.error) return pause(pg.error);
    if (new Set(live.map(c => c.key)).size !== live.length) return pause('本页有无法区分的同名课程，请核对列表。');
    if (data.year === undefined) data.year = year();
    if (data.year && year() !== data.year) return pause('学习年度已变化，请重新选择课程。');
    const move = data.move;
    if (move?.expected && pg.number && move.expected !== pg.number) return pause('页码与预期不符。请停止队列，重新读取课程。');
    if (move?.seen?.includes(sig)) return pause('检测到分页循环，已停止翻页。请核对页面。');
    const seen = [...(move?.seen || []),sig];
    delete data.move;
    const pages = data.pages ||= [];
    if (!data.names) {
      if (pg.total && data.expectedPages && pg.total !== data.expectedPages) return pause('总页数发生变化，请重新读取课程列表。');
      if (pg.total) data.expectedPages = pg.total;
      // Rewind once, even if the student opened the extension on a middle page.
      if (!pages.length && (pg.number > 1 || pg.prev)) {
        const first = pg.numbers.get(1);
        return turn(first || pg.prev,{from:sig,expected:first ? 1 : Math.max(0,pg.number-1),seen},'正在回到课程列表第一页…');
      }
      if (pg.number && pg.number !== pages.length+1) return pause('课程页码不连续，请从第一页重新开启队列。');
      if (pages.some(p => fingerprint(p) === sig)) return pause('检测到重复的课程页，请检查分页栏。');
      if (!pg.next && data.expectedPages && data.expectedPages !== pages.length+1) {
        return pause('已读页数和网校总页数不一致，请检查分页栏。');
      }
      pages.push(snapshot(live));
      const courses = combine(pages);
      if (pg.next) {
        return turn(pg.next,{from:sig,expected:pages.length+1},
          '已读 ' + pages.length + ' 页 · 共 ' + courses.length + ' 科，正在翻页…');
      }
      summaryFor(courses);
      if (data.resumeNames) {
        if (!data.resumeNames.includes(data.verify) ||
            data.resumeNames.some(key=>!courses.some(c=>c.key===key)) ||
            courses.filter(c=>c.name===data.course).length!==1)
          return pause('上次勾选的课程与当前列表不一致，已保留成绩页。请核对学习年度和分类。');
        data.names = data.resumeNames;
        delete data.resumeNames;
        return processCentre(live,pg,sig);
      }
      send('summary',{summary:'已读取 ' + pages.length + ' 页，共 ' + courses.length + ' 科，请在学习中心勾选课程。'});
      return select(courses);
    }
    // Only the current page has live controls. Never try to click a saved node.
    const page = pages.findIndex(p => fingerprint(p) === sig)+1;
    if (!page || (pg.number && pg.number !== page)) return pause('课程顺序或分类发生变化，请停止队列后重新读取。');
    pages[page-1] = snapshot(live);
    const courses = combine(pages);
    const reminders = summaryFor(courses);
    const chosen = data.names.map(key => courses.find(c => c.key === key));
    if (chosen.some(c => !c)) return pause('列表发生变化。请恢复原来的年度和课程分类。');
    function locate(target) {
      const direction = Math.sign(target.page-page);
      const direct = pg.numbers.get(target.page);
      const button = direct || (direction > 0 ? pg.next : pg.prev);
      if (!button || !direction) return pause('无法定位《' + target.name + '》，请检查课程列表。');
      const path = move?.target === target.key ? seen : [sig];
      return turn(button,{from:sig,expected:direct ? target.page : page+direction,seen:path,target:target.key},
        '正在定位第 ' + target.page + ' 页《' + target.name + '》');
    }
    const verify = chosen.find(c => c.key === data.verify);
    if (verify && verify.page !== page) return locate(verify);
    if (verify && data.review?.syncOnly && !verify.passed)
      return stale('《'+verify.name+'》尚未确认考试通过，不会重复提交或重考。');
    const done = chosen.filter(c => c.complete || c.passed).map(c => c.key);
    if (data.done.some(name => !done.includes(name)) || (data.verify && !done.includes(data.verify))) {
      return stale('网校还没有确认本科学完。请核对剩余学时和学分。');
    }
    data.done = done;
    if (examMode && verify && ((verify.passed && data.review?.outcome==='failed') ||
        (verify.failed && data.review?.outcome==='passed'))) {
      return stale('《'+verify.name+'》成绩页和学习中心显示的考试结果不一致，请核对。');
    }
    if (examMode && verify && !verify.passed && !verify.exempt && data.review?.outcome!=='passed') {
      const course = live.find(c=>c.key===verify.key);
      const button = course?.examButton;
      const review = data.review;
      const failed = review?.outcome==='failed' || course?.failed;
      const a = course.attempts, b = review?.attempts;
      const attempts = {total:b?.total ?? a.total,remaining:b?.remaining ?? a.remaining,
        conflict:a.conflict || !!b?.conflict || (b?.remaining!=null && a.remaining!=null && b.remaining!==a.remaining) ||
          (b?.total!=null && a.total!=null && b.total!==a.total)};
      if (attempts.total!=null && attempts.remaining>attempts.total) attempts.conflict = true;
      const info = globalThis.examAttempts.label(attempts);
      const note = '《'+verify.name+'》'+info+(review?' · 本次记录 '+review.recorded+' 道错题':'');
      if (review && !failed) return stale(note+'。尚未确认考试通过，已暂停。');
      if (attempts.conflict) return stale(note+'。请核对剩余次数。');
      if (attempts.remaining===0) return pause(note+'。没有剩余考试机会，已暂停。');
      if (review || course.retake || course.failed) {
        if (!retry || !failed) return pause(note+'。未通过或状态不明，未自动重考。');
        if (attempts.remaining==null) return pause(note+'。无法确认可重考次数，已暂停。');
        if (data.attempts?.remaining!=null && attempts.remaining>=data.attempts.remaining)
          return stale(note+'。剩余次数未更新，为防止重复考试已暂停。');
      }
      if (!button) return pause('没有确认《'+verify.name+'》的唯一考试入口，已暂停。请核对考试状态。');
      const next = {view:'exam',course:verify.name,courseKey:verify.key,names:data.names,year:data.year,done,pages,attempts,failed};
      report(note);
      return delay(note+(failed?' · 即将重考并自动交卷':' · 即将考试并自动交卷'),()=>{
        const same = centre().filter(c=>c.key===verify.key);
        if (same.length!==1 || same[0].examButton!==button || JSON.stringify(same[0].attempts)!==JSON.stringify(a) ||
            same[0].failed!==course.failed || (data.year && year()!==data.year))
          return pause('考试入口或课程已改变，请重新核对。');
        navigate('push',next,button);
      });
    }
    if (verify && data.review && (verify.passed || data.review.outcome==='passed'))
      send('passed',{courseKey:verify.key});
    delete data.verify;
    delete data.review;
    delete data.attempts;
    const next = chosen.find(c => !done.includes(c.key));
    if (!next) {
      mode = 'complete';
      alertTab(true);
      report('已选 ' + done.length + ' 科均已学完。' + (reminders.length ? '请查看考试提醒。' : '请核对网校学分。'));
      showButton('结束队列', requestStop);
      return;
    }
    if (next.page !== page) return locate(next);
    const button = live.find(c => c.key === next.key)?.button;
    if (!button) return pause('请手动检查《' + next.name + '》的学习状态。');
    const nextData = {view:'directory',names:data.names,year:data.year,done,course:next.name,courseKey:next.key,pages};
    const msg = '即将学习《' + next.name + '》';
    report('已选课程学完 ' + done.length + '/' + chosen.length + ' 科。' + msg +
      (reminders.length ? '，请记得参加考试。' : ''));
    delay(msg,() => {
      const same = centre().filter(c => c.key === next.key);
      if (same.length !== 1 || same[0].button !== button || (data.year && year() !== data.year)) return pause('课程列表已更新，请重新检查。');
      navigate('push',nextData,button);
    });
  }
  async function stale(reason) {
    const limit = data.review ? 4 : 1;
    const attempt = Number(data.refreshed || 0)+1;
    if (attempt>limit) return pause(reason + ' 等待同步后请刷新本页。');
    status.textContent = '正在等待网校更新学习记录…';
    const message = data.review ? '等待成绩同步，重新核对 '+attempt+'/'+limit : '重新读取学习记录';
    delay(message,async () => {
      const res = await send('retry',{data:{...data,refreshed:attempt},summary:message});
      if (!destroyed && res?.ok) location.reload();
      else if (!destroyed) pause(reason);
    });
  }
  function processDirectory(lessons) {
    const count = lessons.filter(l => l.done).length;
    title.textContent = data.course + ' · 已学完 ' + count + '/' + lessons.length + ' 讲';
    const pending = Array.isArray(data.verify) ? data.verify : data.verify ? [data.verify] : [];
    const missing = pending.find(name=>!lessons.some(l=>l.name===name && l.done));
    if (missing) {
      return stale('目录未确认《'+missing+'》已完成。请核对有效学习时长。');
    }
    const next = lessons.find(l => !l.done);
    const base = {names:data.names,year:data.year,done:data.done,pages:data.pages,local:data.local};
    if (!next) {
      if (data.local) {
        mode = 'complete';
        report('本课目录已全部学完。如需考试，请在完成弹窗或试卷页面打开插件。');
        return showButton('结束本课',requestStop);
      }
      report(data.course + ' · 目录已学完，请记得核对考试状态。');
      return delay('回学习中心核对学分和考试',() => navigate('back',{...base,view:'centre',verify:data.courseKey}));
    }
    if (!next.button) return pause('没有找到唯一的播放键，请检查课程目录。');
    const sequence = lessons.slice(lessons.indexOf(next)).map(l=>l.done ? null : l.name);
    const info = {...base,view:'player',course:data.course,courseKey:data.courseKey,lesson:next.name,sequence,total:lessons.length};
    report('当前课程已学完 ' + count + '/' + lessons.length + ' 讲。下一讲为 ' + next.name);
    delay('即将播放 ' + next.name,() => {
      const first = catalogue(data.course).find(l => !l.done);
      if (first?.name !== next.name || first.button !== next.button) return pause('目录已变化，请重新检查。');
      navigate('push',info,next.button);
    });
  }
  const lessonNumber = name => Number(name?.match(/^第(\d+)讲/)?.[1]);
  function currentPlayer(d) {
    const body = text(document.body), tab = document.title.replace(/\s/g,'');
    if (!body.includes(d.course) && !tab.includes(d.course)) return null;
    const candidates = [...document.querySelectorAll('video')].filter(shown);
    if (candidates.length !== 1) return null;
    // The tab title can still refer to the previous lesson after a source change.
    const titles = new Set((body.match(/第\d+讲/g) || tab.match(/第\d+讲/g) || []).map(lessonNumber));
    return {media:candidates[0],number:titles.size===1 ? [...titles][0] : null};
  }
  function player(d) {
    const current = currentPlayer(d);
    if (!current || (d.lesson && current.number!==null && current.number!==lessonNumber(d.lesson))) return null;
    return current.media;
  }
  // Some players use a plain div instead of a dialog. Locate the smallest
  // container shared by the completion message, Cancel and the exam control.
  function completionPrompt() {
    const page = text(document.body);
    if (!/已完成(?:本|该)?课程/.test(page) || !page.includes('是否参加考试')) return null;
    const controls = 'button,a,[role=button],input[type=button]';
    const found = new Set();
    const candidates = controls+',span,div,strong,em';
    for (const el of document.querySelectorAll(candidates)) {
      if ((text(el) || el.value?.trim()) !== '去考试' || !shown(el)) continue;
      const button = el.closest(controls) || el;
      if (!button.matches(controls) && [...button.querySelectorAll(candidates)].some(child=>text(child)==='去考试')) continue;
      found.add(button);
    }
    if (found.size!==1) return {};
    const [button] = found;
    for (let box=button.parentElement; box && box!==document.body; box=box.parentElement) {
      const message = text(box);
      if (!/已完成(?:本|该)?课程/.test(message) || !message.includes('是否参加考试') || !message.includes('取消')) continue;
      if (message.length>300 || /支付|购买|付费|验证|签到|报名|交卷|模拟|练习/.test(message) ||
          !shown(box) || getComputedStyle(button).pointerEvents==='none' ||
          [...document.querySelectorAll(dialogs)].some(d=>shown(d) && !d.contains(button)) ||
          !usable(button,true) || !(page+document.title.replace(/\s/g,'')).includes(data.course)) return {};
      return {button,message};
    }
    return {};
  }
  function handleCompletion() {
    if (!['player','completion'].includes(data.view) || destroyed || mode!=='running') return false;
    if (data.view==='player' && text(document.body).includes('不能同时学习多门课程')) {
      reset(true);
      mode = 'paused';
      fold(false);
      alertTab(true);
      report('网校提示不能同时学习多门课程。保留当前课程，关闭其他正保听课页后再试。');
      showButton('关闭其他听课页并重试',async()=>{
        action.disabled = true;
        const result = await send('closeOtherLessons');
        if (destroyed || result?.reloaded) return;
        action.disabled = false;
        if (!text(document.body).includes('不能同时学习多门课程')) return start(data);
        report(result?.closed ? '已关闭其他听课页，请检查当前课程。' :
          '没有找到可关闭的其他听课页，请检查固定标签页、未保存的笔记或其他设备。');
        showButton('处理后重新检查',()=>start(data));
      });
      return true;
    }
    const prompt = completionPrompt();
    if (!prompt) return false;
    reset(true);
    if (!examMode) {
      pause('课程已完成。未开启自动考试，请自行选择是否参加考试。');
      return true;
    }
    if (prompt.button) enterCompletion(prompt);
    else {
      // A fading dialog can render its message before enabling the button.
      status.textContent = '课程已完成，正在确认“去考试”按钮…';
      const until = Date.now()+3000;
      timer = setInterval(()=>{
        const current = completionPrompt();
        if (current?.button) {
          clearInterval(timer);
          enterCompletion(current);
        } else if (Date.now()>=until) pause('无法确认唯一的“去考试”入口，请核对课程完成提示。');
      },300);
    }
    return true;
  }
  function enterCompletion({button,message}) {
    const here = data.local;
    const course = data.pages?.flat().find(c=>c.key===data.courseKey);
    const attempts = globalThis.examAttempts.parse(message);
    if ((!here && (!course || course.failed || course.retake || course.passed || course.exempt ||
        course.attempts?.conflict || course.attempts?.remaining===0)) || attempts.conflict || attempts.remaining===0) {
      return pause('请核对本课程的考试状态和剩余机会。');
    }
    const next = {view:'exam',course:data.course,courseKey:data.courseKey,attempts,fromCompletion:true};
    if (!here) Object.assign(next,{names:data.names,year:data.year,
      done:[...data.done,data.courseKey],pages:data.pages});
    const guard = () => {
      const current = completionPrompt();
      return current?.button===button && current.message===message;
    };
    const note = data.course+' · '+globalThis.examAttempts.label(attempts)+' · 即将进入考试并自动交卷';
    report(note);
    // On a real click the website already opens its link. Cancel the countdown
    // and hand off the very same navigation without clicking a second time.
    if (button.closest('a[href]')) {
      examClick = new AbortController();
      button.addEventListener('click',event=>{
        if (event.isTrusted && !destroyed && mode==='running' && guard()) {
          navigate('push',next,button,guard,true);
        }
      },{capture:true,once:true,signal:examClick.signal});
    }
    delay(note,()=>navigate('push',next,button,guard),guard);
  }
  function afterLesson() {
    const sequence = data.sequence || [data.lesson];
    const index = sequence.indexOf(data.lesson);
    if (index<0) return pause('当前讲次与课程目录不符，请核对。');
    const next = data.fromVideo && data.lesson ? '第'+(lessonNumber(data.lesson)+1)+'讲' : sequence[index+1];
    function follow(media) {
      reset();
      data = {...data,lesson:next,ended:false};
      send('lessonProgress',{lesson:next,ended:false});
      listen(media);
    }
    function returnToDirectory() {
      if (data.fromVideo) return pause('本讲已结束。若网校没有自动切换，请打开下一讲或课程目录后从当前页继续。');
      navigate('back',{view:'directory',names:data.names,year:data.year,done:data.done,pages:data.pages,
        course:data.course,courseKey:data.courseKey,local:data.local,verify:sequence.slice(0,index+1)});
    }
    function nextReady(current) {
      return next && current?.number===lessonNumber(next) && !current.media.ended && !current.media.error;
    }
    function reconcile() {
      status.textContent = '正在核对网校切换后的课程和讲次…';
      const since = Date.now();
      poll(()=>{
        const current = currentPlayer(data);
        if (!current) {
          // Some sites remove the video completely at the end of a lesson.
          if (Date.now()-since>=3000 && text(document.body).includes(data.course) &&
              ![...document.querySelectorAll('video')].some(shown)) return returnToDirectory;
          return null;
        }
        if (nextReady(current)) return ()=>follow(current.media);
        if (current.number===lessonNumber(next) && Date.now()-since<3000) return null;
        // A player can rewind, clear its heading, or show the whole catalogue
        // on completion. Never infer completion from the new video alone.
        if (current.number!==null && current.number!==lessonNumber(data.lesson) &&
            current.number!==lessonNumber(data.lesson)+1) return null;
        return ()=>{
          if (!current.media.ended && !current.media.paused) current.media.pause();
          returnToDirectory();
        };
      },'未确认同一课程的下一讲，请核对课程名和讲次。');
    }
    delay('本讲播完，等待网校切换或返回目录核对有效时长',reconcile,null,()=>{
      const current = currentPlayer(data);
      if (!nextReady(current)) return false;
      follow(current.media);
      return true;
    });
  }
  function listen(v) {
    video = v;
    title.textContent = data.course + (data.lesson ? ' · 第 ' + lessonNumber(data.lesson) + ' 讲' : '') +
      (data.total ? '，共 ' + data.total + ' 讲' : '');
    report(data.local ? '正在听 '+(data.lesson || '当前视频') : '课程队列已学完 ' + data.done.length + '/' + data.names.length + ' 科。正在听 ' + data.lesson);
    playback = globalThis.createLessonPlayback(v,()=>!blocked() && player(data)===v,$('#audio'));
    onEnd = () => {
      if (!v.ended || !playback?.started || video !== v) return;
      clearInterval(timer);
      v.removeEventListener('ended',onEnd,true);
      alertTab(false);
      data.ended = true;
      send('lessonProgress',{lesson:data.lesson,ended:true});
      afterLesson();
    };
    // Capture before the site's ended handler replaces the video or resets its src.
    v.addEventListener('ended',onEnd,true);
    const check = () => {
      if (handleCompletion()) return;
      if (!v.isConnected || v.error) return pause('播放器已变化或加载失败，请检查后继续。');
      if (blocked()) {
        $('#audio').hidden = true;
        status.textContent = '页面有弹窗，请本人处理网校提示。';
        alertTab(true);
        return;
      }
      if (v.paused && !v.ended && player(data)!==v) return pause('无法确认当前播放器，请核对讲次。');
      const message = playback.check();
      if (message!==null) {
        status.textContent = message || '正在启动播放器，等待视频开始…';
        alertTab(!!message);
        return;
      }
      if (!v.paused) {
        alertTab(false);
        const left = Math.ceil(v.duration-v.currentTime);
        status.textContent = (playback.autoMuted ? '静音播放中 · ' : '') + (data.lesson || '当前视频') +
          (Number.isFinite(left) ? ' · 剩余 ' + Math.ceil(left/60) + ' 分钟' : '');
      }
    };
    timer = setInterval(check,500);
    check();
  }
  function start(d) {
    reset();
    action.disabled = false;
    data = d;
    mode = 'running';
    fold(false);
    title.textContent = d.course || '学习中心';
    status.textContent = '正在读取网校页面…';
    if (d.view==='completion') {
      if (!handleCompletion()) pause('未找到课程完成提示，请确认页面仍显示“去考试”。');
      return;
    }
    if (d.view === 'centre') readCentre();
    if (d.view === 'directory') poll(() => {
      const items = catalogue(d.course);
      return items.length && (() => processDirectory(items));
    },'没有识别到对应课程的完整目录，请核对课程名称和讲次。');
    if (d.view === 'player' && handleCompletion()) return;
    if (d.view === 'player' && d.ended) return afterLesson();
    if (d.view === 'player') poll(() => {
      const v = player(d);
      return v && (() => listen(v));
    },'无法确认视频和所选课程一致，请检查播放器。');
  }
  function receive(msg,sender,reply) {
    if (msg.type === 'queueShow') {
      if (msg.token !== token) {
        examMode = msg.examMode;
        retry = msg.retry;
        token = msg.token;
        start(msg.data);
      }
      reply({ok:true});
    } else if (msg.type==='queueResume' && msg.token===token) {
      if (mode==='paused') start(data);
      fold(false);
      reply({ok:true});
    } else if (msg.type==='queueExamOpened' && msg.token===token) {
      status.textContent = '已打开做题窗口。若被遮挡，可在插件菜单中点“显示做题窗口”。';
      reply({ok:true});
    } else if (msg.type === 'queueDestroy') {
      destroy(msg.pauseVideo===true);
      reply({ok:true});
    } else if (msg.type === 'queueParent') {
      const ok = mode === 'moving' && !blocked() && data?.view === msg.view &&
        (msg.view === 'centre' ? centre().length : catalogue(data.course).length);
      reply({ok:!!ok});
    }
  }
  function destroy(pauseVideo=false) {
    if (destroyed) return;
    destroyed = true;
    reset(pauseVideo===true);
    window.removeEventListener('pagehide',destroy);
    host.remove();
    delete globalThis.courseQueue;
    if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(receive);
  }
  globalThis.courseQueue = {destroy};
  chrome.runtime.onMessage.addListener(receive);
  window.addEventListener('pagehide',destroy,{once:true});
})();
