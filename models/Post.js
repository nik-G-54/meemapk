import mongoose from 'mongoose';

const postSchema = new mongoose.Schema(
  {
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    imageUrl: {
      type: String,
      required: true,
    },
    caption: {
      type: String,
      default: '',
      maxlength: 220,
    },
    audioSource: {
      type: String,
      enum: ['bundled', 'none'],
      default: 'bundled',
    },
    audioKey: {
      type: String,
      default: 'vine_boom',
    },
    audioStartSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    audioDurationSec: {
      type: Number,
      default: 15,
      min: 5,
      max: 30,
    },
    likes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    commentCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

postSchema.index({ createdAt: -1 });

export default mongoose.model('Post', postSchema);