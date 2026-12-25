import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function fixture({initiallyPaused=false,muted=false}={}) {
  let now = 0, clicks = 0, pictures = 0, requests = 0;
  const handlers = {};
  const rect = {left:0,top:0,right:600,bottom:340,width:600,height:340};
  const button = {
    classList:['bigPlayBtn'],click(){clicks++;},getAttribute(){},closest(){},matches(){return false;},
    contains(){return false;},querySelector(){},checkVisibility(){return true;},
    getBoundingClientRect:()=>({width:60,height:60})
  };
  const document = {
    defaultView:{MouseEvent:class {
      constructor(type,init){this.type=type;Object.assign(this,init);}
    }},
    addEventListener(name,fn,{signal}){
      handlers[name]=fn;
      signal.addEventListener('abort',()=>delete handlers[name]);
    },
    elementFromPoint:()=>button
  };
  const video = {paused:initiallyPaused,muted,ownerDocument:document,getBoundingClientRect:()=>rect,
    currentTime:10,readyState:4,closest(){},async play(){requests++;},
    dispatchEvent(e){
      assert.equal(e.type,'click');
      assert.equal(e.clientX,300);
      assert.equal(e.clientY,170);
      pictures++;
    },
    addEventListener:document.addEventListener,querySelector(){}};
  const context = {Date:{now:()=>now},document,AbortController};
  runInNewContext(readFileSync(new URL('../extension/play.js',import.meta.url),'utf8'),context);
  const audio={hidden:true,addEventListener(name,fn,{signal}){
    this.press=fn;
    signal.addEventListener('abort',()=>delete this.press);
  }};
  const player=context.createLessonPlayback(video,()=>true,audio);
  return {handlers,video,player,audio,clicks:()=>clicks,pictures:()=>pictures,requests:()=>requests,
    hideButton(){document.elementFromPoint=()=>video;},check(ms){now+=ms;return player.check();}};
}

test('先尝试正常开播，被拒后静音重试，点击开启声音保留原音量',async()=>{
  const f=fixture({initiallyPaused:true});
  f.hideButton();
  const attempts=[];
  f.video.volume=0.35;
  f.video.play=async()=>{
    attempts.push(f.video.muted);
    if(attempts.length===1) throw {name:'NotAllowedError'};
    f.video.paused=false;
  };
  f.check(500);
  await Promise.resolve();
  f.check(500);
  f.check(500);
  assert.deepEqual(attempts,[false,true]);
  assert.equal(f.player.autoMuted,true);
  assert.equal(f.audio.hidden,false);
  assert.equal(f.audio.textContent,'开启声音');
  f.audio.press();
  assert.deepEqual(attempts,[false,true,false]);
  assert.equal(f.video.volume,0.35);
  assert.equal(f.audio.hidden,true);
  assert.equal(f.player.autoMuted,false);
});

test('静音也被拒时恢复原静音状态并等待手动操作，不反复点击',async()=>{
  for (const muted of [false,true]) {
    const f=fixture({initiallyPaused:true,muted});
    f.hideButton();
    let tries=0;
    f.video.play=async()=>{tries++;throw {name:'NotAllowedError'};};
    for (let i=0;i<10;i++) {
      f.check(500);
      await Promise.resolve();
    }
    assert.equal(tries,muted?1:2);
    assert.equal(f.video.muted,muted);
    assert.equal(f.pictures(),0);
    assert.equal(f.audio.hidden,false);
    assert.equal(f.audio.textContent,'点击播放');
    f.video.play=async()=>{f.video.paused=false;};
    f.audio.press();
    assert.equal(f.video.paused,false);
    assert.equal(f.video.muted,muted);
  }
});

test('有声播放成功或网络错误时不改变静音状态',async()=>{
  for (const fail of [false,true]) {
    const f=fixture({initiallyPaused:true});
    f.hideButton();
    f.video.play=async()=>{
      if (fail) throw {name:'NotSupportedError'};
      f.video.paused=false;
    };
    f.check(500);
    await Promise.resolve();
    f.check(2000);
    assert.equal(f.video.muted,false);
    assert.equal(f.audio.hidden,true);
  }
});

test('鼠标或键盘主动暂停后保持暂停，手动继续后可再次自动续播',()=>{
  for (const event of [{type:'pointerdown',clientX:300,clientY:150},{type:'keydown',code:'Space'}]) {
    const f=fixture();
    f.handlers[event.type]({...event,isTrusted:true});
    f.video.paused=true;
    f.handlers.pause();
    assert.match(f.check(18000),/手动暂停/);
    assert.equal(f.clicks(),0);
    f.video.paused=false;
    f.handlers.playing();
    f.video.paused=true;
    f.handlers.pause();
    f.check(500);
    assert.equal(f.clicks(),1);
    f.player.destroy();
    assert.equal(Object.keys(f.handlers).length,0);
  }
});

test('持续显示的同一个播放键只点一次，消失后再出现可以再次点击',()=>{
  const f=fixture();
  f.video.paused=true;
  f.handlers.pause();
  f.check(500);
  f.check(5000);
  f.check(20000);
  assert.equal(f.clicks(),1);
  const hit=f.video.ownerDocument.elementFromPoint;
  f.video.ownerDocument.elementFromPoint=()=>f.video;
  f.check(500);
  f.video.ownerDocument.elementFromPoint=hit;
  f.check(500);
  assert.equal(f.clicks(),2);
});

test('自动暂停且无按钮时点一次画面，点击无效时调用播放，进度恢复后重新检测',()=>{
  const f=fixture();
  f.hideButton();
  f.video.paused=true;
  f.handlers.pause();
  f.check(1900);
  assert.equal(f.pictures(),0);
  f.check(150);
  assert.equal(f.pictures(),1);
  assert.equal(f.requests(),0);
  f.check(1300);
  f.check(22000);
  assert.equal(f.pictures(),1);
  assert.equal(f.requests(),1);
  f.video.paused=false;
  f.video.currentTime++;
  f.check(1000);
  f.video.paused=true;
  f.handlers.pause();
  f.check(2100);
  assert.equal(f.pictures(),2);
});

test('显示在播但没有进度时检测停滞，正常播放、拖动和缓冲不点画面',()=>{
  const f=fixture();
  f.hideButton();
  for (let i=0;i<8;i++) {
    f.video.currentTime+=0.1;
    f.check(3000);
  }
  f.video.seeking=true;
  f.check(9000);
  f.video.seeking=false;
  f.video.readyState=2;
  f.check(9000);
  f.video.readyState=4;
  f.check(5500);
  assert.equal(f.pictures(),0);
  f.check(600);
  f.check(30000);
  assert.equal(f.pictures(),1);
});

test('无播放键时保留手动暂停并避开遮挡、正在加载和已结束的视频',()=>{
  for (const mode of ['manual','cover','loading','ended']) {
    const f=fixture();
    f.hideButton();
    if (mode==='manual') f.handlers.keydown({isTrusted:true,type:'keydown',code:'Space'});
    if (mode==='cover') f.video.ownerDocument.elementFromPoint=()=>({closest(){},contains(){return false;}});
    if (mode==='loading') Object.assign(f.video,{readyState:1,networkState:2});
    f.video.ended=mode==='ended';
    f.video.paused=true;
    f.handlers.pause();
    f.check(20000);
    assert.equal(f.pictures()+f.requests(),0,mode);
  }
});
