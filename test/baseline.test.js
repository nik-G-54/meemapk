import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { requireAuth, optionalAuth } from '../middleware/auth.js';

const testSecret = 'memereels-local-test-only-not-a-real-secret';
process.env.JWT_SECRET = testSecret;

function callMiddleware(middleware, authorization) {
  const req = { headers: authorization ? { authorization } : {} };
  let status = 200;
  let body;
  let nextCalls = 0;
  const res = {
    status(code) { status = code; return res; },
    json(value) { body = value; return res; },
  };
  middleware(req, res, () => { nextCalls++; });
  return { req, status, body, nextCalls };
}

test('protected route rejects missing Authorization', () => {
  const result = callMiddleware(requireAuth);
  assert.equal(result.status, 401);
  assert.equal(result.nextCalls, 0);
});

test('protected route rejects malformed token', () => {
  const result = callMiddleware(requireAuth, 'Bearer invalid-token');
  assert.equal(result.status, 401);
  assert.equal(result.nextCalls, 0);
});

test('protected route rejects an expired token', () => {
  const token = jwt.sign({ id: 'test-user' }, testSecret, { expiresIn: -1 });
  const result = callMiddleware(requireAuth, `Bearer ${token}`);
  assert.equal(result.status, 401);
  assert.equal(result.nextCalls, 0);
});

test('protected route accepts a valid test token', () => {
  const token = jwt.sign({ id: 'test-user' }, testSecret, { expiresIn: '1m' });
  const result = callMiddleware(requireAuth, `Bearer ${token}`);
  assert.equal(result.nextCalls, 1);
  assert.equal(result.req.user.id, 'test-user');
});

test('public route allows anonymous requests', () => {
  const result = callMiddleware(optionalAuth);
  assert.equal(result.nextCalls, 1);
  assert.equal(result.req.user, undefined);
});

test('public route ignores invalid token', () => {
  const result = callMiddleware(optionalAuth, 'Bearer invalid-token');
  assert.equal(result.nextCalls, 1);
  assert.equal(result.req.user, null);
});
