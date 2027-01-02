import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import jwt from 'jsonwebtoken';
export const ACCESS_SECONDS=15*60,REFRESH_MS=7*24*60*60*1000;
const digest=value=>createHash('sha256').update(value).digest('hex');
const makeRefresh=id=>id+'.'+randomBytes(32).toString('hex');
const parse=value=>typeof value==='string'&&/^[a-f0-9]{24}\.[a-f0-9]{64}$/.test(value)?value.slice(0,24):null;
function equal(a,b){return typeof a==='string'&&typeof b==='string'&&a.length===64&&b.length===64&&timingSafeEqual(Buffer.from(a),Buffer.from(b));}
export function createSessionService(store,secret){
 const access=(sid,userId)=>({token:jwt.sign({sid},secret,{subject:String(userId),issuer:'meem-connect',audience:'meem-mobile',algorithm:'HS256',jwtid:randomBytes(12).toString('hex'),expiresIn:ACCESS_SECONDS}),expiresAt:Date.now()+ACCESS_SECONDS*1000});
 return {
   async issue(userId){
     const id=randomBytes(12).toString('hex'),refreshToken=makeRefresh(id);
     await store.createAuthSession({_id:id,userId,refreshHash:digest(refreshToken),expiresAt:new Date(Date.now()+REFRESH_MS),revoked:false});
     return {...access(id,userId),refreshToken};
   },
   async rotate(refreshToken){
     const id=parse(refreshToken);if(!id)return null;
     const current=await store.authSession(id),hash=digest(refreshToken);
     if(!current||current.revoked||new Date(current.expiresAt)<=new Date())return null;
     // Reuse of the immediately preceding valid token revokes the family.
     // Unknown random guesses do not revoke another user's session.
     if(!equal(current.refreshHash,hash)){
       if(equal(current.previousHash,hash))await store.revokeAuthSession(id);
       return null;
     }
     const next=makeRefresh(id);
     const rotated=await store.rotateAuthSession(id,hash,digest(next));
     if(!rotated)return null; // caller must re-authenticate if concurrent/ambiguous
     return {...access(id,current.userId),refreshToken:next,userId:String(current.userId)};
   },
   async valid(sid,userId){
     if(typeof sid!=='string'||!(/^[a-f0-9]{24}$/.test(sid)))return false;
     const record=await store.authSession(sid);
     return !!record&&!record.revoked&&String(record.userId)===String(userId)&&new Date(record.expiresAt)>new Date();
   },
   async revoke(refreshToken){
     const id=parse(refreshToken);if(!id)return;
     const current=await store.authSession(id);
     if(current&&(equal(current.refreshHash,digest(refreshToken))||equal(current.previousHash,digest(refreshToken))))await store.revokeAuthSession(id);
   }
 };
}
