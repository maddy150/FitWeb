import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildGoogleHealthAuthorizeUrl,
  consumeGoogleHealthOAuthState,
  createGoogleHealthOAuthState,
  decryptTokenValue,
  encryptTokenValue,
  fetchGoogleHealthIdentity,
  getGoogleHealthUserStatus,
  GOOGLE_HEALTH_CALLBACK_PATH,
  GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS,
  parseCookieHeader,
  saveGoogleHealthFailureState,
  saveVerifiedGoogleHealthConnection,
} from './googleHealthOAuth.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    prev[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }
  const restore = () => {
    for (const key of Object.keys(vars)) {
      if (prev[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev[key];
      }
    }
  };
  try {
    const out = fn();
    if (out && typeof (out as Promise<void>).then === 'function') {
      return (out as Promise<void>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test('encryptTokenValue and decryptTokenValue enforce AES-256-GCM integrity and key matching', () => {
  const secret = 'test-encryption-key-with-sufficient-entropy-32bytes';
  const encrypted = encryptTokenValue('1//0gRefreshTokenExample', secret);
  assert.equal(encrypted.v, 1);
  assert.notEqual(encrypted.ciphertext, '1//0gRefreshTokenExample');
  assert.equal(decryptTokenValue(encrypted, secret), '1//0gRefreshTokenExample');

  assert.throws(() => decryptTokenValue(encrypted, 'wrong-encryption-key-123456'), /Unsupported state|unable to authenticate/i);

  const tampered = {
    ...encrypted,
    tag: encrypted.tag.replace(/^./, encrypted.tag[0] === 'a' ? 'b' : 'a'),
  };
  assert.throws(() => decryptTokenValue(tampered, secret));
});

test('OAuth CSRF state + nonce cookie verification is single-use and rejects mismatched/missing cookies', () => {
  const { state, nonce, codeVerifier, codeChallenge } = createGoogleHealthOAuthState('uid_user_1');
  assert.ok(state.length >= 32);
  assert.ok(nonce.length >= 32);
  assert.ok(codeVerifier.length >= 32);
  assert.ok(codeChallenge.length >= 32);

  // Wrong cookie nonce fails and consumes state
  assert.equal(consumeGoogleHealthOAuthState(state, 'wrong-nonce'), null);
  // Replay with right nonce after failed attempt also fails because state was consumed
  assert.equal(consumeGoogleHealthOAuthState(state, nonce), null);

  const fresh = createGoogleHealthOAuthState('uid_user_2');
  const parsedCookies = parseCookieHeader(`other=1; gh_oauth_state_nonce=${encodeURIComponent(fresh.nonce)}`);
  const verified = consumeGoogleHealthOAuthState(fresh.state, parsedCookies['gh_oauth_state_nonce']);
  assert.deepEqual(verified, { uid: 'uid_user_2', codeVerifier: fresh.codeVerifier });

  // Second replay fails
  assert.equal(consumeGoogleHealthOAuthState(fresh.state, fresh.nonce), null);
});

test('buildGoogleHealthAuthorizeUrl builds offline consent URL with exact APP_URL callback and 4 read-only scopes', async () => {
  await withEnv(
    {
      APP_URL: 'https://ais-dev-example.run.app/',
      GOOGLE_HEALTH_CLIENT_ID: 'client-id-123.apps.googleusercontent.com',
      GOOGLE_HEALTH_CLIENT_SECRET: 'secret-456',
      GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY: 'encryption-key-1234567890',
    },
    () => {
      const { state, codeChallenge } = createGoogleHealthOAuthState('uid_athlete');
      const url = new URL(buildGoogleHealthAuthorizeUrl({ state, codeChallenge }));
      assert.equal(url.origin, 'https://accounts.google.com');
      assert.equal(
        url.searchParams.get('redirect_uri'),
        `https://ais-dev-example.run.app${GOOGLE_HEALTH_CALLBACK_PATH}`
      );
      assert.equal(url.searchParams.get('access_type'), 'offline');
      assert.equal(url.searchParams.get('prompt'), 'consent');
      assert.equal(url.searchParams.get('response_type'), 'code');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');

      const scopes = (url.searchParams.get('scope') ?? '').split(' ');
      for (const desc of GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS) {
        assert.ok(scopes.includes(desc.scope), `Missing scope ${desc.scope}`);
      }
      assert.ok(!scopes.some((s) => s.includes('.write')), 'Must not request write scopes');
    }
  );
});

test('UID-bound storage tracks partial permissions, ACCOUNT_NOT_LINKED, and never leaks tokens in public status', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitweb-gh-'));
  const storePath = path.join(tmpDir, 'tokens.json');

  await withEnv(
    {
      APP_URL: 'https://ais-dev-example.run.app',
      GOOGLE_HEALTH_CLIENT_ID: 'cid',
      GOOGLE_HEALTH_CLIENT_SECRET: 'csec',
      GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY: 'encryption-key-1234567890',
    },
    () => {
      saveVerifiedGoogleHealthConnection(
        {
          uid: 'user_a',
          accessToken: 'ya29.secret_access_token',
          refreshToken: '1//0gSecretRefreshToken',
          expiresInSec: 3600,
          grantedScopes: [
            GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS[0].scope,
            GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS[2].scope,
          ],
          healthUserId: 'gh-user-a',
          legacyFitbitUserId: null,
        },
        storePath
      );

      saveGoogleHealthFailureState(
        {
          uid: 'user_b',
          status: 'account_not_linked',
          errorCode: 'ACCOUNT_NOT_LINKED',
          errorMessage: 'Account is not linked to Google Health.',
        },
        storePath
      );

      const statusA = getGoogleHealthUserStatus('user_a', storePath);
      assert.equal(statusA.status, 'connected');
      assert.equal(statusA.identityVerified, true);
      assert.equal(statusA.healthUserId, 'gh-user-a');
      assert.equal(statusA.hasRefreshToken, true);
      assert.equal(statusA.grantedScopesCount, 2);
      assert.equal(statusA.partialPermissions, true);
      assert.equal(JSON.stringify(statusA).includes('ya29.secret_access_token'), false);
      assert.equal(JSON.stringify(statusA).includes('1//0gSecretRefreshToken'), false);

      const statusB = getGoogleHealthUserStatus('user_b', storePath);
      assert.equal(statusB.status, 'account_not_linked');
      assert.equal(statusB.identityVerified, false);
      assert.equal(statusB.lastErrorCode, 'ACCOUNT_NOT_LINKED');

      // On-disk file must contain encrypted ciphertext, never plaintext tokens
      const diskRaw = fs.readFileSync(storePath, 'utf-8');
      assert.equal(diskRaw.includes('ya29.secret_access_token'), false);
      assert.equal(diskRaw.includes('1//0gSecretRefreshToken'), false);
    }
  );
});

test('fetchGoogleHealthIdentity handles ACCOUNT_NOT_LINKED and HTTP 200 responses accurately', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: 'User account is not linked.',
            details: [{ reason: 'ACCOUNT_NOT_LINKED' }],
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const notLinked = await fetchGoogleHealthIdentity('token-1');
    assert.equal(notLinked.ok, false);
    if (!notLinked.ok) {
      assert.equal(notLinked.code, 'ACCOUNT_NOT_LINKED');
    }

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          healthUserId: 'health-usr-999',
          legacyFitbitUserId: 'fitbit-888',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const okRes = await fetchGoogleHealthIdentity('token-2');
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.healthUserId, 'health-usr-999');
      assert.equal(okRes.legacyFitbitUserId, 'fitbit-888');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
