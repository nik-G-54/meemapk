import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createConnectApp } from '../connect/app.js';
import { createMemoryStore } from '../connect/memory-store.js';
import { Post } from '../connect/models.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';

test('offline text replay is atomic, audience scoped and conflict safe',async t=>{
  const store=await createMemoryStore();
  const app=createConnectApp({store,secret:'test-offline-only-long-secret-1234567890',demo:true});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port+'/api/connect';
  const login=async email=>(await (await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:DEMO_PASSWORD})})).json()).token;
  const [token,other,riya]=await Promise.all([login('aarav@meem.example'),login('outsider@meem.example'),login('riya@meem.example')]);
  const root=base+'/organizations/'+IDS.bdcoe;
  const payload={operationId:randomUUID(),caption:'Queued original update',audience:'team',expectedGroup:'Development'};
  const send=(body=payload,auth=token)=>fetch(root+'/posts/offline',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth},body:JSON.stringify(body)});
  const results=await Promise.all(Array.from({length:5},()=>send()));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,200,200,200,201]);
  const posts=await Promise.all(results.map(r=>r.json()));assert.equal(new Set(posts.map(x=>x.post.id)).size,1);
  assert.equal((await send({...payload,caption:'changed'})).status,409);
  assert.equal((await send({...payload,operationId:randomUUID(),expectedGroup:'Design'})).status,409);
  assert.equal((await send(payload,other)).status,403);
  assert.equal((await send({...payload,operationId:'bad'})).status,400);
  assert.equal((await fetch(root+'/posts/'+posts[0].post.id,{headers:{Authorization:'Bearer '+riya}})).status,404);
  const feed=await (await fetch(root+'/feed',{headers:{Authorization:'Bearer '+token}})).json();assert.equal(feed.posts.filter(p=>p.caption===payload.caption).length,1);
});
test('offline operation uniqueness is a Mongo partial unique index',()=>assert.ok(Post.schema.indexes().some(([keys,options])=>keys.clientOperationId===1&&options.unique&&options.partialFilterExpression)));
