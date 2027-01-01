import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';
import { canViewPost, resolveAudience, visibleAudienceClauses, mongoPostScope, canPublishType } from '../connect/policy.js';
import { Post } from '../connect/models.js';

let server, base, a,b,c,d,cohortPost,teamPost,designPost,announcement,restrictedPhoto,store;
let override = null;
const org = '/organizations/'+IDS.bdcoe;
const req=async(path,token,options={})=>{
  const {body,...rest}=options;
  const form=body instanceof FormData;
  return fetch(base+path,{...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body&&!form?{'Content-Type':'application/json'}:{}),...rest.headers},...(body?{body:form?body:JSON.stringify(body)}:{})});
};
const login=async(email)=>{
  const r=await req('/auth/login',null,{method:'POST',body:{email,password:DEMO_PASSWORD}});
  assert.equal(r.status,200);return (await r.json()).token;
};
const publish=async(token,body)=>{
  const r=await req(org+'/posts',token,{method:'POST',body});
  assert.equal(r.status,201,await r.clone().text());
  return (await r.json()).post;
};
const feed=async(token)=>{
  const r=await req(org+'/feed',token);
  assert.equal(r.status,200);return (await r.json()).posts;
};
before(async()=>{
  store=await createMemoryStore();
  const membership=store.membership;
  store.membership=async(userId,orgId)=>{
    const m=await membership(userId,orgId);
    return m&&override?.userId===userId?{...m,...override.fields}:m;
  };
  const app=createConnectApp({store,secret:'phase-two-test-secret-of-sufficient-length',demo:true});
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port+'/api/connect';
  [a,b,c,d]=await Promise.all(['aarav','riya','dev','outsider'].map(x=>login(x+'@meem.example')));
});
after(async()=>{await new Promise(r=>server.close(r));});

test('group policy is deny-by-default and scoped to active tenant membership',()=>{
  const member={organizationId:{_id:IDS.bdcoe},active:true,role:'member',cohort:'2028',team:'Development'};
  const row={organizationId:IDS.bdcoe,audience:'cohort',audienceGroup:'2028'};
  assert.equal(canViewPost(row,member,IDS.bdcoe),true);
  assert.equal(canViewPost({...row,audienceGroup:'2030'},member,IDS.bdcoe),false);
  assert.equal(canViewPost({...row,organizationId:IDS.other},member,IDS.bdcoe),false);
  assert.equal(canViewPost({...row,audience:'unexpected'},member,IDS.bdcoe),false);
  assert.equal(canViewPost({...row,audienceGroup:undefined},member,IDS.bdcoe),false);
  assert.equal(canViewPost(row,{...member,active:false},IDS.bdcoe),false);
  assert.equal(canViewPost(row,{...member,role:'unknown'},IDS.bdcoe),false);
  assert.deepEqual(visibleAudienceClauses({...member,team:'',cohort:''},IDS.bdcoe),[{audience:'organization'}]);
  assert.deepEqual(mongoPostScope(IDS.bdcoe,member,IDS.photo),{organizationId:IDS.bdcoe,_id:IDS.photo,$or:[{audience:'organization'},{audience:'cohort',audienceGroup:'2028'},{audience:'team',audienceGroup:'Development'}]});
  assert.deepEqual(mongoPostScope(IDS.bdcoe,{...member,active:false}),{organizationId:IDS.bdcoe,_id:{$exists:false}});
  assert.equal(resolveAudience({...member,cohort:''},IDS.bdcoe,'cohort'),null);
  assert.equal(canPublishType(member,IDS.bdcoe,'announcement'),false);
});
test('cohort publication derives group from signed-in membership; same-cohort sees, other cohort does not',async()=>{
  cohortPost=await publish(a,{caption:'Class 2028 only',audience:'cohort'});
  assert.equal(cohortPost.audience,'cohort');assert.equal(cohortPost.audienceGroup,'2028');
  assert.ok((await feed(b)).some(x=>x.id===cohortPost.id));
  assert.ok(!(await feed(c)).some(x=>x.id===cohortPost.id));
  assert.equal((await req(org+'/posts/'+cohortPost.id,b)).status,200);
  assert.equal((await req(org+'/posts/'+cohortPost.id,c)).status,404);
});
test('team publication allows same-team across cohorts and hides same-cohort other team',async()=>{
  teamPost=await publish(a,{caption:'Development only',audience:'team'});
  assert.equal(teamPost.audienceGroup,'Development');
  assert.ok((await feed(c)).some(x=>x.id===teamPost.id));
  assert.ok(!(await feed(b)).some(x=>x.id===teamPost.id));
  assert.equal((await req(org+'/posts/'+teamPost.id,c)).status,200);
  assert.equal((await req(org+'/posts/'+teamPost.id,b)).status,404);
});
test('administrator cannot bypass a different team audience',async()=>{
  designPost=await publish(b,{caption:'Design team only',audience:'team'});
  assert.equal(designPost.audienceGroup,'Design');
  assert.equal((await req(org+'/posts/'+designPost.id,a)).status,404);
  assert.ok(!(await feed(a)).some(x=>x.id===designPost.id));
  assert.equal((await req(org+'/posts/'+designPost.id,b)).status,200);
});
test('role-based publishing: member denied announcement, admin allowed',async()=>{
  assert.equal((await req(org+'/posts',b,{method:'POST',body:{caption:'Fake admin message',type:'announcement'}})).status,403);
  announcement=await publish(a,{caption:'Admin announcement',type:'announcement',audience:'organization'});
  assert.equal(announcement.type,'announcement');
  assert.ok((await feed(b)).some(x=>x.id===announcement.id));
  assert.ok((await feed(c)).some(x=>x.id===announcement.id));
});
test('rejects forged groups, client-supplied role, invalid audience type and cross-tenant write',async()=>{
  for(const body of [
    {caption:'Bad',audience:'cohort',audienceGroup:'2030'},
    {caption:'Bad',audience:'team',team:'Design'},
    {caption:'Bad',type:'announcement',role:'admin'},
    {caption:'Bad',audience:{'$ne':null}},
    {caption:'Bad',audience:'everyone'},
    {caption:'Bad',organizationId:IDS.other},
  ]) assert.equal((await req(org+'/posts',b,{method:'POST',body})).status,400);
  assert.equal((await req(org+'/posts',d,{method:'POST',body:{caption:'Bad',audience:'organization'}})).status,403);
});
test('restricted direct post, like, comments reads and writes are denied to wrong cohort and tenant',async()=>{
  const p=org+'/posts/'+cohortPost.id;
  for(const [path,method,body] of [[p,'GET'],[p+'/photo','GET'],[p+'/comments','GET'],[p+'/comments','POST',{text:'wrong cohort'}],[p+'/like','PUT',{liked:true}]]){
    assert.equal((await req(path,c,{method,body})).status,404);
    assert.equal((await req(path,d,{method,body})).status,403);
    assert.equal((await req(path,null,{method,body})).status,401);
  }
  assert.equal((await req(p+'/like',b,{method:'PUT',body:{liked:true}})).status,200);
  assert.equal((await req(p+'/comments',b,{method:'POST',body:{text:'Authorized class member'}})).status,201);
  assert.equal((await (await req(p,a)).json()).post.likeCount,1);
  assert.equal((await (await req(p+'/comments',a)).json()).comments.length,1);
});
test('multipart restricted image uses same audience rules and no-store delivery',async()=>{
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLUcAAAAASUVORK5CYII=','base64');
  const f=new FormData();f.append('image',new Blob([bytes],{type:'image/png'}),'restricted.png');f.append('caption','Team image');f.append('type','photo');f.append('audience','team');
  restrictedPhoto=await publish(a,f);
  assert.equal(restrictedPhoto.audienceGroup,'Development');
  const uri=org+'/posts/'+restrictedPhoto.id+'/photo';
  const ok=await req(uri,c);assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'private, no-store');assert.deepEqual(Buffer.from(await ok.arrayBuffer()),bytes);
  assert.equal((await req(uri,b)).status,404);
  assert.equal((await req(uri,d)).status,403);assert.equal((await req(uri)).status,401);
});
test('membership changes immediately affect access on the same signed-in token',async()=>{
  override={userId:IDS.b,fields:{cohort:'2030',team:'Engineering'}};
  try{
    assert.equal((await req(org+'/posts/'+cohortPost.id,b)).status,404);
    assert.equal((await req(org+'/posts/'+designPost.id,b)).status,404); // no former-author override
    assert.ok(!(await feed(b)).some(p=>p.id===cohortPost.id));
    override.fields.active=false;
    assert.equal((await req(org+'/feed',b)).status,403);
  }finally{override=null;}
});
test('missing cohort/team cannot be used even if submitted manually',async()=>{
  override={userId:IDS.b,fields:{cohort:'',team:''}};
  try{
    for(const audience of ['cohort','team']) assert.equal((await req(org+'/posts',b,{method:'POST',body:{caption:'No configured group',audience}})).status,403);
    assert.ok((await feed(b)).every(p=>p.audience==='organization'));
  }finally{override=null;}
});
test('role change takes effect immediately despite unchanged JWT',async()=>{
  override={userId:IDS.a,fields:{role:'member'}};
  try{
    assert.equal((await req(org+'/posts',a,{method:'POST',body:{caption:'No longer an admin',type:'announcement'}})).status,403);
    assert.equal((await req(org+'/posts',a,{method:'POST',body:{caption:'Normal update'}})).status,201);
  }finally{override=null;}
});
test('restricted rows filtered before pagination; no foreign-group rows or duplicates',async()=>{
  // Interleave wrong-cohort and visible rows; pagination must count only authorized rows.
  for(let i=0;i<13;i++) await publish(a,{caption:'cohort page '+i,audience:'cohort'});
  for(let i=0;i<13;i++) await publish(c,{caption:'other cohort page '+i,audience:'cohort'});
  const first=await (await req(org+'/feed?page=1',b)).json();
  const second=await (await req(org+'/feed?page=2',b)).json();
  assert.equal(first.posts.length,12);assert.equal(first.nextPage,2);
  assert.ok(second.posts.length>0);
  const ids=[...first.posts,...second.posts].map(p=>p.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.ok([...first.posts,...second.posts].every(p=>p.audience==='organization'||p.audience==='cohort'&&p.audienceGroup==='2028'||p.audience==='team'&&p.audienceGroup==='Design'));
});
test('Mongo model validates restricted group and keeps audience scope index',async()=>{
  const data={organizationId:IDS.bdcoe,authorId:IDS.a,type:'text',caption:'Test'};
  await new Post({...data,audience:'organization'}).validate();
  await assert.rejects(new Post({...data,audience:'cohort',audienceGroup:''}).validate(),error=>!!error.errors.audienceGroup);
  await new Post({...data,audience:'cohort',audienceGroup:'2028'}).validate();
  await assert.rejects(new Post({...data,audience:'organization',audienceGroup:'2028'}).validate(),error=>!!error.errors.audienceGroup);
  assert.ok(Post.schema.indexes().some(([fields])=>fields.organizationId===1&&fields.audience===1&&fields.audienceGroup===1&&fields.createdAt===-1));
});
