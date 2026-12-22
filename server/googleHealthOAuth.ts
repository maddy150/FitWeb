import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const GOOGLE_OAUTH_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_HEALTH_IDENTITY_URL = 'https://health.googleapis.com/v4/users/me/identity';

export const GOOGLE_HEALTH_CALLBACK_PATH = '/auth/google-health/callback';
export const GH_STATE_COOKIE_NAME = 'gh_oauth_state_nonce';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface GoogleHealthScopeDescriptor {
  key: 'activity' | 'health_metrics' | 'sleep' | 'nutrition';
  label: string;
  scope: string;
}

export const GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS: GoogleHealthScopeDescriptor[] = [
  {
    key: 'activity',
    label: 'Activity & Fitness',
    scope: 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  },
  {
    key: 'health_metrics',
    label: 'Health Metrics & Measurements',
    scope: 'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  },
  {
    key: 'sleep',
    label: 'Sleep',
    scope: 'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  },
  {
    key: 'nutrition',
    label: 'Nutrition',
    scope: 'https://www.googleapis.com/auth/googlehealth.nutrition.readonly',
  },
];

export const GOOGLE_HEALTH_REQUESTED_SCOPES: string[] = [
  'openid',
  'email',
  ...GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS.map((d) => d.scope),
];

export interface EncryptedBlob {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

export type GoogleHealthConnectionState =
  | 'not_configured'
  | 'disconnected'
  | 'account_not_linked'
  | 'connected';

export interface GoogleHealthLastSyncSummary {
  success: boolean;
  syncedAt: string | null;
  startDate: string;
  endDate: string;
  windowDays: number;
  timeZone: string;
  retrievedTotal: number;
  created: number;
  updated: number;
  unchanged: number;
  skippedManual: number;
  availableMetrics: string[];
  unavailableMetrics: string[];
  missingPermissionMetrics: string[];
  provenanceSummary: {
    wearableRecords: number;
    otherGoogleHealthRecords: number;
    manualGoogleHealthRecords: number;
    distinctDevicesObserved: number;
  };
  devicesObserved: Array<{
    key: string;
    displayName: string;
    manufacturer: string | null;
    model: string | null;
    formFactor: string | null;
    platform: string | null;
    sourceCategory: string;
    lastTimestamp: string | null;
    metricsObserved: string[];
  }>;
  pairedDevicesSupported: boolean;
  pairedDevicesNote: string;
  warnings: string[];
  errors: string[];
}

export interface StoredGoogleHealthConnection {
  uid: string;
  status: GoogleHealthConnectionState;
  encryptedRefreshToken: EncryptedBlob | null;
  encryptedAccessToken: EncryptedBlob | null;
  accessTokenExpiresAtMs: number | null;
  grantedScopes: string[];
  healthUserId: string | null;
  legacyFitbitUserId: string | null;
  connectedAt: string | null;
  identityVerifiedAt: string | null;
  lastSyncedAt?: string | null;
  lastSyncSummary?: GoogleHealthLastSyncSummary | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  updatedAt: string;
}

export interface GoogleHealthPublicConfigStatus {
  clientIdConfigured: boolean;
  clientSecretConfigured: boolean;
  encryptionKeyConfigured: boolean;
  readyForOAuth: boolean;
  missingSecrets: string[];
  callbackUrl: string;
  expectedOrigin: string;
  requestedScopes: GoogleHealthScopeDescriptor[];
}

export interface GoogleHealthUserStatus {
  status: GoogleHealthConnectionState;
  identityVerified: boolean;
  healthUserId: string | null;
  legacyFitbitUserId: string | null;
  hasRefreshToken: boolean;
  grantedReadonlyScopes: Array<GoogleHealthScopeDescriptor & { granted: boolean }>;
  grantedScopesCount: number;
  partialPermissions: boolean;
  connectedAt: string | null;
  identityVerifiedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncSummary: GoogleHealthLastSyncSummary | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  config: GoogleHealthPublicConfigStatus;
}

interface PendingGoogleHealthState {
  uid: string;
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

const globalOAuthStore = globalThis as typeof globalThis & {
  __ghPendingStates?: Map<string, PendingGoogleHealthState>;
  __ghScryptKeyCache?: Map<string, Buffer>;
};

const pendingStates = (globalOAuthStore.__ghPendingStates ??= new Map());
const scryptKeyCache = (globalOAuthStore.__ghScryptKeyCache ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL']?.trim();
  if (!raw || raw.startsWith('MY_APP_URL')) {
    return 'http://localhost:3000';
  }
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function getRedirectUri(callbackPath = GOOGLE_HEALTH_CALLBACK_PATH): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function getGoogleHealthConfigStatus(): GoogleHealthPublicConfigStatus {
  const clientId = process.env['GOOGLE_HEALTH_CLIENT_ID']?.trim();
  const clientSecret = process.env['GOOGLE_HEALTH_CLIENT_SECRET']?.trim();
  const encKey = process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY']?.trim();

  const clientIdConfigured = Boolean(clientId);
  const clientSecretConfigured = Boolean(clientSecret);
  const encryptionKeyConfigured = Boolean(encKey && encKey.length >= 16);

  const missingSecrets: string[] = [];
  if (!clientIdConfigured) missingSecrets.push('GOOGLE_HEALTH_CLIENT_ID');
  if (!clientSecretConfigured) missingSecrets.push('GOOGLE_HEALTH_CLIENT_SECRET');
  if (!encryptionKeyConfigured) missingSecrets.push('GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY');

  return {
    clientIdConfigured,
    clientSecretConfigured,
    encryptionKeyConfigured,
    readyForOAuth: missingSecrets.length === 0,
    missingSecrets,
    callbackUrl: getRedirectUri(),
    expectedOrigin: getExpectedOrigin(),
    requestedScopes: GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS,
  };
}

function getRequiredOAuthEnv(): {
  clientId: string;
  clientSecret: string;
  encryptionKey: string;
} {
  const clientId = process.env['GOOGLE_HEALTH_CLIENT_ID']?.trim() || '';
  const clientSecret = process.env['GOOGLE_HEALTH_CLIENT_SECRET']?.trim() || '';
  const encryptionKey = process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY']?.trim() || '';

  if (!clientId || !clientSecret || !encryptionKey || encryptionKey.length < 16) {
    const missing: string[] = [];
    if (!clientId) missing.push('GOOGLE_HEALTH_CLIENT_ID');
    if (!clientSecret) missing.push('GOOGLE_HEALTH_CLIENT_SECRET');
    if (!encryptionKey || encryptionKey.length < 16) {
      missing.push('GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY');
    }
    throw new GoogleHealthOAuthError(
      503,
      'OAUTH_NOT_CONFIGURED',
      `Missing or invalid Google Health server secret(s): ${missing.join(', ')}. Configure them in Settings -> Secrets.`
    );
  }
  return { clientId, clientSecret, encryptionKey };
}

export class GoogleHealthOAuthError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function deriveAes256Key(secret: string): Buffer {
  const digest = sha256Hex(secret);
  const cached = scryptKeyCache.get(digest);
  if (cached) return cached;
  const derived = crypto.scryptSync(secret, 'fitweb-google-health-v4-token-salt', 32);
  if (scryptKeyCache.size > 16) {
    scryptKeyCache.clear();
  }
  scryptKeyCache.set(digest, derived);
  return derived;
}

export function encryptTokenValue(plaintext: string, encryptionKey: string): EncryptedBlob {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty token value.');
  }
  const key = deriveAes256Key(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: ciphertext.toString('hex'),
  };
}

export function decryptTokenValue(blob: EncryptedBlob, encryptionKey: string): string {
  const key = deriveAes256Key(encryptionKey);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(blob.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'hex'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'hex')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function toBase64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function createGoogleHealthOAuthState(uid: string): {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  if (!UID_PATTERN.test(uid)) {
    throw new GoogleHealthOAuthError(401, 'UNAUTHORIZED', 'Invalid user UID for OAuth state.');
  }

  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingStates.delete(key);
    }
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier).digest());

  pendingStates.set(state, {
    uid,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeVerifier, codeChallenge };
}

export function consumeGoogleHealthOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { uid: string; codeVerifier: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use CSRF defense
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }

  return {
    uid: entry.uid,
    codeVerifier: entry.codeVerifier,
  };
}

export function buildGoogleHealthAuthorizeUrl(params: {
  state: string;
  codeChallenge: string;
}): string {
  const { clientId } = getRequiredOAuthEnv();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    scope: GOOGLE_HEALTH_REQUESTED_SCOPES.join(' '),
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${GOOGLE_OAUTH_AUTHORIZE_URL}?${query.toString()}`;
}

export interface GoogleTokenExchangeResult {
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number;
  grantedScopes: string[];
}

export async function exchangeGoogleHealthCode(params: {
  code: string;
  codeVerifier: string;
}): Promise<GoogleTokenExchangeResult> {
  const { clientId, clientSecret } = getRequiredOAuthEnv();
  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: getRedirectUri(),
    }),
  });

  const rawText = await response.text();
  let parsed: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GoogleHealthOAuthError(
      500,
      'TOKEN_EXCHANGE_FAILED',
      `Unexpected non-JSON response from Google token endpoint (HTTP ${response.status}).`
    );
  }

  if (!response.ok || !parsed.access_token) {
    throw new GoogleHealthOAuthError(
      400,
      parsed.error || 'TOKEN_EXCHANGE_FAILED',
      parsed.error_description || parsed.error || 'Google OAuth authorization code exchange failed.'
    );
  }

  const grantedScopes = typeof parsed.scope === 'string'
    ? parsed.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)
    : [];

  return {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token ?? null,
    expiresInSec: typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600,
    grantedScopes,
  };
}

export type GoogleHealthIdentityCheckResult =
  | {
      ok: true;
      healthUserId: string;
      legacyFitbitUserId: string | null;
      rawIdentity: Record<string, unknown>;
    }
  | {
      ok: false;
      statusCode: number;
      code: 'ACCOUNT_NOT_LINKED' | 'UNAUTHORIZED' | 'INSUFFICIENT_PERMISSION' | 'RATE_LIMITED' | 'IDENTITY_ERROR';
      message: string;
    };

export async function fetchGoogleHealthIdentity(
  accessToken: string
): Promise<GoogleHealthIdentityCheckResult> {
  let response: Response;
  try {
    response = await fetch(GOOGLE_HEALTH_IDENTITY_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
  } catch (err) {
    return {
      ok: false,
      statusCode: 500,
      code: 'IDENTITY_ERROR',
      message: `Unable to reach Google Health Identity API: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    return {
      ok: false,
      statusCode: response.status >= 400 ? 400 : 500,
      code: 'IDENTITY_ERROR',
      message: `Unexpected non-JSON response from Google Health identity endpoint (HTTP ${response.status}).`,
    };
  }

  if (response.ok) {
    const healthUserId =
      typeof parsed['healthUserId'] === 'string'
        ? parsed['healthUserId']
        : typeof parsed['userId'] === 'string'
        ? parsed['userId']
        : typeof parsed['name'] === 'string'
        ? parsed['name']
        : '';

    const legacyFitbitUserId =
      typeof parsed['legacyFitbitUserId'] === 'string'
        ? parsed['legacyFitbitUserId']
        : typeof parsed['fitbitUserId'] === 'string'
        ? parsed['fitbitUserId']
        : null;

    if (!healthUserId) {
      return {
        ok: false,
        statusCode: 400,
        code: 'IDENTITY_ERROR',
        message: 'Google Health identity response succeeded but did not contain a healthUserId.',
      };
    }

    return {
      ok: true,
      healthUserId,
      legacyFitbitUserId,
      rawIdentity: parsed,
    };
  }

  // Detect ACCOUNT_NOT_LINKED in structured Google API error payloads
  const upperRaw = rawText.toUpperCase();
  const apiError = (parsed['error'] ?? {}) as {
    message?: string;
    status?: string;
    details?: Array<{ reason?: string }>;
  };
  const hasAccountNotLinkedDetail =
    Array.isArray(apiError.details) &&
    apiError.details.some((d) => String(d?.reason ?? '').toUpperCase().includes('ACCOUNT_NOT_LINKED'));

  if (upperRaw.includes('ACCOUNT_NOT_LINKED') || hasAccountNotLinkedDetail) {
    return {
      ok: false,
      statusCode: 400,
      code: 'ACCOUNT_NOT_LINKED',
      message:
        'This Google Account is not linked to Google Health (ACCOUNT_NOT_LINKED). Link your Google Account in the Google Health / Fitbit mobile app first, then reconnect.',
    };
  }

  if (response.status === 401) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Google Health OAuth access token was rejected or expired (HTTP 401). Please reconnect.',
    };
  }

  if (response.status === 403) {
    return {
      ok: false,
      statusCode: 403,
      code: 'INSUFFICIENT_PERMISSION',
      message:
        apiError.message ||
        'Google Health API access was denied (HTTP 403). Confirm the Google Health API is enabled and read-only scopes were granted.',
    };
  }

  if (response.status === 429) {
    return {
      ok: false,
      statusCode: 429,
      code: 'RATE_LIMITED',
      message: 'Google Health API rate limit reached (HTTP 429). Please retry in a moment.',
    };
  }

  return {
    ok: false,
    statusCode: 400,
    code: 'IDENTITY_ERROR',
    message: apiError.message || `Google Health identity verification failed (HTTP ${response.status}).`,
  };
}

// Persistent encrypted server-side connection store (strictly bound to Firebase UID; never exposed to frontend)
function getTokenStorePath(overridePath?: string): string {
  if (overridePath) return overridePath;
  return path.resolve(process.cwd(), '.data', 'google_health_connections.json');
}

function readAllStoredConnections(storePath?: string): Record<string, StoredGoogleHealthConnection> {
  const target = getTokenStorePath(storePath);
  if (!fs.existsSync(target)) return {};
  try {
    const raw = fs.readFileSync(target, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, StoredGoogleHealthConnection>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAllStoredConnections(
  data: Record<string, StoredGoogleHealthConnection>,
  storePath?: string
): void {
  const target = getTokenStorePath(storePath);
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(target, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export function getStoredConnectionForUid(
  uid: string,
  storePath?: string
): StoredGoogleHealthConnection | null {
  if (!UID_PATTERN.test(uid)) return null;
  const all = readAllStoredConnections(storePath);
  return all[uid] ?? null;
}

export function saveVerifiedGoogleHealthConnection(
  params: {
    uid: string;
    accessToken: string;
    refreshToken: string | null;
    expiresInSec: number;
    grantedScopes: string[];
    healthUserId: string;
    legacyFitbitUserId: string | null;
  },
  storePath?: string
): StoredGoogleHealthConnection {
  if (!UID_PATTERN.test(params.uid)) {
    throw new GoogleHealthOAuthError(400, 'INVALID_UID', 'Invalid Firebase UID.');
  }
  const { encryptionKey } = getRequiredOAuthEnv();
  const all = readAllStoredConnections(storePath);
  const existing = all[params.uid];
  const nowIso = new Date().toISOString();

  const encryptedRefreshToken = params.refreshToken
    ? encryptTokenValue(params.refreshToken, encryptionKey)
    : existing?.encryptedRefreshToken ?? null;

  const encryptedAccessToken = encryptTokenValue(params.accessToken, encryptionKey);

  const record: StoredGoogleHealthConnection = {
    uid: params.uid,
    status: 'connected',
    encryptedRefreshToken,
    encryptedAccessToken,
    accessTokenExpiresAtMs: Date.now() + params.expiresInSec * 1000,
    grantedScopes: params.grantedScopes,
    healthUserId: params.healthUserId,
    legacyFitbitUserId: params.legacyFitbitUserId,
    connectedAt: existing?.connectedAt ?? nowIso,
    identityVerifiedAt: nowIso,
    lastSyncedAt: existing?.lastSyncedAt ?? null,
    lastSyncSummary: existing?.lastSyncSummary ?? null,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  };

  all[params.uid] = record;
  writeAllStoredConnections(all, storePath);
  return record;
}

export function saveGoogleHealthFailureState(
  params: {
    uid: string;
    status: 'account_not_linked' | 'disconnected';
    errorCode: string;
    errorMessage: string;
  },
  storePath?: string
): StoredGoogleHealthConnection {
  if (!UID_PATTERN.test(params.uid)) {
    throw new GoogleHealthOAuthError(400, 'INVALID_UID', 'Invalid Firebase UID.');
  }
  const all = readAllStoredConnections(storePath);
  const nowIso = new Date().toISOString();
  const record: StoredGoogleHealthConnection = {
    uid: params.uid,
    status: params.status,
    encryptedRefreshToken: null,
    encryptedAccessToken: null,
    accessTokenExpiresAtMs: null,
    grantedScopes: [],
    healthUserId: null,
    legacyFitbitUserId: null,
    connectedAt: null,
    identityVerifiedAt: null,
    lastErrorCode: params.errorCode,
    lastErrorMessage: params.errorMessage,
    updatedAt: nowIso,
  };
  all[params.uid] = record;
  writeAllStoredConnections(all, storePath);
  return record;
}

export async function ensureValidGoogleHealthAccessToken(
  uid: string,
  storePath?: string,
  options?: { forceRefresh?: boolean }
): Promise<{ accessToken: string; grantedScopes: string[]; refreshed: boolean }> {
  const { clientId, clientSecret, encryptionKey } = getRequiredOAuthEnv();
  const record = getStoredConnectionForUid(uid, storePath);
  if (!record || record.status !== 'connected') {
    throw new GoogleHealthOAuthError(
      400,
      'NOT_CONNECTED',
      'Google Health is not connected for your account.'
    );
  }

  // Use cached access token if still valid with >60s buffer and forceRefresh not requested
  if (
    !options?.forceRefresh &&
    record.encryptedAccessToken &&
    record.accessTokenExpiresAtMs &&
    record.accessTokenExpiresAtMs - Date.now() > 60_000
  ) {
    return {
      accessToken: decryptTokenValue(record.encryptedAccessToken, encryptionKey),
      grantedScopes: record.grantedScopes,
      refreshed: false,
    };
  }

  if (!record.encryptedRefreshToken) {
    saveGoogleHealthFailureState(
      {
        uid,
        status: 'disconnected',
        errorCode: 'MISSING_REFRESH_TOKEN',
        errorMessage: 'No encrypted refresh token available. Please reconnect Google Health.',
      },
      storePath
    );
    throw new GoogleHealthOAuthError(
      401,
      'MISSING_REFRESH_TOKEN',
      'Access token expired and no refresh token is stored. Please reconnect Google Health.'
    );
  }

  const refreshToken = decryptTokenValue(record.encryptedRefreshToken, encryptionKey);
  const tokenResp = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });

  const rawText = await tokenResp.text();
  let parsed: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GoogleHealthOAuthError(
      502,
      'REFRESH_FAILED',
      `Unexpected non-JSON response while refreshing Google Health token (HTTP ${tokenResp.status}).`
    );
  }

  if (!tokenResp.ok || !parsed.access_token) {
    if (parsed.error === 'invalid_grant') {
      saveGoogleHealthFailureState(
        {
          uid,
          status: 'disconnected',
          errorCode: 'INVALID_GRANT',
          errorMessage: 'Google Health authorization expired or was revoked. Please reconnect.',
        },
        storePath
      );
      throw new GoogleHealthOAuthError(
        401,
        'INVALID_GRANT',
        'Google Health authorization expired or was revoked. Please reconnect.'
      );
    }
    throw new GoogleHealthOAuthError(
      502,
      parsed.error || 'REFRESH_FAILED',
      parsed.error_description || parsed.error || 'Failed to refresh Google Health access token.'
    );
  }

  const all = readAllStoredConnections(storePath);
  const updatedScopes =
    typeof parsed.scope === 'string'
      ? parsed.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)
      : record.grantedScopes;
  const expiresInSec =
    typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;

  all[uid] = {
    ...record,
    encryptedAccessToken: encryptTokenValue(parsed.access_token, encryptionKey),
    encryptedRefreshToken: parsed.refresh_token
      ? encryptTokenValue(parsed.refresh_token, encryptionKey)
      : record.encryptedRefreshToken,
    accessTokenExpiresAtMs: Date.now() + expiresInSec * 1000,
    grantedScopes: updatedScopes,
    updatedAt: new Date().toISOString(),
  };
  writeAllStoredConnections(all, storePath);

  return {
    accessToken: parsed.access_token,
    grantedScopes: updatedScopes,
    refreshed: true,
  };
}

export async function forceRefreshGoogleHealthAccessToken(
  uid: string,
  storePath?: string
): Promise<{ accessToken: string; grantedScopes: string[]; refreshed: boolean }> {
  return ensureValidGoogleHealthAccessToken(uid, storePath, { forceRefresh: true });
}

export function saveGoogleHealthSyncOutcome(
  params: {
    uid: string;
    summary: GoogleHealthLastSyncSummary;
  },
  storePath?: string
): void {
  if (!UID_PATTERN.test(params.uid)) return;
  const all = readAllStoredConnections(storePath);
  const existing = all[params.uid];
  if (!existing) return;
  const nowIso = new Date().toISOString();

  all[params.uid] = {
    ...existing,
    lastSyncedAt:
      params.summary.success && params.summary.syncedAt
        ? params.summary.syncedAt
        : existing.lastSyncedAt ?? null,
    lastSyncSummary: params.summary,
    lastErrorCode: params.summary.success ? null : 'SYNC_PARTIAL_OR_FAILED',
    lastErrorMessage: params.summary.success
      ? null
      : params.summary.errors[0] || 'Google Health synchronization failed.',
    updatedAt: nowIso,
  };
  writeAllStoredConnections(all, storePath);
}

export async function disconnectGoogleHealthUser(uid: string, storePath?: string): Promise<void> {
  if (!UID_PATTERN.test(uid)) return;
  const all = readAllStoredConnections(storePath);
  const existing = all[uid];
  if (existing) {
    const encKey = process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY']?.trim();
    if (encKey && encKey.length >= 16) {
      let tokenToRevoke: string | null = null;
      try {
        if (existing.encryptedRefreshToken) {
          tokenToRevoke = decryptTokenValue(existing.encryptedRefreshToken, encKey);
        } else if (existing.encryptedAccessToken) {
          tokenToRevoke = decryptTokenValue(existing.encryptedAccessToken, encKey);
        }
      } catch {
        tokenToRevoke = null;
      }

      if (tokenToRevoke) {
        try {
          await fetch(GOOGLE_OAUTH_REVOKE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: tokenToRevoke }),
          });
        } catch {
          // Best-effort remote revocation; always clear local server storage
        }
      }
    }
    delete all[uid];
    writeAllStoredConnections(all, storePath);
  }
}

export function getGoogleHealthUserStatus(
  uid: string,
  storePath?: string
): GoogleHealthUserStatus {
  const config = getGoogleHealthConfigStatus();
  const stored = getStoredConnectionForUid(uid, storePath);

  const grantedSet = new Set(stored?.grantedScopes ?? []);
  const grantedReadonlyScopes = GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS.map((desc) => ({
    ...desc,
    granted: grantedSet.has(desc.scope),
  }));
  const grantedScopesCount = grantedReadonlyScopes.filter((s) => s.granted).length;
  const partialPermissions =
    stored?.status === 'connected' &&
    grantedScopesCount > 0 &&
    grantedScopesCount < GOOGLE_HEALTH_READONLY_SCOPE_DESCRIPTORS.length;

  const fallbackStatus: GoogleHealthConnectionState = config.readyForOAuth
    ? 'disconnected'
    : 'not_configured';

  return {
    status: stored?.status ?? fallbackStatus,
    identityVerified: Boolean(stored?.status === 'connected' && stored.healthUserId),
    healthUserId: stored?.healthUserId ?? null,
    legacyFitbitUserId: stored?.legacyFitbitUserId ?? null,
    hasRefreshToken: Boolean(stored?.encryptedRefreshToken),
    grantedReadonlyScopes,
    grantedScopesCount,
    partialPermissions,
    connectedAt: stored?.connectedAt ?? null,
    identityVerifiedAt: stored?.identityVerifiedAt ?? null,
    lastSyncedAt: stored?.lastSyncedAt ?? null,
    lastSyncSummary: stored?.lastSyncSummary ?? null,
    lastErrorCode: stored?.lastErrorCode ?? null,
    lastErrorMessage: stored?.lastErrorMessage ?? null,
    config,
  };
}

export function renderGoogleHealthCallbackHtml(params: {
  success: boolean;
  code?: string;
  errorMessage?: string;
}): string {
  const payload = params.success
    ? { type: 'GOOGLE_HEALTH_OAUTH_SUCCESS' }
    : {
        type: 'GOOGLE_HEALTH_OAUTH_ERROR',
        code: params.code || 'OAUTH_ERROR',
        error: params.errorMessage || 'Google Health authorization failed.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const heading = params.success
    ? 'Google Health Connected & Identity Verified'
    : 'Google Health Connection Not Completed';
  const bodyCopy = params.success
    ? 'Your Google Account is linked to Google Health. This window will close automatically.'
    : params.errorMessage || 'Authorization could not be completed. You can close this window.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>FitWeb · Google Health OAuth</title>
    <style>
      body { background:#090A0C; color:#F2F4F7; font-family:system-ui,-apple-system,sans-serif; padding:32px; line-height:1.5; }
      .card { max-width:460px; margin:24px auto; background:#101216; border:1px solid #1E222A; border-radius:12px; padding:24px; }
      h1 { font-size:18px; margin:0 0 8px; color:${params.success ? '#B8F135' : '#FCA5A5'}; }
      p { font-size:13px; color:#CBD5E1; margin:0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${heading}</h1>
      <p id="msg"></p>
    </div>
    <script>
      (function () {
        var payload = ${safeJson};
        document.getElementById('msg').textContent = ${JSON.stringify(bodyCopy).replace(/</g, '\\u003c')};
        if (window.opener) {
          window.opener.postMessage(payload, window.location.origin);
          if (payload.type === 'GOOGLE_HEALTH_OAUTH_SUCCESS') {
            window.close();
          }
        } else if (payload.type === 'GOOGLE_HEALTH_OAUTH_SUCCESS') {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}
