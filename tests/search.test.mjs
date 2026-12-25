import test from 'node:test';
import assert from 'node:assert/strict';
import {providers,solve} from '../extension/solver.js';
import {search,parseSources,searchQuery,matchSearch} from '../extension/search.js';

const q = {id:1,stem:'第 1 题 地球的天然卫星是？',multi:false,options:['火星','月球']};
const signal = new AbortController().signal;
const excerpt = '月球是地球唯一的天然卫星。';
const source = {title:'科普',url:'https://example.org/moon',excerpt};
const packet = JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[
  {type:'text',text:'Title: 科普\nURL: https://example.org/moon\nPublished: N/A\nAuthor: abc\nHighlights:\n'+excerpt+
    '\n\n---\n\nTitle: 其他\nURL: https://example.org/other\nText: 示例文本'}
]}});
const event = 'event: message\r\ndata: '+packet+'\r\n\r\n';

test('按题干及选项生成有长度限制的查询，不拼接判断题的对错选项',()=>{
  assert.equal(searchQuery(q),'地球的天然卫星是？ 火星 月球');
  assert.equal(searchQuery({...q,options:['正确','错误']}),'地球的天然卫星是？');
  assert.ok(searchQuery({...q,stem:'很长'.repeat(500)}).length<=360);
});
test('兼容 Exa 事件流、普通 JSON 和结构化结果，不渲染危险链接或重复项',()=>{
  for (const value of [event,packet]) {
    assert.equal(parseSources(value).length,2);
    assert.deepEqual(parseSources(value)[0],source);
  }
  const rows = ['javascript:alert(1)','https://key@host.invalid/',source.url,source.url].map(url=>({url,title:'科普',highlights:[excerpt]}));
  const structured = results => JSON.stringify({result:{structuredContent:{results}}});
  assert.deepEqual(parseSources(structured(rows)),[source]);
  assert.deepEqual(parseSources(structured([])),[]);
  assert.throws(()=>parseSources('garbage'));
  assert.throws(()=>parseSources('{"result":{"isError":true}}'));
});
test('纯搜题按文字映射倒序选项，跳过无依据、冲突和题干不符的摘要',()=>{
  const find = (...texts)=>matchSearch(q,texts.map(excerpt=>({excerpt}))).answer;
  const ok = '地球的天然卫星是？ A. 月球 B. 火星 正确答案：A';
  assert.equal(find(ok),'B');
  assert.equal(find('地球的天然卫星是？参考答案：月球'),'B');
  assert.equal(find('地球的天然卫星是？答案：A'),'');
  assert.equal(find(ok,'地球的天然卫星是？答案：火星'),'');
  assert.equal(find('地球的天然卫星不是？答案：月球'),'');
  assert.equal(find('地球的天然卫星是？A.月球 B.太阳 答案：A'),'');
  assert.equal(matchSearch({...q,multi:true,options:['火星','月球','太阳']},
    [{excerpt:'地球的天然卫星是？ A.月球 B.太阳 C.火星 【正确答案】AB'}]).answer,'BC');
  assert.equal(matchSearch({...q,options:['正确','错误']},[{excerpt:'地球的天然卫星是？答案：×'}]).answer,'B');
});
test('搜索不带 AI 凭证，OpenCode Go 只收到题目和去掉前缀后的模型 ID',async t=>{
  const mock = t.mock.method(globalThis,'fetch',async url => {
    if (url === 'https://mcp.exa.ai/mcp') return new Response(event);
    const content = JSON.stringify({answers:[{id:1,answer:'B',source:1,quote:excerpt}]});
    return Response.json({choices:[{message:{content}}]});
  });
  const sources = await search(q,signal);
  const url = new URL(providers['opencode-go'].url);
  const rows = await solve({url,provider:'opencode-go',model:'opencode-go/kimi-k3',key:'dummy'},[{...q,sources}],signal);
  assert.equal(rows[0].answer,'B');
  const [[,lookup],[target,ai]] = mock.mock.calls.map(call=>call.arguments);
  assert.equal(lookup.credentials,'omit');
  assert.equal(lookup.redirect,'error');
  assert.ok(!JSON.stringify(lookup).includes('dummy') && !lookup.headers.Authorization);
  assert.equal(JSON.parse(lookup.body).params.arguments.query,searchQuery(q));
  assert.equal(target,'https://opencode.ai/inference/go/openai/v1/chat/completions');
  assert.equal(ai.headers.Authorization,'Bearer dummy');
  const payload = JSON.parse(ai.body);
  assert.equal(payload.model,'kimi-k3');
  assert.equal(JSON.parse(payload.messages[1].content)[0].sources,undefined);
});
test('搜索限流时提示暂停，不能静默改用纯 AI',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}));
  await assert.rejects(search(q,signal),/限制/);
});
