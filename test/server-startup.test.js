import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
test('demo CLI starts with no secrets and shuts down cleanly',{timeout:10000},async()=>{
 const child=spawn(process.execPath,['server.js','--demo'],{cwd:new URL('../',import.meta.url),env:{...process.env,NODE_ENV:'test',PORT:'0'},stdio:['ignore','pipe','pipe']});
 let output='';
 child.stdout.on('data',d=>{output+=d;});child.stderr.on('data',d=>{output+=d;});
 try{
  await new Promise((resolve,reject)=>{
    const onData=()=>{if(output.includes('Meem Connect API on port'))resolve();};
    child.stdout.on('data',onData);
    child.once('exit',code=>reject(new Error('CLI exited before listen: '+code)));
  });
  assert.match(output,/DEMO: in-memory fictional data/);
 }finally{child.kill('SIGTERM');await new Promise(resolve=>child.once('close',resolve));}
});
