import { randomBytes } from 'node:crypto';
import { constants, mkdtempSync, mkdirSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { mkdtemp, open, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { byteRange } from './video.js';

export const MEDIA_LIMITS = Object.freeze({videoBytes:50*1024*1024,reelBytes:20*1024*1024,webBytes:10*1024*1024});
export class MediaStorageError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
// Private, single-process filesystem adapter. Never mount its root as static assets.
export function createMediaStorage({directory,quota=512*1024*1024}={}){
  const temporary=!directory;
  const root=directory?resolve(directory):mkdtempSync(join(tmpdir(),'meem-media-'));
  mkdirSync(root,{recursive:true,mode:0o700});
  const objects=join(root,'objects'), staging=join(root,'staging');
  for(const dir of [root,objects,staging]){
    mkdirSync(dir,{mode:0o700,recursive:true});
    const stat=lstatSync(dir);
    if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077))throw new Error('Media directories must be private (chmod 700), not symlinks.');
  }
  let used=0;
  for(const name of readdirSync(objects)){
    if(!/^[a-f0-9]{32}\.mp4$/.test(name))throw new Error('Unexpected entry in private media storage');
    const stat=lstatSync(join(objects,name));
    if(!stat.isFile()||stat.isSymbolicLink())throw new Error('Invalid private media entry');
    used+=stat.size;
  }
  // Dedicated single-writer staging directory; only our generated stage-* directories.
  for(const name of readdirSync(staging)){
    if(/^stage-[a-zA-Z0-9]+$/.test(name)&&lstatSync(join(staging,name)).isDirectory())rmSync(join(staging,name),{recursive:true,force:true});
  }
  if(temporary)process.once('exit',()=>rmSync(root,{recursive:true,force:true}));
  let slots=0;
  const filePath=key=>{
    if(!/^[a-f0-9]{32}$/.test(key))throw new MediaStorageError(404,'Video not found');
    return join(objects,key+'.mp4');
  };
  return {
    root,
    async withStage(work){
      if(slots>=2)throw new MediaStorageError(503,'Media processor busy. Retry shortly.');
      slots++;let dir;
      try{dir=await mkdtemp(join(staging,'stage-'));return await work(dir);}
      finally{try{if(dir)await rm(dir,{recursive:true,force:true});}finally{slots--;}}
    },
    async commit(source,bytes){
      if(!Number.isSafeInteger(bytes)||bytes<1||bytes>MEDIA_LIMITS.videoBytes)throw new MediaStorageError(413,'Video is too large');
      if(used+bytes>quota)throw new MediaStorageError(507,'Private media storage is full');
      const key=randomBytes(16).toString('hex');used+=bytes;
      try{await rename(source,filePath(key));return key;}catch(error){used-=bytes;throw error;}
    },
    async remove(key,bytes){await rm(filePath(key));used-=bytes;},
    async open(ref){
      let handle;
      try{
        handle=await open(filePath(ref.key),constants.O_RDONLY|constants.O_NOFOLLOW);
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size!==ref.bytes)throw new Error('Size mismatch');
        return handle;
      }catch{await handle?.close();throw new MediaStorageError(404,'Video not found');}
    },
    filePath,
    usage:()=>used,
  };
}
export async function sendStoredVideo(req,res,storage,ref){
  const handle=await storage.open(ref);
  try{
    const length=ref.bytes,range=byteRange(req.method==='HEAD'?undefined:req.headers.range,length);
    res.set('Accept-Ranges','bytes');
    if(!range)return res.status(416).set('Content-Range','bytes */'+length).end();
    const {start,end,partial}=range;
    res.status(partial?206:200).set({'Content-Type':'video/mp4','Content-Length':String(end-start+1),'Content-Disposition':'inline'});
    if(partial)res.set('Content-Range','bytes '+start+'-'+end+'/'+length);
    if(req.method==='HEAD')return res.end();
    try{await pipeline(handle.createReadStream({start,end,autoClose:false}),res);}
    catch(error){if(!res.destroyed)throw error;}
  }finally{await handle.close();}
}
