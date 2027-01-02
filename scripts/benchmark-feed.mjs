// Local synthetic benchmark only; not real Android FPS or production Mongo performance.
import { createMemoryStore } from '../connect/memory-store.js';
import { createConnectApp } from '../connect/app.js';
import { IDS, DEMO_PASSWORD } from '../connect/fixtures.js';
import {performance} from 'node:perf_hooks';
import {strict as assert} from 'node:assert';
const store=await createMemoryStore();
for(let i=0;i<1000;i++)await store.createPost({organizationId:i%5===0?IDS.other:IDS.bdcoe,authorId:i%5===0?IDS.d:IDS.a,caption:'Synthetic performance fixture '+i,type:'text',audience:'organization',audienceGroup:''});
const server=createConnectApp({store,secret:'benchmark-fixture-secret-local-only-1234567',demo:true}).listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
try{
 const base='http://127.0.0.1:'+server.address().port+'/api/connect';
 const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'aarav@meem.example',password:DEMO_PASSWORD})});assert.equal(login.status,200);const {token}=await login.json();
 const samples=[];let bytes=0;
 for(let i=0;i<35;i++){
   const t=performance.now();const response=await fetch(base+'/organizations/'+IDS.bdcoe+'/feed?page='+(1+i%10),{headers:{Authorization:'Bearer '+token}});assert.equal(response.status,200);const text=await response.text(),payload=JSON.parse(text);assert.equal(payload.posts.length,12);assert.ok(payload.posts.every(p=>p.organizationId===IDS.bdcoe&&!p.photo&&!p.video));if(i>=5){samples.push(performance.now()-t);bytes+=Buffer.byteLength(text);}
 }
 samples.sort((a,b)=>a-b);console.log(JSON.stringify({fixtureRecords:1000,samples:samples.length,p50Ms:+samples[Math.floor(samples.length*.5)].toFixed(2),p95Ms:+samples[Math.ceil(samples.length*.95)-1].toFixed(2),avgJsonBytes:Math.round(bytes/samples.length),environment:'local loopback demo memory store, Node '+process.version},null,2));
}finally{await new Promise(resolve=>server.close(resolve));}
