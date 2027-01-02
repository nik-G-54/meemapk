import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCoverMs, chooseCoverMs, readDurationMs, createVideoPoster, MAX_POSTER_BYTES, VideoPosterError } from '../connect/video-poster.js';
const clip = await readFile(new URL('./fixtures/short.mp4',import.meta.url));
test('cover timestamp is a bounded decimal integer and cannot inject process options',()=>{
  assert.equal(parseCoverMs(undefined),undefined);assert.equal(parseCoverMs('1234'),1234);
  for(const bad of ['-1','1.5','NaN','1;anything','3600001','99999999999999999',{},123])assert.throws(()=>parseCoverMs(bad),VideoPosterError);
});
test('default cover is near the opening; timestamps are clamped to decodable tail',()=>{
  assert.equal(chooseCoverMs(4000),400);assert.equal(chooseCoverMs(4000,2000),2000);
  assert.equal(chooseCoverMs(4000,3999),3750);
  assert.throws(()=>chooseCoverMs(4000,4000),VideoPosterError);
  assert.throws(()=>chooseCoverMs(NaN),VideoPosterError);
});
test('local FFmpeg generates real distinct bounded JPEG frames from the fixture',async()=>{
  const first=await createVideoPoster(clip,0),second=await createVideoPoster(clip,2000);
  assert.equal(first.durationMs,4000);assert.equal(first.coverMs,0);assert.equal(second.coverMs,2000);
  assert.ok(first.poster.length<MAX_POSTER_BYTES);assert.ok(first.poster.subarray(0,3).equals(Buffer.from([255,216,255])));
  assert.notDeepEqual(first.poster,second.poster);
});
test('rejects malformed input before calling an external processor',async()=>{
  await assert.rejects(createVideoPoster(Buffer.from('not video')),err=>err instanceof VideoPosterError&&err.status===415);
});

test('unavailable container duration falls back to measured video stream',()=>{
  assert.equal(readDurationMs('N/A','4.000'),4000);
  assert.equal(readDurationMs('0','1.5'),1500);
  assert.equal(readDurationMs('4.000','3.999'),4000);
  assert.equal(readDurationMs('3','61'),61000);
  assert.throws(()=>readDurationMs('N/A','N/A'),VideoPosterError);
  assert.throws(()=>readDurationMs('7200','4'),VideoPosterError);
});
