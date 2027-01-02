import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createMediaStorage } from '../connect/media-storage.js';

test('storage cleans failed stages, reserves quota, and never accepts traversing keys',async()=>{
  const media=createMediaStorage({quota:32});
  try{
    await assert.rejects(media.withStage(async dir=>{await writeFile(join(dir,'partial'),Buffer.alloc(8));throw Error('failure');}));
    assert.deepEqual(await readdir(join(media.root,'staging')),[]);
    await media.withStage(async dir=>{
      const file=join(dir,'video.mp4');await writeFile(file,Buffer.alloc(32));
      const key=await media.commit(file,32);
      assert.equal(media.usage(),32);
      await writeFile(file,Buffer.alloc(1));
      await assert.rejects(media.commit(file,1),{status:507});
      await assert.rejects(media.open({key:'../video',bytes:32}),{status:404});
      await assert.rejects(media.open({key,bytes:99}),{status:404});
      const opened=await media.open({key,bytes:32});await opened.close();
      await media.remove(key,32);assert.equal(media.usage(),0);
    });
  }finally{await rm(media.root,{recursive:true,force:true});}
});
