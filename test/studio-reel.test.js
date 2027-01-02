import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,writeFile,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { createMediaStorage } from '../connect/media-storage.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';
const run=promisify(execFile);
let base,server,store,media,dir,jpg,a,b,c,d;
const org='/organizations/'+IDS.bdcoe;
const req=(path,token,options={})=>fetch(base+path,{...options,headers:{...(token?{Authorization:'Bearer '+token}:{}),...options.headers}});
const login=async email=>{
  const r=await req('/auth/login',null,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:DEMO_PASSWORD})});
  assert.equal(r.status,200);return (await r.json()).token;
};
const form=(fields={},image=jpg)=>{
  const f=new FormData();if(image)f.append('image',new Blob([image],{type:'image/jpeg'}),'art.jpg');
  Object.entries({caption:'Synthetic artwork',audience:'team',seconds:'3',motion:'zoom',...fields}).forEach(([k,v])=>f.append(k,v));return f;
};
before(async()=>{
  dir=await mkdtemp(join(tmpdir(),'studio-test-'));const path=join(dir,'art.jpg');
  await run('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=180x320:d=0.04','-frames:v','1','-threads','1','-y',path]);
  jpg=await readFile(path);store=await createMemoryStore();media=createMediaStorage();
  server=createConnectApp({store,secret:'studio-test-secret-32-chars-long-enough',demo:true,media}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port+'/api/connect';
  [a,b,c,d]=await Promise.all(['aarav','riya','dev','outsider'].map(x=>login(x+'@meem.example')));
});
after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
test('Studio rejects invalid motion, duration, spoofed images and outsider requests',async()=>{
  for(const fields of [{motion:'shell'},{seconds:'60'},{seconds:'2'},{audienceGroup:'Design'}])assert.equal((await req(org+'/posts/studio-reel',a,{method:'POST',body:form(fields)})).status,400);
  assert.equal((await req(org+'/posts/studio-reel',d,{method:'POST',body:form()})).status,403);
  assert.equal((await req(org+'/posts/studio-reel',a,{method:'POST',body:form({},Buffer.from('fake'))})).status,415);
});
test('Studio publishes a real silent 9:16 MP4 only to the chosen team',async()=>{
  const r=await req(org+'/posts/studio-reel',a,{method:'POST',body:form()});
  assert.equal(r.status,201,await r.clone().text());
  const post=(await r.json()).post;
  assert.equal(post.type,'reel');assert.equal(post.videoDurationMs,3000);assert.equal(post.audienceGroup,'Development');assert.equal(post.hasPoster,true);
  const url=org+'/posts/'+post.id+'/video';
  assert.equal((await req(url,b)).status,404);assert.equal((await req(url,d)).status,403);
  assert.equal((await req(url,c,{headers:{Range:'bytes=0-31'}})).status,206);
  const clip=join(dir,'rendered.mp4');await writeFile(clip,Buffer.from(await (await req(url,c)).arrayBuffer()));
  const {stdout}=await run('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,codec_name','-of','json',clip]);
  assert.deepEqual(JSON.parse(stdout).streams,[{codec_name:'h264',codec_type:'video',width:720,height:1280}]);
  const feed=await (await req(org+'/reels',c)).json();assert.ok(feed.posts.some(p=>p.id===post.id));
  assert.equal((await req(org+'/posts/'+post.id+'/poster',c)).status,200);
});
test('Studio checks membership again after rendering before committing private media',async()=>{
  const original=store.membership;
  let count=0;store.membership=async(...args)=>++count===1?original(...args):null;
  const before=media.usage();
  try{
    const response=await req(org+'/posts/studio-reel',a,{method:'POST',body:form({motion:'still'})});
    assert.equal(response.status,403,await response.clone().text());
    assert.equal(media.usage(),before);
  }finally{store.membership=original;}
});
test('Pan preset produces an actual playable reel',async()=>{
  const response=await req(org+'/posts/studio-reel',a,{method:'POST',body:form({motion:'pan',audience:'organization'})});
  assert.equal(response.status,201,await response.clone().text());
  const post=(await response.json()).post;
  assert.equal(post.videoDurationMs,3000);
  assert.equal((await req(org+'/posts/'+post.id+'/video',b,{headers:{Range:'bytes=0-31'}})).status,206);
});
