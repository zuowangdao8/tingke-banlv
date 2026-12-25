import './attempts.js';

// Injected into the results page. Only read visible feedback, never hidden keys.
export function readResult(origin,course,formal=false) {
  if (location.origin!==origin || !document.body) return null;
  const visible = el => el.getClientRects().length && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const text = el => el.innerText.replace(/\s+/g,' ').trim();
  const body = document.body.innerText.replace(/\s/g,'');
  const named = body.includes(course);
  // Some formal papers redirect to a short congratulations page with no
  // course name. Only the centre can verify which course passed in that case.
  if (!named && !(formal && /^\/exam\//i.test(location.pathname))) return null;
  const dialogs = [...document.querySelectorAll('dialog[open],[aria-modal=true],[role=dialog],[role=alertdialog],.layui-layer,.el-dialog,.ant-modal')].filter(visible);
  if (dialogs.length>1) return null;
  const surface = dialogs[0] || document.body;
  const lines = surface.innerText.split(/\n/).map(s=>s.replace(/\s/g,'')).filter(s=>
    !/正确答案|参考答案|我的答案|答案解析/.test(s));
  const result = lines.filter(s=>s.length<180).join('\n');
  // A pass rate or a passing mark in the instructions is not an exam result.
  const failed = /(?:考试|成绩|结果)(?:状态)?[:：]?(?:未通过|不合格|未合格|未及格)(?=$|[，。！,!.（）()]|剩余|还可|考试次数|重新考试)|^(?:未通过|不合格)$|(?:您|很遗憾)[，,]?(?:未能|未|没有)通过(?:本次|此次)?考试[！!。，,]?$/m.test(result);
  const passed = /(?:考试|成绩|结果)(?:状态)?[:：]?(?:已通过|通过|已合格|合格|及格)(?=$|[，。！,!.（）()]|剩余|考试次数|查看)|^(?:已通过|合格)$|(?:恭喜|祝贺|您已|你已)(?:您|你)?[，,！!]?(?:您|你)?(?:已|已经)?(?:顺利|成功)?通过了?(?:本次|此次|本门课程的?|该课程的?)?考试(?=$|[，。！,!.（）()]|查看|关闭|返回)/m.test(result);
  const submitted = /交卷成功|试卷提交成功|提交答案成功|答案提交成功|已成功交卷|考试(?:成绩|得分)(?:为|是)?[:：]?\d+(?:\.\d+)?分/.test(result);
  if (!submitted && !passed && !failed) return null;
  if (dialogs.length && surface.querySelector('input:not([type=button]):not([type=submit]),textarea,iframe')) return null;
  if (!dialogs.length && [...document.querySelectorAll('input[type=radio],input[type=checkbox]')]
    .some(el=>visible(el) && !el.disabled)) return null;
  if (!named) return {outcome:'unknown',feedback:[],counts:'',url:location.href};
  const cards = [...document.querySelectorAll('.question,.question-item,.exam-item,.test-item,.wrong-question,fieldset,[data-question]')].filter(visible);
  const feedback = cards.filter(el=>!cards.some(child=>child!==el && el.contains(child))).flatMap(el=>{
    const row = text(el);
    const field = re => row.match(re)?.[1]?.trim() || '';
    const correct = field(/(?:正确答案|参考答案|标准答案)[】\]]?\s*[:：]?\s*(.{1,240}?)(?=\s*(?:答案解析|本题解析|解析|你的答案|您的答案|我的答案|得分|回答错误|答错)|$)/);
    const mine = field(/(?:你的答案|您的答案|我的答案|考生答案)[】\]]?\s*[:：]?\s*(.{1,240}?)(?=\s*(?:正确答案|参考答案|标准答案|答案解析|解析|得分|回答错误|答错)|$)/);
    const wrong = el.matches('.wrong,.incorrect,.wrong-question,[data-correct=false]') || /回答错误|答题错误|答错|作答错误/.test(row);
    const title = [...el.querySelectorAll('legend,.question-title,.questionTitle,.stem,.question-stem,.q-title,h3,h4,dt,p')].find(visible);
    if (!title || !(wrong || (mine && correct))) return [];
    const options = [...el.querySelectorAll('label,li,.option,.option-item,dd')].filter(visible)
      .filter(node=>!node.querySelector('label,li,.option,.option-item,dd')).map(text);
    return [{stem:text(title),wrong,correct,mine,options}];
  });
  return {url:location.href,outcome:failed===passed ? 'unknown' : failed ? 'failed' : 'passed',feedback,
    counts:lines.filter(s=>/考试|补考|重考|还可|剩余|已考/.test(s)).join(' ')};
}

const norm = text => text.normalize('NFKC').replace(/\s/g,'');
const title = s => norm(s).replace(/^(?:第\d+题|[0-9]+[、]|[0-9]+\.(?!\d))/,'');
const same = (a,b) => JSON.stringify(a.map(norm).sort())===JSON.stringify(b.map(norm).sort());
function decode(raw,options) {
  const value = norm(raw).replace(/[。;】\]]+$/,'');
  if (!value) return [];
  const mapped = /^[A-J](?:[,、]?[A-J])*$/.test(value) ?
    [...value.replace(/[,、]/g,'')].map(c=>options[c.charCodeAt(0)-65]) :
    value.split(/[,、]/).map(v=>options.find(o=>norm(o)===v));
  return mapped.every(Boolean) && new Set(mapped).size===mapped.length ? mapped : [];
}

export function collectMistakes(feedback,questions) {
  return feedback.flatMap(row=>{
    const matching = questions.filter(q=>title(q.stem)===title(row.stem));
    if (matching.length!==1) return [];
    const q = matching[0];
    const listed = row.options.map((s,i)=>{
      const match = s.match(/^([A-J])[.、．:：)）]\s*(.+)$/);
      return !match ? s : match[1]===String.fromCharCode(65+i) ? match[2] : '';
    });
    const options = listed.length ? listed : q.options;
    const valid = same(options,q.options) && new Set(options.map(norm)).size===options.length;
    const correct = valid ? decode(row.correct,options) : [];
    const mine = valid ? decode(row.mine,options) : [];
    if (!row.wrong && (!correct.length || !mine.length || same(correct,mine))) return [];
    return [{stem:q.stem,options:q.options,multi:q.multi,mine,
      correct:(!q.multi && correct.length>1) || same(correct,mine) ? [] : correct}];
  });
}

export async function recordMistakes(scope,course,rows) {
  if (!rows.length) return;
  const {mistakeBook=[]} = await chrome.storage.local.get('mistakeBook');
  const at = Date.now();
  for (const row of rows) mistakeBook.unshift({...row,scope,course,at});
  await chrome.storage.local.set({mistakeBook});
}
export function correction(book,scope,q) {
  const entries = book.filter(r=>r.scope===scope && title(r.stem)===title(q.stem) &&
    r.multi===q.multi && same(r.options,q.options) && r.correct.length);
  if (!entries.length || entries.some(r=>!same(r.correct,entries[0].correct))) return null;
  const picks = q.options.flatMap((o,i)=>entries[0].correct.some(c=>norm(c)===norm(o)) ? [String.fromCharCode(65+i)] : []);
  if (picks.length!==entries[0].correct.length || (!q.multi && picks.length!==1)) return null;
  return {id:q.id,answer:picks.join(''),reason:'根据本课错题本中网校公布的答案，已按选项文字匹配。'};
}
