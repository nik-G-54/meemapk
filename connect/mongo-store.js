import { Account, Organization, Membership, Post, Comment, AuthSession } from './models.js';
import mongoose from 'mongoose';
import { mongoPostScope, feedKindFilter } from './policy.js';

const postQuery = (query) => query.populate('authorId', 'username').lean();
const commentQuery = (query) => query.populate('authorId', 'username').lean();
async function addCounts(posts) {
  const ids = posts.map(p => p._id);
  const counts = await Comment.aggregate([
    { $match: { postId: { $in: ids }, organizationId: { $in: posts.map(p => p.organizationId) } } },
    { $group: { _id: { postId: '$postId', organizationId: '$organizationId' }, count: { $sum: 1 } } },
  ]);
  const map = new Map(counts.map(row => [String(row._id.postId) + ':' + String(row._id.organizationId), row.count]));
  return posts.map(p => ({ ...p, commentCount: map.get(String(p._id) + ':' + String(p.organizationId)) || 0 }));
}
export const mongoStore = {
  createAuthSession:async data=>{await AuthSession.create(data);},
  authSession:sid=>AuthSession.findById(sid).select('+refreshHash +previousHash').lean(),
  rotateAuthSession:async(sid,oldHash,newHash)=>{const r=await AuthSession.updateOne({_id:sid,refreshHash:oldHash,revoked:false,expiresAt:{$gt:new Date()}},{$set:{refreshHash:newHash,previousHash:oldHash}});return r.modifiedCount===1;},
  revokeAuthSession:sid=>AuthSession.updateOne({_id:sid},{$set:{revoked:true}}),
  accountByEmail: (email) => Account.findOne({ email }).select('+passwordHash').lean(),
  accountById: (id) => Account.findById(id).lean(),
  memberships: (userId) => Membership.find({ userId, active: true }).populate('organizationId', 'name slug description').lean(),
  membership: (userId, organizationId) => Membership.findOne({ userId, organizationId, active: true }).populate('organizationId', 'name slug description').lean(),
  listPosts: async (organizationId, membership, skip, limit, kind = 'home') => addCounts(await postQuery(Post.find({...mongoPostScope(organizationId, membership),...feedKindFilter(kind)}).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit))),
  getPost: async (organizationId, membership, postId) => {
    const p = await postQuery(Post.findOne(mongoPostScope(organizationId, membership, postId)));
    return p ? (await addCounts([p]))[0] : null;
  },
  createOfflinePost: async (data,membership) => {
    // Unique partial index makes retries/concurrent requests atomic; operation and post are one record.
    try{const p=await Post.create(data);return {post:await mongoStore.getPost(data.organizationId,membership,p._id),replayed:false};}
    catch(error){if(error.code!==11000)throw error;const p=await Post.findOne({organizationId:data.organizationId,authorId:data.authorId,clientOperationId:data.clientOperationId}).select('+operationDigest').lean();
      if(!p||p.operationDigest!==data.operationDigest)return null;const visible=await mongoStore.getPost(data.organizationId,membership,p._id);return visible?{post:visible,replayed:true}:null;}
  },
  createPost: async (data, membership) => {
    const p = await Post.create(data);
    return mongoStore.getPost(data.organizationId, membership, p._id);
  },
  photo: async (organizationId, membership, postId) => {
    const p = await Post.findOne(mongoPostScope(organizationId, membership, postId)).select({photoType:1,photo:1});
    return p?.photo && p.photoType ? { data: Buffer.from(p.photo), type: p.photoType } : null;
  },
  poster: async (organizationId,membership,postId) => {
    const p = await Post.findOne({...mongoPostScope(organizationId,membership,postId),type:{$in:['video','reel']}}).select({videoPosterBytes:1,videoPoster:1});
    const bytes = p?.videoPoster ? Buffer.from(p.videoPoster) : null;
    return bytes && bytes.length === p.videoPosterBytes ? bytes : null;
  },
  saveVideoPreview: async (organizationId,membership,postId,processed) => {
    const scope = {...mongoPostScope(organizationId,membership,postId),type:{$in:['video','reel']}};
    await Post.updateOne({$and:[scope,{$or:[
      {videoPosterBytes:{$exists:false}},{videoPosterBytes:{$lte:0}},
      {videoDurationMs:{$exists:false}},{videoDurationMs:{$lte:0}},
    ]}]},{$set:{
      videoPoster:processed.poster,videoPosterBytes:processed.poster.length,
      videoDurationMs:processed.durationMs,videoCoverMs:processed.coverMs,
    }},{runValidators:true});
    return mongoStore.getPost(organizationId,membership,postId);
  },
  videoReference: async (organizationId,membership,postId)=>{
    const p=await Post.findOne({...mongoPostScope(organizationId,membership,postId),type:{$in:['video','reel']}}).select({videoKey:1,videoBytes:1}).lean();
    return p?.videoKey?{key:p.videoKey,bytes:p.videoBytes}:null;
  },
  video: async (organizationId, membership, postId) => {
    const p = await Post.findOne({...mongoPostScope(organizationId, membership, postId), type:{$in:['video','reel']}}).select({videoBytes:1,video:1});
    const bytes = p?.video ? Buffer.from(p.video) : null;
    return bytes && p.videoBytes === bytes.length ? bytes : null;
  },
  setLike: async (organizationId, membership, postId, userId, liked) => {
    const p = await Post.findOneAndUpdate(mongoPostScope(organizationId, membership, postId),
      liked ? { $addToSet: { likes: new mongoose.Types.ObjectId(userId) } } : { $pull: { likes: new mongoose.Types.ObjectId(userId) } },
      { new: true }).select('likes').lean();
    return p ? { isLiked: p.likes.some(id => String(id) === userId), likeCount: p.likes.length } : null;
  },
  comments: (organizationId, postId) => commentQuery(Comment.find({ organizationId, postId }).sort({ createdAt: -1, _id: -1 }).limit(100)),
  createComment: async (data) => {
    const c = await Comment.create(data);
    return commentQuery(Comment.findById(c._id));
  },
  updateUsername: (id, username) => Account.findByIdAndUpdate(id, { username }, { new: true, runValidators: true }).lean(),
};
