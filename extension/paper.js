// Runs in the extension's isolated world. Never read site state, scripts or form values.
(() => {
  if (location.protocol !== 'https:' || !/(^|\.)chinaacc\.com$/i.test(location.hostname)) return;
  const inputs = 'input[type=radio],input[type=checkbox]';
  const titles = 'legend,.question-title,.questionTitle,.question-stem,.stem,.q-title,.subject-title,.exam-title,.test-title,.tit,h2,h3,h4,dt';
  const cards = '.question,.question-item,.exam-item,.subject,.test-item,[data-question]';
  const optionRows = 'li,label,tr,p,.option,.answer-item,.option-item,dd';
  const visible = el => el?.isConnected && el.getClientRects().length > 0 &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
  const text = el => visible(el) ? el.innerText.replace(/\s+/g,' ').trim() : '';
  const locked = el => el.matches(':disabled') || !!el.closest('[inert],[aria-disabled=true],.disabled,.is-disabled');
  const letters = 'ABCDEFGHIJ';
  const formal = globalThis.isFormalExamPage;

  // getExamNew lists option text first, then a separate row of letter-only
  // inputs. Keep the position of each visible control in the rendered text.
  function formalGroups() {
    const nodes = [], chunks = [];
    function visit(el) {
      if (el.nodeType===Node.TEXT_NODE) {
        chunks.push(el.data.replace(/\s+/g,' ').replace(/[\uE000\uE001]/g,''));
        return;
      }
      if (el.nodeType!==Node.ELEMENT_NODE || el.matches('script,style,noscript,template') || !visible(el)) return;
      if (el.matches(inputs)) {
        chunks.push('\uE000'+nodes.length+'\uE001');
        nodes.push(el);
        return;
      }
      if (el.matches('br,button,input,textarea')) return chunks.push('\n');
      if (el.matches('img,canvas,svg,video')) return chunks.push('\uFFFC');
      const block = /^(block|flex|grid|table|table-row|list-item)$/.test(getComputedStyle(el).display);
      if (block) chunks.push('\n');
      el.childNodes.forEach(visit);
      if (block) chunks.push('\n');
    }
    visit(document.body);
    const groups = [];
    const rows = chunks.join('').replace(/[ \t]*\n\s*/g,'\n');
    const sections = rows.split(/(?:^|\n)[一二三四五六七八九十]+[、.．]\s*(单项?选择?题|多项?选择?题|判断题)/);
    for (let i=1;i<sections.length;i+=2) {
      const kind = sections[i][0];
      const parts = sections[i+1].split(/(?:^|\n)(\d{1,3})[、.．]\s*/);
      for (let j=1;j<parts.length;j+=2) {
        const raw = parts[j+1];
        const offset = raw.indexOf('\uE000');
        if (offset<0 || raw.slice(0,offset).includes('\uFFFC')) continue;
        const choices = raw.slice(0,offset).trim().split(/\n([A-J])[、.．:：]\s*/);
        const stem = choices.shift().trim();
        if (!stem || stem.length>1600 || /学员代码|学员姓名|验证码|密码|提交答案/.test(stem)) continue;
        const options = [], controls = [];
        const labels = raw.slice(offset).replace(/\s/g,'').replace(/\uE000(\d+)\uE001/g,(_,n)=>{
          controls.push(nodes[Number(n)]);
          return '|';
        });
        if (controls.length<2 || controls.length>letters.length) continue;
        if (kind==='判') {
          const pair = labels.match(/^\|(正确|错误|对|错|√|×)\|(正确|错误|对|错|√|×)/);
          if (!pair || controls.length!==2 || choices.length ||
              /^(对|正确|√)$/.test(pair[1])===/^(对|正确|√)$/.test(pair[2])) continue;
          options.push(pair[1],pair[2]);
        } else {
          if (choices.length!==controls.length*2) continue;
          let expected = '';
          for (let k=0;k<controls.length;k++) {
            if (choices[k*2]!==letters[k]) break;
            expected+='|'+letters[k];
            options.push(choices[k*2+1].trim());
          }
          if (options.length!==controls.length || !labels.startsWith(expected)) continue;
        }
        if (new Set(options).size!==options.length || options.some(s=>!s || s.length>600)) continue;
        const multi = kind==='多', first = controls[0];
        if (controls.some(c=>c.type!==(multi?'checkbox':'radio') || c.form!==first.form ||
            (!multi && c.name!==first.name))) continue;
        if (!multi && first.name && nodes.some(n=>n.type==='radio' && n.form===first.form &&
            n.name===first.name && !controls.includes(n))) continue;
        groups.push({kind,number:Number(parts[j]),controls,question:{stem,options,multi}});
      }
    }
    return groups;
  }

  function scoreCount(body,current) {
    const sections = [...body.matchAll(/(单项?选择?题|多项?选择?题|判断题)[（(]每题(\d+(?:\.\d+)?)分[，,]共(\d+(?:\.\d+)?)分[）)]/g)];
    if (!sections.length) return null;
    let index=0, score=0;
    for (const [,kind,points,sum] of sections) {
      const n = Number(sum)/Number(points);
      if (!Number.isInteger(n) || n<1 || n>current.length) return -1;
      for (let i=1;i<=n;i++) {
        const group = current[index++];
        if (group?.kind!==kind[0] || group.number!==i) return -1;
      }
      score+=Number(sum);
    }
    const total = body.match(/总分[:：]?(\d+(?:\.\d+)?)分/);
    return total && Number(total[1])!==score ? -1 : index;
  }

  function optionBox(input,root) {
    const linked = input.labels[0];
    if (linked && !linked.contains(input) && root.contains(linked) && text(linked) &&
        !linked.querySelector(inputs)) return linked;
    // Include text next to a label that contains only the radio or the letter.
    let row = input.closest(optionRows);
    if (row?.matches('label') && /^[A-J]?[.、:：．]?$/.test(text(row))) {
      row = row.parentElement.closest(optionRows) || row;
    }
    if (!row || !root.contains(row) || row === root) row = input.parentElement;
    if (row === root || row.querySelectorAll(inputs).length !== 1) return null;
    return row;
  }

  function describe(root, controls) {
    if (root.querySelector('img,canvas,svg:not([aria-hidden=true]),video,textarea,input[type=password],input[type=text]')) return;
    if (controls.some(el => el.closest(cards) !== controls[0].closest(cards))) return;
    const multi = controls[0].type === 'checkbox';
    if (controls.some(el => el.type !== controls[0].type || el.form !== controls[0].form ||
      (!multi && el.name !== controls[0].name))) return;
    const boxes = controls.map(el => optionBox(el,root));
    if (boxes.some(el => !el)) return;
    const first = boxes[0];
    const before = el => !!(el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !el.contains(first) && visible(el);
    const heading = [...root.querySelectorAll(titles)].find(before);
    let branch = first;
    while (branch.parentElement !== root) branch = branch.parentElement;
    const prefix = [...root.children].filter(before).map(text).filter(Boolean);
    let stem = prefix.join(' ') || text(heading);
    if (!stem) {
      // A bare text node can be the stem in a fieldset without a legend.
      stem = [...root.childNodes].slice(0,[...root.childNodes].indexOf(branch))
        .filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent.trim()).join(' ');
    }
    if (!stem || stem.length > 1600 || /登录|密码|验证码|同意协议|签到|交卷|提交试卷/.test(stem)) return;
    if (!root.matches(cards) && !heading?.matches('legend,.question-title,.questionTitle,.question-stem,.stem') &&
        !/题|[？?]|[（(]\s*[)）]|^\d+[、.．]/.test(stem)) return;
    const options = boxes.map((box,i) => {
      const value = text(box);
      const label = value.match(/^([A-J])[.、:：．)）]\s*/);
      if (label && label[1] !== letters[i]) return '';
      return value.slice(label?.[0].length || 0).trim();
    });
    if (options.some(s => !s || s.length > 600 || /交卷|验证码|我已阅读/.test(s)) ||
        new Set(options).size !== options.length) return;
    const question = {stem,options,multi};
    return {root,controls,question};
  }

  function separateRadioGroup(root,input) {
    return input.type !== 'radio' || !input.name || ![...document.getElementsByName(input.name)]
      .some(el => el.type === 'radio' && el.form === input.form && !root.contains(el));
  }

  function scan() {
    if (formal) return formalGroups();
    const groups = [];
    const handled = new Set();
    const all = [...document.querySelectorAll(inputs)];
    for (const input of all) {
      if (handled.has(input) || !visible(input)) continue;
      for (let root = input.parentElement; root && root !== document.body; root = root.parentElement) {
        const controls = [...root.querySelectorAll(inputs)];
        if (controls.length < 2) continue;
        if (controls.length > letters.length || controls.some(el => handled.has(el))) break;
        if (controls[0] !== input || controls.some(el => !visible(el))) break;
        const group = describe(root,controls);
        if (!group) continue;
        // A radio click must not clear another question's selection.
        if (!separateRadioGroup(root,input)) break;
        controls.forEach(el => handled.add(el));
        groups.push(group);
        break;
      }
    }
    return groups;
  }

  const untouched = group => group.controls.every(el => !el.checked && !locked(el));
  const groups = scan();
  // Re-solving must never overwrite an edit made after this read.
  const selection = group => group.controls.map((el,i)=>el.checked ? letters[i] : '').join('');
  const initial = groups.map(selection);
  const applied = new Map();
  const editable = group => group.controls.every(el=>visible(el) && !locked(el));
  const canWrite = (group,i,redo) => redo ? editable(group) && selection(group)===initial[i] : untouched(group);
  const token = crypto.randomUUID();
  const signature = items => JSON.stringify(items.map(g => g.question));
  const fingerprint = signature(groups);
  const blocked = () => [...document.querySelectorAll(
    'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],.layui-layer,.el-dialog__wrapper,.ant-modal-wrap,.modal.show,.modal.in,.ui-dialog,iframe[src*="captcha" i]'
  )].some(visible);

  // Only follow explicit, unambiguous navigation within this tab. A button inside
  // a form defaults to submit, even when its caption looks like navigation.
  function nextControl() {
    const candidates = [...document.querySelectorAll('button,a,input[type=button],input[type=submit],[role=button]')]
      .filter(el => visible(el) && !locked(el) && [el.tagName === 'INPUT' ? el.value : text(el),
        el.title,el.getAttribute('aria-label')].some(label =>
          /^(?:下(?:一|一道|一小)?题|下一?页)[>›»→]*$/.test(label?.replace(/\s/g,''))));
    if (!candidates.length) return {state:'end'};
    if (candidates.length !== 1) return {state:'ambiguous'};
    const el = candidates[0];
    const meta = [text(el),el.value,el.title,el.getAttribute('aria-label'),el.id,el.className,
      el.getAttribute('href'),el.getAttribute('onclick')].join(' ');
    if (/交卷|提交|结束|完成|支付|购买|报名|退出|确认|验证|签到|submit|finish|handin|commit|window\.open/i.test(meta) ||
        el.closest('[contenteditable],label,[download],[formaction]') ||
        el.parentElement.closest('a,button,[role=button]') ||
        (el.form && el.type !== 'button') || el.matches('input[type=submit]') ||
        getComputedStyle(el).pointerEvents === 'none') return {state:'unsafe'};
    if (el.tagName === 'A') {
      const target = el.target || document.querySelector('base[target]')?.target;
      if ((target && target !== '_self') || (el.hasAttribute('href') && el.origin !== location.origin &&
          !/^javascript:\s*void\s*\(\s*0\s*\)\s*;?$/i.test(el.href))) return {state:'unsafe'};
    }
    return {state:'ready',el};
  }

  const courseMatches = globalThis.matchesExamCourse;
  // The paper may scroll inside the page. Follow the answer controls, not
  // the sidebar, and measure again after each lazy-loaded section.
  function scrollPaper(mode) {
    const first = [...document.querySelectorAll(inputs)].find(visible);
    if (!first) return null;
    let box = first.parentElement;
    while (box && box!==document.body && box!==document.documentElement) {
      if (box.clientHeight && box.scrollHeight>box.clientHeight &&
          /^(auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY)) break;
      box = box.parentElement;
    }
    if (!box || box===document.body || box===document.documentElement) box = document.scrollingElement;
    if (!box?.clientHeight) return null;
    if (box!==document.scrollingElement) box.scrollIntoView({block:'center',behavior:'instant'});
    const height = box.scrollHeight, end = height-box.clientHeight;
    const top = mode==='top' ? 0 : mode==='bottom' ? end : box.scrollTop+box.clientHeight*0.8;
    box.scrollTo({top,behavior:'instant'});
    const bottom = box.scrollTop>=end-2;
    const current = bottom ? scan() : [];
    return {bottom,height,count:current.length,
      incomplete:bottom && scoreCount(text(document.body).replace(/\s/g,''),current)===-1};
  }
  function reveal(el) {
    if (!visible(el)) return false;
    el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    const rect = el.getBoundingClientRect();
    return rect.bottom>0 && rect.top<innerHeight && rect.right>0 && rect.left<innerWidth;
  }
  function completePage() {
    const current = scan();
    if (signature(current) !== fingerprint) return 'changed';
    for (const [index,answer] of applied) {
      if (selection(current[index])!==answer) return 'changed';
    }
    const known = new Set(current.flatMap(g => g.controls));
    if ([...document.querySelectorAll(inputs+',textarea,input[type=text],input:not([type]),[role=radio],[role=checkbox]')].some(node =>
        visible(node) && !locked(node) && !known.has(node) && !node.querySelector(inputs))) return 'unknown';
    if (current.some(g => !g.controls.some(c => c.checked))) return 'blank';
    return 'ready';
  }
  const buttonLabel = el => (el.tagName==='INPUT' ? el.value : text(el)).replace(/\s/g,'');
  function submissionButton(confirming) {
    const buttons = [...document.querySelectorAll('button,input[type=button],input[type=submit],a,[role=button]')]
      .filter(el=>visible(el) && !locked(el));
    const initial = buttons.filter(el=>/^(?:交卷|提交试卷|确认交卷|我要交卷)$/.test(buttonLabel(el)) ||
      (formal && buttonLabel(el)==='提交答案'));
    const yes = formal ? buttons.filter(el=>buttonLabel(el)==='确认提交') : [];
    if (!yes.length) return confirming ? null : {el:initial.length===1 ? initial[0] : null,inline:false};
    // getExamNew replaces the first button with a pair below the last answer.
    const no = buttons.filter(el=>buttonLabel(el)==='取消提交');
    const last = groups.at(-1).controls.at(-1);
    if (initial.length || yes.length!==1 || no.length!==1 ||
        yes[0].form!==no[0].form || (last.form && yes[0].form && last.form!==yes[0].form) ||
        ![yes[0],no[0]].every(el=>last.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING))
      return {el:null};
    return {el:yes[0],inline:true};
  }
  let advanced = false, pendingControl, pendingSubmit;
  globalThis.lessonPaper = {
    scroll(expectedToken,mode) {
      if (!formal || expectedToken!==token || advanced || blocked()) return null;
      return scrollPaper(mode);
    },
    revealAnswer(expectedToken,id,answer,redo=false) {
      if (expectedToken!==token || advanced || blocked()) return false;
      const group = groups[id-1];
      return !!group && canWrite(group,id-1,redo) && reveal(group.controls[letters.indexOf(answer[0])]);
    },
    checkCourse(expectedToken,course) {
      return expectedToken===token && !blocked() && courseMatches(course) && signature(scan())===fingerprint;
    },
    submit(expectedToken,course,total,step,confirmOnly=false) {
      const confirming = step==='confirm';
      if (expectedToken!==token || !groups.length || advanced!==confirming ||
          (confirming && !pendingSubmit?.awaitingConfirm)) return 'changed';
      const button = submissionButton(confirming);
      if (!button) return 'waiting';
      if (!courseMatches(course) || blocked() || nextControl().state!=='end') return 'changed';
      const state = completePage();
      if (state!=='ready') return state;
      const body = text(document.body).replace(/\s/g,'');
      const counts = [...body.matchAll(/(?:共计?|总题数[:：]?)(\d+)(?:道)?题/g)].map(m=>Number(m[1]));
      if (formal) {
        const count = scoreCount(body,scan());
        if (count!==null) counts.push(count);
      }
      if (!counts.length || counts.some(n=>n!==total) ||
          /(?:未作答|未答题?|剩余未答)[:：]?[1-9]\d*(?:道)?题|[1-9]\d*(?:道)?题未(?:作)?答/.test(body)) return 'count';
      const {el,inline} = button;
      if (confirmOnly && !inline) return 'changed';
      if (!el || el.closest('[download],[formaction],[contenteditable],label') ||
          (el.form && new URL(el.form.action).origin!==location.origin) ||
          (el.href && el.origin!==location.origin && !/^javascript:void\(0\);?$/i.test(el.href)) ||
          (el.target && el.target!=='_self')) return 'button';
      if (!reveal(el)) return 'button';
      const signatureNow = JSON.stringify(scan().map(g=>g.controls.map(c=>c.checked)));
      if (step==='check') {
        pendingSubmit = {el,inline,signatureNow,url:location.href};
        return 'ready';
      }
      if (pendingSubmit?.url!==location.href || pendingSubmit.signatureNow!==signatureNow ||
          (!confirming && (step!=='click' || pendingSubmit.el!==el || pendingSubmit.inline!==inline))) return 'changed';
      advanced = true;
      pendingSubmit.awaitingConfirm = formal && !inline;
      el.click();
      return inline ? 'confirmed' : 'clicked';
    },
    advance(expectedToken,click) {
      if (expectedToken !== token || advanced || !groups.length) return 'changed';
      if (blocked()) return 'blocked';
      const {state,el} = nextControl();
      if (!el) return state;
      const complete = completePage();
      if (complete!=='ready') return complete;
      if (!click) {
        pendingControl = {el,href:el.href};
        return 'ready';
      }
      if (pendingControl?.el !== el || pendingControl.href !== el.href) return 'changed';
      advanced = true;
      el.click();
      return 'clicked';
    },
    apply(expectedToken,answers,redo=false) {
      if (expectedToken !== token || advanced || blocked()) return null;
      return answers.map(({id,answer}) => {
        const group = groups[id-1];
        if (!group || !canWrite(group,id-1,redo)) return false;
        const {root,controls,question} = group;
        const picks = [...answer].map(c => letters.indexOf(c));
        if (!picks.length || (!question.multi && picks.length !== 1) ||
            picks.some(i => !controls[i]) || new Set(picks).size !== picks.length) return false;
        const unchanged = () => {
          if (formal) {
            const live = scan()[id-1];
            return live && live.controls.length===controls.length && live.controls.every((el,i)=>el===controls[i] && !locked(el)) &&
              JSON.stringify(live.question)===JSON.stringify(question);
          }
          const current = [...root.querySelectorAll(inputs)];
          return current.length === controls.length && separateRadioGroup(root,controls[0]) &&
            current.every((el,i) => el === controls[i] && visible(el) && !locked(el)) &&
            JSON.stringify(describe(root,current)?.question) === JSON.stringify(question);
        };
        const changes = picks.filter(i=>!controls[i].checked);
        if (redo && question.multi) controls.forEach((el,i)=>{
          if (el.checked && !picks.includes(i)) changes.push(i);
        });
        for (const i of changes) {
          if (blocked() || !reveal(controls[i]) || !unchanged()) return false;
          if (controls[i].checked!==picks.includes(i)) controls[i].click();
        }
        const matched = unchanged() && controls.every((el,i) => el.checked === picks.includes(i));
        if (matched) applied.set(id-1,selection(group));
        return matched;
      });
    }
  };
  const counts = document.body.innerText.split('\n').filter(line=>/考试次数|考试机会|考试剩余|剩余考试|还可|可考|次考试|补考次数|已考/.test(line)).join(' ');
  const scrollablePaper = formal && [...document.querySelectorAll(inputs)].some(visible);
  const expected = formal ? scoreCount(text(document.body).replace(/\s/g,''),groups) : null;
  return {token,fingerprint,origin:location.origin,blocked:blocked(),scrollablePaper,expected,counts,initial,
    editable:groups.every(editable),confirming:formal && !!groups.length && !!submissionButton(true)?.inline,
    total:groups.length,questions:groups.flatMap((group,i) =>
    untouched(group) ? [{id:i+1,...group.question}] : [])};
})();
