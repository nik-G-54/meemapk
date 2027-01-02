import express from 'express';
import { createSessionService } from './auth-session.js';
import { createHash } from 'node:crypto';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { sendVideo } from './video.js';
import { createVideoPoster, createVideoPosterFile, parseCoverMs, VideoPosterError } from './video-poster.js';
import { AUDIENCES, POST_TYPES, canPublishType, resolveAudience, isActiveMember, isVideoType } from './policy.js';

import { createMediaStorage, MEDIA_LIMITS, MediaStorageError, sendStoredVideo } from './media-storage.js';
import { renderArtwork, studioDurations, STUDIO_MOTIONS } from './studio-reel.js';
import { reelLimits } from './reels.js';

const isId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const userView = user => ({ id: String(user._id), email: user.email, username: user.username });
const memberView = m => ({
  id: String(m._id),
  organization: { id: String(m.organizationId._id), name: m.organizationId.name, slug: m.organizationId.slug, description: m.organizationId.description },
  role: m.role, cohort: m.cohort, team: m.team,
});
const authorView = user => ({ id: String(user?._id || ''), username: user?.username || 'Former member' });
const previewView = p => ({
  hasPoster: Boolean(p.videoPosterBytes),
  videoDurationMs: Number.isFinite(p.videoDurationMs) && p.videoDurationMs > 0 ? p.videoDurationMs : 0,
  videoCoverMs: p.videoCoverMs || 0,
});
const previewReady = p => Boolean(p.videoPosterBytes && p.videoDurationMs > 0);
const postView = (p, userId) => ({
  id: String(p._id), organizationId: String(p.organizationId), author: authorView(p.authorId),
  caption: p.caption, type: p.type, audience: p.audience, audienceGroup: p.audienceGroup || '',
  hasImage: Boolean(p.photoType), hasVideo: Boolean(p.videoBytes), videoBytes: p.videoBytes || 0, ...previewView(p), createdAt: p.createdAt,
  likeCount: p.likes.length, isLiked: p.likes.some(id => String(id) === userId),
  commentCount: p.commentCount || 0,
});
const commentView = c => ({ id: String(c._id), author: authorView(c.authorId), text: c.text, createdAt: c.createdAt });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 5, fieldSize: 4096 } }).single('image');
const uploadVideo = max => multer({ storage: multer.diskStorage({destination:(req,_file,cb)=>cb(null,req.mediaStage),filename:(_req,_file,cb)=>cb(null,'video.mp4')}),limits:{fileSize:max,files:1,fields:3,fieldSize:4096,parts:5} }).single('video');
const imageType = bytes => {
  if (bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.length >= 4 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return 'image/webp';
  return null;
};
const validFields = (body, allowed) => body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).every(k => allowed.includes(k));
const fail = (res, status, error) => res.status(status).json({ error });

export function createConnectApp({ store, secret, demo = false, reelConfig = reelLimits(), media = createMediaStorage(), allowedOrigins = null, logRequests = false }) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('A JWT secret of at least 32 characters is required');
  const app = express();
  const sessions=createSessionService(store,secret);
  app.disable('x-powered-by');
  if(logRequests)app.use((req,res,next)=>{
    const started=process.hrtime.bigint();
    res.once('finish',()=>console.log(JSON.stringify({event:'http_request',method:req.method,status:res.statusCode,durationMs:Math.round(Number(process.hrtime.bigint()-started)/1e6)})));
    next();
  });
  app.use(cors({ origin:allowedOrigins?(origin,cb)=>cb(null,!origin||allowedOrigins.includes(origin)):true, exposedHeaders: ['Accept-Ranges','Content-Range','Content-Length'] }));
  app.use(express.json({ limit: '16kb' }));
  app.use('/api/connect', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'meem-connect', mode: demo ? 'demo' : 'mongo' }));
  const router = express.Router();
  router.get('/info', (_req, res) => res.json({ app: 'meem-connect', demo, phase: 5, previewRevision: 2, reelsRevision: 1, reelLimits: reelConfig, mediaRevision:1, mediaLimits:MEDIA_LIMITS, studioRevision:1, studioDurations:studioDurations(reelConfig), offlineRevision:1, authRevision:1 }));
  // Existing JWTs and public registration are intentionally not accepted.
  const auth = async (req, res, next) => {
    try {
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
      if (!token) return fail(res, 401, 'Sign in required');
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'meem-connect', audience: 'meem-mobile' });
      if (!isId(payload.sub)) return fail(res, 401, 'Invalid session');
      if(!await sessions.valid(payload.sid,payload.sub))return fail(res,401,'Invalid or revoked session');
      const user = await store.accountById(payload.sub);
      if (!user) return fail(res, 401, 'Invalid session');
      req.account = user;
      req.userId = String(user._id);
      next();
    } catch (err) {
      if (err instanceof jwt.JsonWebTokenError) return fail(res, 401, 'Invalid or expired session');
      next(err);
    }
  };
  const requireMembership = async (req,res,next) => {
    if (!isId(req.params.orgId)) return fail(res, 400, 'Invalid organization');
    const membership = await store.membership(req.userId, req.params.orgId);
    if (!membership?.organizationId || !isActiveMember(membership, req.params.orgId)) return fail(res, 403, 'Active organization membership required');
    req.orgId = String(membership.organizationId._id);
    req.membership = membership;
    next();
  };
  const requirePost = async (req,res,next) => {
    if (!isId(req.params.postId)) return fail(res,400,'Invalid post ID');
    const post = await store.getPost(req.orgId,req.membership,req.params.postId);
    if (!post) return fail(res,404,'Post not found');
    req.postId = String(post._id);
    req.post = post;
    next();
  };
  const session = async user => ({ user: userView(user), memberships: (await store.memberships(String(user._id))).filter(m => m.organizationId).map(memberView) });
  // Small bounded in-process rate limit for the login endpoint (not distributed).
  const attempts = new Map();
  const loginLimit = (req,res,next) => {
    const now = Date.now(), key = req.ip;
    if (attempts.size > 10000) for (const [k,v] of attempts) if (v.until <= now) attempts.delete(k);
    if (!attempts.has(key) && attempts.size >= 10000) return fail(res,429,'Please try again later');
    let bucket = attempts.get(key);
    if (!bucket || bucket.until <= now) { bucket = { count: 0, until: now + 60000 }; attempts.set(key,bucket); }
    if (++bucket.count > 30) return fail(res,429,'Too many sign-in attempts. Try again in a minute.');
    next();
  };
  const dummyHash = bcrypt.hashSync('not-a-real-account-password', 10);
  router.post('/auth/login', loginLimit, async (req,res) => {
    if (!validFields(req.body,['email','password'])) return fail(res,400,'Invalid credentials');
    const {email,password} = req.body;
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password)>72) return fail(res,400,'Valid email and password required');
    const account = await store.accountByEmail(email.trim().toLowerCase());
    const match = await bcrypt.compare(password,account?.passwordHash || dummyHash);
    if (!account || !match) return fail(res,401,'Incorrect email or password');
    const details = await session(account);
    if (!details.memberships.length) return fail(res,403,'No active organization membership');
    res.json({...await sessions.issue(String(account._id)),...details});
  });
  router.post('/auth/refresh',loginLimit,async(req,res)=>{
    if(!validFields(req.body,['refreshToken']))return fail(res,400,'Invalid refresh request');
    const renewed=await sessions.rotate(req.body.refreshToken);
    if(!renewed)return fail(res,401,'Refresh token invalid or expired. Sign in again.');
    const user=await store.accountById(renewed.userId);
    const details=user?await session(user):null;
    if(!details?.memberships.length){await sessions.revoke(renewed.refreshToken);return fail(res,403,'No active organization membership');}
    const {userId:_owner,...credentials}=renewed;res.json({...credentials,...details});
  });
  router.post('/auth/logout',loginLimit,async(req,res)=>{
    if(!validFields(req.body,['refreshToken']))return fail(res,400,'Invalid logout request');
    await sessions.revoke(req.body.refreshToken);res.status(204).end();
  });
  // Bounded, per-user mutation budget. Reads and video byte ranges are unaffected.
  const writes=new Map();
  const writeLimit=(req,res,next)=>{
    if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
    const now=Date.now(),key=req.userId;
    if(writes.size>=10000)for(const [k,v] of writes)if(v.until<=now)writes.delete(k);
    if(!writes.has(key)&&writes.size>=10000)return fail(res,429,'Server busy. Retry shortly.');
    let bucket=writes.get(key);if(!bucket||bucket.until<=now){bucket={count:0,until:now+60000};writes.set(key,bucket);}
    if(++bucket.count>120){res.set('Retry-After','60');return fail(res,429,'Too many updates. Retry in a minute.');}
    next();
  };
  router.get('/auth/me',auth, async (req,res) => res.json(await session(req.account)));
  router.patch('/auth/username',auth, async (req,res) => {
    if (!validFields(req.body,['username']) || typeof req.body.username !== 'string' || req.body.username.trim().length < 2 || req.body.username.trim().length > 30) return fail(res,400,'Name must be 2–30 characters');
    const account = await store.updateUsername(req.userId,req.body.username.trim());
    if (!account) return fail(res,401,'Invalid session');
    res.json({ user: userView(account) });
  });
  // Coalesce legacy preview requests by post, bound concurrent job inputs, and
  // re-authorize every caller before the derived metadata is persisted/returned.
  const previewJobs = new Map();
  async function recoverPreview(req) {
    const key = req.orgId + ':' + req.postId;
    if (previewJobs.has(key)) return previewJobs.get(key);
    if (previewJobs.size >= 2) throw new VideoPosterError(503,'Preview processor busy. Try again shortly.');
    const job = (async () => {
      const ref=await store.videoReference(req.orgId,req.membership,req.postId);
      if(ref){const handle=await media.open(ref);await handle.close();return createVideoPosterFile(media.filePath(ref.key),ref.bytes,req.post.videoPosterBytes?req.post.videoCoverMs:undefined,req.post.type==='reel'?reelConfig:undefined,MEDIA_LIMITS.videoBytes);}
      const video = await store.video(req.orgId,req.membership,req.postId);
      if (!video) throw new VideoPosterError(404,'Video not found');
      return createVideoPoster(video,req.post.videoPosterBytes ? req.post.videoCoverMs : undefined);
    })();
    previewJobs.set(key,job);
    try { return await job; } finally { if (previewJobs.get(key)===job) previewJobs.delete(key); }
  }
  const org = express.Router({ mergeParams: true });
  router.use('/organizations/:orgId',auth,requireMembership,writeLimit,org);
  const listFeed = kind => async (req,res) => {
    const raw = req.query.page ?? '1';
    if (typeof raw !== 'string' || !/^[1-9]\d{0,3}$/.test(raw) || Number(raw)>1000) return fail(res,400,'Invalid page');
    const page = Number(raw), limit = 12;
    const posts = await store.listPosts(req.orgId,req.membership,(page-1)*limit,limit+1,kind);
    res.json({ posts: posts.slice(0,limit).map(p => postView(p,req.userId)), nextPage: posts.length>limit && page<1000 ? page+1 : null });
  };
  org.get('/feed',listFeed('home'));
  org.get('/reels',listFeed('reels'));
  // Explicit text-only offline operation. Do not silently widen a changed group.
  org.post('/posts/offline',async(req,res)=>{
    if(!validFields(req.body,['operationId','caption','audience','expectedGroup']))return fail(res,400,'Unexpected offline operation fields');
    const {operationId,caption,audience,expectedGroup}=req.body;
    if(typeof operationId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId)||typeof caption!=='string'||!caption.trim()||caption.trim().length>1000||!AUDIENCES.includes(audience)||typeof expectedGroup!=='string'||expectedGroup.length>80)return fail(res,400,'Invalid offline operation');
    const current=await store.membership(req.userId,req.orgId);
    const scope=resolveAudience(current,req.orgId,audience);
    if(!scope||scope.audienceGroup!==expectedGroup)return fail(res,409,'Audience membership changed. Review this update and choose a current audience.');
    const operationDigest=createHash('sha256').update(JSON.stringify([caption.trim(),audience,expectedGroup])).digest('hex');
    const result=await store.createOfflinePost({organizationId:req.orgId,authorId:req.userId,caption:caption.trim(),type:'text',...scope,clientOperationId:operationId,operationDigest},current);
    if(!result?.post)return fail(res,409,'Operation already exists with different content or access.');
    res.status(result.replayed?200:201).json({post:postView(result.post,req.userId),replayed:result.replayed});
  });
  org.post('/posts',upload, async (req,res) => {
    if (!validFields(req.body,['caption','type','audience'])) return fail(res,400,'Unexpected post fields');
    const { caption = '', type = req.file ? 'photo' : 'text', audience = 'organization' } = req.body;
    if (!AUDIENCES.includes(audience)) return fail(res,400,'Invalid audience');
    if (typeof caption !== 'string' || caption.trim().length > 1000 || !POST_TYPES.includes(type)) return fail(res,400,'Invalid post');
    if (isVideoType(type)) return fail(res,400,'Use the video upload endpoint');
    if (!canPublishType(req.membership, req.orgId, type)) return fail(res,403,'Only organization admins can publish announcements');
    const scope = resolveAudience(req.membership,req.orgId,audience);
    if (!scope) return fail(res,403,'You do not belong to the requested audience group');
    const photoType = req.file ? imageType(req.file.buffer) : '';
    if (req.file && !photoType) return fail(res,415,'Choose a JPEG, PNG or WebP photo');
    if ((!caption.trim() && !req.file) || (['photo','meme'].includes(type) && !req.file)) return fail(res,400,'Add text or a photo');
    if (req.file && type === 'text') return fail(res,400,'Choose a photo post type');
    const post = await store.createPost({ organizationId:req.orgId,authorId:req.userId,caption:caption.trim(),type,...scope,photoType,...(req.file?{photo:req.file.buffer}:{}) }, req.membership);
    res.status(201).json({ post:postView(post,req.userId) });
  });
  // Authenticate and verify membership before accepting bounded multipart bytes.
  const publishVideo = type => async (req,res) => {
    if (!validFields(req.body,['caption','audience','coverMs'])) return fail(res,400,'Unexpected video fields');
    const { caption = '', audience = 'organization' } = req.body;
    if (typeof caption !== 'string' || caption.trim().length > 1000 || !AUDIENCES.includes(audience)) return fail(res,400,'Invalid video post');
    const scope = resolveAudience(req.membership,req.orgId,audience);
    if (!scope) return fail(res,403,'You do not belong to the requested audience group');
    if (!req.file) return fail(res,400,'Attach an MP4 video');
    const coverMs = parseCoverMs(req.body.coverMs);
    const processed = await createVideoPosterFile(req.file.path,req.file.size,coverMs,type==='reel'?reelConfig:undefined,type==='reel'?MEDIA_LIMITS.reelBytes:MEDIA_LIMITS.videoBytes);
    return persistVideo(req,res,{type,caption,audience,scope,file:req.file,processed});
  };
  async function persistVideo(req,res,{type,caption,audience,scope,file,processed}){
    // Processing crosses an asynchronous boundary. Recheck the current membership
    // and group instead of allowing a revoked or changed scope to publish.
    const current = await store.membership(req.userId,req.orgId);
    const currentScope = current && isActiveMember(current,req.orgId) ? resolveAudience(current,req.orgId,audience) : null;
    if (!currentScope || currentScope.audience!==scope.audience || currentScope.audienceGroup!==scope.audienceGroup) return fail(res,403,'Your membership changed. Retry with a permitted audience.');
    if(req.aborted||res.destroyed)return;
    const videoKey=await media.commit(file.path,file.size);
    let post;
    try{post = await store.createPost({
      organizationId:req.orgId,authorId:req.userId,caption:caption.trim(),type,...currentScope,
      videoBytes:file.size,videoKey,
      videoPosterBytes:processed.poster.length,videoPoster:processed.poster,
      videoDurationMs:processed.durationMs,videoCoverMs:processed.coverMs,
    },current);
    }catch(error){if(demo)await media.remove(videoKey,file.size);throw error;}
    res.status(201).json({post:postView(post,req.userId)});
  }
  const withVideo=type=>async(req,res)=>media.withStage(async dir=>{
    req.mediaStage=dir;
    const parser=uploadVideo(type==='reel'?MEDIA_LIMITS.reelBytes:MEDIA_LIMITS.videoBytes);
    await new Promise((resolve,reject)=>{
      const aborted=()=>reject(new MediaStorageError(400,'Upload interrupted'));
      req.once('aborted',aborted);
      parser(req,res,error=>{req.off('aborted',aborted);error?reject(error):resolve();});
    });
    if(!req.aborted&&!res.destroyed)await publishVideo(type)(req,res);
  });
  org.post('/posts/video',withVideo('video'));
  org.post('/posts/reel',withVideo('reel'));
  // Bounded one-request render+publish; the shared audience is rechecked after rendering.
  org.post('/posts/studio-reel',async(req,res)=>media.withStage(async dir=>{
    await new Promise((resolve,reject)=>upload(req,res,error=>error?reject(error):resolve()));
    if(!validFields(req.body,['caption','audience','seconds','motion']))return fail(res,400,'Unexpected studio fields');
    const {caption='',audience='organization',seconds,motion}=req.body;
    if(typeof caption!=='string'||caption.trim().length>1000||!AUDIENCES.includes(audience))return fail(res,400,'Invalid reel draft');
    if(typeof seconds!=='string'||!/^\d{1,2}$/.test(seconds)||!studioDurations(reelConfig).includes(Number(seconds))||!STUDIO_MOTIONS.includes(motion))return fail(res,400,'Choose a supported duration and motion.');
    const scope=resolveAudience(req.membership,req.orgId,audience);
    if(!scope)return fail(res,403,'You do not belong to the requested audience group');
    if(!req.file||!['image/png','image/jpeg'].includes(imageType(req.file.buffer)))return fail(res,415,'Attach a JPEG or PNG artwork');
    if(req.aborted||res.destroyed)return;
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    res.once('close',cancel);
    try{
      const file=await renderArtwork(dir,req.file.buffer,Number(seconds),motion,controller.signal);
      const processed=await createVideoPosterFile(file.path,file.size,undefined,reelConfig,MEDIA_LIMITS.reelBytes);
      if(Math.abs(processed.durationMs-Number(seconds)*1000)>100)throw new VideoPosterError(415,'Rendered clip was incomplete. Retry with a shorter duration.');
      if(!controller.signal.aborted)await persistVideo(req,res,{type:'reel',caption,audience,scope,file,processed});
    }finally{res.off('close',cancel);}
  }));

  org.get('/posts/:postId',requirePost,(req,res) => res.json({post:postView(req.post,req.userId)}));
  org.get('/posts/:postId/photo',requirePost,async (req,res) => {
    const photo = await store.photo(req.orgId,req.membership,req.postId);
    if (!photo) return fail(res,404,'Photo not found');
    res.set('Content-Type',photo.type).send(photo.data);
  });
  // Derived metadata may be regenerated for older videos without downloading
  // the MP4 to the feed. Already-complete previews are returned without FFmpeg.
  org.get('/posts/:postId/preview',requirePost,async (req,res) => {
    if (!isVideoType(req.post.type) || !req.post.videoBytes) return fail(res,404,'Video not found');
    if (previewReady(req.post)) return res.json(previewView(req.post));
    const processed = await recoverPreview(req);
    const membership = await store.membership(req.userId,req.orgId);
    if (!membership || !isActiveMember(membership,req.orgId)) return fail(res,403,'Active organization membership required');
    const current = await store.getPost(req.orgId,membership,req.postId);
    if (!current || !isVideoType(current.type)) return fail(res,404,'Video not found');
    const post = previewReady(current) ? current : await store.saveVideoPreview(req.orgId,membership,req.postId,processed);
    if (!post) return fail(res,404,'Video not found');
    res.json(previewView(post));
  });
  org.get('/posts/:postId/poster',requirePost,async (req,res) => {
    const poster = await store.poster(req.orgId,req.membership,req.postId);
    if (!poster) return fail(res,404,'Video poster not found');
    res.set('Content-Type','image/jpeg').send(poster);
  });
  org.get('/posts/:postId/video',requirePost,async (req,res) => {
    const ref=await store.videoReference(req.orgId,req.membership,req.postId);
    if(ref)return sendStoredVideo(req,res,media,ref);
    const video = await store.video(req.orgId,req.membership,req.postId);
    if (!video) return fail(res,404,'Video not found');
    return sendVideo(req,res,video);
  });
  org.put('/posts/:postId/like',requirePost,async (req,res) => {
    if (!validFields(req.body,['liked']) || typeof req.body.liked !== 'boolean') return fail(res,400,'liked must be boolean');
    const result = await store.setLike(req.orgId,req.membership,req.postId,req.userId,req.body.liked);
    if (!result) return fail(res,404,'Post not found');
    res.json(result);
  });
  org.get('/posts/:postId/comments',requirePost,async(req,res) => res.json({comments:(await store.comments(req.orgId,req.postId)).map(commentView)}));
  org.post('/posts/:postId/comments',requirePost,async(req,res) => {
    if (!validFields(req.body,['text']) || typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.trim().length>500) return fail(res,400,'Comment must be 1–500 characters');
    const comment = await store.createComment({organizationId:req.orgId,postId:req.postId,authorId:req.userId,text:req.body.text.trim()});
    res.status(201).json({comment:commentView(comment)});
  });
  app.use('/api/connect',router);
  app.use((_req,res)=>fail(res,404,'Route not found'));
  app.use((err,_req,res,_next)=>{
    if(res.headersSent||res.destroyed)return _next(err);
    if (err instanceof VideoPosterError || err instanceof MediaStorageError) return fail(res,err.status,err.message);
    if (err instanceof multer.MulterError) return fail(res,err.code==='LIMIT_FILE_SIZE'?413:400,/\/posts\/(video|reel)$/.test(_req.path) ? (_req.path.endsWith('/reel')?'Invalid reel upload (20 MB maximum)':'Invalid video upload (50 MB maximum)') : 'Invalid image upload (4 MB maximum)');
    if (err.status === 413) return fail(res,413,'Request too large');
    if (err instanceof SyntaxError && err.status===400) return fail(res,400,'Invalid JSON');
    console.error('Connect request failed:',err.name);
    return fail(res,500,'Something went wrong. Please retry.');
  });
  return app;
}
