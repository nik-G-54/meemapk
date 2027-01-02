import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { VideoPosterError } from './video-poster.js';
import { MEDIA_LIMITS } from './media-storage.js';
const run=promisify(execFile);
export const STUDIO_MOTIONS=['still','zoom','pan'];
export const studioDurations=limits=>[3,5,8,10,15].filter(s=>s*1000>=limits.minMs&&s*1000<=limits.maxMs);
async function command(program,args,signal){
  try{return await run(program,args,{timeout:30000,signal,maxBuffer:256*1024,killSignal:'SIGKILL',windowsHide:true});}
  catch(error){
    if(signal?.aborted)throw new VideoPosterError(400,'Rendering interrupted');
    if(error.code==='ENOENT')throw new VideoPosterError(503,'Install FFmpeg and ffprobe on the backend.');
    if(error.killed||error.signal)throw new VideoPosterError(503,'Rendering timed out. Retry with a shorter clip.');
    throw new VideoPosterError(415,'Could not render this artwork. Try another image.');
  }
}
// Input is a flattened, user-authored JPEG/PNG. No external URLs, audio, arbitrary filters or shell.
export async function renderArtwork(dir,bytes,seconds,motion,signal){
  if(!STUDIO_MOTIONS.includes(motion)||![3,5,8,10,15].includes(seconds))throw new VideoPosterError(400,'Invalid motion or duration');
  const input=join(dir,'artwork-image'),output=join(dir,'studio.mp4');
  await writeFile(input,bytes,{mode:0o600});
  const {stdout}=await command('ffprobe',['-v','error','-protocol_whitelist','file','-select_streams','v:0','-show_entries','stream=width,height,codec_name','-of','json',input],signal);
  const stream=JSON.parse(stdout).streams?.[0];
  if(!stream||!['mjpeg','png'].includes(stream.codec_name)||!Number.isInteger(stream.width)||!Number.isInteger(stream.height)||stream.width<1||stream.height<1||stream.width*stream.height>4096*4096)throw new VideoPosterError(415,'Unsupported artwork dimensions or format');
  const frames=seconds*24,base="scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2:color=0x102523,setsar=1";
  const transform=motion==='still'?base:base+',zoompan=z='+ (motion==='zoom'?"'1+0.08*on/"+frames+"'":"'1.06'")+":x="+(motion==='pan'?"'(iw-iw/zoom)*on/"+frames+"'":"'iw/2-iw/zoom/2'")+":y='ih/2-ih/zoom/2':d=1:s=720x1280:fps=24";
  await command('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file','-threads','1','-loop','1','-framerate','24','-i',input,'-map','0:v:0','-an','-sn','-dn','-vf',transform,'-filter_threads','1','-frames:v',String(frames),'-c:v','libx264','-preset','ultrafast','-crf','25','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart','-fs',String(MEDIA_LIMITS.reelBytes),'-y',output],signal);
  const length=(await stat(output)).size;
  if(length<32||length>=MEDIA_LIMITS.reelBytes)throw new VideoPosterError(413,'Rendered clip is too large. Choose a shorter duration.');
  return {path:output,size:length};
}
