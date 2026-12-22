import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/models/user.model.js';
import { hashPassword } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_auth_test';

describe('Phase 2 authentication & authorization', () => {
  let server;
  let baseUrl;
  let fanUser;
  let fanToken;
  let adminToken;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    const adminPasswordHash = await hashPassword('AdminPass123!');
    await User.create({
      name: 'Match Admin',
      email: 'admin@krikbuzz.test',
      passwordHash: adminPasswordHash,
      role: 'admin',
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const postJson = (path, body, token) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  it('POST /api/auth/signup creates a fan user, hashes password, and ignores client role', async () => {
    const res = await postJson('/api/auth/signup', {
      name: 'Rohit Fan',
      email: 'Rohit@Krikbuzz.Test',
      password: 'StrongPassword123',
      role: 'admin',
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(typeof body.token, 'string');
    assert.equal(body.user.email, 'rohit@krikbuzz.test');
    assert.equal(body.user.role, 'fan');
    assert.equal('passwordHash' in body.user, false);
    assert.equal('password' in body.user, false);

    const stored = await User.findById(body.user.id).select('+passwordHash');
    assert.ok(stored);
    assert.notEqual(stored.passwordHash, 'StrongPassword123');
    assert.equal(stored.role, 'fan');

    fanUser = body.user;
    fanToken = body.token;
  });

  it('POST /api/auth/signup rejects duplicate email with 409', async () => {
    const res = await postJson('/api/auth/signup', {
      name: 'Duplicate Fan',
      email: 'rohit@krikbuzz.test',
      password: 'AnotherPassword123',
    });

    assert.equal(res.status, 409);
  });

  it('POST /api/auth/signup validates name, email, and password length', async () => {
    const badName = await postJson('/api/auth/signup', {
      name: 'A',
      email: 'a@krikbuzz.test',
      password: 'StrongPassword123',
    });
    assert.equal(badName.status, 400);

    const badEmail = await postJson('/api/auth/signup', {
      name: 'Valid Name',
      email: 'not-an-email',
      password: 'StrongPassword123',
    });
    assert.equal(badEmail.status, 400);

    const shortPassword = await postJson('/api/auth/signup', {
      name: 'Valid Name',
      email: 'short@krikbuzz.test',
      password: '123',
    });
    assert.equal(shortPassword.status, 400);
  });

  it('POST /api/auth/login succeeds with valid credentials and fails otherwise', async () => {
    const badPass = await postJson('/api/auth/login', {
      email: 'rohit@krikbuzz.test',
      password: 'WrongPassword',
    });
    assert.equal(badPass.status, 401);

    const unknownEmail = await postJson('/api/auth/login', {
      email: 'nobody@krikbuzz.test',
      password: 'StrongPassword123',
    });
    assert.equal(unknownEmail.status, 401);

    const validFan = await postJson('/api/auth/login', {
      email: 'rohit@krikbuzz.test',
      password: 'StrongPassword123',
    });
    assert.equal(validFan.status, 200);
    const fanBody = await validFan.json();
    assert.equal(typeof fanBody.token, 'string');
    assert.equal(fanBody.user.role, 'fan');

    const validAdmin = await postJson('/api/auth/login', {
      email: 'admin@krikbuzz.test',
      password: 'AdminPass123!',
    });
    assert.equal(validAdmin.status, 200);
    const adminBody = await validAdmin.json();
    assert.equal(adminBody.user.role, 'admin');
    adminToken = adminBody.token;
  });

  it('GET /api/auth/me requires a valid JWT', async () => {
    const noToken = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(noToken.status, 401);

    const badToken = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(badToken.status, 401);

    const valid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.user.id, fanUser.id);
    assert.equal(body.user.role, 'fan');
  });

  it('Admin endpoints enforce server-side role authorization', async () => {
    const fanAccess = await fetch(`${baseUrl}/api/auth/admin/status`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanAccess.status, 403);

    const adminAccess = await fetch(`${baseUrl}/api/auth/admin/status`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminAccess.status, 200);
    const body = await adminAccess.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.user.role, 'admin');
  });

  it('PATCH /api/auth/users/:id/role allows admin promotion and rejects fan callers', async () => {
    const fanAttempt = await fetch(`${baseUrl}/api/auth/users/${fanUser.id}/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(fanAttempt.status, 403);

    const promote = await fetch(`${baseUrl}/api/auth/users/${fanUser.id}/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(promote.status, 200);
    const promotedBody = await promote.json();
    assert.equal(promotedBody.user.role, 'admin');

    // Original fan JWT immediately reflects updated role because middleware reads DB.
    const nowAdmin = await fetch(`${baseUrl}/api/auth/admin/status`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(nowAdmin.status, 200);

    const invalidRole = await fetch(`${baseUrl}/api/auth/users/${fanUser.id}/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ role: 'superadmin' }),
    });
    assert.equal(invalidRole.status, 400);

    const invalidId = await fetch(`${baseUrl}/api/auth/users/not-an-id/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ role: 'fan' }),
    });
    assert.equal(invalidId.status, 400);
  });

  it('rejects JWT if the user has been deleted', async () => {
    const tempSignup = await postJson('/api/auth/signup', {
      name: 'Temp Fan',
      email: 'temp@krikbuzz.test',
      password: 'TempPassword123',
    });
    assert.equal(tempSignup.status, 201);
    const { token, user } = await tempSignup.json();

    await User.findByIdAndDelete(user.id);

    const afterDelete = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterDelete.status, 401);
  });
});
