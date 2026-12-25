// Run the real extension in a temporary profile, substituting a loopback school.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdtempSync,cpSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const temp = mkdtempSync(join(tmpdir(),'lesson-flow-'));
const folder = join(temp,'extension');
cpSync('extension',folder,{recursive:true});
const id = [...createHash('sha256').update(folder,'utf16le').digest('hex').slice(0,32)]
  .map(c => String.fromCharCode(97+parseInt(c,16))).join('');
const trace = [];
const exam = process.argv.includes('--exam');
const completion = process.argv.includes('--completion');
const movedCentre = process.argv.includes('--moved-centre');
const handoff = process.argv.includes('--handoff');
const letterSheet = process.argv.includes('--letter-sheet');
const changedConfirm = process.argv.includes('--changed-confirm');
const inlineConfirm = changedConfirm || process.argv.includes('--inline-confirm');
const passResult = process.argv.includes('--pass-result');
const nativeScore = process.argv.includes('--native-score');
const closeAfterScore = process.argv.includes('--close-after-score');
const closeQuiz = process.argv.includes('--close-quiz');
let delayedUpdates = process.argv.includes('--slow-result') ? 2 : 0;
const scroll = process.argv.includes('--scroll');
const gated = process.argv.includes('--gated');
const paperLink = process.argv.includes('--paper-link');
const manualLink = process.argv.includes('--manual-link');
const overlay = process.argv.includes('--overlay');
const badLetters = process.argv.includes('--bad-letters');
const duplicate = process.argv.includes('--duplicate');
const quick = process.argv.includes('--quick');
const from = process.argv.find(s=>s.startsWith('--from='))?.slice(7);
const cleanup = from==='cleanup';
const standalone = process.argv.includes('--standalone');
const redo = process.argv.includes('--redo');
const filled = process.argv.includes('--filled');
const continuePlan = process.argv.includes('--continue-plan');
const unresolved = process.argv.includes('--unresolved');
const resumeVideo = process.argv.includes('--resume-video');
const wrongSwitch = process.argv.includes('--wrong-switch');
const autoSwitch = wrongSwitch || process.argv.includes('--auto-switch');
const restricted = process.argv.includes('--restricted');
const stopAt = process.argv.find(s=>s.startsWith('--stop='))?.slice(7);
const single = stopAt==='single' || stopAt==='single-menu';
const searchOnly = process.argv.includes('--search');
const incomplete = process.argv.includes('--incomplete');
const submitted = new Set();
const retry = process.argv.includes('--retry');
const exhausted = process.argv.includes('--exhausted');
const unknown = process.argv.includes('--unknown');
const pending = process.argv.includes('--pending');
const conflict = process.argv.includes('--conflict');
const halt = exhausted || unknown || pending || conflict;
let failed = false;
const remaining = unknown ? '' : '剩余考试次数：'+(exhausted?0:1)+'次';
const stale = process.argv.includes('--stale');
const verify = process.argv.includes('--verify');
const multi = process.argv.includes('--pages');
const ajax = process.argv.includes('--ajax');
const stuck = process.argv.includes('--stuck');
const collect = process.argv.includes('--collect');
const numeric = process.argv.includes('--numeric');
const loop = process.argv.includes('--loop');
const done = new Set(['A1','C1']);
if (autoSwitch) done.delete('A1');
const video = readFileSync('tests/sound.webm');
let hold, finished = false;
const server = createServer(async (req,res) => {
  const u = new URL(req.url,'http://127.0.0.1');
  const page = u.pathname==='/exam/getExamNew'?'exam':u.pathname==='/learningCenter'?'centre':u.pathname.slice(1);
  const key = u.searchParams.get('k');
  if (page==='mcp' || page==='chat/completions') {
    let body = '';
    for await (const chunk of req) body+=chunk;
    trace.push(page);
    if (page==='mcp') {
      assert.equal(req.headers.authorization,undefined);
      if (letterSheet && from) {
        const stem = JSON.parse(body).params.arguments.query.split(' ')[0];
        const text = stem+' 正确答案：'+(stem.startsWith('月球')?'地球':'对');
        return res.end(JSON.stringify({result:{structuredContent:{results:[{title:'模拟',url:'https://example.org/test',text}]}}}));
      }
      return res.end(JSON.stringify({result:{structuredContent:{results:[{
        title:'模拟',url:'https://example.org/test',text:'月球绕什么星球公转？ A.地球 B.太阳 正确答案：'+(retry && !failed?'B':'A')
      }]}}}));
    }
    assert.equal(req.headers.authorization,'Bearer local-test');
    if (letterSheet) {
      const rows = JSON.parse(JSON.parse(body).messages[1].content);
      for (const q of rows) {
        if (q.stem.startsWith('月球')) {
          assert.deepEqual(q.options,['A. 太阳','B. 地球','C. 水星','D. 金星']);
          assert.match(q.stem,/^月球绕什么星球公转？[1-5]$/);
          if (badLetters) assert.notEqual(q.stem,'月球绕什么星球公转？2');
        } else {
          assert.match(q.stem,/^判断月球是卫星。[1-5]$/);
          assert.deepEqual(q.options,['A. 对','B. 错']);
        }
      }
      const answers=rows.map(q=>({id:q.id,answer:q.stem.startsWith('月球')?'B':'A'}));
      if (unresolved && rows[0].id===1) answers[0].answer='';
      return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({answers})}}]}));
    }
    return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({answers:[{id:1,answer:retry && !failed?'A':'B'}]})}}]}));
  }
  if (page==='submit') {
    trace.push('submit'+key);
    if (submitted.has(key) || u.searchParams.get('value')!==(letterSheet?'BBBBBAAAAA':retry && key==='A'?'A':'B')) trace.push('error-submit');
    if (retry && key==='A' && !failed) {
      failed = true;
      return res.end();
    }
    submitted.add(key);
    if (closeQuiz) await new Promise(resolve=>setTimeout(resolve,900));
    return res.end();
  }
  if (page === 'hold') {
    hold = res;
    return;
  }
  if (page === 'clip') {
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    if (resumeVideo && range) {
      const from = Number(range[1]), to = range[2] ? Number(range[2]) : video.length-1;
      res.writeHead(206,{'Content-Type':'video/webm','Accept-Ranges':'bytes','Content-Length':to-from+1,
        'Content-Range':'bytes '+from+'-'+to+'/'+video.length});
      return res.end(video.subarray(from,to+1));
    }
    res.writeHead(200,{'Content-Type':'video/webm','Content-Length':video.length});
    return res.end(video);
  }
  if (page === 'trace') {
    trace.push(key);
    if (!stale && key.startsWith('ended')) done.add(key.slice(5));
    if (key === 'success' || key.startsWith('error')) {
      finished = true;
      hold?.end();
    }
    return res.end();
  }
  let html = '';
  if (page === 'centre') {
    const p = Number(u.searchParams.get('p')) || 1;
    html = '<main><h1>学习中心</h1>2026年学习截止时间 学习总学分进度：0/60 学习状态 考试状态<table>';
    for (const c of multi ? [['A'],['A','B'],['C','D']][p-1] : ['A','B','C','D']) {
      const passed = done.has(c+(c==='A'?3:1));
      const syncing = c==='A' && submitted.has(c) && delayedUpdates>0;
      if (syncing) { delayedUpdates--; trace.push('syncing'); }
      html += '<tr><td>专业</td><td>课程'+c+'</td><td>'+(passed?0:10)+'/10分钟</td><td>'+(passed?1:0)+'/1学分</td><td>老师</td><td><button>练习题</button></td><td>'+
        (passed?'已完成':movedCentre && c==='A' ? '<button onclick="window.open(\'/directory?k=A\')">开始学习</button>' :
          '<button onclick="location.href=\'/directory?k='+c+'\'">开始学习</button>')+
        '</td><td>'+(syncing?'成绩待公布':submitted.has(c)?(passResult?'考试通过 查看成绩':'考试已通过'):failed && c==='A' ?
          (conflict?'考试已通过':pending?'成绩待公布':'考试未通过')+remaining+'<button onclick="location.href=\'/exam?k=A\'">重新考试</button>' :
          '<button onclick="'+(c==='B'?"window.open(\'/exam?k=B\')":"location.href=\'/exam?k="+c+"\'")+'">进入考试</button>')+'</td></tr>';
    }
    html += '</table>';
    if (nativeScore) html = html.replaceAll('已完成','完成学习').replaceAll('考试已通过','已通过');
    if (u.pathname==='/learningCenter') html=html.replace('2026年学习截止时间','');
    if (multi) {
      trace.push('page'+p);
      const go = (n,label) => {
        const target = loop && p===2 && n===3 ? 1 : n;
        return '<button '+(n<1||n>3?'disabled':'')+' onclick="flip('+target+')">'+label+'</button>';
      };
      html += '<nav class="pagination">'+(numeric?'':go(p-1,'上一页'))+
        [1,2,3].map(n => n===p?'<span class="current">'+p+'</span>':go(n,n)).join('')+
        (numeric?'':go(p+1,'下一页'))+'<span>共3页</span></nav>';
    }
    html += '</main><script>function flip(n){const url="/centre?p="+n;'+
      (stuck?'return;':ajax?'setTimeout(async()=>{const html=await(await fetch(url)).text();document.querySelector("main").innerHTML=new DOMParser().parseFromString(html,"text/html").querySelector("main").innerHTML},350);':'location.href=url;')+
      '}</script>';
  } else if (page === 'bridge') {
    if (key==='A') await new Promise(resolve=>setTimeout(resolve,13000));
    html = '<h1>其他课程考试</h1><input type=radio><input type=radio><p>正在进入考试</p>'+
      '<script>setTimeout(()=>location.replace("/exam?k='+key+'"),1200)</script>';
  } else if (page === 'exam/result') {
    html = '<h1>考试结果</h1><p>恭喜您，您已顺利通过了本次考试！</p><button>关闭窗口</button>';
  } else if (page === 'exam') {
    const wrong = retry && !failed && key==='A' && !pending;
    const review = wrong ? '考试未通过 '+remaining+'<div class=wrong-question><h3>月球绕什么星球公转？</h3>我的答案：A 正确答案：B</div>' : '';
    html = '<h1>课程'+key+'考试</h1>共'+(incomplete?2:1)+'题<fieldset><legend>月球绕什么星球公转？</legend>'+
      '<label><input name="m" type="radio" value="A">太阳</label><label><input name="m" type="radio" value="B">地球</label></fieldset>'+
      '<button id="hand">交卷</button><dialog>确定要交卷吗？<button>取消</button><button id="yes">确认交卷</button></dialog>'+
      '<script>async function submitPaper(){await fetch("/submit?k='+key+'&value="+document.querySelector("input:checked")?.value);document.body.innerHTML="<h1>课程'+key+'</h1>交卷成功'+review+'"}'+
      'document.querySelector("#yes").onclick=submitPaper;document.querySelector("#hand").onclick='+
      (key==='A'?'submitPaper':'()=>document.querySelector("dialog").showModal()')+';</script>';
    if (retry && key==='A' && failed) html=html.replace('太阳','temp').replace('地球','太阳').replace('temp','地球');
    if (letterSheet) {
      if (!overlay && !from) setTimeout(()=>{
        if (!trace.includes('panel-opened')) {
          trace.push('error-no-panel');
          hold?.end();
        }
      },6000).unref();
      const line = (n,stem,options)=>{
        const letters = n===2 && badLetters ? 'ACBD' : 'ABCD';
        const labels = options.map((s,i)=>'ABCD'[i]+'、'+s);
        const controls = [...letters].map(s=>'<input type="radio" name="q'+n+'" value="'+s+'">'+s).join(' &nbsp; ');
        return key==='A' ? '<div><b>'+n+'、'+stem+'</b><br>'+labels.join('<br>')+'<br>'+controls+'</div>' :
          '<p><strong>'+n+'、'+stem+'</strong></p><p>'+labels.join('</p><p>')+'</p><p>'+controls+'</p>';
      };
      const numbers = [1,2,3,4,5];
      html = '<title>会计人员继续教育-正式考试系统</title><aside>学员姓名：不应发送<br>试卷信息：本试卷分为：'+
        '单选题（每题10.0分，共50.0分）、判断题（每题10.0分，共50.0分）。总分100分，60分及格。'+
        '<div>试卷状态：</div><div>一、单选题</div>12345<div>二、判断题</div>12345</aside>'+
        '<div>考试提醒：</div>请在截止时间前提交答案，否则成绩无效！'+
        '<div>在线考试：</div><center><b>课程'+key+'</b></center><form><b>一、单选题</b>'+
        numbers.map(n=>line(n,'月球绕什么星球公转？'+n,['太阳','地球','水星','金星'])).join('')+
        '<b>二、判断题</b>'+numbers.map(n=>'<p>'+n+'、判断月球是卫星。'+n+'</p><div><input type=radio name=j'+n+' value=A>对 <input type=radio name=j'+n+' value=B>错</div>').join('')+
        (incomplete && !badLetters?'共11题':'')+'<input type="button" value="提交答案" id="hand"></form>'+
        '<script>document.querySelector("#hand").onclick=async()=>{await fetch("/submit?k='+key+'&value="+[...document.querySelectorAll("input:checked")].map(el=>el.value).join(""));document.body.innerHTML="<h1>课程'+key+'</h1>交卷成功"}</script>';
    }
    if (nativeScore && letterSheet) {
      html=html.replace('document.body.innerHTML="<h1>课程'+key+'</h1>交卷成功"',
        'alert("答案提交成功，您的得分是100.0分");'+(closeAfterScore?'window.close()':''));
    } else if (passResult && letterSheet) {
      html=html.replace('document.body.innerHTML="<h1>课程'+key+'</h1>交卷成功"',key==='A'
        ? 'location.href="/exam/result?k=A"'
        : 'document.body.insertAdjacentHTML("beforeend","<dialog open>恭喜您通过本次考试！</dialog>")');
    }
    if (inlineConfirm && letterSheet) html+=`<script>
      const initial=document.querySelector('#hand'), submitAnswers=initial.onclick;
      initial.onclick=()=>{
        fetch('/trace?k=first${key}');
        setTimeout(()=>{
          const yes=${key==='A'?'initial':"document.createElement('button')"};
          if (yes===initial) yes.value='确认提交';
          else {
            yes.textContent='确 认 提 交';
            yes.type='button';
            initial.replaceWith(yes);
          }
          const no=document.createElement('input');
          no.type='button';
          no.value='取消提交';
          no.onclick=()=>fetch('/trace?k=error-cancel');
          yes.after(no);
          if (${changedConfirm}) document.querySelector('input[name=q1]').checked=true;
          yes.onclick=async()=>{
            await fetch('/trace?k=${changedConfirm?'error-changed':'confirmed'}${key}');
            setTimeout(submitAnswers,400);
          };
        },200);
      };
    </script>`;
    if (scroll && letterSheet) html+=`<style>
      form>div { margin-bottom: 32vh }
      ${key==='B'?'form {height:40vh;overflow-y:auto}':''}
    </style><script>
      const form = document.querySelector('form'), hand = document.querySelector('#hand');
      const nested = ${key==='B'}, box = nested ? form : document.scrollingElement;
      hand.remove();
      const rows = [...form.children], lower = rows.slice(rows.findIndex(e=>e.textContent==='二、判断题'));
      lower.forEach(e=>e.remove());
      let stage = 0;
      function loadMore() {
        if (box.scrollTop+box.clientHeight<box.scrollHeight-2) return;
        if (stage===0) {
          if (${gated} && form.querySelectorAll(':checked').length<5) return;
          stage=1;
          setTimeout(()=>{
            form.append(...lower);
            stage=2;
            fetch('/trace?k=lower${key}');
          },350);
        } else if (stage===2 && form.querySelectorAll(':checked').length===10) {
          stage=3;
          setTimeout(()=>{form.append(hand);fetch('/trace?k=button${key}')},350);
        }
      }
      (nested?form:window).addEventListener('scroll',loadMore);
      form.addEventListener('change',loadMore);
      form.addEventListener('click',event=>{
        const rect=event.target.getBoundingClientRect(), bounds=form.getBoundingClientRect();
        if (rect.top<Math.max(0,bounds.top) || rect.bottom>Math.min(innerHeight,bounds.bottom)) {
          event.preventDefault();
          fetch('/trace?k=error-offscreen');
        }
      },true);
    </script>`;
    if (filled) html+='<script>for(const el of document.querySelectorAll("input[type=radio]")) if(el.value===(el.name.startsWith("q")?"A":"B")) el.checked=true;</script>';
    if (handoff && key==='B') html='<main hidden>'+html+'</main><script>setTimeout(()=>document.querySelector("main").hidden=false,1200)</script>';
    if (paperLink) html='<main hidden>'+html+'</main><script>setTimeout(()=>{document.querySelector("main").hidden=false;fetch("/trace?k=visible'+key+'")},2200)</script>';
  } else if (page === 'directory') {
    if (quick) for (let j=1;j<=3;j++) done.add(key+j);
    html = '<h1>课程'+key+'</h1>课程目录 视频总时长 是否完成 播放<table>';
    for (let i=1;i<=(key==='A'?3:1);i++) {
      const route = key === 'B' ? "window.open('/player?k=B1')" : "location.href='/player?k="+key+i+"'";
      html += '<tr><td>第0'+i+'讲 主题</td><td>5秒</td><td>0秒</td><td>'+(done.has(key+i)?'已完成':'未学习')+
        '</td><td><button onclick="'+route+'">▶</button></td></tr>';
    }
    html += '</table>';
  } else if (page === 'player') {
    html = '<h1>课程'+key[0]+'</h1>第0'+key[1]+'讲 主题<video width="350" src="/clip"></video>'+
      '<script>document.querySelector("video").onended=()=>fetch("/trace?k=ended'+key+'")</script>';
    if (autoSwitch && key==='A1') html = `<h1>课程A</h1><span>第01讲 主题</span><video width="350" src="/clip"></video>
      <script>
        const heading=document.querySelector('span'), first=document.querySelector('video');
        function watch(media,n) {
          media.onplaying=()=>fetch('/trace?k=playingA'+n);
          media.onended=()=>{
            fetch('/trace?k=endedA'+n);
            if (n===3) {
              media.remove();
              return;
            }
            document.title='第0'+n+'讲 主题';
            heading.textContent='正在切换';
            const next=n===1?media:media.cloneNode(false);
            if (next!==media) media.remove();
            next.src='/clip?n='+(n+1);
            watch(next,n+1);
            setTimeout(()=>{
              if (${wrongSwitch}) document.querySelector('h1').textContent='课程D';
              heading.textContent='第 '+(n+1)+' 讲 主题';
              if (!next.isConnected) document.body.append(next);
            },n===1?180:1400);
          };
        }
        watch(first,1);
      </script>`;
    if (completion && (key==='A3' || key==='B1')) {
      if (movedCentre && key==='A3') html+='<script>window.opener.location.href="about:blank#unrelated"</script>';
      const tag = key==='A3' ? 'dialog' : 'div';
      const go = handoff ? (key==='A3' ? "window.open('/bridge?k=A','_blank','noopener')" :
        "window.open('/bridge?k=B');window.close()") :
        key==='A3' ? "location.href='/exam?k=A'" : "window.open('/exam?k=B')";
      const btn = paperLink ? 'a' : key==='A3' ? 'button' : 'div';
      const action = paperLink ? 'target="_blank" rel="noopener" href="/exam/getExamNew?examPaperID='+
        (key==='A3'?'101':'102')+'&amp;k='+key[0]+'"' : 'onclick="'+go+'"';
      html += `<${tag} id="finish" hidden><h2>温馨提示</h2>
        <p>您已完成课程，可直接参加考试， 考试机会不限次数，当前是否参加考试？ 取消，后期可去“在线考试”中参加考试。</p>
        <div><button onclick="fetch('/trace?k=error-cancel')">取消</button>
        <${btn} id="goExam" ${action}><span>去 考试</span></${btn}>
        ${duplicate?'<button onclick="fetch(&quot;/trace?k=error-repeat&quot;)">去考试</button>':''}</div>
        </${tag}><script>
        document.querySelector('video').addEventListener('ended',()=>setTimeout(()=>{
          const box=document.querySelector('#finish');
          box.hidden=false;
          box.showModal?.();
          if ('${key}'==='A3') {
            const go=box.querySelector('#goExam');
            go.disabled=true;
            setTimeout(()=>{go.disabled=false;},750);
          }
        },${key==='A3'?240:0}));</script>`;
    }
    if (from==='completion') html = html.replace('<h1>课程B</h1>','<header>学习中心&gt; 课程B - 测试老师</header>')
      .replace('id="finish" hidden','id="finish"');
    if (restricted) html += `<script>
      const media = document.querySelector('video');
      media.addEventListener('playing',()=>{
        fetch('/trace?k='+(media.muted?'muted':'audible')+'${key}');
      },{once:true});
    </script>`;
    if (resumeVideo) {
      html = html.replace('<video','<div style="position:relative;width:350px;height:200px"><video height="200"')
        .replace('</video>',`</video><button class="vjs-big-play-button" aria-label="继续播放"
          style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:62px;height:62px">▶</button></div>
          <script>
            const v=document.querySelector('video'), p=document.querySelector('button');
            const log=name=>fetch('/trace?k='+name+'${key}');
            v.onloadedmetadata=()=>{v.currentTime=1;};
            let clicks=0;
            p.onclick=()=>{
              clicks++;
              log(clicks===1?(v.currentTime>0?'resumed':'error-position'):clicks<=3 && '${key}'==='A2'?'restart'+clicks:'error-repeat');
              p.hidden=true; v.play();
            };
            if ('${key}'==='A2') v.addEventListener('playing',()=>{
              if (clicks>2) return;
              setTimeout(()=>{
                v.pause();
                p.removeAttribute('aria-label'); p.textContent=''; p.className='bigPlayBtn';
                p.style.borderRadius='50%';
                p.style.left='65%';
                setTimeout(()=>{p.hidden=false;},clicks===1?900:100);
              },300);
            });
            if ('${key}'!=='A2') {
              v.addEventListener('playing',()=>setTimeout(()=>v.pause(),700),{once:true});
              let tapped=false;
              v.onclick=e=>{
                const r=v.getBoundingClientRect();
                const centered=Math.abs(e.clientX-r.left-r.width/2)<2 && Math.abs(e.clientY-r.top-r.height/2)<2;
                log(!tapped && centered && p.hidden && v.paused?'picture':'error-picture');
                tapped=true;
                // One player handles a click directly, the other needs play().
                if ('${key}'==='A3') v.play();
              };
            }
          </script>`);
    }
    if (verify) html += '<dialog open>本人验证<button>签到</button></dialog>';
  } else return res.writeHead(404).end();
  trace.push((page==='exam/result'?'result':page)+(key||''));
  if (letterSheet) html=html.replaceAll('/exam?k=','/exam/getExamNew?k=');
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});
  res.end('<!doctype html><body>'+html+'<script>document.addEventListener("click",e=>{if(/'+(exam?'练习':'考试|练习')+'/.test(e.target.innerText))fetch("/trace?k=error-click")})</script></body>');
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port;
const put = (file,s) => writeFileSync(join(folder,file),s);
const get = file => readFileSync(join(folder,file),'utf8');
const manifest = JSON.parse(get('manifest.json'));
manifest.host_permissions = ['http://127.0.0.1/*'];
manifest.content_scripts[0].matches = ['http://127.0.0.1/exam/getExamNew*'];
put('manifest.json',JSON.stringify(manifest));
if (overlay) put('exam-overlay.js',get('exam-overlay.js').replace("mode:'closed'","mode:'open'"));
put('paper.js',get('paper.js').replace(/if \(location.protocol.*return;/,"if (location.origin !== '"+base+"') return;"));
put('solver.js',get('solver.js').replace("url.protocol !== 'https:'","url.origin !== '"+base+"'"));
put('search.js',get('search.js').replace('https://mcp.exa.ai',base));
put('quiz.js',get('quiz.js').replace(/if \(!tab.url .*\{/, "if (!tab.url.startsWith('"+base+"/')) {")+`
  new MutationObserver(()=>{
    const msg = document.getElementById('status').textContent;
    if (msg) fetch('${base}/trace?k='+encodeURIComponent(msg));
    if (${incomplete} && msg.includes('未自动交卷')) fetch('${base}/trace?k=success');
    if (${changedConfirm} && msg.includes('已停止自动确认')) fetch('${base}/trace?k=success');
    if (${inlineConfirm} && msg.includes('未确认交卷结果')) fetch('${base}/trace?k=error-timeout');
    if (${scroll && !incomplete} && msg.includes('未自动交卷')) fetch('${base}/trace?k=error-no-submit');
  }).observe(document.getElementById('status'),{childList:true});
`);
put('exam.js',get('exam.js').replaceAll('wait(1000,signal)',overlay?'wait(350,signal)':'wait(100,signal)'));
put('test.html','<!doctype html><img src="'+base+'/hold"><script src="test.js"></script>');
put('test.js',`
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area==='session' && changes.courseFlow?.newValue?.panelId && !changes.courseFlow.oldValue?.panelId)
      fetch('${base}/trace?k=panel-opened');
    if (area==='session' && changes.courseFlow?.oldValue && !changes.courseFlow.newValue)
      fetch('${base}/trace?k=flow-cleared');
    if (area==='session' && Object.keys(changes).some(k=>k.startsWith('lesson-') && !changes[k].newValue))
      fetch('${base}/trace?k=single-cleared');
  });
  chrome.runtime.onMessage.addListener((msg,sender)=>{
    if (msg.type==='testMenuStop') chrome.runtime.sendMessage({type:${single?"'disable'":"'queueStop'"},id:sender.tab.id});
  });
  chrome.tabs.create({url:'${base}/${single?'player?k=A2':multi?'centre?p=2':'centre'}',active:true}).then(tab => {
    const timer = setInterval(async () => {
      const state = await chrome.storage.session.get('courseFlow');
      if(state.courseFlow) {
        clearInterval(timer);
        return;
      }
      if ((await chrome.tabs.get(tab.id)).status === 'complete') {
        if (${single}) {
          clearInterval(timer);
          return chrome.runtime.sendMessage({type:'enable',id:tab.id});
        }
        if (${exam && !searchOnly}) {
          const url = '${base}/chat/completions';
          await chrome.storage.local.set({quizSettings:{provider:'custom',url,model:'test'}});
          await chrome.storage.session.set({quizKey:{url,key:'local-test'}});
        }
        await chrome.runtime.sendMessage({type:'queueStart',id:tab.id,retry:${retry},exam:${JSON.stringify(exam?(searchOnly?'web':'ai'):null)}});
      }
    },400);
  });
`);
put('worker.js', get('worker.js')
  .replaceAll('https://jxjy.chinaacc.com',base)
  .replace('if (!url) return null;', "if (url?.startsWith('"+base+"/')) return '"+base+"'; if (!url) return null;")
  .replace('if (sender.tab || !Number.isInteger(message.id))', "if ((sender.tab && !sender.url.endsWith('/test.html')) || !Number.isInteger(message.id))"));
if (paperLink) {
  put('queue.js',get('queue.js').replaceAll('https://jxjy.chinaacc.com',base)
    .replace("a.protocol === 'https:'","a.origin===location.origin || a.protocol === 'https:'"));
  // Simulate a named tab being reused without a fresh onCreated notification.
  put('worker.js', get('worker.js').replace('chrome.tabs.onCreated.addListener(tab => ordered(async () => {',
    'chrome.tabs.onCreated.addListener(tab => ordered(async () => { if ((await flow())?.handoff) return;'));
}
if (from) {
  put('quiz.js',get('quiz.js').replaceAll('chrome.permissions.request({origins})','chrome.permissions.contains({origins:["http://127.0.0.1/*"]})'));
  // Run the actual popup as an extension tab and give it the fixture's tab ID.
  put('worker.js',get('worker.js').replace("!sender.url.endsWith('/test.html')",
    "!sender.url.endsWith('/test.html') && !sender.url.endsWith('/setup.html') && !sender.url.includes('/popup.html?')"));
  put('popup.js',get('popup.js')
    .replace('let id;', "let id=Number(new URLSearchParams(location.search).get('tab'));")
    .replace("chrome.permissions.request({origins:['https://*.chinaacc.com/*']})","chrome.permissions.contains({origins:['http://127.0.0.1/*']})")
    .replace('chrome.permissions.request({origins})',"chrome.permissions.contains({origins:['http://127.0.0.1/*']})"));
  put('setup.html','<!doctype html><title>fixture</title>');
}
if (single) {
  put('start.js',get('start.js').replace(/location.protocol[^;]+return;/,"location.origin!=='"+base+"') return;"));
  put('assistant.js',get('assistant.js').replace('  const timer = setInterval(tick, 500);',`
    const timer = setInterval(tick, 500);
    const watch = setInterval(()=>{
      if (!current || current.paused || current.currentTime<0.2) return;
      clearInterval(watch);
      const media=current;
      if (${stopAt==='single-menu'}) chrome.runtime.sendMessage({type:'testMenuStop'}).catch(()=>{});
      else root.querySelector('#off').click();
      setTimeout(()=>{
        const stopped=!globalThis.lessonController && !host.isConnected && media.paused;
        fetch('/trace?k='+(stopped?'success':'error-active'));
      },2800);
    },150);
  `));
}
// Log the browser's real rejection without changing play() or its result.
if (restricted) put('play.js',get('play.js').replace('const doc = video.ownerDocument;\n    const events',
  `const doc = video.ownerDocument;
    const nativePlay=video.play.bind(video);
    video.play=()=>nativePlay().catch(err=>{fetch('/trace?k=denied-'+err.name);throw err;});
    const events`));
// Only speed up countdown delays, never playback. Drive the visible selection controls.
put('queue.js',get('queue.js').replace('Date.now()+5000','Date.now()+650').replace('limit = 15000','limit = 3500').replace('globalThis.courseQueue = {destroy};',`
  globalThis.courseQueue = {destroy};
  let old = '';
  const observer = setInterval(() => {
    if (destroyed) return clearInterval(observer);
    const stopAt = ${JSON.stringify(stopAt || '')};
    if (stopAt && (stopAt==='prompt' ? status.textContent.includes('即将进入考试') : stopAt==='countdown' ? status.textContent.includes('即将学习') :
        video && !video.paused && video.currentTime>0.2)) {
      clearInterval(observer);
      const media=video;
      const url=location.href;
      if (stopAt==='menu') chrome.runtime.sendMessage({type:'testMenuStop'}).catch(()=>{});
      else $('#stop').click();
      setTimeout(()=>{
        const stopped=destroyed && !host.isConnected && !globalThis.courseQueue && location.href===url;
        fetch('/trace?k='+(!stopped?'error-active':media && !media.paused?'error-still-playing':'success'));
      },2800);
      return;
    }
    if (status.textContent !== old) {
      old = status.textContent;
      fetch('/trace?k='+encodeURIComponent(old));
      if (${restricted} && (old.includes('浏览器未允许自动播放') || old.includes('需要本人操作'))) fetch('/trace?k=error-blocked');
      if (${restricted} && old.includes('静音播放中') && ($('#audio').hidden || $('#audio').textContent!=='开启声音'))
        fetch('/trace?k=error-no-sound-control');
    }
    if (!action.hidden && action.textContent === '按列表顺序开始') {
      const boxes = list.querySelectorAll('input');
      if (boxes.length !== 4 || boxes[2].checked || !boxes[2].disabled) return fetch('/trace?k=error-list');
      if (${multi} && (!title.textContent.includes('已读 3 页') || !list.textContent.includes('课程B第 2 页') || !list.textContent.includes('课程D第 3 页') || !old.includes('30 分钟'))) return fetch('/trace?k=error-pages');
      if (${collect}) {
        clearInterval(observer);
        return fetch('/trace?k=success');
      }
      boxes[3].click();
      action.click();
    }
    if (mode === 'paused') {
      clearInterval(observer);
      const expected = (${completion && !exam} && old.includes('未开启自动考试')) ||
        (${duplicate} && old.includes('无法确认唯一')) ||
        (${exhausted} && old.includes('没有剩余')) || (${unknown} && old.includes('次数未知')) ||
        (${conflict} && old.includes('考试结果不一致')) ||
        (${pending} && old.includes('尚未确认考试通过')) || (${stale} && old.includes('目录未确认')) || (${verify} && old.includes('弹窗')) ||
        (${wrongSwitch} && old.includes('课程')) ||
        (${stuck} && old.includes('没有更新')) || (${loop} && old.includes('页码与预期不符'));
      fetch('/trace?k='+(expected?'success':'error-paused'));
    }
    if (mode === 'complete') {
      clearInterval(observer);
      fetch('/trace?k='+(${exam} || exams.textContent.includes('课程B')?'success':'error-exam'));
    }
  },180);
`));
const deadline = setTimeout(() => hold?.end(),handoff?85000:62000);
try {
  const args = ['--no-first-run','--no-default-browser-check','--disable-background-networking',
    ...(restricted ? ['--autoplay-policy=document-user-activation-required'] :
      ['--mute-audio','--autoplay-policy=no-user-gesture-required']),'--disable-popup-blocking',
    '--load-extension='+folder];
  const url = 'chrome-extension://'+id+'/test.html';
  if (process.argv.includes('--playwright')) {
    const {chromium} = createRequire(import.meta.url)('playwright');
    const ctx = await chromium.launchPersistentContext(join(temp,'profile'),{channel:'msedge',headless:true,
      ignoreDefaultArgs:['--disable-extensions'],args});
    if (nativeScore) ctx.on('dialog',async dialog=>{
      trace.push('error-unhandled-alert');
      await dialog.dismiss();
    });
    try {
      if (overlay) {
        const standalone = await ctx.newPage();
        const other = ctx.pages()[0];
        const card = standalone.locator('#lesson-exam-overlay');
        await standalone.goto(base+'/exam/getExamNew?k=X');
        await card.getByText('单独做题').waitFor({timeout:5000});
        await card.getByText('收起').click();
        await other.bringToFront();
        await standalone.bringToFront();
        await card.getByText('展开').click();
        await standalone.reload();
        await card.getByText('单独做题').waitFor({timeout:5000});
        assert.equal(await card.count(),1);
        assert.equal(await standalone.locator('input:checked').count(),0);
        const [detail] = await Promise.all([ctx.waitForEvent('page',{timeout:5000}),card.getByRole('button',{name:'打开做题窗口'}).click()]);
        assert.ok(detail.url().startsWith('chrome-extension://'+id+'/quiz.html?tab='));
        assert.ok(!detail.url().includes('queue='));
        await detail.close();
        await card.getByText('单独做题').waitFor({timeout:3000});
        assert.equal(trace.filter(t=>/^(submit|chat|mcp|panel-opened)/.test(t)).length,0);
        await standalone.close();
        trace.push('card-persisted');
        ctx.on('page',async p=>{
          if (!p.url().startsWith(base+'/exam/getExamNew')) return;
          const card = p.locator('#lesson-exam-overlay');
          try {
            await card.getByText('AI 做题',{exact:true}).waitFor({timeout:6000});
            trace.push('card-attached');
            if (p.url().includes('k=B')) {
              await card.getByText('暂停',{exact:true}).click({timeout:8000});
              const resume = card.getByText('继续',{exact:true});
              await resume.waitFor({timeout:2500});
              await p.waitForTimeout(2100);
              assert.ok(!trace.includes('submitB'));
              await resume.click();
              trace.push('card-resumed');
            }
          } catch (e) { trace.push('error-card');console.log(e.message.slice(0,250));hold?.end(); }
        });
      }
      if (manualLink) ctx.on('page',async p=>{
        if (!p.url().startsWith(base+'/player?k=B1')) return;
        try {
          await p.locator('#goExam').waitFor({state:'visible'});
          await p.waitForTimeout(600);
          await p.locator('#goExam').click({timeout:1500});
          trace.push('manual-click');
        } catch { trace.push('error-manual'); }
      });
      const page = ctx.pages()[0] || await ctx.newPage();
      if (passResult) ctx.on('page',p=>p.on('close',()=>{
        if (!finished && p.url().startsWith(base+'/exam/')) trace.push('closed-'+new URL(p.url()).searchParams.get('k'));
      }));
      page.on('pageerror',err=>console.log(err.message));
      if (cleanup) {
        await page.goto(url.replace('test.html','setup.html'));
        const open = async path=>{
          const p = await ctx.newPage();
          await p.goto(base+path);
          return p;
        };
        const old = await open('/player?k=A1');
        const pinned = await open('/player?k=A2');
        const notes = await open('/player?k=A3');
        await notes.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<textarea>笔记</textarea>'));
        const centre = await open('/learningCenter');
        const directory = await open('/directory?k=A');
        const paper = await open('/exam/getExamNew?k=B');
        const unrelated = await open('/player?k=Z1');
        await unrelated.evaluate(()=>document.body.innerHTML='<h1>活动预告</h1><video></video>');
        const current = await open('/player?k=B1');
        await current.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div>系统提示　不能同时学习多门课程！</div>'));
        const tabId=await page.evaluate(async ([current,pinned])=>{
          const tabs=await chrome.tabs.query({});
          await chrome.tabs.update(tabs.find(t=>t.url===pinned).id,{pinned:true});
          return tabs.find(t=>t.url===current).id;
        },[current.url(),pinned.url()]);
        const menu = await ctx.newPage();
        await menu.goto(url.replace('test.html','popup.html?tab='+tabId));
        await menu.waitForSelector('#closeOthers.conflict',{timeout:4500});
        assert.ok(!old.isClosed());
        await Promise.all([current.waitForEvent('load',{timeout:7000}),menu.click('#closeOthers')]);
        await menu.getByText(/已关闭 1 个/).waitFor({timeout:3000});
        assert.ok(old.isClosed());
        for (const p of [pinned,notes,centre,directory,paper,unrelated,current]) assert.ok(!p.isClosed());
        assert.equal(trace.filter(s=>s==='playerB1').length,2);
        assert.equal(await notes.locator('textarea').inputValue(),'笔记');
        console.log('已关闭旧课程，冲突页刷新一次，保留固定页、笔记、学习中心、目录、试卷和普通视频。');
      } else if (from) {
        await page.goto(url.replace('test.html','setup.html'));
        if (continuePlan) {
          done.add('B1');
          const centre = await ctx.newPage();
          await centre.goto(base+(nativeScore?'/learningCenter':'/centre'));
          await page.evaluate(({origin,year})=>chrome.storage.local.set({lastCoursePlan:{origin,year,exam:'ai',
            names:['B','D'].map(k=>JSON.stringify(['课程'+k,'老师',10,1]))}}),{origin:base,year:nativeScore?'':'2026'});
        }
        const target = await ctx.newPage();
        const isPaper = ['paper','confirm'].includes(from);
        await target.goto(base+(isPaper?'/exam/getExamNew?examPaperID=102&k=B':
          from==='directory'?'/directory?k=B':'/player?k=B1'));
        if (isPaper && !(standalone && filled)) await target.waitForSelector('#hand');
        if (isPaper && !filled) {
          await target.evaluate(all=>{
            for (const el of document.querySelectorAll('input[type=radio]')) {
              if (el.name.startsWith('q') && el.value==='B' || all && el.name.startsWith('j') && el.value==='A') el.click();
            }
          },from==='confirm');
          if (from==='confirm') {
            await target.click('#hand');
            await target.waitForSelector('input[value="取消提交"]');
          }
        }
        const tabId = await page.evaluate(async ({target,url,withKey})=>{
          if (withKey) {
            await chrome.storage.local.set({quizSettings:{provider:'custom',url,model:'test'}});
            await chrome.storage.session.set({quizKey:{url,key:'local-test'}});
          }
          return (await chrome.tabs.query({})).find(t=>t.url===target).id;
        },{target:target.url(),url:base+'/chat/completions',withKey:from!=='confirm' && !searchOnly});
        if (searchOnly) await page.evaluate(()=>chrome.storage.local.set({quizMode:'web'}));
        if (process.argv.includes('--idle-centre')) {
          const idle = await page.evaluate(id=>chrome.runtime.sendMessage({type:'queueStart',id}),tabId);
          assert.ok(idle.queued);
        }
        const menu = await ctx.newPage();
        if (standalone) {
          await menu.goto(url.replace('test.html','quiz.html?tab='+tabId));
          await menu.waitForSelector('#handIn:enabled',{timeout:12000});
          assert.deepEqual(trace.filter(k=>k==='chat/completions' || k==='submitB'),[]);
          if (from==='confirm') await menu.click('#handIn');
          else if (redo) {
            if (!filled) {
              await menu.click('#run');
              await menu.waitForSelector('#redo:enabled');
              assert.equal(await target.locator('input:checked').count(),10);
              assert.equal(submitted.size,0);
              await target.click('input[name=q1][value=A]');
              await menu.click('#redo');
              await menu.waitForSelector('#handIn:enabled');
              assert.ok(await target.isChecked('input[name=q1][value=B]'));
              assert.equal(submitted.size,0);
              await menu.click('#handIn');
            } else {
              await menu.check('#autoSubmit');
              await menu.click('#redo');
            }
          } else {
            await menu.check('#autoSubmit');
            await menu.click('#run');
          }
        } else {
          await menu.goto(url.replace('test.html','popup.html?tab='+tabId));
          await menu.waitForSelector('#direct:not([hidden])',{timeout:4500});
          console.log('popup',await menu.locator('#state').innerText(),await menu.locator('#direct').innerText());
          assert.equal(await menu.locator('#course').inputValue(),'课程B');
          assert.equal(trace.filter(t=>t.startsWith('chat')||t.startsWith('submit')).length,0);
          if (['directory','player'].includes(from)) await menu.check('#chain');
          if (redo) await menu.check('#redo');
          await menu.click('#direct');
        }
        for (let i=0;i<120 && !finished;i++) {
          await page.waitForTimeout(250);
          if (closeQuiz && submitted.has('B') && !trace.includes('closed-quiz')) {
            const quiz = ctx.pages().find(p=>p.url().includes('quiz.html?'));
            assert.ok(quiz);
            await quiz.close();
            trace.push('closed-quiz');
          }
          if (continuePlan && trace.includes('directoryD')) break;
          if (standalone && await menu.locator('#status[data-error=true]').count().catch(()=>0)) break;
          if (submitted.has('B') && await page.evaluate(async()=>!(await chrome.storage.session.get('courseFlow')).courseFlow)) break;
        }
        console.log(trace);
        if (!menu.isClosed()) console.log(await menu.locator(standalone?'#status':'#tip').innerText().catch(()=>'closed'));
        if (unresolved) {
          assert.ok(trace.some(t=>t.includes('重新做题时有答案未能确认')));
          assert.ok(!trace.some(t=>/^(first|confirmed|submit|error)/.test(t)));
          assert.ok(await target.isChecked('input[name=q1][value=A]'));
        } else if (continuePlan) {
          assert.deepEqual(trace.filter(s=>/^(error|submit|centre|confirmed|directory)/.test(s)),['centre','confirmedB','submitB','centre','directoryD']);
          assert.equal(ctx.pages().filter(p=>p.url().includes('/exam/')).length,0);
          assert.equal(ctx.pages().filter(p=>p.url().includes('quiz.html?')).length,0);
          if (from==='completion') assert.ok(target.isClosed(),'上科听课页仍在');
          if (closeQuiz) assert.ok(trace.includes('closed-quiz'));
        } else {
          assert.deepEqual(trace.filter(s=>/^(error|submit|centre|confirmed)/.test(s)),['confirmedB','submitB']);
          if (searchOnly) {
            assert.equal(trace.filter(t=>t==='mcp').length,10);
            assert.equal(trace.includes('chat/completions'),false);
          } else assert.equal(trace.filter(t=>t==='chat/completions').length,from==='confirm'?0:redo && standalone && !filled?3:from==='paper' && !redo?1:2);
          assert.equal(trace.includes('directoryB'),from==='directory');
          assert.ok(await page.evaluate(async()=>!(await chrome.storage.session.get('courseFlow')).courseFlow));
          const result = ctx.pages().find(p=>p.url().includes('/exam/'));
          assert.ok(result);
          const detect = url=>page.evaluate(async target=>{
            const tab = (await chrome.tabs.query({})).find(t=>t.url===target);
            return (await chrome.scripting.executeScript({target:{tabId:tab.id},files:['stage.js']}))[0].result.stage;
          },url);
          assert.equal(await detect(result.url()),'result');
          const home = await ctx.newPage();
          await home.goto(base+'/centre');
          assert.equal(await detect(home.url()),'centre');
        }
      } else await page.goto(url,{timeout:handoff?92000:68000});
      if (movedCentre && trace.includes('success')) {
        assert.ok(ctx.pages().some(p=>p.url()==='about:blank#unrelated'));
      }
      if (!exam && !from && !stopAt && !autoSwitch && trace.includes('endedB1') && trace.includes('success')) {
        assert.equal(ctx.pages().filter(p=>p.url().startsWith(base+'/player')).length,0,'上一科听课页仍在');
      }
      if (passResult && trace.includes('success')) {
        await page.waitForTimeout(400);
        assert.equal(ctx.pages().filter(p=>p.url().startsWith(base+'/exam/')).length,0);
        assert.equal(ctx.pages().filter(p=>p.url().startsWith(base+'/centre')).length,1);
        assert.equal(ctx.pages().filter(p=>p.url().startsWith(base+'/player')).length,0);
      }
    } finally { await ctx.close(); }
  } else {
    const child = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
      '--headless',...args,'--user-data-dir='+join(temp,'profile'),'--dump-dom',url
    ],{windowsHide:true,timeout:handoff?92000:68000});
    child.stdout.resume();
    child.stderr.on('data',d=>{if (/CONSOLE|FATAL/.test(String(d))) console.log(String(d).slice(0,300));});
    await new Promise((resolve,reject)=>child.on('error',reject).on('close',resolve));
  }
  if (!from) {
  console.log(trace);
  assert.ok(finished);
  if (overlay) assert.deepEqual(trace.filter(t=>t.startsWith('card-')),
    ['card-persisted','card-attached','card-attached','card-resumed']);
  if (manualLink) assert.ok(trace.includes('manual-click'));
  if (process.argv.includes('--slow-result')) assert.equal(trace.filter(t=>t==='syncing').length,2);
  if (inlineConfirm) assert.deepEqual(trace.filter(t=>/^(first|confirmed|submit)/.test(t)),
    changedConfirm ? ['firstA'] : ['firstA','confirmedA','submitA','firstB','confirmedB','submitB']);
  if (scroll && !incomplete) assert.deepEqual(trace.filter(t=>/^(lower|button|submit)/.test(t)),
    ['lowerA','buttonA','submitA','lowerB','buttonB','submitB']);
  if (paperLink) assert.deepEqual(trace.filter(t=>/^(exam[AB]|panel-opened|visible[AB])$/.test(t)),
    ['examA','panel-opened','visibleA','examB','panel-opened','visibleB']);
  if (handoff) {
    assert.deepEqual(trace.filter(t=>t.startsWith('bridge')),['bridgeA','bridgeB']);
    assert.deepEqual(trace.filter(t=>/^(exam[AB]|panel-opened)$/.test(t)),['examA','panel-opened','examB','panel-opened']);
    assert.ok(!trace.includes('flow-cleared'));
  }
  if (completion && (!exam || duplicate || stopAt==='prompt')) {
    assert.deepEqual(trace.filter(t=>/^(player|ended|exam|submit|error|success)/.test(t)),
      ['playerA2','endedA2','playerA3','endedA3','success']);
    if (stopAt) assert.ok(trace.includes('flow-cleared'));
  } else if (stopAt) {
    assert.ok(trace.includes(single?'single-cleared':'flow-cleared'));
    assert.deepEqual(trace.filter(t=>/^(player|ended|error|success)/.test(t)),
      stopAt==='countdown'?['success']:['playerA2','success']);
    if (stopAt==='countdown') assert.ok(!trace.includes('directoryA'));
  } else if (autoSwitch) {
    assert.deepEqual(trace.filter(t=>/^(directoryA|player|playingA|ended|error|success)/.test(t)),
      ['directoryA','playerA1','playingA1','endedA1',...(wrongSwitch ? [] :
        ['playingA2','endedA2','playingA3','endedA3','directoryA','playerB1','endedB1']),'success']);
    if (!wrongSwitch) for (const n of [2,3]) assert.ok(trace.some(s=>s.startsWith('第0'+n+'讲主题 · 剩余')));
  } else {
  if (restricted) {
    assert.ok(trace.includes('denied-NotAllowedError'));
    assert.ok(trace.includes('mutedA2') && trace.includes('endedA2'));
    assert.ok(trace.some(s=>s.includes('静音播放中')));
  }
  if (resumeVideo) assert.deepEqual(trace.filter(t=>t.startsWith('resumed')),verify?[]:['resumedA2','resumedA3','resumedB1']);
  if (resumeVideo && !verify) assert.deepEqual(trace.filter(t=>t.startsWith('restart')),['restart2A2','restart3A2']);
  if (resumeVideo && !verify) assert.deepEqual(trace.filter(t=>t.startsWith('picture')),['pictureA3','pictureB1']);
  if (exam) {
    if (completion) {
      assert.ok(trace.some(s=>s.includes('考试机会不限次数')));
      assert.deepEqual(trace.filter(t=>/^(directory|player|exam)[AB]/.test(t)),
        ['directoryA','playerA2','directoryA','playerA3','examA',...(retry?['examA']:[]),'directoryB','playerB1','examB']);
    }
    const method = searchOnly ? 'mcp' : 'chat/completions';
    const requests = letterSheet ? [method,method] : [method];
    assert.deepEqual(trace.filter(t=>t!=='examX' && /^(exam|submit|mcp|chat|error|success|player)/.test(t)),
      ['playerA2','playerA3','examA',...requests,...(incomplete || changedConfirm ? [] : halt ? ['submitA'] :
        ['submitA',...(retry?['examA','submitA']:[]),'playerB1','examB',...requests,'submitB']),'success'].filter(s=>!quick || !s.startsWith('player')));
  }
  if (multi && !stuck && !loop) assert.deepEqual(trace.filter(t => /^page\d/.test(t)).slice(0,4),['page2','page1','page2','page3']);
  const expected = incomplete ? ['playerA2','endedA2','playerA3','endedA3','success'] : collect || stuck || loop ? ['success'] : verify ? ['playerA2','success'] : stale ? ['playerA2','endedA2','success'] :
    ['playerA2','endedA2','playerA3','endedA3','playerB1','endedB1','success'];
  assert.deepEqual(trace.filter(t=>/^player|^ended|^error|^success/.test(t)),quick ? ['success'] : expected);
  }
  }
} finally {
  clearTimeout(deadline);
  server.close();
  server.closeAllConnections();
  if(temp.startsWith(join(tmpdir(),'lesson-flow-'))) rmSync(temp,{recursive:true,force:true,maxRetries:5});
}
