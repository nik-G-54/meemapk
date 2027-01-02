import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';
import { Account, Membership, Post } from '../connect/models.js';
let server, base, tokenA, tokenB, tokenD, created;
const url = org => '/organizations/'+org;
const request = async(path,token,options={}) => {
  const { body, ...rest } = options;
  const form = body instanceof FormData;
  return fetch(base+path,{ ...rest, headers:{ ...(token?{Authorization:'Bearer '+token}:{}), ...(body&&!form?{'Content-Type':'application/json'}:{}), ...rest.headers }, ...(body?{body:form?body:JSON.stringify(body)}:{}) });
};
const login = async email => {
  const r=await request('/auth/login',null,{method:'POST',body:{email,password:DEMO_PASSWORD}});
  assert.equal(r.status,200);
  return r.json();
};
before(async()=>{
  const app=createConnectApp({store:await createMemoryStore(),secret:'test-secret-for-automated-tests-only-long-enough',demo:true});
  server=app.listen(0,'127.0.0.1'); await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port+'/api/connect';
  tokenA=(await login('aarav@meem.example')).token;
  tokenB=(await login('riya@meem.example')).token;
  tokenD=(await login('outsider@meem.example')).token;
});
after(async()=>{await new Promise(r=>server.close(r));});
test('declares explicit demo API',async()=>{assert.deepEqual(await (await request('/info')).json(),{app:'meem-connect',demo:true,phase:5,previewRevision:2,reelsRevision:1,reelLimits:{minMs:3000,maxMs:60000},mediaRevision:1,mediaLimits:{videoBytes:52428800,reelBytes:20971520,webBytes:10485760},studioRevision:1,studioDurations:[3,5,8,10,15],offlineRevision:1,authRevision:1});});
test('rejects unauthorized feed and invalid token',async()=>{
  assert.equal((await request(url(IDS.bdcoe)+'/feed')).status,401);
  assert.equal((await request(url(IDS.bdcoe)+'/feed','invalid')).status,401);
});
test('private registration disabled, incorrect password and inactive member denied',async()=>{
  assert.equal((await request('/auth/login',null,{method:'POST',body:{email:'someone@meem.example',password:DEMO_PASSWORD}})).status,401);
  assert.equal((await request('/auth/login',null,{method:'POST',body:{email:'aarav@meem.example',password:'wrongpassword'}})).status,401);
  assert.equal((await request('/auth/login',null,{method:'POST',body:{email:'inactive@meem.example',password:DEMO_PASSWORD}})).status,403);
});
test('returns server-owned membership and no password hash',async()=>{
  const r=await request('/auth/me',tokenA);const p=await r.json();
  assert.equal(p.memberships[0].organization.id,IDS.bdcoe);assert.equal(p.memberships[0].cohort,'2028');
  assert.ok(!JSON.stringify(p).includes('passwordHash'));assert.equal(r.headers.get('cache-control'),'private, no-store');
});
test('feed is tenant scoped and excludes email, likes identity and credentials',async()=>{
  const r=await request(url(IDS.bdcoe)+'/feed',tokenA);assert.equal(r.status,200);
  const payload=await r.json();assert.equal(payload.posts.length,3);
  assert.ok(payload.posts.every(p=>p.organizationId===IDS.bdcoe && p.audience==='organization'));
  assert.ok(!JSON.stringify(payload).includes('@meem.example'));assert.ok(!JSON.stringify(payload).includes('passwordHash'));
  assert.equal(payload.nextPage,null);
  const other=await (await request(url(IDS.other)+'/feed',tokenD)).json();
  assert.deepEqual(other.posts.map(x=>x.id),[IDS.otherPost]);
});
test('outsider denied even with known organization ID',async()=>{
  assert.equal((await request(url(IDS.bdcoe)+'/feed',tokenD)).status,403);
  assert.equal((await request(url(IDS.other)+'/feed',tokenA)).status,403);
});
test('rejects malformed page, organization and direct post ID',async()=>{
  assert.equal((await request(url(IDS.bdcoe)+'/feed?page=NaN',tokenA)).status,400);
  assert.equal((await request('/organizations/not-id/feed',tokenA)).status,400);
  assert.equal((await request(url(IDS.bdcoe)+'/posts/bad',tokenA)).status,400);
});
test('cross-tenant direct ID, media, likes and comments denied',async()=>{
  const p=url(IDS.bdcoe)+'/posts/'+IDS.otherPost;
  for(const [path,method,body] of [[p,'GET'],[p+'/photo','GET'],[p+'/comments','GET'],[p+'/comments','POST',{text:'intrusion'}],[p+'/like','PUT',{liked:true}]]) assert.equal((await request(path,tokenA,{method,body})).status,404);
  const target=url(IDS.bdcoe)+'/posts/'+IDS.photo;
  for(const [path,method,body] of [[target,'GET'],[target+'/photo','GET'],[target+'/comments','POST',{text:'intrusion'}],[target+'/like','PUT',{liked:true}]]) assert.equal((await request(path,tokenD,{method,body})).status,403);
});
test('server ignores no spoofed identity, rejects foreign audience and empty input',async()=>{
  const p=url(IDS.bdcoe)+'/posts';
  assert.equal((await request(p,tokenA,{method:'POST',body:{caption:'hello',authorId:IDS.d}})).status,400);
  assert.equal((await request(p,tokenA,{method:'POST',body:{caption:'hello',audience:'foreign'}})).status,400);
  assert.equal((await request(p,tokenA,{method:'POST',body:{caption:'   '}})).status,400);
  assert.equal((await request(p,tokenD,{method:'POST',body:{caption:'hello'}})).status,403);
});
test('creates text post and member can see it',async()=>{
  const r=await request(url(IDS.bdcoe)+'/posts',tokenA,{method:'POST',body:{caption:'Interview test post',type:'text'}});
  assert.equal(r.status,201);created=(await r.json()).post;
  assert.equal(created.author.id,IDS.a);
  const result=await request(url(IDS.bdcoe)+'/posts/'+created.id,tokenB);
  assert.equal(result.status,200);assert.equal((await result.json()).post.caption,'Interview test post');
});
test('idempotent likes and comments with correct count',async()=>{
  const p=url(IDS.bdcoe)+'/posts/'+created.id;
  for(let i=0;i<2;i++){
    const r=await request(p+'/like',tokenB,{method:'PUT',body:{liked:true}});
    assert.deepEqual(await r.json(),{isLiked:true,likeCount:1});
  }
  const r=await request(p+'/comments',tokenB,{method:'POST',body:{text:'Well done!'}});assert.equal(r.status,201);
  assert.equal((await (await request(p+'/comments',tokenA)).json()).comments[0].text,'Well done!');
  assert.equal((await (await request(p,tokenA)).json()).post.commentCount,1);
  assert.deepEqual(await (await request(p+'/like',tokenB,{method:'PUT',body:{liked:false}})).json(),{isLiked:false,likeCount:0});
});
test('photo upload and authenticated delivery; spoofed file rejected',async()=>{
  const p=url(IDS.bdcoe)+'/posts';
  const invalid=new FormData();invalid.append('image',new Blob(['not an image'],{type:'image/jpeg'}),'bad.jpg');
  assert.equal((await request(p,tokenA,{method:'POST',body:invalid})).status,415);
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLUcAAAAASUVORK5CYII=','base64');
  const form=new FormData();form.append('image',new Blob([bytes],{type:'image/png'}),'pixel.png');form.append('caption','Test photo');form.append('type','photo');
  const r=await request(p,tokenA,{method:'POST',body:form});assert.equal(r.status,201);
  const post=(await r.json()).post;assert.equal(post.hasImage,true);assert.ok(!('photo' in post));
  const endpoint=p+'/'+post.id+'/photo';
  const ok=await request(endpoint,tokenB);assert.equal(ok.status,200);assert.equal(ok.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await ok.arrayBuffer()),bytes);
  assert.equal((await request(endpoint)).status,401);assert.equal((await request(endpoint,tokenD)).status,403);
});
test('deny privilege changes and legacy API calls',async()=>{
  assert.equal((await request('/auth/username',tokenA,{method:'PATCH',body:{username:'Aarav',role:'admin'}})).status,400);
  assert.equal((await request('/auth/username',tokenA,{method:'PATCH',body:{username:'Aarav S'}})).status,200);
  assert.equal((await fetch(base.replace('/connect','')+'/posts')).status,404);
});
test('mongo models use independent collections, unique memberships and scoped feed index',()=>{
  assert.ok(Account.collection.name.startsWith('connect'));
  assert.ok(Membership.schema.indexes().some(([fields,opts])=>fields.userId===1&&fields.organizationId===1&&opts.unique));
  assert.ok(Post.schema.indexes().some(([fields])=>fields.organizationId===1&&fields.audience===1&&fields.createdAt===-1));
});
test('seeded synthetic photo is delivered only to authorized member',async()=>{
  const path=url(IDS.bdcoe)+'/posts/'+IDS.photo+'/photo';
  const ok=await request(path,tokenA);
  assert.equal(ok.status,200);assert.equal(ok.headers.get('content-type'),'image/jpeg');
  const bytes=Buffer.from(await ok.arrayBuffer());assert.ok(bytes.length>10000);assert.equal(bytes[0],255);assert.equal(bytes[1],216);
  assert.equal((await request(path,tokenD)).status,403);
});
test('pagination returns bounded pages and stable unique records',async()=>{
  for(let i=0;i<12;i++)assert.equal((await request(url(IDS.bdcoe)+'/posts',tokenA,{method:'POST',body:{caption:'pagination '+i}})).status,201);
  const first=await (await request(url(IDS.bdcoe)+'/feed?page=1',tokenA)).json();
  const second=await (await request(url(IDS.bdcoe)+'/feed?page=2',tokenA)).json();
  assert.equal(first.posts.length,12);assert.equal(first.nextPage,2);assert.equal(second.nextPage,null);
  assert.equal(new Set([...first.posts,...second.posts].map(p=>p.id)).size,first.posts.length+second.posts.length);
});
test('rejects oversized photo without storing it',async()=>{
  const bytes=new Uint8Array(4*1024*1024+1);bytes.set([255,216,255,0]);
  const form=new FormData();form.append('image',new Blob([bytes],{type:'image/jpeg'}),'large.jpg');
  const r=await request(url(IDS.bdcoe)+'/posts',tokenA,{method:'POST',body:form});
  assert.equal(r.status,413);
});
