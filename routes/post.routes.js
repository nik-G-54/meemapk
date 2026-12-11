import express from 'express';
import Post from '../models/Post.js';
import Comment from '../models/Comment.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { uploadSingleImage } from '../middleware/upload.js';
import { uploadBufferToCloudinary } from '../config/cloudinary.js';

const router = express.Router();

// GET /api/posts — Vertical feed (newest first)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = 15;
    const skip = (page - 1) * limit;

    const posts = await Post.find()
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('author', 'username email')
      .lean();

    const userId = req.user?.id;
    const formatted = posts.map((post) => ({
      ...post,
      likeCount: post.likes?.length || 0,
      isLiked: userId
        ? post.likes?.some((id) => id.toString() === userId)
        : false,
    }));

    res.json({ posts: formatted });
  } catch (err) {
    console.error('Feed error:', err);
    res.status(500).json({ error: 'Failed to load feed' });
  }
});

// POST /api/posts — Create new meme-reel post
router.post('/', requireAuth, uploadSingleImage, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Edited reel image is required' });
    }

    const imageUrl = await uploadBufferToCloudinary(
      req.file.buffer,
      'memereels/posts'
    );

    const { caption = '', audioSource = 'bundled', audioKey = 'vine_boom', audioStartSec = 0, audioDurationSec = 15 } = req.body;

    const post = await Post.create({
      author: req.user.id,
      imageUrl,
      caption,
      audioSource,
      audioKey,
      audioStartSec: Number(audioStartSec) || 0,
      audioDurationSec: Math.min(30, Math.max(5, Number(audioDurationSec) || 15)),
    });

    const populated = await post.populate('author', 'username email');
    res.status(201).json({
      post: {
        ...populated.toObject(),
        likeCount: 0,
        isLiked: false,
      },
    });
  } catch (err) {
    console.error('Create post error:', err);
    res.status(500).json({ error: 'Failed to publish reel' });
  }
});

// POST /api/posts/:id/like — Toggle like
router.post('/:id/like', requireAuth, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });

    const userId = req.user.id;
    const alreadyLiked = post.likes.some((id) => id.toString() === userId);

    if (alreadyLiked) {
      post.likes = post.likes.filter((id) => id.toString() !== userId);
    } else {
      post.likes.push(userId);
    }

    await post.save();
    res.json({
      isLiked: !alreadyLiked,
      likeCount: post.likes.length,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to toggle like' });
  }
});

// GET /api/posts/:id/comments — List comments
router.get('/:id/comments', async (req, res) => {
  try {
    const comments = await Comment.find({ post: req.params.id })
      .sort({ createdAt: -1 })
      .populate('author', 'username')
      .lean();

    res.json({ comments });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load comments' });
  }
});

// POST /api/posts/:id/comments — Add text, image, or text + image comment
router.post('/:id/comments', requireAuth, uploadSingleImage, async (req, res) => {
  try {
    const text = (req.body.text || '').trim();
    let imageUrl = '';

    if (req.file) {
      imageUrl = await uploadBufferToCloudinary(
        req.file.buffer,
        'memereels/comments'
      );
    }

    if (!text && !imageUrl) {
      return res
        .status(400)
        .json({ error: 'Comment must contain text, an image, or both' });
    }

    const comment = await Comment.create({
      post: req.params.id,
      author: req.user.id,
      text,
      imageUrl,
    });

    await Post.findByIdAndUpdate(req.params.id, { $inc: { commentCount: 1 } });

    const populated = await comment.populate('author', 'username');
    res.status(201).json({ comment: populated });
  } catch (err) {
    console.error('Create comment error:', err);
    res.status(500).json({ error: 'Failed to post comment' });
  }
});

export default router;