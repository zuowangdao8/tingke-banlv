// Simulate the five-second waiting period with a controlled clock in the local test page.
(() => {
  const video = document.querySelector('video');
  const button = document.getElementById('next');
  const saved = {now:Date.now, interval:window.setInterval};
  let run, now = 0, clicks = 0, count = 0;
  Date.now = () => now;
  window.setInterval = fn => { run = fn; return 0; };
  button.onclick = () => clicks++;
  Object.defineProperties(video, {
    ended: {configurable:true,writable:true,value:false},
    paused: {configurable:true,writable:true,value:false}
  });
  function check(mutate, expected = 0, prepare = () => {}) {
    clicks = 0;
    video.ended = video.paused = false;
    const helper = createLessonHelper(() => helper.destroy());
    prepare();
    if (clicks) throw Error('clicked before end ' + count);
    video.ended = video.paused = true;
    video.dispatchEvent(new Event('ended'));
    if (testPanel.querySelector('#cancel').hidden) throw Error('Missing countdown');
    const restore = mutate();
    now += 5100;
    run();
    run();
    if (clicks !== expected) throw Error('case ' + count + ': ' + clicks);
    restore?.();
    helper.destroy();
    count++;
  }
  try {
    check(() => {}, 1);
    check(() => { testPanel.querySelector('#cancel').click(); });
    check(() => { video.ended = video.paused = false; });
    check(() => { window.dispatchEvent(new Event('blur')); },1);
    check(() => { document.dispatchEvent(new Event('visibilitychange')); },1);
    check(() => {
      window.dispatchEvent(new Event('blur'));
      document.querySelector('dialog').showModal();
      return () => document.querySelector('dialog').close();
    });
    // A paused lesson never advances. Only a real end can start the countdown.
    video.paused = video.ended = false;
    clicks = 0;
    const pausedHelper = createLessonHelper(() => pausedHelper.destroy());
    video.paused = true;
    window.dispatchEvent(new Event('blur'));
    now += 10000;
    run();
    if (clicks || !testPanel.querySelector('#cancel').hidden) throw Error('advanced while paused');
    pausedHelper.destroy();
    count++;
    check(() => { button.disabled = true; return () => button.disabled = false; });
    check(() => { button.textContent = '下一题'; return () => button.textContent = '▶|'; });
    check(() => { button.style.visibility = 'hidden'; return () => button.style.visibility = ''; });
    check(() => {
      const popup = document.querySelector('dialog');
      popup.showModal();
      return () => popup.close();
    });
    check(() => {
      const clone = button.cloneNode(true);
      clone.removeAttribute('id');
      clone.onclick = button.onclick;
      button.after(clone);
      return () => clone.remove();
    });
    check(() => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:#fff';
      document.body.append(overlay);
      return () => overlay.remove();
    });
    // A player using only CSS icons, without button text or a tooltip.
    button.removeAttribute('aria-label');
    button.removeAttribute('id');
    button.textContent = '';
    button.style.cssText = 'width:48px;height:38px;vertical-align:middle';
    check(() => {button.className = 'player-next-btn'; return () => button.className = '';},1);
    check(() => {button.className = 'player-next-page'; return () => button.className = '';});
    check(() => {button.className = 'prev'; return () => button.className = '';});
    check(() => {button.textContent = '▶|'; return () => button.textContent = '';},1);
    check(() => {button.dataset.tip = '下一讲'; return () => delete button.dataset.tip;},1);
    check(() => {});
    function select() {
      testPanel.querySelector('#pick').click();
      button.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}));
      if (testPanel.querySelector('#pick').textContent !== '清除指定') throw Error('icon selection failed');
    }
    check(() => {},1,select);
    check(() => {button.disabled = true; return () => button.disabled = false;},0,select);
    check(() => {button.textContent = '签到'; return () => button.textContent = '';},0,select);
    check(() => {},0,() => {select(); testPanel.querySelector('#pick').click();});
    check(() => {},0,() => {
      testPanel.querySelector('#pick').click();
      const pause = document.getElementById('play');
      pause.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}));
      if (testPanel.querySelector('#pick').textContent === '清除指定') throw Error('selected play button');
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    });
    button.id = 'next';
    button.textContent = '▶|';
    button.setAttribute('aria-label','下一讲');
    button.removeAttribute('style');
    // Exercise the actual single-course startup, including the nested icon case.
    const r=video.getBoundingClientRect();
    const overlay=document.createElement('button');
    overlay.style.cssText='position:fixed;width:50px;height:50px;padding:0;z-index:100;left:'+
      (r.left+r.width/2-25)+'px;top:'+(r.top+r.height/2-25)+'px';
    overlay.innerHTML='<span class="play">▶</span>';
    document.body.append(overlay);
    video.ended=false;
    video.paused=true;
    let native=0;
    video.play=async()=>{native++;};
    for (const [label,expected] of [['继续播放',1],['签到',0],['下一讲',0],['播放视频',1]]) {
      let presses=0;
      native=0;
      video.paused=true;
      overlay.setAttribute('aria-label',label);
      overlay.onclick=()=>{presses++;video.paused=false;video.dispatchEvent(new Event('playing'));};
      const helper=createLessonHelper(()=>helper.destroy(),true);
      now+=600;run();
      now+=2000;run();
      if (presses!==expected || native) throw Error('play control '+label+' '+presses+'/'+native);
      helper.destroy();
      count++;
    }
    video.paused=true;
    overlay.hidden=true;
    let restarts=0;
    overlay.onclick=()=>{restarts++;video.paused=false;video.dispatchEvent(new Event('playing'));};
    const recurring=createLessonHelper(()=>recurring.destroy(),true);
    for (let i=1;i<=3;i++) {
      now+=18000;run();
      overlay.hidden=false;
      now+=2000;run();
      if (restarts!==i) throw Error('missed reappearance '+i);
      overlay.hidden=true;
      video.paused=true;
      video.dispatchEvent(new Event('pause'));
      count++;
    }
    recurring.destroy();
    overlay.remove();
    delete video.play;
    document.body.dataset.checks = String(count);
  } catch (error) {
    document.body.dataset.checks = error.message;
  } finally {
    Date.now = saved.now;
    window.setInterval = saved.interval;
    button.onclick = null;
    delete video.ended;
    delete video.paused;
    delete video.play;
  }
})();
