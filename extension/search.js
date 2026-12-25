// Public Exa MCP search. This client takes no model credentials.
export const searchUrl = new URL('https://mcp.exa.ai/mcp');

const clean = value => typeof value === 'string' ? value.replace(/\s+/g,' ').trim() : '';

export function searchQuery({stem,options}) {
  const question = clean(stem).replace(/^(?:第\s*\d+\s*题|[0-9]+[、．]|[0-9]+\.(?!\d))\s*/,'');
  const terms = options.map(clean).filter(s => !/^(正确|错误|对|错|是|否|√|×)$/.test(s));
  const main = question.length > 220 ? question.slice(0,135)+' … '+question.slice(-80) : question;
  return [main,...terms.map(s => s.slice(0,35))].join(' ').trim().slice(0,360);
}

// Search mode accepts explicit answer keys for this exact stem. Letters are
// meaningful only after the site's option texts have been mapped to the paper.
const compact = s => s.normalize('NFKC').replace(/\s+/g,'');
const choice = s => {
  const value = compact(s).replace(/[。；;]$/,'');
  if (/^(?:正确|对|√|✓)$/.test(value)) return '正确';
  if (/^(?:错误|错|×|✗)$/.test(value)) return '错误';
  return value;
};
export function matchSearch(q,sources) {
  const stem = compact(q.stem).replace(/^(?:第\d+题|[0-9]+、|[0-9]+\.(?!\d))/,'')
    .replace(/^(?:【|\[)?(?:单项?选择题|多项?选择题|单选题|多选题|判断题)(?:】|\]|:)?/,'')
    .replace(/[?。]$/,'');
  const options = q.options.map(choice);
  const empty = reason => ({id:q.id,answer:'',reason});
  if (stem.length < 4 || new Set(options).size !== options.length) return empty('题干过短或选项重复，请核对原题。');
  const found = new Map();
  sources.forEach(({excerpt},index) => {
    const value = compact(excerpt);
    const start = value.indexOf(stem);
    if (start < 0) return;
    const tail = value.slice(start+stem.length);
    const key = /(?:【|\[)?(?:正确答案|参考答案|标准答案|本题答案|答案)(?:】|\])?:?/.exec(tail);
    if (!key) return;
    const before = tail.slice(0,key.index).replace(/^[?。:]+/,'');
    const after = tail.slice(key.index+key[0].length);
    const rows = [...before.matchAll(/([A-J])[.、:)]/g)];
    const mapping = new Map();
    if (rows.length) {
      if (rows.length !== options.length || rows[0].index !== 0) return;
      for (const [i,row] of rows.entries()) {
        const text = before.slice(row.index+row[0].length,rows[i+1]?.index);
        const pos = options.indexOf(choice(text));
        if (pos < 0 || mapping.has(row[1]) || [...mapping.values()].includes(pos)) return;
        mapping.set(row[1],pos);
      }
    } else if (before) return;
    const token = after.split(/(?:[。;【\[]|答案解析|解析:|本题解析|$)/,1)[0];
    const letters = /^[A-J](?:[,、]?[A-J])*$/.test(token);
    const picks = letters ? [...token.replace(/[,、]/g,'')].map(c=>mapping.get(c)) :
      token.split(/[、,]/).map(s=>options.indexOf(choice(s)));
    if (!token || (!q.multi && picks.length!==1) || picks.some(p=>p===undefined || p<0) ||
        new Set(picks).size!==picks.length) return;
    const answer = picks.sort((a,b)=>a-b).map(p=>String.fromCharCode(65+p)).join('');
    found.set(answer,{id:q.id,answer,source:index+1,quote:key[0]+token,reason:'网页给出了本题答案，已按当前选项文字匹配。'});
  });
  return found.size === 1 ? [...found.values()][0] :
    empty(found.size ? '网页答案相互冲突，已留空。' : '没有找到能与题干和选项对应的明确答案。');
}

function unpack(text) {
  // The hosted service can return a JSON-RPC document or a server-sent event.
  try {
    if (text.trimStart().startsWith('{')) return JSON.parse(text);
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n');
      if (!data.trim()) continue;
      const msg = JSON.parse(data);
      if (msg.id === 1) return msg;
    }
  } catch {}
  throw Error('Exa 返回格式无法识别，请稍后重试。');
}

export function parseSources(text) {
  const {result,error} = unpack(text);
  if (error || !result || result.isError) throw Error('Exa 搜索失败，可能已达到使用限制，请稍后重试。');
  let rows = result.structuredContent?.results;
  if (!Array.isArray(rows)) {
    const raw = (result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').replace(/\r/g,'');
    if (/^No search results/i.test(raw)) return [];
    rows = raw.split(/\n---\n/).flatMap(part => {
      const entry = part.trim().match(/^Title:\s*([^\n]+)\nURL:\s*(https?:\/\/\S+)\n[\s\S]*?^(?:Highlights|Text):\s*([\s\S]*)/m);
      return entry ? [{title:entry[1],url:entry[2],text:entry[3]}] : [];
    });
    if (!rows.length) throw Error('Exa 未返回可读取的网页摘要，已暂停搜题。');
  }
  const seen = new Set();
  const sources = [];
  for (const row of rows) {
    let url;
    try { url = new URL(row?.url); } catch { continue; }
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || seen.has(url.href)) continue;
    const excerpt = clean(Array.isArray(row.highlights) ? row.highlights.join(' ') : '') || clean(row.text);
    if (!excerpt) continue;
    seen.add(url.href);
    sources.push({title:clean(row.title).slice(0,130) || url.hostname,url:url.href,excerpt:excerpt.slice(0,850)});
    if (sources.length === 4) break;
  }
  return sources;
}

export async function search(question,signal) {
  const query = searchQuery(question);
  if (!query) return [];
  let response, text;
  try {
    response = await fetch(searchUrl.href,{
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{
        name:'web_search_exa',arguments:{query,numResults:4}
      }}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])
    });
    if (response.ok) text = await response.text();
  } catch (error) {
    if (signal.aborted) throw error;
    throw Error(error.name === 'TimeoutError' ? 'Exa 搜索超时，请稍后重试。' : '无法连接 Exa，请检查网络或关闭联网搜题。');
  }
  if (response.status === 429) throw Error('Exa 搜索次数已达限制，请稍后重试。');
  if (!response.ok) throw Error('Exa 搜索失败（'+response.status+'），请稍后重试。');
  return parseSources(text);
}
