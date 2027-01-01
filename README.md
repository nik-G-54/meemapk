# Meem Connect API — Phase 2

A private organization social platform, evolved from MemeReels. This is an interview MVP, not an official BDCOE deployment or production-ready service.

## Run the isolated interview demo (Node.js 22+ recommended)
```bash
npm ci
npm run demo
```
Start the mobile client on the same trusted Wi-Fi. Use `http://<laptop-LAN-IP>:5000/api/connect` as its public API URL. The health endpoint is `http://localhost:5000/api/health`. Demo mode uses **in-memory fictional data**, a per-process random JWT signing key and the real API routes; writes and sessions reset on restart. Do not use real private data, expose this mode to the internet, or set NODE_ENV=production. The fictional workshop image was AI generated and does not depict a real society event.

Demo accounts (all with **MeemDemo2027!**, only in explicit demo mode):
- aarav@meem.example — BDCOE Demo, class of 2028, Development, organization admin.
- riya@meem.example — BDCOE Demo, class of 2028, Design.
- dev@meem.example — BDCOE Demo, class of 2030, Development.
- outsider@meem.example — Studio North Demo (a separate tenant).

## MongoDB mode
Use a separate database. Copy .env.example to .env; set CONNECT_MONGODB_URI and a private random CONNECT_JWT_SECRET of at least 32 characters (e.g. generate locally with openssl rand -hex 32). Never point to the old production database. This branch has separate Connect collections; the legacy public routes are **not mounted**. For an empty isolated database named with suffix `_demo`, set a private DEMO_PASSWORD (8–72 UTF-8 bytes), then:
```bash
npm run seed:demo
npm start
```
The seed refuses production, non-demo database names and nonempty collections. Mongo adapter is implemented but actual DB integration is pending: local database service/credentials were not available during Phase 2 verification. No old hosted service was deployed, accessed for writes or changed. Production onboarding/admin provisioning not implemented.

## API
All paths under /api/connect except /api/health:
- GET /info, POST /auth/login, GET /auth/me, PATCH /auth/username
- GET /organizations/:orgId/feed?page=1
- POST /organizations/:orgId/posts (JSON text or multipart image, caption, type, optional audience=organization|cohort|team)
- GET /organizations/:orgId/posts/:postId
- GET /organizations/:orgId/posts/:postId/photo
- PUT /organizations/:orgId/posts/:postId/like (boolean liked, idempotent)
- GET / POST /organizations/:orgId/posts/:postId/comments

Auth verifies JWT signature, issuer, audience and active account. Every organization operation verifies active membership. Posts are scoped by organization and the signed-in member’s cohort/team as appropriate, before pagination. The same policy applies to direct IDs, comments, reactions and protected media. The server derives audienceGroup from the current membership; clients cannot send a group, role, author or tenant override. Only admins can publish announcements, and admins cannot bypass restricted groups. The API sanitizes output; feed never returns email, hashes, binary image data or raw like identities. Unknown input properties rejected. Reads use bounded pagination and indexed tenant/time paths. Photos are capped at 4 MiB, allowed JPEG/PNG/WebP signature, returned through the authenticated endpoint with no-store. Signature checking is not full image validation; production needs decoding/re-encoding, malware defenses, object storage, TLS, distributed rate limiting and durable provisioning. In Mongo mode images are embedded bytes for this small MVP, not public Cloudinary URLs. This is a deliberately narrow role policy: no arbitrary group targeting, group administration, invitations or production authorization audit.

## Tests
```bash
npm test
```
36 tests: 6 legacy auth middleware checks, 17 Phase 1 Connect checks, and 13 Phase 2 audience/authorization checks covering real HTTP routes against isolated in-memory fixtures + model index/schema assertions. Includes cross-org direct ID/like/comment/photo denial, inactive member, auth, bad input, idempotency, pagination and oversized upload. Includes cohort/team grants and denials, direct media/likes/comments restrictions, membership and role changes, scope-before-pagination and model validation. Live Mongo persistence, Phase 2 physical Android and production deployment remain unverified. The user reported 15/15 Phase 1 native scenarios passed on Jan 1, 2027.
