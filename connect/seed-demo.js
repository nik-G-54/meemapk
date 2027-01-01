import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { demoFixtures } from './fixtures.js';
import { Account, Organization, Membership, Post, Comment } from './models.js';
dotenv.config();
if (process.env.NODE_ENV === 'production') throw new Error('No demo seed in production');
if (!process.env.CONNECT_MONGODB_URI || !process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD.length<8 || Buffer.byteLength(process.env.DEMO_PASSWORD)>72) throw new Error('Set CONNECT_MONGODB_URI and a private DEMO_PASSWORD (8–72 bytes)');
try {
  await mongoose.connect(process.env.CONNECT_MONGODB_URI);
  if (!mongoose.connection.name.endsWith('_demo')) throw new Error('Seed requires a database name ending in _demo');
  const fixtures = await demoFixtures(process.env.DEMO_PASSWORD);
  // Refuse nonempty demo collections; no deletion, overwrite or implicit migration.
  if ((await Promise.all([Account,Organization,Membership,Post,Comment].map(m=>m.estimatedDocumentCount()))).some(Boolean)) throw new Error('Seed requires empty Connect collections');
  for (const [model,rows] of [[Account,fixtures.accounts],[Organization,fixtures.orgs],[Membership,fixtures.memberships],[Post,fixtures.posts],[Comment,fixtures.comments]]) await model.insertMany(rows);
  console.log('Synthetic organizations and accounts created.');
} finally { await mongoose.disconnect(); }
