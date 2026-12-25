import test from 'node:test';
import assert from 'node:assert/strict';
import {endpoint,providers,parseAnswers,solve} from '../extension/solver.js';

test('只接受无凭据和参数的 HTTPS Chat Completions 接口', () => {
  for (const p of [providers.deepseek,providers.openai]) assert.equal(endpoint(p.url).href,p.url);
  assert.equal(endpoint('https://example.org/v2/chat/completions').hostname,'example.org');
  for (const s of ['http://example.org/chat/completions','https://user:pass@example.org/chat/completions',
    'https://example.org/chat/completions?key=abc','https://example.org','']) assert.throws(() => endpoint(s));
});

const questions = [false,true,false,true,false,false,false,false].map((multi,i) => ({
  id:i+1,multi,stem:'例题'+i,options:['一','二','三']
}));

test('将乱序回复按题号对应，跳过多选重复、缺题、越界、重复题号和错误类型', () => {
  const answers = [
    {id:2,answer:'CA'},{id:1,answer:'B'},{id:3,answer:'AC'},{id:4,answer:'AA'},
    {id:5,answer:'D'},{id:6,answer:'A'},{id:6,answer:'B'},{id:7,answer:['A']}
  ];
  const fence = String.fromCharCode(96).repeat(3);
  const rows = parseAnswers(fence+'json\n'+JSON.stringify({answers})+'\n'+fence,questions);
  assert.deepEqual(rows.map(r=>r.answer),['B','CA','','','','','','']);
  for (const s of ['{}','无效','',null]) assert.throws(() => parseAnswers(s,questions));
});

test('请求只发题目，拒绝重定向，不回显出错服务返回的敏感内容', async t => {
  const config = {url:endpoint(providers.openai.url),model:'example',key:'dummy'};
  const signal = new AbortController().signal;
  let response = new Response('dummy',{status:401});
  const request = t.mock.method(globalThis,'fetch',async () => response);
  await assert.rejects(solve(config,questions,signal),e => /401/.test(e.message) && !e.message.includes('dummy'));
  const [url,opts] = request.mock.calls[0].arguments;
  assert.equal(url,config.url.href);
  assert.equal(opts.headers.Authorization,'Bearer dummy');
  assert.equal(opts.headers['x-opencode-session'],undefined);
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.redirect,'error');
  assert.ok(!opts.body.includes(config.key));
  const data = JSON.parse(JSON.parse(opts.body).messages[1].content);
  assert.deepEqual(data[0],{id:1,stem:'例题0',type:'单选或判断',options:['A. 一','B. 二','C. 三']});
  response = Response.json({choices:[{finish_reason:'length',message:{content:'{}'}}]});
  await assert.rejects(solve(config,questions,signal),/不完整/);
});

test('OpenCode Go 每轮使用独立会话编号，同一轮多次调用保持一致',async t=>{
  const ids = [];
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    ids.push(opts.headers['x-opencode-session']);
    return Response.json({choices:[{message:{content:'{"answers":[]}'}}]});
  });
  const provider = 'opencode-go';
  const config = {provider,url:endpoint(providers[provider].url),model:providers[provider].model,key:'dummy'};
  const signal = new AbortController().signal;
  await solve(config,questions,signal);
  await solve(config,questions,signal);
  await solve(config,questions,new AbortController().signal);
  await solve({...config,url:endpoint(providers.openai.url)},questions,signal);
  assert.match(ids[0],/^[a-f0-9-]{36}$/);
  assert.equal(ids[0],ids[1]);
  assert.notEqual(ids[0],ids[2]);
  assert.equal(ids[3],undefined);
});
