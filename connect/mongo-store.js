import { Account, Organization, Membership, Post, Comment } from './models.js';
import mongoose from 'mongoose';

const scoped = (organizationId, postId) => ({
  organizationId, audience: 'organization', ...(postId ? { _id: postId } : {}),
});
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
  accountByEmail: (email) => Account.findOne({ email }).select('+passwordHash').lean(),
  accountById: (id) => Account.findById(id).lean(),
  memberships: (userId) => Membership.find({ userId, active: true }).populate('organizationId', 'name slug description').lean(),
  membership: (userId, organizationId) => Membership.findOne({ userId, organizationId, active: true }).populate('organizationId', 'name slug description').lean(),
  listPosts: async (organizationId, skip, limit) => addCounts(await postQuery(Post.find(scoped(organizationId)).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit))),
  getPost: async (organizationId, postId) => {
    const p = await postQuery(Post.findOne(scoped(organizationId, postId)));
    return p ? (await addCounts([p]))[0] : null;
  },
  createPost: async (data) => {
    const p = await Post.create(data);
    return mongoStore.getPost(data.organizationId, p._id);
  },
  photo: async (organizationId, postId) => {
    const p = await Post.findOne(scoped(organizationId, postId)).select({photoType:1,photo:1});
    return p?.photo && p.photoType ? { data: Buffer.from(p.photo), type: p.photoType } : null;
  },
  setLike: async (organizationId, postId, userId, liked) => {
    const p = await Post.findOneAndUpdate(scoped(organizationId, postId),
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
