import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { IDS,DEMO_PASSWORD } from '../connect/fixtures.js';
import { Post } from '../connect/models.js';

const clip=await readFile(new URL('./fixtures/short.mp4',import.meta.url));
const org='/organizations/'+IDS.bdcoe;
let base, server, store, a,b,c,d, first,second;
const req=(path,token,opts={})=>fetch(base+path,{...opts,headers:{...(token?{Authorization:'Bearer '+token}:{}),...opts.headers}});
const login=async n=>{const r=await req('/auth/login',null,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:n+'@meem.example',password:DEMO_PASSWORD})});assert.equal(r.status,200);return (await r.json()).token;};
const form=(coverMs)=>{const f=new FormData();f.append('video',new Blob([clip],{type:'video/mp4'}),'clip.mp4');f.append('caption','Private clip');f.append('audience','team');if(coverMs!==undefined)f.append('coverMs',coverMs);return f;};
const create=async (ms)=>{const r=await req(org+'/posts/video',a,{method:'POST',body:form(ms)});assert.equal(r.status,201,await r.clone().text());return (await r.json()).post;};
const url=id=>org+'/posts/'+id+'/poster';
before(async()=>{
  store=await createMemoryStore();
  server=createConnectApp({store,secret:'phase-four-test-secret-long-enough',demo:true}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port+'/api/connect';
  [a,b,c,d]=await Promise.all(['aarav','riya','dev','outsider'].map(login));
});
after(async()=>{await new Promise(r=>server.close(r));});
test('uploaded video exposes measured cover and duration metadata only, and chooses default if absent',async()=>{
  first=await create(undefined);second=await create('2000');
  assert.equal(first.hasPoster,true);assert.equal(first.videoDurationMs,4000);
  assert.equal(first.videoCoverMs,400);
  assert.equal(second.videoCoverMs,2000);assert.equal(first.videoPoster,undefined);assert.equal(first.video,undefined);
  const feed=(await (await req(org+'/feed',a)).json()).posts;
  assert.ok(feed.some(p=>p.id===first.id&&p.hasPoster&&!p.videoPoster&&p.videoDurationMs===4000));
});
test('private posters are real different JPEGs, with authenticated same-team reads',async()=>{
  const r=await req(url(first.id),a),s=await req(url(second.id),c);
  assert.equal(r.status,200);assert.equal(s.status,200);
  assert.match(r.headers.get('content-type'),/^image\/jpeg/);assert.equal(r.headers.get('cache-control'),'private, no-store');
  const x=Buffer.from(await r.arrayBuffer()),y=Buffer.from(await s.arrayBuffer());
  assert.ok(x.subarray(0,3).equals(Buffer.from([255,216,255])));assert.notDeepEqual(x,y);
});
test('poster routes deny outsiders, cross-team access, direct guessed IDs and unauthenticated HEAD',async()=>{
  for(const [token,status] of [[null,401],[b,404],[d,403]])for(const method of ['GET','HEAD'])assert.equal((await req(url(first.id),token,{method})).status,status);
  assert.equal((await req(url(IDS.photo),a)).status,404);
  assert.equal((await req('/organizations/'+IDS.other+'/posts/'+first.id+'/poster',d)).status,404);
  const head=await req(url(first.id),c,{method:'HEAD'});
  assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
});
test('invalid cover timestamps fail without creating a post',async()=>{
  const count=(await (await req(org+'/feed',a)).json()).posts.length;
  for(const ms of ['-1','4000','1;invalid'])assert.equal((await req(org+'/posts/video',a,{method:'POST',body:form(ms)})).status,400);
  assert.equal((await (await req(org+'/feed',a)).json()).posts.length,count);
});
test('Mongo binary poster is excluded from normal reads; existing posts can lack posters',async()=>{
  assert.equal(Post.schema.path('videoPoster').options.select,false);
  const model=new Post({organizationId:IDS.bdcoe,authorId:IDS.a,type:'video',audience:'team',audienceGroup:'Development',videoBytes:clip.length,video:clip});
  await model.validate();assert.equal(model.videoPosterBytes,0);
});

test('revoked membership during processing prevents the video and poster from being committed',async()=>{
  const beforeCount=(await (await req(org+'/feed',a)).json()).posts.length;
  const original=store.membership;
  let calls=0;
  store.membership=async (...args)=>++calls===1?original(...args):null;
  try{
    const result=await req(org+'/posts/video',a,{method:'POST',body:form('1000')});
    assert.equal(result.status,403);
    assert.equal(calls,2);
  }finally{store.membership=original;}
  assert.equal((await (await req(org+'/feed',a)).json()).posts.length,beforeCount);
});

test('legacy private video lazily receives real measured duration and JPEG; no media bytes in response',async()=>{
  const post=await store.createPost({organizationId:IDS.bdcoe,authorId:IDS.a,caption:'Older clip',type:'video',audience:'team',audienceGroup:'Development',videoBytes:clip.length,video:clip});
  const path=org+'/posts/'+post._id+'/preview';
  assert.equal((await req(path,null)).status,401);
  assert.equal((await req(path,b)).status,404);
  assert.equal((await req(path,d)).status,403);
  const before=await (await req(org+'/posts/'+post._id,a)).json();
  assert.equal(before.post.hasPoster,false);assert.equal(before.post.videoDurationMs,0);
  const [one,two]=await Promise.all([req(path,a),req(path,c)]);
  assert.equal(one.status,200);assert.equal(two.status,200);
  assert.deepEqual(await one.json(),{hasPoster:true,videoDurationMs:4000,videoCoverMs:400});
  assert.deepEqual(await two.json(),{hasPoster:true,videoDurationMs:4000,videoCoverMs:400});
  const r=await req(url(post._id),c);assert.equal(r.status,200);
  assert.ok(Buffer.from(await r.arrayBuffer()).subarray(0,3).equals(Buffer.from([255,216,255])));
  const feed=await (await req(org+'/feed',a)).json();
  assert.ok(feed.posts.some(p=>p.id===post._id&&p.hasPoster&&p.videoDurationMs===4000&&!p.video));
  const original=store.video;store.video=()=>{throw new Error('must not decode twice');};
  try{assert.equal((await req(path,a)).status,200);}finally{store.video=original;}
  assert.equal((await req(url(post._id),b)).status,404);
});
test('legacy preview generation rechecks revoked membership before persisting',async()=>{
  const post=await store.createPost({organizationId:IDS.bdcoe,authorId:IDS.a,type:'video',caption:'Revoked legacy',audience:'team',audienceGroup:'Development',videoBytes:clip.length,video:clip});
  const original=store.membership;let calls=0;
  store.membership=async(...args)=>++calls===1?original(...args):null;
  try{assert.equal((await req(org+'/posts/'+post._id+'/preview',a)).status,403);}
  finally{store.membership=original;}
  assert.equal((await (await req(org+'/posts/'+post._id,a)).json()).post.hasPoster,false);
});
