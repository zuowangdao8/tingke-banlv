// Runs in the extension's isolated world, or in the offline demonstration.
globalThis.createLessonHelper = function createLessonHelper(close,autoStart=false) {
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;right:16px;top:14px;z-index:2147483646';
  const root = host.attachShadow({mode:'closed'});
  root.innerHTML = '<style>' +
    'section{background:#123d37;color:#f6fffc;font:13px/1.6 "Microsoft YaHei",sans-serif;border-radius:14px;padding:12px 15px;width:min(264px,calc(100vw - 64px));box-shadow:0 6px 30px #00191235}' +
    'header{display:flex;align-items:center;gap:8px}b{margin-right:auto}i{width:8px;height:8px;background:#8df0bf;border-radius:100%}' +
    'button{cursor:pointer;color:inherit;border:0;font:inherit;background:#ffffff17;border-radius:7px;padding:4px 9px}button:hover{background:#ffffff35}' +
    'p{margin:9px 0 0;color:#dbf2e9}#cancel,#audio{margin-top:10px;background:#baf4ce;color:#123d37;width:100%}section.small #audio{display:none}' +
    'footer{margin-top:9px;display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;color:#baf4ce}' +
    'footer[hidden],section.small footer{display:none}section.small{width:auto;padding:7px 10px}section.small p,section.small #off{display:none}' +
    '</style><section><header><i></i><b>听课伴侣</b><button id="fold">收起</button><button id="off">关闭</button></header>' +
    '<p role="status"></p><button hidden id="audio"></button><button hidden id="cancel">取消本次切换</button>' +
    '<footer hidden><span></span><button id="pick">指定下一讲</button></footer></section>';
  document.documentElement.append(host);
  const panel = root.querySelector('section');
  const status = root.querySelector('p');
  const cancel = root.querySelector('#cancel');
  const audio = root.querySelector('#audio');
  const fold = root.querySelector('#fold');
  const tools = root.querySelector('footer');
  const hint = tools.querySelector('span');
  const pick = root.querySelector('#pick');
  function compact(value) {
    panel.classList.toggle('small', value);
    fold.textContent = value ? '展开' : '收起';
  }
  fold.onclick = () => compact(!panel.classList.contains('small'));
  root.querySelector('#off').onclick = close;
  const reminder = '【请查看课程】';
  let markedTitle = null;
  function markTab(needed) {
    if (!needed || foreground()) {
      if (markedTitle && document.title === markedTitle) document.title = markedTitle.slice(reminder.length);
      markedTitle = null;
    } else if (!markedTitle && !document.title.startsWith(reminder)) {
      markedTitle = reminder + document.title;
      document.title = markedTitle;
    }
  }
  function say(message, alert = false, needsAttention = alert) {
    if (status.textContent !== message) status.textContent = message;
    markTab(needsAttention);
    if (alert) compact(false);
  }

  function visible(el) {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    if (el.checkVisibility) return el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true});
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.visibility === 'visible' && style.opacity !== '0';
  }
  function pages(doc = document) {
    const found = [doc];
    for (const frame of doc.querySelectorAll('iframe')) {
      if (visible(frame) && frame.contentDocument) found.push(...pages(frame.contentDocument));
    }
    return found;
  }
  function videos(docs) {
    return docs.flatMap(d => Array.from(d.querySelectorAll('video'))).filter(visible);
  }
  function dialog(docs) {
    const selector = 'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],' +
      '.layui-layer,.el-dialog__wrapper,.ant-modal-wrap,.modal.show,.modal.in,.ui-dialog,.vjs-modal-dialog';
    return docs.some(d => Array.from(d.querySelectorAll(selector)).some(visible));
  }
  function canClick(el) {
    if (!visible(el) || el.closest('[disabled],[inert],[aria-disabled="true"],.disabled,.is-disabled,[contenteditable]')) return false;
    if (el.form && el.type === 'submit') return false;
    const link = el.closest('a[href]');
    if (link && (link.target && link.target !== '_self' || link.hasAttribute('download') ||
        (link.origin !== location.origin && !/^javascript:\s*void\(0\);?$/i.test(link.href)))) return false;
    // Check the centre of the control and each containing frame for overlays.
    let doc = el.ownerDocument;
    const box = el.getBoundingClientRect();
    let x = box.left + box.width / 2, y = box.top + box.height / 2;
    for (;;) {
      if (!el.contains(doc.elementFromPoint(x, y))) return false;
      if (doc === document) return true;
      el = doc.defaultView.frameElement;
      if (!el) return false;
      const r = el.getBoundingClientRect();
      x += r.left + el.clientLeft;
      y += r.top + el.clientTop;
      doc = el.ownerDocument;
    }
  }
  const exact = /^(?:(?:播放)?下一(?:讲|节课?|课|集|视频|个视频|个课时|课时)|next(?:lesson|video|episode|chapter)?)(?:[>›»→]+)?$/i;
  const control = 'button,a,[role=button],input[type=button]';
  const selector = control + ',[title],[aria-label],[data-title],[data-tip],[class*="next" i],[id*="next" i]';
  function labels(el) {
    return [el.title,el.getAttribute('aria-label'),el.getAttribute('data-title'),el.getAttribute('data-tip'),
      el.tagName === 'INPUT' ? el.value : el.textContent].filter(s => typeof s === 'string')
      .map(s => s.replace(/\s/g,'')).filter(Boolean);
  }
  function safe(el) {
    return typeof el?.click === 'function' && !el.closest('form,[role="dialog"],[role="alertdialog"]') &&
      !/提交|签到|考试|答题|验证|购买|支付|测验|练习|下一题|上一|快进|快退|暂停|重播|目录|小节|previous|rewind|pause/i.test(labels(el).join(' ')) &&
      canClick(el);
  }
  // A compact control along the lower left edge of the currently playing video.
  // Position only limits which icons qualify. It never decides what to click.
  function inBar(el, video) {
    if (!video || el.ownerDocument !== video.ownerDocument || !visible(el)) return false;
    const box = el.getBoundingClientRect(), rect = video.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    return box.width >= 8 && box.width <= 130 && box.height >= 8 && box.height <= 100 &&
      x >= rect.left - rect.width * .18 && x <= rect.left + rect.width * .55 &&
      y >= rect.bottom - Math.min(115,rect.height * .4) && y <= rect.bottom + 96;
  }
  function iconName(el) {
    return (el.id + ' ' + (el.getAttribute('class') || '')).replace(/([a-z])([A-Z])/g,'$1-$2');
  }
  function iconAllowed(el, video) {
    if (!inBar(el, video)) return false;
    if (/(?:^|[-_\s])(prev(?:ious)?|back|pause|replay|seek|forward|rewind|volume|setting|quiz|exam|submit|chapter-list)(?:$|[-_\s])/i.test(iconName(el))) return false;
    return labels(el).every(s => exact.test(s) || !/[a-z0-9\u4e00-\u9fff]/i.test(s));
  }
  function nextButton(docs, video) {
    if (chosen) return iconAllowed(chosen,video) && safe(chosen) ? chosen : null;
    const candidates = new Set();
    for (const doc of docs) {
      for (const el of doc.querySelectorAll(selector)) {
        const target = el.closest(control) || el;
        const names = labels(el);
        const named = names.some(s => exact.test(s));
        const icon = /(?:^|[-_\s])(?:play-?)?next(?:[-_]?(?:lesson|video|episode|lecture|chapter|play|btn|button|icon))?(?:$|[\s]|[-_](?:btn|button|icon|control)(?:$|\s))/i.test(iconName(el)) ||
          names.some(s => /^(?:⏭\uFE0F?|[▶►][|丨▏])$/.test(s));
        if (!named && !(icon && iconAllowed(target,video))) continue;
        if (safe(target)) candidates.add(target);
      }
    }
    return candidates.size === 1 ? [...candidates][0] : null;
  }

  let current = null, wait = null, switched = null, ended = null;
  let playback;
  let chosen = null, picking = null, hovered = null;
  function track(e) {
    hovered = e.target;
  }
  function stopPicking() {
    for (const doc of picking || []) {
      doc.removeEventListener('pointermove',track,true);
      doc.removeEventListener('keydown',selectIcon,true);
    }
    picking = hovered = null;
    pick.textContent = chosen ? '清除指定' : '指定下一讲';
  }
  function selectIcon(e) {
    if (e.key === 'Escape') return stopPicking();
    if (e.key !== 'Shift' || e.repeat) return;
    const el = hovered?.closest?.(control) || hovered?.closest?.('i,span,div,li,img');
    if (!el || !current || dialog(picking) || !iconAllowed(el,current) || !safe(el)) {
      return say('没选中。请指向播放器左下角的 ▶| 图标，再按 Shift。');
    }
    chosen = el;
    stopPicking();
    hint.textContent = '已指定下一讲';
    say('已记住本页图标，播完后才会切换。');
  }
  pick.onclick = () => {
    if (picking) return stopPicking();
    if (chosen) {
      chosen = null;
      stopPicking();
      hint.textContent = '已清除指定';
      return;
    }
    if (!current || wait || switched || dialog(pages())) return;
    picking = pages();
    for (const doc of picking) {
      doc.addEventListener('pointermove',track,true);
      doc.addEventListener('keydown',selectIcon,true);
    }
    pick.textContent = '取消指定';
    hint.textContent = '按 Esc 可取消';
    say('鼠标移到暂停键右侧的 ▶| 上，按一下 Shift 键。无需点击图标。',true);
  };
  const src = v => v.currentSrc || v.src;
  function cancelSwitch(message) {
    wait = switched = null;
    cancel.hidden = true;
    say(message, true);
  }
  cancel.onclick = () => cancelSwitch('已取消。请手动选课，下一讲仍会监听。');
  function foreground() {
    return document.visibilityState === 'visible' && document.hasFocus();
  }
  function focusChanged() {
    if (foreground()) markTab(false);
    else if (picking) stopPicking();
  }
  document.addEventListener('visibilitychange', focusChanged);
  window.addEventListener('blur', focusChanged);
  window.addEventListener('focus', focusChanged);
  function countdown() {
    if (!wait) return;
    const docs = pages();
    const {video, source, until, url} = wait;
    if (!video.ended || src(video) !== source || location.href !== url ||
        !videos(docs).includes(video) || videos(docs).some(v => !v.paused && v !== video)) {
      return cancelSwitch('播放器已变化，本次不再切课。');
    }
    if (dialog(docs)) return cancelSwitch('页面有弹窗，请先处理，再手动继续。');
    const seconds = Math.ceil((until - Date.now()) / 1000);
    if (seconds > 0) {
      say('本讲已播完，' + seconds + ' 秒后尝试切换下一讲。');
      return;
    }
    const button = nextButton(docs, video);
    if (!button) return cancelSwitch('未找到唯一可用的“下一讲”。请用右侧“目录”核对进度，手动选课。若已到末讲，请查看网校学习记录。');
    wait = null;
    cancel.hidden = true;
    switched = {video, source, limit:Date.now() + 12000};
    say('已点击下一讲，等待视频加载…');
    button.click();
  }
  function finish() {
    const video = current;
    if (!video?.ended || ended === video || !visible(video)) return;
    stopPicking();
    tools.hidden = true;
    ended = video;
    wait = {video, source:src(video), url:location.href, until:Date.now() + 5000};
    cancel.hidden = false;
    compact(false);
    countdown();
  }
  function bind(video) {
    if (current === video) return;
    if (playback && current && !current.isConnected) autoStart = true;
    playback?.destroy();
    playback = null;
    current?.removeEventListener('ended', finish);
    current = video;
    current?.addEventListener('ended', finish);
    ended = null;
  }
  function tick() {
    if (document.body?.innerText.replace(/\s/g,'').includes('不能同时学习多门课程')) {
      if (wait) cancelSwitch('网校提示不能同时学习多门课程。');
      return say('网校提示不能同时学习多门课程。请打开插件，点“关闭其他听课页并重试”。');
    }
    if (wait) return countdown();
    const docs = pages();
    const list = videos(docs);
    const playing = list.filter(v => !v.paused && !v.ended);
    const video = playing.length === 1 ? playing[0] : list.length === 1 ? list[0] : null;
    bind(video);
    if (picking && (!video || dialog(docs))) stopPicking();
    if (picking) return;
    tools.hidden = !video || !!switched;
    if (video && !switched) {
      const available = nextButton(docs,video);
      const message = chosen ? (available ? '已指定下一讲' : '指定图标不可用') :
        (available ? '已识别下一讲' : '请显示播放栏或指定图标');
      if (hint.textContent !== message) hint.textContent = message;
    }
    if (switched) {
      if (dialog(docs)) return cancelSwitch('请先处理弹窗，再手动播放。');
      if (Date.now() > switched.limit) return cancelSwitch('未检测到新视频。请检查网校提示，手动播放下一讲。');
      if (!video || video.ended) return;
      if (video.paused && video === switched.video && src(video) === switched.source) return;
      playback?.destroy();
      playback = null;
      autoStart = true;
      switched = null;
    }
    if (!video) return say(list.length ? '检测到多个视频，请只播放一讲。' : '请从“学习中心”点“开始学习”，再点第 01 讲右侧的播放键，到视频页开启助手。');
    if (video.ended) {
      if (ended !== video) say('当前视频已结束，请手动选择下一讲。');
      return;
    }
    ended = null;
    if (video.error) return say('视频加载失败，请检查网校播放器。', true);
    if (dialog(docs)) {
      audio.hidden = true;
      return say('页面有弹窗，请本人处理网校提示。',false,true);
    }
    if (autoStart) {
      playback = globalThis.createLessonPlayback(video,()=>current===video && visible(video) && !dialog(pages()),audio);
      autoStart = false;
    }
    if (playback) {
      const message = playback.check();
      if (message!==null) return say(message || '正在启动播放器，等待视频开始…',false,!!message);
    } else if (video.paused) {
      return say('视频已暂停，请检查网校提示，或点击播放继续。',false,true);
    }
    const left = Math.ceil(video.duration - video.currentTime);
    const time = Number.isFinite(left) && left >= 0
      ? Math.floor(left / 60) + ' 分 ' + String(left % 60).padStart(2, '0') + ' 秒' : '计算中';
    say('本讲剩余 ' + time + (playback?.autoMuted ? ' · 静音播放中' : ' · 后台连播已开'));
  }
  tick();
  const timer = setInterval(tick, 500);
  return {
    destroy(pauseVideo=false) {
      stopPicking();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', focusChanged);
      window.removeEventListener('blur', focusChanged);
      window.removeEventListener('focus', focusChanged);
      markTab(false);
      if (pauseVideo && current && !current.ended) current.pause();
      bind(null);
      host.remove();
    }
  };
};
