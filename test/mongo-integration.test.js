import {test} from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {randomBytes} from 'node:crypto';
import {Account,Organization,Membership,Post,Comment,AuthSession} from '../connect/models.js';
import {demoFixtures} from '../connect/fixtures.js';
import {mongoStore} from '../connect/mongo-store.js';
import {createSessionService} from '../connect/auth-session.js';
const uri=process.env.CONNECT_TEST_MONGO_URI;
test('MongoDB isolated persistence, unique replay index and session rotation',{skip:!uri},async()=>{
  // A generated DB name, never the database named by the URI. Restrict to local Mongo.
  const url=new URL(uri);
  assert.equal(url.protocol,'mongodb:');assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  const name='meem_phase5_test_'+randomBytes(8).toString('hex');
  await mongoose.connect(uri,{dbName:name,serverSelectionTimeoutMS:5000});
  try{
    await Promise.all([Account,Organization,Membership,Post,Comment,AuthSession].map(m=>m.init()));
    const fixtures=await demoFixtures('integration-test-password');
    for(const [model,rows] of [[Account,fixtures.accounts],[Organization,fixtures.orgs],[Membership,fixtures.memberships]])await model.insertMany(rows);
    const user=fixtures.accounts[0],membership=(await mongoStore.memberships(String(user._id)))[0];
    const data={organizationId:membership.organizationId._id,authorId:user._id,caption:'Synthetic integration',type:'text',audience:'organization',audienceGroup:'',clientOperationId:'12345678-1234-4234-8234-123456789abc',operationDigest:'a'.repeat(64)};
    const results=await Promise.all([mongoStore.createOfflinePost(data,membership),mongoStore.createOfflinePost(data,membership)]);
    assert.equal(results.filter(r=>r.replayed).length,1);assert.equal(String(results[0].post._id),String(results[1].post._id));
    const service=createSessionService(mongoStore,'isolated-integration-secret-12345678901234');
    const first=await service.issue(user._id),second=await service.rotate(first.refreshToken);assert.ok(second);assert.equal(await service.rotate(first.refreshToken),null);
    assert.equal(await service.valid(first.refreshToken.split('.')[0],user._id),false);
  }finally{if(mongoose.connection.name===name)await mongoose.connection.dropDatabase();await mongoose.disconnect();}
});
