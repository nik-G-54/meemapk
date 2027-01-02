# Meem Connect API — Phase 5D

Latest release candidate: offline text idempotency, server-owned access/refresh sessions, allowlisted CORS and deployment settings. See [Phase 5 notes](PHASE5.md). Earlier phase descriptions below are historical.

A private organization social platform, evolved from MemeReels. This is an interview MVP, not an official BDCOE deployment or production-ready service.

## Run the isolated interview demo (Node.js 22+ recommended)
```bash
# Ubuntu/Debian: install FFmpeg and ffprobe if not available.
sudo apt update && sudo apt install ffmpeg
ffmpeg -version
ffprobe -version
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
- GET /organizations/:orgId/feed?page=1 (normal posts only)
- GET /organizations/:orgId/reels?page=1 (reels only, same organization/audience policy)
- POST /organizations/:orgId/posts (JSON text or multipart image, caption, type, optional audience=organization|cohort|team)
- GET /organizations/:orgId/posts/:postId
- GET /organizations/:orgId/posts/:postId/photo
- POST /organizations/:orgId/posts/video (multipart video, caption, audience, optional integer coverMs timestamp; MP4 <= 10 MiB)
- POST /organizations/:orgId/posts/reel (same multipart contract, server-measured 3–60 seconds by default; 10 MiB cap, status 422 on out-of-range duration)
- GET / HEAD /organizations/:orgId/posts/:postId/poster (authenticated JPEG cover)
- GET / HEAD /organizations/:orgId/posts/:postId/video (authenticated single byte range; 200/206/416)
- PUT /organizations/:orgId/posts/:postId/like (boolean liked, idempotent)
- GET / POST /organizations/:orgId/posts/:postId/comments

Auth verifies JWT signature, issuer, audience and active account. Every organization operation verifies active membership. Posts are scoped by organization and the signed-in member’s cohort/team as appropriate, before pagination. The same policy applies to direct IDs, comments, reactions and protected media. The server derives audienceGroup from the current membership; clients cannot send a group, role, author or tenant override. Only admins can publish announcements, and admins cannot bypass restricted groups. The API sanitizes output; feed never returns email, hashes, binary photo/video data or raw like identities. Unknown input properties rejected. Reads use bounded pagination and indexed tenant/time paths. Photos are capped at 4 MiB, allowed JPEG/PNG/WebP signature, returned through the authenticated endpoint with no-store. Signature checking is not full image validation; production needs decoding/re-encoding, malware defenses, object storage, TLS, distributed rate limiting and durable provisioning. In Mongo mode photos and bounded videos are embedded bytes for this small MVP, not public Cloudinary URLs. This is a deliberately narrow role policy: no arbitrary group targeting, group administration, invitations or production authorization audit.

## Private video delivery
MP4 container brand and top-level box boundaries are validated (not full codec/track validation, transcoding or malware scanning). Uploaded bytes are limited to 10 MiB and are excluded from normal Mongo queries and feed responses. Only metadata is returned; protected routes recheck active membership and the post audience every request, including HEAD, GET and byte ranges. A valid range gets 206 with Content-Range; invalid/unsatisfiable or multiple ranges get 416. No public media URL or query-string token, and private no-store response headers. The demo still holds a bounded individual file in memory and the Mongo path reads the whole capped buffer before sending a slice; it is not object-storage streaming, adaptive bitrate streaming or production scalability. Use short MP4/H.264 clips. Already-received media cannot be remotely erased. Production requires upload quotas, virus scanning, codec inspection, private storage, transcoding and TLS.

## Phase 4A — cover processing
Server-side ffprobe inspects the real video and measured duration; FFmpeg extracts one JPEG from the chosen timestamp or a near-start automatic timestamp. Child processes use fixed arguments, no shell, local file protocol, temporary-file cleanup, timeouts, two concurrent processors per process, a 10 MiB input cap, dimension and duration caps, one output frame up to 640 pixels on its longest side and 512 KiB JPEG cap. Custom out-of-range timestamps are rejected. Automatic extraction can retry from the start. The server rechecks current membership after processing. The poster endpoint applies the identical access policy as the video; no public URL/tokens in URLs. The feed only returns poster availability, duration and timestamp metadata; old posts without posters display a fallback. If FFmpeg is missing, new uploads return a recoverable 503; nonvideo features continue normally.

FFmpeg is required on the **backend laptop**, not Android. No new npm dependency, no SDK change or cloud service. This bounded synchronous MVP is not a scalable media processing queue, production sandbox, adaptive streaming/CDN or a large upload design. For real production use isolated patched processors, resource quotas, durable jobs, private object storage and delivery authorization.

## Tests
```bash
npm test
```
57 tests: 6 legacy auth middleware checks, 17 Phase 1 Connect checks, 13 Phase 2 audience/authorization checks and 11 Phase 3 video checks covering real HTTP routes against isolated in-memory fixtures + model index/schema assertions. Includes cross-org direct ID/like/comment/photo denial, inactive member, auth, bad input, idempotency, pagination and oversized upload. Includes cohort/team grants and denials, direct media/likes/comments restrictions, membership and role changes, scope-before-pagination and model validation. New tests cover actual generated MP4 upload, malformed/oversized files, metadata separation, single range responses, HEAD, 416 and group isolation/revocation. Phase 4A adds 10 tests for real different JPEG covers, measured duration, custom/default timestamps, missing/invalid cover media, direct GET/HEAD isolation, membership changes during decoding and Mongo schema selection. Live Mongo persistence, Phase 4A physical Android and production deployment remain unverified. The user reported all Phase 1–3 manual scenarios passed Jan 1, 2027.

### Phase 4A repair: poster and duration recovery
- GET /api/connect/info reports previewRevision: 2. A current mobile client checks this before publishing a video, so an accidentally running Phase 3 or pre-repair server cannot silently accept uploads without the preview workflow.
- GET /api/connect/organizations/:orgId/posts/:postId/preview returns only hasPoster, videoDurationMs and videoCoverMs. If a visible older video lacks derived metadata, FFmpeg/ffprobe regenerates its thumbnail and measured duration; processing is bounded and coalesced, and membership/post visibility are rechecked after decode. Existing complete previews return without decoding again. Errors can be retried; no video or poster bytes are serialized into the feed.
- ffprobe mobile/fragmented MP4 duration falls back to measured stream duration if the container does not report a usable duration. No user-supplied or guessed duration is persisted.
- Verification: 60 backend tests including authorization before and after regeneration, denied cross-team/organization access, coalesced legacy repair and stream-duration fallback.


## Phase 4B private reels
Reels are a new validated post type in the existing Connect collection, not a second authorization model. `GET /info` advertises `previewRevision:2`, `reelsRevision:1` and `reelLimits:{minMs,maxMs}`. Home and Reels filter by kind **and** current membership before pagination; Mongo has type-aware tenant/audience indexes. Existing normal video posts remain in Home. No data migration or new secrets/dependencies.

Reel publishing reuses the bounded multipart parser, local FFprobe and FFmpeg cover pipeline. The server measures duration from available container/video-stream metadata, rejects out-of-range videos before generating a poster, and rechecks the current audience after processing. Optional `REEL_MIN_SECONDS` / `REEL_MAX_SECONDS` must be integer seconds in 1–60 and min <= max (defaults 3 and 60). The original, cover, preview, HEAD/ranges, likes and comments all reuse protected post routes. The server never trusts client-supplied membership/group/duration.

`npm test`: 73 tests passed, including 13 additional private-reel cases: actual short/long MP4 bounds, media and cover access, cross-team and cross-tenant denial, current-membership rechecks, interactions, scoped pagination, schema/index validation. Tests run against the isolated memory adapter and Mongo schema/filter logic; persistent Mongo integration is **not** verified. The demo starts with no reels; publish fictional/owned clips for testing. Videos remain capped at 10 MiB in memory; larger private storage and streaming belong to Phase 4C. Studio-to-real-MP4 rendering belongs to Phase 4D.

### Phase 4C — private larger media
Native upload limits: 50 MiB videos, 20 MiB reels. Web remains 10 MiB (authenticated ephemeral Blob); larger videos prompt users to open mobile. Uploads stage to private files, FFmpeg/ffprobe process bounded files, MongoDB holds references and small JPEGs, and protected GET/HEAD streams exact ranges. Two concurrent uploads and a 512 MiB committed local quota prevent unlimited demo usage. Older inline videos remain readable.
Demo uses disposable storage and resets on process exit/restart. For isolated Mongo mode configure `CONNECT_MEDIA_DIR` (dedicated persistent volume, chmod 700, single backend writer, no public static mount). The DB and media volume need coordinated backups. Crashes or ambiguous database failures can leave orphan objects; a production reconciler, distributed storage, transcoding and resumable uploads are not implemented. Do not use an ephemeral production host filesystem.

### Phase 4D — Studio reel composition
`POST /organizations/:orgId/posts/studio-reel` (multipart image, caption, audience, seconds, motion) renders a silent H.264 720x1280 MP4 from an original flattened JPEG/PNG. Duration choices 3/5/8/10/15s are intersected with server reel policy. Motion: still, slow zoom, pan. FFmpeg is fixed-argument, bounded and abortable when the connection closes. The shared storage/authorization/publish path generates a poster and measures duration; membership is rechecked before writing. Failed renders retain no stage files and return a retryable draft error. This fast checkpoint uses one bounded render-and-publish request, not a durable background job queue; individual GIF layers are flattened to one frame. No copyrighted music or audio is added.
