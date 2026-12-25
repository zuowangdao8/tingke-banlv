// Lives in the paper document, independently of the toolbar and quiz window.
(() => {
  if (window.top!==window || !/^\/exam\/getExamNew\/?$/i.test(location.pathname)) return;
  if (globalThis.lessonExamOverlay?.isConnected) return;
  // An extension reload leaves the old DOM behind but disconnects its script.
  document.querySelector('#lesson-exam-overlay[data-extension="'+chrome.runtime.id+'"]')?.remove();
  const host = document.createElement('div');
  host.id = 'lesson-exam-overlay';
  host.dataset.extension = chrome.runtime.id;
  host.style.cssText = 'all:initial;position:fixed;top:12px;right:12px;z-index:2147483646';
  const root = host.attachShadow({mode:'closed'});
  root.innerHTML = `<style>
    section{width:min(316px,calc(100vw - 24px));font:14px/1.6 "Microsoft YaHei",sans-serif;background:#f9fcf8;color:#163f37;border-radius:14px;overflow:hidden;box-shadow:0 5px 28px #123d3740;border:1px solid #c6dfd4}
    header,footer{display:flex;align-items:center;gap:8px}header{background:#123d37;color:white;padding:10px 12px}
    b{margin-right:auto}button{font:inherit;border:0;border-radius:8px;background:#087466;color:white;cursor:pointer;padding:6px 10px}
    header button{font-size:12px;background:#ffffff20}button:disabled{opacity:.6;cursor:default}
    main{padding:12px 14px}p{margin:4px 0 12px;overflow-wrap:anywhere}#show{flex:1}
    #pause{color:#075c52;background:#e0efe9}section.folded{width:auto}[hidden]{display:none}
  </style>
  <section aria-label="听课伴侣考试浮窗">
    <header><b>听课伴侣 · 考试</b><button id="fold" aria-expanded="true">收起</button><button id="stop" hidden>停止</button></header>
    <main><strong>已进入考试页</strong><p role="status">正在连接课程队列…</p>
      <footer><button id="pause" hidden>暂停</button><button id="show" disabled>显示做题窗口</button></footer>
    </main>
  </section>`;
  const $ = s=>root.querySelector(s);
  const status = $('p'), show = $('#show'), pause = $('#pause'), stop = $('#stop');
  globalThis.lessonExamOverlay = host;
  document.documentElement.append(host);
  let revision=0;
  function render(state) {
    ++revision;
    $('strong').textContent = state.title || '已进入考试页';
    status.textContent = state.message;
    stop.hidden = !state.running;
    pause.hidden = !state.canPause;
    pause.textContent = state.paused ? '继续' : '暂停';
    show.disabled = !state.canOpen;
    show.textContent = state.running ? '显示做题窗口' : '打开做题窗口';
  }
  async function request(action) {
    const current = ++revision;
    try {
      const result = await chrome.runtime.sendMessage({type:'examOverlay',action});
      if (current!==revision) return;
      if (result?.state) render(result.state);
      else if (!result?.ok) status.textContent = '未能连接做题窗口，请核对当前试卷和插件权限。';
    } catch {
      status.textContent = '插件连接已断开，请检查扩展是否启用。';
    }
  }
  $('#fold').onclick = () => {
    const folded = $('section').classList.toggle('folded');
    $('main').hidden = folded;
    $('#fold').textContent = folded ? '展开' : '收起';
    $('#fold').setAttribute('aria-expanded',String(!folded));
  };
  show.onclick = ()=>request('show');
  pause.onclick = ()=>request(pause.textContent==='暂停'?'pause':'resume');
  stop.onclick = ()=>request('stop');
  chrome.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id===chrome.runtime.id && msg.type==='examOverlayState') render(msg.state);
  });
  window.addEventListener('pageshow',e=>{ if (e.persisted) request('attach'); });
  request('attach');
})();
