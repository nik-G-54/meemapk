import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';
import { byteRange, isMp4, MAX_VIDEO_BYTES } from '../connect/video.js';
import { Post } from '../connect/models.js';

const clip = await readFile(new URL('./fixtures/short.mp4',import.meta.url));
let base, server, a,b,c,d,post,store,override;
const org = '/organizations/'+IDS.bdcoe;
const req = (path,token,opts={}) => {
  const {body,...rest}=opts;
  return fetch(base+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{}),...rest.headers},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})});
};
const login=async(email)=> {
  const r=await req('/auth/login',null,{method:'POST',body:{email,password:DEMO_PASSWORD}});
  assert.equal(r.status,200);return (await r.json()).token;
};
const form=(bytes=clip,fields={caption:'Test video',audience:'team'})=>{
  const f=new FormData();
  if(bytes)f.append('video',new Blob([bytes],{type:'video/mp4'}),'sample.mp4');
  Object.entries(fields).forEach(([k,v])=>f.append(k,v));
  return f;
};
const body=async r=>Buffer.from(await r.arrayBuffer());
const path=()=>org+'/posts/'+post.id+'/video';
before(async()=>{
  store=await createMemoryStore();
  const membership=store.membership;
  store.membership=async(userId,orgId)=>{
    const m=await membership(userId,orgId);
    return m&&override?.userId===userId?{...m,...override.fields}:m;
  };
  server=createConnectApp({store,secret:'phase-three-test-secret-long-enough',demo:true}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port+'/api/connect';
  [a,b,c,d]=await Promise.all(['aarav','riya','dev','outsider'].map(x=>login(x+'@meem.example')));
});
after(async()=>{await new Promise(r=>server.close(r));});
test('ISO BMFF bounds/brand checks reject empty, invalid and truncated data',()=>{
  assert.equal(isMp4(clip),true);
  assert.equal(isMp4(Buffer.from('this is not a video')),false);
  assert.equal(isMp4(clip.subarray(0,clip.length-1)),false);
  const wrong=Buffer.from(clip);wrong.write('XXXX',4);assert.equal(isMp4(wrong),false);
  assert.equal(isMp4(Buffer.alloc(MAX_VIDEO_BYTES+1)),false);
});
test('range parser handles prefix, open-ended and suffix; rejects malformed/multiple',()=>{
  assert.deepEqual(byteRange(undefined,100),{start:0,end:99,partial:false});
  assert.deepEqual(byteRange('bytes=2-8',100),{start:2,end:8,partial:true});
  assert.deepEqual(byteRange('bytes=90-',100),{start:90,end:99,partial:true});
  assert.deepEqual(byteRange('bytes=-10',100),{start:90,end:99,partial:true});
  assert.deepEqual(byteRange('bytes=98-500',100),{start:98,end:99,partial:true});
  for(const r of ['bytes=1-0','bytes=100-','bytes=-0','bytes=-','bytes=0-1,3-4','words=0-1','bytes=999999999999999999999-'])assert.equal(byteRange(r,100),null,r);
});
test('video publishing requires valid auth/membership, multipart and server-owned audience',async()=>{
  assert.equal((await req(org+'/posts/video',null,{method:'POST',body:form()})).status,401);
  assert.equal((await req(org+'/posts/video',d,{method:'POST',body:form()})).status,403);
  assert.equal((await req(org+'/posts/video',a,{method:'POST',body:form(null)})).status,400);
  assert.equal((await req(org+'/posts/video',a,{method:'POST',body:form(clip,{caption:'bad',audience:'team',audienceGroup:'Design'})})).status,400);
  assert.equal((await req(org+'/posts',a,{method:'POST',body:{type:'video',caption:'no video'}})).status,400);
});
test('oversized or spoofed videos rejected without storing posts',async()=>{
  const before=(await (await req(org+'/feed',a)).json()).posts.length;
  assert.equal((await req(org+'/posts/video',a,{method:'POST',body:form(Buffer.from('not an MP4'))})).status,415);
  assert.equal((await req(org+'/posts/video',a,{method:'POST',body:form(Buffer.alloc(50*1024*1024+1))})).status,413);
  assert.equal((await (await req(org+'/feed',a)).json()).posts.length,before);
});
test('valid restricted video upload returns metadata, never media bytes',async()=>{
  const r=await req(org+'/posts/video',a,{method:'POST',body:form()});
  assert.equal(r.status,201,await r.clone().text());post=(await r.json()).post;
  assert.equal(post.type,'video');assert.equal(post.audienceGroup,'Development');assert.equal(post.hasVideo,true);assert.equal(post.videoBytes,clip.length);assert.equal(post.hasImage,false);assert.equal(post.video,undefined);
  const included=async token=>(await (await req(org+'/feed',token)).json()).posts.some(p=>p.id===post.id);
  assert.equal(await included(a),true);assert.equal(await included(c),true);assert.equal(await included(b),false);
});
test('authorized video GET and HEAD respond with correct bytes and private headers',async()=>{
  const r=await req(path(),a);
  assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'video/mp4');
  assert.equal(r.headers.get('accept-ranges'),'bytes');assert.equal(r.headers.get('cache-control'),'private, no-store');
  assert.equal(Number(r.headers.get('content-length')),clip.length);assert.deepEqual(await body(r),clip);
  const head=await req(path(),c,{method:'HEAD'});
  assert.equal(head.status,200);assert.equal(Number(head.headers.get('content-length')),clip.length);assert.equal((await body(head)).length,0);
});
test('authorized seek range requests return exact slices',async()=>{
  for(const [range,start,end] of [['bytes=7-40',7,40],['bytes=12-',12,clip.length-1],['bytes=-15',clip.length-15,clip.length-1],['bytes=1-9999999',1,clip.length-1]]){
    const r=await req(path(),c,{headers:{Range:range}});
    assert.equal(r.status,206);assert.equal(r.headers.get('content-range'),'bytes '+start+'-'+end+'/'+clip.length);
    assert.equal(Number(r.headers.get('content-length')),end-start+1);
    assert.deepEqual(await body(r),clip.subarray(start,end+1));
  }
});
test('invalid range returns 416 with unsatisfied content range',async()=>{
  for(const range of ['bytes='+clip.length+'-','bytes=9-2','bytes=0-2,4-5','bytes=-0']){
    const r=await req(path(),a,{headers:{Range:range}});
    assert.equal(r.status,416);assert.equal(r.headers.get('content-range'),'bytes */'+clip.length);assert.equal((await body(r)).length,0);
  }
});
test('all range requests are protected, even with guessed ID, HEAD and invalid ranges',async()=>{
  for(const [token,code] of [[null,401],[b,404],[d,403]]){
    for(const opts of [{headers:{Range:'bytes=0-10'}},{method:'HEAD'},{headers:{Range:'bytes=999999999-'}}]){
      const r=await req(path(),token,opts);assert.equal(r.status,code);assert.equal(r.headers.get('content-range'),null);
    }
  }
  assert.equal((await req(org+'/posts/'+IDS.photo+'/video',a)).status,404);
  assert.equal((await req('/organizations/'+IDS.other+'/posts/'+post.id+'/video',d)).status,404);
});
test('video range authorization follows current group and membership with unchanged JWT',async()=>{
  override={userId:IDS.c,fields:{team:'Design'}};
  assert.equal((await req(path(),c,{headers:{Range:'bytes=0-1'}})).status,404);
  override={userId:IDS.c,fields:{active:false}};
  assert.equal((await req(path(),c,{headers:{Range:'bytes=0-1'}})).status,403);
  override=null;
  assert.equal((await req(path(),c,{headers:{Range:'bytes=0-1'}})).status,206);
});
test('Mongo model excludes bytes from default reads and validates metadata',async()=>{
  assert.equal(Post.schema.path('video').options.select,false);
  const input={organizationId:IDS.bdcoe,authorId:IDS.a,type:'video',audience:'team',audienceGroup:'Development',videoBytes:clip.length,video:clip};
  await new Post(input).validate();
  await assert.rejects(new Post({...input,videoBytes:0}).validate());
  await assert.rejects(new Post({...input,videoBytes:MAX_VIDEO_BYTES+1}).validate());
});

test('larger than legacy limit is delivered from disk with exact ranges',async()=>{
  // Legal MP4 free box makes a bounded synthetic fixture without real media.
  const padding=Buffer.alloc(11*1024*1024);
  padding.writeUInt32BE(padding.length,0);padding.write('free',4);
  const large=Buffer.concat([clip,padding]);
  const r=await req(org+'/posts/video',a,{method:'POST',body:form(large)});
  assert.equal(r.status,201,await r.clone().text());const added=(await r.json()).post;
  assert.equal(added.videoBytes,large.length);assert.equal(added.videoKey,undefined);
  const ref=await store.videoReference(IDS.bdcoe,await store.membership(IDS.a,IDS.bdcoe),added.id);
  assert.equal(ref.bytes,large.length);
  assert.equal(await store.video(IDS.bdcoe,await store.membership(IDS.a,IDS.bdcoe),added.id),null);
  const url=org+'/posts/'+added.id+'/video';
  const response=await req(url,c,{headers:{Range:'bytes=-31'}});
  assert.equal(response.status,206);assert.deepEqual(await body(response),large.subarray(-31));
  assert.equal((await req(url,b,{headers:{Range:'bytes=0-31'}})).status,404);
  assert.equal((await req(url,a,{method:'HEAD'})).headers.get('content-length'),String(large.length));
});
