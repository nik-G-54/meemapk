import mongoose from 'mongoose';
import { AUDIENCES, POST_TYPES, isVideoType } from './policy.js';
import { MAX_VIDEO_BYTES } from './video.js';
import { MEDIA_LIMITS } from './media-storage.js';
import { MAX_POSTER_BYTES } from './video-poster.js';
const { Schema } = mongoose;
const id = (ref) => ({ type: Schema.Types.ObjectId, ref, required: true });

const account = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  username: { type: String, required: true, trim: true, maxlength: 30 },
  passwordHash: { type: String, required: true, select: false },
}, { timestamps: true });
const organization = new Schema({
  slug: { type: String, required: true, unique: true },
  name: { type: String, required: true, maxlength: 80 },
  description: { type: String, default: '' },
}, { timestamps: true });
const membership = new Schema({
  userId: id('ConnectAccount'),
  organizationId: id('ConnectOrganization'),
  role: { type: String, enum: ['member', 'admin'], default: 'member' },
  active: { type: Boolean, default: true },
  cohort: { type: String, default: '' },
  team: { type: String, default: '' },
}, { timestamps: true });
membership.index({ userId: 1, organizationId: 1 }, { unique: true });
membership.index({ organizationId: 1, active: 1 });
const post = new Schema({
  organizationId: id('ConnectOrganization'),
  authorId: id('ConnectAccount'),
  caption: { type: String, trim: true, default: '', maxlength: 1000 },
  clientOperationId: { type: String, match: /^[a-f0-9-]{36}$/ },
  operationDigest: { type: String, select: false, match: /^[a-f0-9]{64}$/ },
  type: { type: String, enum: POST_TYPES, required: true },
  audience: { type: String, enum: AUDIENCES, required: true, default: 'organization' },
  audienceGroup: { type: String, default: '', maxlength: 80, validate: { validator: function(value) { return this.audience === 'organization' ? value === '' : typeof value === 'string' && value.trim().length > 0; }, message: 'Audience group must match audience type' } },
  photoType: { type: String, default: '' },
  photo: { type: Buffer, select: false },
  videoBytes: { type: Number, default: 0, min: 0, max: MEDIA_LIMITS.videoBytes, validate: { validator: function(n) { return Number.isInteger(n) && (isVideoType(this.type) ? n > 0 && n <= (this.videoKey ? (this.type==='reel'?MEDIA_LIMITS.reelBytes:MEDIA_LIMITS.videoBytes) : MAX_VIDEO_BYTES) : n === 0); }, message: 'Invalid video byte length' } },
  video: { type: Buffer, select: false },
  videoKey: { type: String, select: false, match: /^[a-f0-9]{32}$/ },
  videoPoster: { type: Buffer, select: false },
  videoPosterBytes: { type: Number, default: 0, min: 0, max: MAX_POSTER_BYTES },
  videoDurationMs: { type: Number, default: 0, min: 0, max: 3600000, validate: {validator: function(n){return this.type !== 'reel' || (Number.isInteger(n) && n >= 1000 && n <= 60000);},message:'Invalid reel duration'} },
  videoCoverMs: { type: Number, default: 0, min: 0, max: 3600000 },
  likes: [{ type: Schema.Types.ObjectId, ref: 'ConnectAccount' }],
}, { timestamps: true });
post.index({organizationId:1,authorId:1,clientOperationId:1},{unique:true,partialFilterExpression:{clientOperationId:{$type:'string'}}});
post.index({ organizationId: 1, audience: 1, createdAt: -1, _id: -1 });
post.index({ organizationId: 1, audience: 1, audienceGroup: 1, createdAt: -1, _id: -1 });
// Dedicated reel queries retain tenant and audience prefixes.
post.index({ organizationId: 1, type: 1, audience: 1, createdAt: -1, _id: -1 });
post.index({ organizationId: 1, type: 1, audience: 1, audienceGroup: 1, createdAt: -1, _id: -1 });
const comment = new Schema({
  organizationId: id('ConnectOrganization'),
  postId: id('ConnectPost'),
  authorId: id('ConnectAccount'),
  text: { type: String, required: true, trim: true, maxlength: 500 },
}, { timestamps: true });
comment.index({ organizationId: 1, postId: 1, createdAt: -1, _id: -1 });

export const Account = mongoose.model('ConnectAccount', account);
export const Organization = mongoose.model('ConnectOrganization', organization);
export const Membership = mongoose.model('ConnectMembership', membership);
export const Post = mongoose.model('ConnectPost', post);
export const Comment = mongoose.model('ConnectComment', comment);

const authSession = new Schema({
  userId:id('ConnectAccount'),
  refreshHash:{type:String,required:true,select:false,match:/^[a-f0-9]{64}$/},
  previousHash:{type:String,select:false,match:/^[a-f0-9]{64}$/},
  expiresAt:{type:Date,required:true},revoked:{type:Boolean,default:false}
},{timestamps:true});
authSession.index({expiresAt:1},{expireAfterSeconds:0});
authSession.index({userId:1,revoked:1});
export const AuthSession=mongoose.model('ConnectAuthSession',authSession);
