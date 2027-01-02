import { randomBytes } from 'node:crypto';
import { demoFixtures } from './fixtures.js';
import { canViewPost, isVideoType, matchesFeed } from './policy.js';

const newId = () => randomBytes(12).toString('hex');
export async function createMemoryStore() {
  const data = await demoFixtures();
  const authSessions=new Map();
  const account = id => data.accounts.find(a => a._id === id);
  const org = id => data.orgs.find(o => o._id === id);
  const scoped = (organizationId, membership, postId) => data.posts.find(p => p._id === postId && canViewPost(p, membership, organizationId));
  const decorateMember = m => ({ ...m, organizationId: org(m.organizationId) });
  const decoratePost = p => {
    const { photo: _photo, video: _video, videoPoster: _poster, videoKey: _key, ...rest } = p;
    return { ...rest, likes: [...p.likes], authorId: account(p.authorId), commentCount: data.comments.filter(c => c.organizationId === p.organizationId && c.postId === p._id).length };
  };
  const decorateComment = c => ({ ...c, authorId: account(c.authorId) });
  return {
    createAuthSession:async value=>{if(authSessions.size>=10000){for(const [key,r] of authSessions)if(r.expiresAt<=new Date()||r.revoked)authSessions.delete(key);}if(authSessions.size>=10000)throw new Error('Session capacity reached');authSessions.set(value._id,{...value});},
    authSession:async sid=>authSessions.get(sid)??null,
    rotateAuthSession:async(sid,oldHash,newHash)=>{const r=authSessions.get(sid);if(!r||r.revoked||r.expiresAt<=new Date()||r.refreshHash!==oldHash)return false;r.previousHash=oldHash;r.refreshHash=newHash;return true;},
    revokeAuthSession:async sid=>{const r=authSessions.get(sid);if(r)r.revoked=true;},
    accountByEmail: async email => data.accounts.find(a => a.email === email),
    accountById: async id => account(id),
    memberships: async userId => data.memberships.filter(m => m.userId === userId && m.active).map(decorateMember),
    membership: async (userId, organizationId) => {
      const m = data.memberships.find(m => m.userId === userId && m.organizationId === organizationId && m.active);
      return m ? decorateMember(m) : null;
    },
    listPosts: async (organizationId, membership, skip, limit, kind = 'home') => data.posts.filter(p => canViewPost(p, membership, organizationId) && matchesFeed(p,kind)).sort((a,b) => b.createdAt-a.createdAt || b._id.localeCompare(a._id)).slice(skip, skip+limit).map(decoratePost),
    getPost: async (organizationId, membership, postId) => {
      const p = scoped(organizationId, membership, postId);
      return p ? decoratePost(p) : null;
    },
    createOfflinePost: async (input,membership) => {
      const old=data.posts.find(p=>p.organizationId===input.organizationId&&p.authorId===input.authorId&&p.clientOperationId===input.clientOperationId);
      if(old)return old.operationDigest===input.operationDigest&&canViewPost(old,membership,input.organizationId)?{post:decoratePost(old),replayed:true}:null;
      const p={_id:newId(),createdAt:new Date(),likes:[],...input};data.posts.push(p);return {post:decoratePost(p),replayed:false};
    },
    createPost: async input => {
      const p = { _id: newId(), createdAt: new Date(), likes: [], ...input };
      data.posts.push(p);
      return decoratePost(p);
    },
    photo: async (organizationId, membership, postId) => {
      const p = scoped(organizationId, membership, postId);
      return p?.photo && p.photoType ? { data: p.photo, type: p.photoType } : null;
    },
    poster: async (organizationId, membership, postId) => {
      const p = scoped(organizationId, membership, postId);
      return isVideoType(p?.type) && p.videoPoster && p.videoPosterBytes === p.videoPoster.length ? p.videoPoster : null;
    },
    saveVideoPreview: async (organizationId,membership,postId,processed) => {
      const p = scoped(organizationId,membership,postId);
      if (!isVideoType(p?.type)) return null;
      if (!p.videoPosterBytes || !(p.videoDurationMs > 0)) Object.assign(p,{
        videoPoster:processed.poster,videoPosterBytes:processed.poster.length,
        videoDurationMs:processed.durationMs,videoCoverMs:processed.coverMs,
      });
      return decoratePost(p);
    },
    videoReference: async (organizationId,membership,postId)=>{
      const p=scoped(organizationId,membership,postId);
      return isVideoType(p?.type)&&p.videoKey?{key:p.videoKey,bytes:p.videoBytes}:null;
    },
    video: async (organizationId, membership, postId) => {
      const p = scoped(organizationId, membership, postId);
      return isVideoType(p?.type) && p.video && p.videoBytes === p.video.length ? p.video : null;
    },
    setLike: async (organizationId, membership, postId, userId, liked) => {
      const p = scoped(organizationId, membership, postId);
      if (!p) return null;
      p.likes = liked ? [...new Set([...p.likes, userId])] : p.likes.filter(id => id !== userId);
      return { isLiked: p.likes.includes(userId), likeCount: p.likes.length };
    },
    comments: async (organizationId, postId) => data.comments.filter(c => c.organizationId === organizationId && c.postId === postId).sort((a,b) => b.createdAt-a.createdAt || b._id.localeCompare(a._id)).slice(0,100).map(decorateComment),
    createComment: async input => {
      const c = { _id: newId(), createdAt: new Date(), ...input };
      data.comments.push(c);
      return decorateComment(c);
    },
    updateUsername: async (id, username) => {
      const a = account(id);
      if (a) a.username = username;
      return a;
    },
  };
}
