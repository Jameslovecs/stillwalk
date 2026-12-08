import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFrame, chooseFrames, fitSize, cropRect, enhance, findTranslation, blendFrames } from '../dist/engine.js';

function frame(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...pixel(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
}
const checker = (x, y) => Array(3).fill(((Math.floor(x / 4) + Math.floor(y / 4)) % 2) * 160 + 40);

test('frame ranking favors detail and balanced exposure', () => {
  const sharp = analyzeFrame(frame(80, 60, checker));
  const flat = analyzeFrame(frame(80, 60, () => [128,128,128]));
  const black = analyzeFrame(frame(80, 60, () => [0,0,0]));
  assert.ok(sharp.score > flat.score); assert.ok(flat.exposure > black.exposure);
  assert.equal(sharp.signature.length, 48);
  assert.ok(Number.isFinite(analyzeFrame(frame(1,1,()=>[0,0,0])).score));
});

test('recommendations preserve the best frame and span the clip', () => {
  const frames = Array.from({length:31}, (_,i)=>({time:i/3,score:i === 0 ? 8 : 7.9,signature:Array(48).fill(.5)}));
  const picks=chooseFrames(frames,10);
  assert.equal(picks.length,3); assert.equal(picks[0].time,0);
  assert.ok(picks[1].time >= 3); assert.ok(Math.abs(picks[2].time-picks[1].time)>=3);
  assert.equal(new Set(picks.map(x=>x.time)).size,3);
  assert.deepEqual(chooseFrames([],10),[]); assert.equal(chooseFrames(frames.slice(0,1),10).length,1);
});

test('native size is preserved and large frames are bounded', () => {
  assert.deepEqual(fitSize(1920,1080),{width:1920,height:1080});
  assert.deepEqual(fitSize(3840,2160),{width:3840,height:2160});
  for (const [w,h] of [[7680,4320],[8000,8000],[2160,3840],[10000,10]]) {
    const out=fitSize(w,h); assert.ok(Math.max(out.width,out.height)<=4096); assert.ok(out.width*out.height<=8_410_000);
  }
});

test('crop positions stay inside the image and retain aspect ratio', () => {
  assert.deepEqual(cropRect(1920,1080),{x:0,y:0,width:1920,height:1080});
  assert.deepEqual(cropRect(1920,1080,1,100),{x:840,y:0,width:1080,height:1080});
  const portrait=cropRect(1080,1920,16/9,50,100);
  assert.equal(portrait.y+portrait.height,1920);
  assert.ok(Math.abs(portrait.width/portrait.height-16/9)<.004);
});

test('neutral settings preserve source pixels and enhancement stays opaque', () => {
  const source=frame(16,16,(x,y)=>[x*15,y*15,100]);
  const unchanged=enhance(source,{amount:0,exposure:0,warmth:0,vibrance:0,sharpness:0,look:'natural'});
  assert.deepEqual(unchanged.data,source.data);
  const bright=enhance(source,{exposure:20});
  assert.ok(bright.data[4*88]>source.data[4*88]);
  for(let i=3;i<bright.data.length;i+=4)assert.equal(bright.data[i],255);
  assert.notStrictEqual(bright.data,source.data);
});

test('alignment finds camera translation and rejects unrelated frames', () => {
  const pixel=(x,y)=>Array(3).fill((x*17+y*31+(x*y)%97)%200+20);
  const base=frame(100,80,pixel), shifted=frame(100,80,(x,y)=>pixel(x-3,y+2));
  const alignment=findTranslation(base,shifted);
  assert.equal(alignment.accepted,true); assert.equal(alignment.dx,3); assert.equal(alignment.dy,-2);
  assert.equal(findTranslation(base,frame(100,80,()=>[255,255,255])).accepted,false);
  assert.equal(findTranslation(base,frame(90,80,checker)).accepted,false);
});

test('blending preserves moving foreground and does not mutate the source', () => {
  const base=frame(100,80,(x,y)=>Array(3).fill(80+(x*7+y*11)%100));
  const neighbor=frame(100,80,(x,y)=>x>=45&&x<55&&y>=35&&y<45?[255,0,0]:Array(3).fill(83+(x*7+y*11)%100));
  const before=new Uint8ClampedArray(base.data), result=blendFrames(base,[neighbor]);
  assert.equal(result.used,1); assert.deepEqual(base.data,before);
  const moving=(40*100+50)*4; assert.deepEqual(result.data.slice(moving,moving+4),base.data.slice(moving,moving+4));
  assert.ok(result.data[0]>=base.data[0]);
  assert.equal(blendFrames(base,[]).used,0);
});
