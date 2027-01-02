import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createConnectApp} from '../connect/app.js';
import {createMemoryStore} from '../connect/memory-store.js';
import {IDS,DEMO_PASSWORD} from '../connect/fixtures.js';
import {reelLimits,reelDurationAllowed} from '../connect/reels.js';
import {feedKindFilter,mongoPostScope} from '../connect/policy.js';
import {Post} from '../connect/models.js';

const clip=await readFile(new URL('./fixtures/short.mp4',import.meta.url));
const org='/organizations/'+IDS.bdcoe;
let store,server,base,a,b,c,d,teamReel,temp,short,long;
const request=(path,token,opts={})=>fetch(base+path,{...opts,headers:{...(token?{Authorization:'Bearer '+token}:{}),...opts.headers}});
const json=(body,method='POST')=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const get=(path,token)=>request(path,token).then(r=>r.json());
const form=(bytes=clip,fields={})=>{
  const f=new FormData();
  f.append('video',new Blob([bytes],{type:'video/mp4'}),'clip.mp4');
  for(const [key,value] of Object.entries({caption:'Development reel',audience:'team',...fields}))f.append(key,value);
  return {method:'POST',body:f};
};
const login=async email=>{
  const r=await request('/auth/login',null,json({email,password:DEMO_PASSWORD}));
  assert.equal(r.status,200);
  return (await r.json()).token;
};
before(async()=>{
  store=await createMemoryStore();
  server=createConnectApp({store,secret:'test-only-reel-secret-with-more-than-32-chars',demo:true}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  base='http://127.0.0.1:'+server.address().port+'/api/connect';
  [a,b,c,d]=await Promise.all(['aarav','riya','dev','outsider'].map(name=>login(name+'@meem.example')));
  temp=await mkdtemp(join(tmpdir(),'meem-reels-test-'));
  for(const [filename,seconds] of [['short.mp4',2],['long.mp4',61]]){
    execFileSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=teal:s=64x96:r=2','-t',String(seconds),'-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','+faststart','-y',join(temp,filename)],{timeout:20000});
  }
  [short,long]=await Promise.all(['short.mp4','long.mp4'].map(name=>readFile(join(temp,name))));
});
after(async()=>{await new Promise(resolve=>server?.close(resolve));if(temp)await rm(temp,{recursive:true,force:true});});
test('reels capability advertises limits and default range; invalid configuration fails fast',async()=>{
  assert.deepEqual((await get('/info')).reelLimits,{minMs:3000,maxMs:60000});
  assert.equal((await get('/info')).reelsRevision,1);
  assert.deepEqual(reelLimits({REEL_MIN_SECONDS:'5',REEL_MAX_SECONDS:'30'}),{minMs:5000,maxMs:30000});
  for(const env of [{REEL_MIN_SECONDS:'0'},{REEL_MAX_SECONDS:'61'},{REEL_MIN_SECONDS:'1.5'},{REEL_MIN_SECONDS:'40',REEL_MAX_SECONDS:'30'}])assert.throws(()=>reelLimits(env));
  assert.equal(reelDurationAllowed(3000,reelLimits({})),true);
  assert.equal(reelDurationAllowed(60000,reelLimits({})),true);
  assert.equal(reelDurationAllowed(2999,reelLimits({})),false);
  assert.equal(reelDurationAllowed(60001,reelLimits({})),false);
});
test('reels list requires authentication and membership, validates page, starts empty',async()=>{
  assert.equal((await request(org+'/reels')).status,401);
  assert.equal((await request(org+'/reels',d)).status,403);
  assert.equal((await request(org+'/reels?page=NaN',a)).status,400);
  assert.deepEqual(await get(org+'/reels',a),{posts:[],nextPage:null});
});
test('publish actual team MP4 reel with selected cover and measured duration, no binary in feed',async()=>{
  const r=await request(org+'/posts/reel',a,form(clip,{coverMs:'2000'}));
  assert.equal(r.status,201,await r.clone().text());
  teamReel=(await r.json()).post;
  assert.equal(teamReel.type,'reel');
  assert.equal(teamReel.videoDurationMs,4000);
  assert.equal(teamReel.videoCoverMs,2000);
  assert.equal(teamReel.hasPoster,true);
  assert.equal(teamReel.audienceGroup,'Development');
  assert.equal(teamReel.author.id,IDS.a);
  assert.equal(teamReel.videoBytes,clip.length);
  assert.ok(!('video' in teamReel)&&!('videoPoster' in teamReel));
});
test('reels and normal Home video posts stay separate',async()=>{
  const regular=await request(org+'/posts/video',a,form());
  assert.equal(regular.status,201);
  const normal=(await regular.json()).post;
  const home=await get(org+'/feed',a),reels=await get(org+'/reels',a);
  assert.ok(home.posts.some(p=>p.id===normal.id));
  assert.ok(home.posts.every(p=>p.type!=='reel'));
  assert.deepEqual(reels.posts.map(p=>p.id),[teamReel.id]);
});
test('same-team across cohorts sees reel; different team and tenant cannot list it',async()=>{
  assert.deepEqual((await get(org+'/reels',c)).posts.map(p=>p.id),[teamReel.id]);
  assert.deepEqual((await get(org+'/reels',b)).posts,[]);
  assert.equal((await request(org+'/reels',d)).status,403);
  assert.deepEqual((await get('/organizations/'+IDS.other+'/reels',d)).posts,[]);
});
test('private reel original, poster, preview, HEAD and byte range authorized only for same audience',async()=>{
  const route=org+'/posts/'+teamReel.id;
  const poster=await request(route+'/poster',c);
  assert.equal(poster.status,200);assert.equal(poster.headers.get('content-type'),'image/jpeg');assert.equal(poster.headers.get('cache-control'),'private, no-store');
  assert.equal((await get(route+'/preview',c)).videoDurationMs,4000);
  const partial=await request(route+'/video',c,{headers:{Range:'bytes=0-31'}});
  assert.equal(partial.status,206);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),clip.subarray(0,32));
  assert.equal(partial.headers.get('content-range'),'bytes 0-31/'+clip.length);
  const head=await request(route+'/video',c,{method:'HEAD'});assert.equal(head.status,200);assert.equal(Number(head.headers.get('content-length')),clip.length);assert.equal((await head.arrayBuffer()).byteLength,0);
  for(const [token,status] of [[b,404],[d,403],[null,401]]){
    for(const suffix of ['', '/poster','/preview','/video','/comments']){
      assert.equal((await request(route+suffix,token)).status,status);
    }
    assert.equal((await request(route+'/video',token,{method:'HEAD'})).status,status);
    assert.equal((await request(route+'/poster',token,{method:'HEAD'})).status,status);
    assert.equal((await request(route+'/video',token,{headers:{Range:'bytes=0-31'}})).status,status);
    assert.equal((await request(route+'/like',token,json({liked:true},'PUT'))).status,status);
    assert.equal((await request(route+'/comments',token,json({text:'Denied'}))).status,status);
  }
  assert.equal((await request('/organizations/'+IDS.other+'/posts/'+teamReel.id+'/video',d)).status,404);
});
test('like, unlike and comments share existing access checks and count correctly',async()=>{
  const route=org+'/posts/'+teamReel.id;
  for(let i=0;i<2;i++)assert.deepEqual(await (await request(route+'/like',c,json({liked:true},'PUT'))).json(),{isLiked:true,likeCount:1});
  assert.equal((await request(route+'/comments',c,json({text:'Nice reel'}))).status,201);
  assert.equal((await get(route+'/comments',a)).comments[0].text,'Nice reel');
  const row=(await get(org+'/reels',c)).posts[0];
  assert.equal(row.commentCount,1);assert.equal(row.isLiked,true);
  assert.deepEqual(await (await request(route+'/like',c,json({liked:false},'PUT'))).json(),{isLiked:false,likeCount:0});
});
test('server rejects actual short and long clips, even if client attempts to forge duration',async()=>{
  for(const bytes of [short,long]){
    const result=await request(org+'/posts/reel',a,form(bytes));
    assert.equal(result.status,422,await result.clone().text());
    assert.match((await result.json()).error,/3–60 seconds/);
  }
  assert.equal((await request(org+'/posts/reel',a,form(short,{durationMs:'4000'}))).status,400);
  assert.equal((await request(org+'/posts/reel',a,form(clip,{audienceGroup:'Design'}))).status,400);
  assert.equal((await request(org+'/posts/reel',a,form(Buffer.from('not mp4')))).status,415);
  assert.equal((await request(org+'/posts',a,json({caption:'fake reel',type:'reel'}))).status,400);
  assert.equal((await request(org+'/posts/reel',d,form())).status,403);
  assert.equal((await request(org+'/posts/reel',a,form(Buffer.alloc(20*1024*1024+1)))).status,413);
});
test('cohort and organization reel audience still server-derived',async()=>{
  const cohort=(await (await request(org+'/posts/reel',a,form(clip,{audience:'cohort'}))).json()).post;
  const common=(await (await request(org+'/posts/reel',a,form(clip,{audience:'organization'}))).json()).post;
  assert.equal(cohort.audienceGroup,'2028');assert.equal(common.audienceGroup,'');
  const riya=(await get(org+'/reels',b)).posts.map(p=>p.id);
  const dev=(await get(org+'/reels',c)).posts.map(p=>p.id);
  assert.ok(riya.includes(cohort.id)&&riya.includes(common.id)&&!riya.includes(teamReel.id));
  assert.ok(dev.includes(teamReel.id)&&dev.includes(common.id)&&!dev.includes(cohort.id));
});
test('reel publication rechecks current membership and rejects scope changes during processing',async()=>{
  const before=(await get(org+'/reels',a)).posts.map(p=>p.id);
  const original=store.membership;let calls=0;
  store.membership=async(...args)=>{
    const m=await original(...args);
    return ++calls===1?m:{...m,team:'Design'};
  };
  try{
    assert.equal((await request(org+'/posts/reel',a,form())).status,403);
    assert.equal(calls,2);
  }finally{store.membership=original;}
  assert.deepEqual((await get(org+'/reels',a)).posts.map(p=>p.id),before);
});
test('existing reel direct media follows current team membership using the same JWT',async()=>{
  const original=store.membership;
  store.membership=async(...args)=>({...await original(...args),team:'Design'});
  try{
    assert.equal((await request(org+'/posts/'+teamReel.id+'/video',c,{headers:{Range:'bytes=0-31'}})).status,404);
    assert.equal((await request(org+'/posts/'+teamReel.id+'/poster',c)).status,404);
    assert.ok(!(await get(org+'/reels',c)).posts.some(p=>p.id===teamReel.id));
  }finally{store.membership=original;}
});
test('kind AND audience scope precede pagination, no leaks from newer forbidden rows',async()=>{
  // Seed directly only to test large, deterministic store result sets without
  // repeatedly decoding identical fixtures. Actual uploads tested above.
  for(let i=0;i<15;i++){
    await store.createPost({organizationId:IDS.bdcoe,authorId:IDS.a,caption:'Visible '+i,type:'reel',audience:'team',audienceGroup:'Development'});
    await store.createPost({organizationId:IDS.bdcoe,authorId:IDS.b,caption:'Forbidden '+i,type:'reel',audience:'team',audienceGroup:'Design'});
    await store.createPost({organizationId:IDS.bdcoe,authorId:IDS.a,caption:'Home '+i,type:'text',audience:'organization'});
  }
  const page1=await get(org+'/reels?page=1',c),page2=await get(org+'/reels?page=2',c);
  assert.equal(page1.posts.length,12);assert.equal(page1.nextPage,2);
  const all=[...page1.posts,...page2.posts];
  assert.ok(all.every(p=>p.type==='reel'&&!p.caption.startsWith('Forbidden')));
  assert.equal(new Set(all.map(p=>p.id)).size,all.length);
  assert.ok((await get(org+'/feed',c)).posts.every(p=>p.type!=='reel'));
});
test('Mongo filter combines content kind with shared policy and validates reel media fields',async()=>{
  const membership={active:true,role:'member',organizationId:IDS.bdcoe,team:'Development',cohort:'2030'};
  const scope={...mongoPostScope(IDS.bdcoe,membership),...feedKindFilter('reels')};
  assert.equal(scope.type,'reel'); assert.equal(scope.organizationId,IDS.bdcoe);
  assert.ok(scope.$or.some(c=>c.audience==='team'&&c.audienceGroup==='Development'));
  assert.deepEqual(feedKindFilter('home'),{type:{$ne:'reel'}});
  const fields={organizationId:IDS.bdcoe,authorId:IDS.a,audience:'team',audienceGroup:'Development',type:'reel'};
  assert.ok((await new Post({...fields,videoBytes:0,videoDurationMs:4000}).validate().catch(e=>e)).errors.videoBytes);
  assert.ok((await new Post({...fields,videoBytes:100,videoDurationMs:0}).validate().catch(e=>e)).errors.videoDurationMs);
  await new Post({...fields,videoBytes:100,videoDurationMs:4000}).validate();
  assert.ok(Post.schema.indexes().some(([index])=>index.organizationId===1&&index.type===1&&index.audienceGroup===1));
});
