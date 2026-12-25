import test from 'node:test';
import assert from 'node:assert/strict';
import {collectMistakes,correction,readResult} from '../extension/review.js';
import {runInNewContext} from 'node:vm';

test('只有明确的考试结果才能决定是否重考',()=>{
  const outcome = text=>runInNewContext('('+readResult.toString()+')("site","课程A")',{
    location:{origin:'site'},document:{body:{innerText:'课程A\n交卷成功\n'+text},querySelectorAll:()=>[]}
  }).outcome;
  assert.equal(outcome('考试通过率 90%\n考试合格分数为60分\n考试未通过可再次考试'),'unknown');
  assert.equal(outcome('考试结果：已通过'),'passed');
  assert.equal(outcome('恭喜您，您已顺利通过了本次考试！'),'passed');
  assert.equal(outcome('恭喜您通过本次考试！'),'passed');
  assert.equal(outcome('很遗憾，您未通过本次考试。'),'failed');
  assert.equal(outcome('考试未通过 剩余考试次数：1次'),'failed');
  assert.equal(outcome('考试已通过\n考试未通过'),'unknown');
});

test('独立成绩页没有课程名时只回学习中心核对，不能按分数推断通过',()=>{
  const result = text=>runInNewContext('('+readResult.toString()+')("site","课程A",true)',{
    location:{origin:'site',pathname:'/exam/result'},document:{body:{innerText:text},querySelectorAll:()=>[]}
  });
  assert.equal(result('恭喜您通过本次考试！').outcome,'unknown');
  assert.equal(result('课程A\n本次考试成绩：100分').outcome,'unknown');
  assert.equal(result('考试通过率90%，合格分数为60分。'),null);
});

const parse = globalThis.examAttempts.parse;
test('完成提示区分不限次数、次数未知和互相矛盾的次数',()=>{
  const a = parse('您已完成课程，可直接参加考试，考试机会不限次数，当前是否参加考试？');
  assert.equal(globalThis.examAttempts.label(a),'考试机会不限次数');
  assert.equal(a.remaining,null);
  assert.equal(parse('考试机会不限次数，剩余考试次数0次').conflict,true);
  assert.equal(parse('当前是否参加考试？').unlimited,undefined);
});
test('剩余次数来自明确提示，倒计时和其他数字不能触发重考',()=>{
  for (const text of ['剩余考试次数：2次','还可参加考试 2 次','剩余2次考试机会','考试剩余次数 2','考试次数：1/3','考试总次数：3 已考次数：1']) {
    assert.equal(parse(text).remaining,2,text);
  }
  for (const text of ['考试次数未知','剩余2分钟，考试得分 39 分','考试剩余2分钟','考试剩余02:30','共20题','考试总次数：3']) assert.equal(parse(text).remaining,null);
  assert.deepEqual(parse('剩余考试次数 1/3'),{total:3,remaining:1,conflict:false});
  assert.equal(parse('还剩2次考试机会').remaining,2);
  assert.equal(parse('考试总次数：3').total,3);
  assert.equal(parse('剩余考试机会：0次').remaining,0);
  assert.equal(parse('考试次数 1/3 剩余考试次数 1').conflict,true);
});

const q = {id:1,stem:'1、示例问题',options:['甲','乙','丙'],multi:true};
const row = {stem:'示例问题',mine:'A',correct:'BC',wrong:true,options:[]};
test('网校没有显示答案时只保留错题，不产生下次的答案',()=>{
  const entries = collectMistakes([{...row,correct:''}],[q]);
  assert.equal(entries.length,1);
  assert.deepEqual(entries[0].correct,[]);
  assert.equal(correction(entries,undefined,q),null);
  assert.deepEqual(collectMistakes([{...row,wrong:false,correct:'A'}],[q]),[]);
  assert.deepEqual(collectMistakes([row],[q,q]),[]);
});
test('按课程及选项文字复用，处理多选、乱序和冲突',()=>{
  const entries = collectMistakes([row],[q]).map(e=>({...e,scope:'2026-A'}));
  assert.deepEqual(entries[0].correct,['乙','丙']);
  assert.equal(correction(entries,'2026-A',{...q,options:['丙','甲','乙']}).answer,'AC');
  assert.equal(correction(entries,'2026-B',q),null);
  assert.equal(correction(entries,'2026-A',{...q,options:['甲','丙','丁']}),null);
  assert.equal(correction([...entries,{...entries[0],correct:['甲']}],'2026-A',q),null);
});
