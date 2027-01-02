import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { createMediaStorage } from './connect/media-storage.js';
import { randomBytes } from 'node:crypto';
import { createConnectApp } from './connect/app.js';
import { createMemoryStore } from './connect/memory-store.js';
import { mongoStore } from './connect/mongo-store.js';

dotenv.config();
const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT || 5000);
async function start() {
  if (demo && process.env.NODE_ENV === 'production') throw new Error('Demo server cannot run in production');
  let store, secret;
  if (demo) {
    store = await createMemoryStore();
    secret = randomBytes(48).toString('hex');
  } else {
    if (!process.env.CONNECT_MONGODB_URI || !process.env.CONNECT_JWT_SECRET || process.env.CONNECT_JWT_SECRET.length < 32) throw new Error('Set CONNECT_MONGODB_URI and CONNECT_JWT_SECRET (32+ characters). Or run npm run demo for fictional, temporary data.');
    await mongoose.connect(process.env.CONNECT_MONGODB_URI);
    store = mongoStore;
    secret = process.env.CONNECT_JWT_SECRET;
  }
  if(!demo&&!process.env.CONNECT_MEDIA_DIR)throw new Error('Set CONNECT_MEDIA_DIR to a dedicated persistent private directory (mode 700).');
  const media=createMediaStorage({directory:demo?undefined:process.env.CONNECT_MEDIA_DIR});
  const app = createConnectApp({store,secret,demo,media});
  app.listen(port,'0.0.0.0',()=>{
    console.log('Meem Connect API on port '+port+' ('+(demo?'DEMO: in-memory fictional data; resets on restart':'MongoDB')+')');
    if(demo) console.log('Use only synthetic test content on a trusted LAN. Never expose the demo to the internet.');
  });
}
start().catch(error=>{ console.error('Startup failed:',error.message); process.exit(1); });
