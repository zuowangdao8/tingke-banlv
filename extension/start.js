(() => {
  if (globalThis.lessonController || location.protocol !== 'https:' ||
      !/(^|\.)chinaacc\.com$/i.test(location.hostname)) return;
  function stop(pauseVideo=false) {
    globalThis.lessonController?.destroy(pauseVideo===true);
    delete globalThis.lessonController;
    window.removeEventListener('pagehide',stop);
    if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(receive);
  }
  function receive(message) {
    if (message.type === 'stop') stop(message.pauseVideo);
  }
  chrome.runtime.onMessage.addListener(receive);
  globalThis.lessonController = globalThis.createLessonHelper(() => {
    stop(true);
    if (chrome.runtime?.id) chrome.runtime.sendMessage({type:'close'}).catch(() => {});
  },true);
  window.addEventListener('pagehide', stop, {once:true});
})();
