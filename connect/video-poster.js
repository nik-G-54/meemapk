import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_VIDEO_BYTES, isMp4, isMp4File } from './video.js';
import { reelDurationAllowed } from './reels.js';

const run = promisify(execFile);
export const MAX_POSTER_BYTES = 512 * 1024;
const MAX_DURATION_MS = 60 * 60 * 1000;
const MAX_PROCESSORS = 2;
let active = 0;

export class VideoPosterError extends Error {
  constructor(status, message) { super(message); this.name = 'VideoPosterError'; this.status = status; }
}
export function parseCoverMs(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{1,8}$/.test(value)) throw new VideoPosterError(400,'Invalid cover timestamp');
  const ms = Number(value);
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_DURATION_MS) throw new VideoPosterError(400,'Invalid cover timestamp');
  return ms;
}
export function chooseCoverMs(durationMs, requested) {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS) throw new VideoPosterError(415,'Invalid video duration');
  if (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 0 || requested >= durationMs)) throw new VideoPosterError(400,'Cover timestamp is outside the video');
  // Leave space for the last frame, especially on low-frame-rate clips.
  const lastSafe = Math.max(0, durationMs - 250);
  return Math.min(requested ?? Math.round(Math.min(600,durationMs*0.1)), lastSafe);
}
// Fragmented/mobile MP4s may report N/A at the container level while
// ffprobe still reports a valid video-stream duration.
export function readDurationMs(formatDuration,streamDuration) {
  const measured = [formatDuration,streamDuration].map(value=>Math.round(Number(value)*1000)).filter(ms=>Number.isSafeInteger(ms)&&ms>0);
  const duration = Math.max(...measured);
  // Do not trust a short container declaration if the actual video stream is longer.
  if (!Number.isSafeInteger(duration) || duration > MAX_DURATION_MS) throw new VideoPosterError(415,'Invalid video duration');
  return duration;
}
async function mediaCommand(program,args) {
  try {
    return await run(program,args,{timeout:15000,maxBuffer:256*1024,windowsHide:true,killSignal:'SIGKILL'});
  } catch (error) {
    if (error.code === 'ENOENT') throw new VideoPosterError(503,'Video poster processor unavailable. Install FFmpeg and ffprobe on the backend.');
    if (error.killed || error.signal) throw new VideoPosterError(503,'Video processing took too long. Try a shorter MP4.');
    throw new VideoPosterError(415,'Could not read this MP4 video. Use a compatible video file.');
  }
}

/** Decode one bounded image using local, fixed-argument tools; no shell or external URLs. */
export async function createVideoPoster(bytes,requestedMs,durationLimits) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_VIDEO_BYTES || !isMp4(bytes)) throw new VideoPosterError(415,'Choose a valid MP4 video (10 MB maximum)');
  return processPoster(bytes,requestedMs,durationLimits);
}
export async function createVideoPosterFile(path,size,requestedMs,durationLimits,maxBytes) {
  if(!await isMp4File(path,size,maxBytes))throw new VideoPosterError(415,'Choose a valid MP4 video');
  return processPoster(path,requestedMs,durationLimits);
}
async function processPoster(source,requestedMs,durationLimits) {
  if (active >= MAX_PROCESSORS) throw new VideoPosterError(503,'Video processor busy. Try again shortly.');
  active++;
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(),'meem-poster-'));
    const input = typeof source==='string'?source:join(dir,'video.mp4'), output = join(dir,'cover.jpg');
    if(Buffer.isBuffer(source))await writeFile(input,source,{mode:0o600});
    const {stdout} = await mediaCommand('ffprobe',['-v','error','-protocol_whitelist','file','-select_streams','v:0','-show_entries','stream=width,height,duration:format=duration','-of','json',input]);
    let probe;
    try { probe = JSON.parse(stdout); } catch { throw new VideoPosterError(415,'Could not inspect video metadata'); }
    const stream = probe.streams?.[0];
    const durationMs = readDurationMs(probe.format?.duration,stream?.duration);
    if(durationLimits&&!reelDurationAllowed(durationMs,durationLimits))throw new VideoPosterError(422,'Reels must be '+durationLimits.minMs/1000+'–'+durationLimits.maxMs/1000+' seconds long.');
    if (!stream || !Number.isInteger(stream.width) || !Number.isInteger(stream.height) || stream.width < 1 || stream.height < 1 || stream.width*stream.height > 4096*4096) throw new VideoPosterError(415,'Video dimensions are unsupported');
    let coverMs = chooseCoverMs(durationMs,requestedMs);
    const extract = async ms => {
      await mediaCommand('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file','-threads','1','-ss',(ms/1000).toFixed(3),'-i',input,'-map','0:v:0','-an','-sn','-dn','-frames:v','1','-filter_threads','1','-vf',"scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-q:v','4','-threads','1','-y',output]);
      let result;
      try { result=await readFile(output); } catch { throw new VideoPosterError(415,'Could not extract a frame at this timestamp'); }
      if (result.length<4 || result.length>MAX_POSTER_BYTES || result[0]!==0xff || result[1]!==0xd8 || result[2]!==0xff) throw new VideoPosterError(415,'Could not generate a bounded video poster');
      return result;
    };
    let poster;
    try { poster = await extract(coverMs); }
    catch(error){
      if(requestedMs!==undefined || coverMs===0 || error.status!==415) throw error;
      coverMs=0; poster=await extract(0);
    }
    return {poster,durationMs,coverMs};
  } finally {
    try { if(dir)await rm(dir,{recursive:true,force:true}); } finally { active--; }
  }
}
