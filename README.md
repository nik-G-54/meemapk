# MemeReels API

Express + MongoDB API for the MemeReels Expo app. Routes cover account login/session, feed, posts, likes and comments; images are stored via Cloudinary.

## Development

1. Run `npm ci`.
2. Copy `.env.example` to `.env` and configure your own MongoDB, JWT and Cloudinary credentials locally. Never commit actual secrets.
3. Run `npm start` (or `npm run dev` for watch mode).
4. Verify `GET http://localhost:5000/api/health` after MongoDB connects.

## Tests

`npm test` runs the baseline authentication middleware tests with locally generated test-only JWTs. These do not connect to MongoDB, contact Cloudinary, or mutate production data. They are not a substitute for integration / device tests.

Mobile client: https://github.com/nik-G-54/meemapkF
