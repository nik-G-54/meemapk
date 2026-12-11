import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Post from '../models/Post.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

const signToken = (user) =>
  jwt.sign({ id: user._id, email: user.email }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });

// POST /api/auth/continue — Instant Login or Auto-Signup with Email + Password
router.post('/continue', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password || password.length < 4) {
      return res
        .status(400)
        .json({ error: 'Valid email and password (min 4 chars) required' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    let user = await User.findOne({ email: normalizedEmail });

    if (user) {
      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return res.status(401).json({ error: 'Incorrect password for this email' });
      }
    } else {
      const baseName = normalizedEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '');
      const passwordHash = await bcrypt.hash(password, 10);
      user = await User.create({
        email: normalizedEmail,
        passwordHash,
        username: baseName || `user_${Date.now().toString().slice(-4)}`,
      });
    }

    const token = signToken(user);
    res.json({
      token,
      user: { id: user._id, email: user.email, username: user.username },
    });
  } catch (err) {
    console.error('Auth error:', err);
    res.status(500).json({ error: 'Authentication failed' });
  }
});

// GET /api/auth/me — Get current user + their posts
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) return res.status(404).json({ error: 'User not found' });

    const posts = await Post.find({ author: user._id })
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      user: { id: user._id, email: user.email, username: user.username },
      posts,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// PATCH /api/auth/username — Update username
router.patch('/username', requireAuth, async (req, res) => {
  try {
    const { username } = req.body;
    if (!username || username.trim().length < 2) {
      return res.status(400).json({ error: 'Username must be at least 2 characters' });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { username: username.trim() },
      { new: true }
    ).select('-passwordHash');

    res.json({
      user: { id: user._id, email: user.email, username: user.username },
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update username' });
  }
});

export default router;