// Shared by single-course playback and the course queue.
(() => {
  const playLabel = /^(?:(?:开始|继续|恢复)?播放(?:视频|课程)?|播放课件|play(?:video)?|resume(?:video)?|[▶►▷]️?)$/i;
  const playClass = /^(?:(?:vjs|prism|jw|dplayer|player|video|cc|xgplayer|chimee)[_-]?)?(?:(?:big|large|center|start)[_-]?)?play(?:[_-]?(?:btn|button|icon|big|center|large))?$/i;
  const excluded = 'form,input,[disabled],[aria-disabled=true],[inert],.disabled,.is-disabled,[contenteditable],dialog,[role=dialog],[role=alertdialog],[aria-modal=true]';

  function frameVisible(doc,x,y) {
    for (let d=doc;d!==document;) {
      const frame = d.defaultView.frameElement;
      if (!frame) return false;
      const box = frame.getBoundingClientRect();
      d = frame.ownerDocument;
      x += box.left+frame.clientLeft;
      y += box.top+frame.clientTop;
      if (d.elementFromPoint(x,y)!==frame) return false;
    }
    return true;
  }

  function clickPicture(video) {
    const doc = video.ownerDocument, r = video.getBoundingClientRect();
    const x = r.left+r.width/2, y = r.top+r.height/2;
    // Only the video itself may receive the fallback click, never a layer
    // covering it or a control elsewhere on the page.
    if (r.width<80 || r.height<60 || doc.elementFromPoint(x,y)!==video ||
        video.closest(excluded+',a,button,[role=button]') || !frameVisible(doc,x,y)) return false;
    video.dispatchEvent(new doc.defaultView.MouseEvent('click',{
      view:doc.defaultView,bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,detail:1
    }));
    return true;
  }

  function controlAt(video,x,y,expected) {
    const doc = video.ownerDocument;
    const rect = video.getBoundingClientRect();
    const hit = doc.elementFromPoint(x,y);
    if (expected && !expected.contains(hit)) return null;
    if (!hit || hit===video) return null;
    if (hit.closest(excluded)) return false;
    const link = hit.closest('a[href]');
    if (link && (link.target || link.hasAttribute('download') ||
        !/^(?:#|javascript:\s*(?:void\(0\))?;?)$/i.test(link.getAttribute('href').trim()))) return false;
    if (!frameVisible(doc,x,y)) return null;
    const control = hit.closest('button,a,[role=button]') || expected || hit;
    for (let el=control;el && !el.contains(video);el=el.parentElement) {
      if (typeof el.click!=='function') continue;
      const box = el.getBoundingClientRect();
      if (box.width>Math.min(220,rect.width*0.6) || box.height>Math.min(220,rect.height*0.85)) break;
      const labels = [el.getAttribute('aria-label'),el.title,el.alt,el.getAttribute('data-tip'),el.innerText]
        .filter(Boolean).map(s=>s.replace(/\s/g,'')).filter(Boolean);
      if (labels.some(s=>/签到|验证|答题|考试|购买|支付|提交|报名|下一|上[一节]|暂停|重播|广告|pause|replay|next/i.test(s))) return false;
      const named = [el.id,...el.classList].some(s=>playClass.test(s)) || el.matches('xg-start,.videoModule .playPanel .vmPlay') ||
        /[/]bigPlayBtn\.png[?")]/i.test(doc.defaultView.getComputedStyle(el).backgroundImage);
      if (!named && !labels.some(s=>playLabel.test(s))) continue;
      if (el.querySelector('button,a,input,textarea,select,iframe,[role=button]') ||
          !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return null;
      return el;
    }
    return null;
  }

  function playControl(video) {
    const rect = video.getBoundingClientRect();
    if (rect.width<80 || rect.height<60) return null;
    const center = controlAt(video,rect.left+rect.width/2,rect.top+rect.height/2);
    if (center!==null) return center;
    // The course player's overlay is centred on its container, which can
    // include black bars or a sidebar. Check its own position as well.
    const root = video.parentElement?.closest('.videoModule,.video-js,.prism-player,.xgplayer') || video.parentElement;
    if (!root || root.querySelectorAll('video').length!==1) return null;
    for (const selector of ['.bigPlayBtn,.vjs-big-play-button,.prism-big-play-btn,xg-start','.videoModule .playPanel .vmPlay']) {
      const found = [...root.querySelectorAll(selector)].filter(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
      if (found.length!==1) continue;
      const el = found[0], b = el.getBoundingClientRect();
      const x=b.left+b.width/2, y=b.top+b.height/2;
      if (!b.width || !b.height || x<rect.left || x>rect.right || y<rect.top || y>rect.bottom+60) continue;
      const target = controlAt(video,x,y,el);
      if (target!==null) return target;
    }
    return null;
  }

  // A single-course player can reuse the video element for the next lesson.
  const mutedByHelper = new WeakSet();
  globalThis.createLessonPlayback = (video,stillCurrent=()=>true,audioButton) => {
    const doc = video.ownerDocument;
    const events = new AbortController();
    const options = {capture:true,signal:events.signal};
    let played = !video.paused, paused = video.paused, manual = false;
    let pausedAt = Date.now(), lastInput = -Infinity, nextTry = pausedAt+400;
    let clicked = null, requested = false, error = '';
    let triedMuted = false, needsGesture = false, playAttempt = 0;
    let position = video.currentTime, progressAt = pausedAt, pictureTried = false;
    const pauseDelay = 2000, stallDelay = 6000;
    function updateAudio() {
      if (!video.muted) mutedByHelper.delete(video);
      if (!audioButton) return;
      const label = video.ended || manual ? '' : needsGesture && video.paused ? '点击播放' :
        !video.paused && mutedByHelper.has(video) ? '开启声音' : '';
      if (label && audioButton.textContent!==label) audioButton.textContent = label;
      audioButton.hidden = !label;
    }
    function requestPlay(mute=false,byUser=false) {
      const id = ++playAttempt;
      requested = true;
      error = '';
      nextTry = Date.now()+1500;
      if (mute) {
        triedMuted = true;
        mutedByHelper.add(video);
        video.muted = true;
      }
      video.play().catch(e=>{
        if (events.signal.aborted || id!==playAttempt || !video.paused) return;
        if (mute && mutedByHelper.delete(video)) video.muted = false;
        error = e.name;
        needsGesture = mute || byUser || (error==='NotAllowedError' && (video.muted || triedMuted));
        nextTry = 0;
        updateAudio();
      });
    }
    audioButton?.addEventListener('click',()=>{
      if (audioButton.hidden || video.ended || manual || !stillCurrent()) return;
      // Use the click itself, without an intervening asynchronous operation.
      if (mutedByHelper.delete(video)) video.muted = false;
      needsGesture = false;
      requestPlay(false,true);
      updateAudio();
    },options);
    video.addEventListener('volumechange',updateAudio,options);
    video.addEventListener('ended',updateAudio,options);
    // Only a real interaction with the player should hold a user pause.
    function input(e) {
      if (!e.isTrusted || video.paused) return;
      if (e.type==='keydown') {
        if (!['Space','KeyK','MediaPlayPause','Enter'].includes(e.code)) return;
      } else {
        const b = video.getBoundingClientRect();
        if (e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom+60) return;
      }
      lastInput = Date.now();
    }
    function playing() {
      if (video.paused) return;
      if (paused) progressAt = Date.now();
      paused = manual = false;
      needsGesture = false;
      played = true;
    }
    function onPause() {
      if (paused || !video.paused) return;
      paused = true;
      pausedAt = Date.now();
      manual = pausedAt-lastInput<1200;
      clicked = null;
      playAttempt++;
      triedMuted = needsGesture = false;
      requested = false;
      error = '';
      nextTry = pausedAt+400;
    }
    for (const name of ['pointerdown','click','keydown']) doc.addEventListener(name,input,options);
    video.addEventListener('playing',playing,options);
    video.addEventListener('pause',onPause,options);
    return {
      get started() { return played; },
      get autoMuted() { return video.muted && mutedByHelper.has(video); },
      destroy() {
        events.abort();
        if (audioButton) audioButton.hidden = true;
        if (video.paused && mutedByHelper.delete(video)) video.muted = false;
      },
      check() {
        if (video.ended) return '本讲已经结束，请核对课程目录。';
        const now = Date.now();
        if (video.paused) onPause();
        else playing();
        updateAudio();
        if (video.currentTime!==position || video.seeking) {
          position = video.currentTime;
          progressAt = now;
          if (!video.paused && !video.seeking) {
            pictureTried = false;
            clicked = null;
          }
        }
        if (manual) return '已保留手动暂停，点播放后会继续连播。';
        if (video.seeking) return '正在定位播放进度…';
        if (!video.paused && video.readyState<3) {
          progressAt = now;
          return '视频正在缓冲，等待数据加载。';
        }
        if (!video.paused) {
          if (now-progressAt<stallDelay) return null;
          if (now-lastInput<pauseDelay || !stillCurrent()) return null;
        }
        if (now<nextTry) return clicked ? '已点击播放，正在等待视频开始…' : '';
        const button = playControl(video);
        if (button===false) return '播放区域有其他控件，请先检查网校提示。';
        if (video.paused && needsGesture) return '浏览器需要本人操作，请点下方的“点击播放”。';
        if (video.paused && error==='NotAllowedError' && !video.muted && !triedMuted && stillCurrent()) {
          requestPlay(true);
          return '浏览器限制有声自动播放，正在尝试静音播放…';
        }
        if (!button && clicked) {
          // A disappearing button often means its previous click worked.
          // Give the player time to start before considering a second action.
          clicked = null;
          progressAt = now;
        }
        // Keep watching for later appearances, even after a failed play()
        // or an earlier successful start. Don't toggle a persistent button.
        if (button && clicked!==button) {
          clicked = button;
          nextTry = now+1500;
          button.click();
          return '已点击播放，正在等待视频开始…';
        }
        if (video.paused && video.readyState<2 && video.networkState===2 && played) {
          progressAt = now;
          return '视频正在缓冲，等待数据加载。';
        }
        if (!button && !pictureTried && now-Math.max(pausedAt,progressAt)>=pauseDelay) {
          if (!clickPicture(video)) return '画面被遮挡或不在可见区域，等待恢复。';
          pictureTried = true;
          nextTry = now+1000;
          return '进度停住，已点击视频画面，正在核对播放进度…';
        }
        if (!video.paused) return '播放进度仍未更新，请检查播放器。';
        if (!requested && (!played || clicked || pictureTried) && (video.readyState>=1 || video.currentSrc || video.src || video.querySelector('source[src]'))) {
          requestPlay();
          return '';
        }
        if (clicked) return '已点击播放键，播放器仍未开始。请检查网校提示。';
        if (pictureTried) return '已点过视频画面，仍未播放，请检查播放器。';
        if (played || now-pausedAt>15000) return '尚未识别到播放键，正在继续检测。';
        return '';
      }
    };
  };
})();
