import 'dotenv/config';
import express from 'express';
import path from 'path';
import {
  commitGoogleHealthSyncWrites,
  fetchAuthenticatedUserHealthStore,
  HttpAuthError,
  verifyBearerFirebaseToken,
} from './server/firebaseServer.ts';
import {
  GeminiCoachServiceError,
  GEMINI_COACH_MODEL,
  getGeminiCoachStatus,
  streamCoachAnswer,
  type ChatTurnInput,
} from './server/geminiCoach.ts';
import {
  buildCoachRagContext,
  createEmptySnapshotForDemo,
} from './server/ragEngine.ts';
import { computeHybridMlInsights } from './server/mlEngine.ts';
import {
  buildAnalyticsTimelineFromUserRecords,
  computePersonalBaselines,
  detectHealthAnomalies,
} from './src/utils/analyticsEngine.ts';
import { collectExcludedAuditRecords } from './src/services/firebase/validation.ts';
import { getDemoDashboardBundle } from './src/utils/biometrics.ts';
import { sanitizeDemoBundlePayload } from './src/utils/demoStore.ts';
import {
  buildGoogleHealthAuthorizeUrl,
  consumeGoogleHealthOAuthState,
  createGoogleHealthOAuthState,
  disconnectGoogleHealthUser,
  ensureValidGoogleHealthAccessToken,
  exchangeGoogleHealthCode,
  fetchGoogleHealthIdentity,
  forceRefreshGoogleHealthAccessToken,
  getGoogleHealthConfigStatus,
  getGoogleHealthUserStatus,
  getRedirectUri,
  GH_STATE_COOKIE_NAME,
  GOOGLE_HEALTH_CALLBACK_PATH,
  GoogleHealthOAuthError,
  parseCookieHeader,
  renderGoogleHealthCallbackHtml,
  saveGoogleHealthFailureState,
  saveGoogleHealthSyncOutcome,
  saveVerifiedGoogleHealthConnection,
  type GoogleHealthLastSyncSummary,
} from './server/googleHealthOAuth.ts';
import { runGoogleHealthApiSync } from './server/googleHealthSync.ts';

const PORT = 3000;

// AI Studio / Cloud Run Nginx reverse proxy intercepts 502/503/504 responses and replaces JSON bodies with HTML error pages.
function toSafeProxyHttpStatus(status: number): number {
  if (status === 502 || status === 503 || status === 504) {
    return 500;
  }
  return status >= 400 && status < 600 ? status : 500;
}

async function startServer() {
  const app = express();
  // Trust Nginx/Cloud Run TLS proxy so Secure + SameSite=None cookies emit properly
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Lightweight safe status route (never exposes API keys; tracks live verification)
  app.get('/api/coach/status', (_req, res) => {
    res.json(getGeminiCoachStatus());
  });

  // Public Google Health server readiness & callback URI info (never exposes client secret/tokens)
  app.get('/api/google-health/config', (_req, res) => {
    res.json(getGoogleHealthConfigStatus());
  });

  // Authenticated user's Google Health connection status (bound strictly to Firebase UID)
  app.get('/api/google-health/status', async (req, res) => {
    let caller;
    try {
      caller = await verifyBearerFirebaseToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpAuthError) {
        res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
        return;
      }
      res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
      return;
    }

    res.json(getGoogleHealthUserStatus(caller.uid));
  });

  // Start Google Health OAuth 2.0 flow (authenticated Firebase user only; sets browser-bound CSRF cookie)
  app.post('/api/google-health/oauth/url', async (req, res) => {
    let caller;
    try {
      caller = await verifyBearerFirebaseToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpAuthError) {
        res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
        return;
      }
      res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
      return;
    }

    try {
      const { state, nonce, codeChallenge } = createGoogleHealthOAuthState(caller.uid);
      const url = buildGoogleHealthAuthorizeUrl({ state, codeChallenge });

      res.cookie(GH_STATE_COOKIE_NAME, nonce, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: GOOGLE_HEALTH_CALLBACK_PATH,
        maxAge: 10 * 60 * 1000,
      });

      res.json({
        url,
        callbackUrl: getRedirectUri(),
      });
    } catch (err) {
      if (err instanceof GoogleHealthOAuthError) {
        res.status(toSafeProxyHttpStatus(err.statusCode)).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to start Google Health OAuth flow.',
        code: 'OAUTH_INIT_ERROR',
      });
    }
  });

  // Google Health OAuth callback (register both with and without trailing slash)
  app.get([GOOGLE_HEALTH_CALLBACK_PATH, `${GOOGLE_HEALTH_CALLBACK_PATH}/`], async (req, res) => {
    const errorParam = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;

    const cookies = parseCookieHeader(req.headers.cookie);
    const stateNonceCookie = cookies[GH_STATE_COOKIE_NAME];

    res.clearCookie(GH_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: GOOGLE_HEALTH_CALLBACK_PATH,
    });

    if (errorParam) {
      res
        .status(400)
        .type('html')
        .send(
          renderGoogleHealthCallbackHtml({
            success: false,
            code: errorParam,
            errorMessage: errorDesc || `Google authorization was cancelled or denied (${errorParam}).`,
          })
        );
      return;
    }

    const verifiedState = consumeGoogleHealthOAuthState(state, stateNonceCookie);
    if (!code || !verifiedState) {
      res
        .status(400)
        .type('html')
        .send(
          renderGoogleHealthCallbackHtml({
            success: false,
            code: 'INVALID_STATE',
            errorMessage:
              'Invalid or expired OAuth CSRF state (or browser blocked third-party OAuth cookies). Please retry from Connected Devices.',
          })
        );
      return;
    }

    try {
      const tokenResult = await exchangeGoogleHealthCode({
        code,
        codeVerifier: verifiedState.codeVerifier,
      });

      const identityResult = await fetchGoogleHealthIdentity(tokenResult.accessToken);
      if (!identityResult.ok) {
        saveGoogleHealthFailureState({
          uid: verifiedState.uid,
          status:
            identityResult.code === 'ACCOUNT_NOT_LINKED' ? 'account_not_linked' : 'disconnected',
          errorCode: identityResult.code,
          errorMessage: identityResult.message,
        });

        res
          .status(identityResult.statusCode >= 500 ? 500 : 400)
          .type('html')
          .send(
            renderGoogleHealthCallbackHtml({
              success: false,
              code: identityResult.code,
              errorMessage: identityResult.message,
            })
          );
        return;
      }

      saveVerifiedGoogleHealthConnection({
        uid: verifiedState.uid,
        accessToken: tokenResult.accessToken,
        refreshToken: tokenResult.refreshToken,
        expiresInSec: tokenResult.expiresInSec,
        grantedScopes: tokenResult.grantedScopes,
        healthUserId: identityResult.healthUserId,
        legacyFitbitUserId: identityResult.legacyFitbitUserId,
      });

      res.type('html').send(renderGoogleHealthCallbackHtml({ success: true }));
    } catch (err) {
      const message =
        err instanceof GoogleHealthOAuthError
          ? err.message
          : 'Google Health OAuth code exchange or verification failed.';
      const codeStr = err instanceof GoogleHealthOAuthError ? err.code : 'OAUTH_EXCHANGE_ERROR';
      saveGoogleHealthFailureState({
        uid: verifiedState.uid,
        status: 'disconnected',
        errorCode: codeStr,
        errorMessage: message,
      });

      // Avoid 502/503/504 in callback because AI Studio Nginx intercepts those status codes
      res
        .status(500)
        .type('html')
        .send(
          renderGoogleHealthCallbackHtml({
            success: false,
            code: codeStr,
            errorMessage: message,
          })
        );
    }
  });

  // Live Google Health identity verification & token refresh check (authenticated Firebase user)
  app.post('/api/google-health/verify', async (req, res) => {
    let caller;
    try {
      caller = await verifyBearerFirebaseToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpAuthError) {
        res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
        return;
      }
      res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
      return;
    }

    try {
      const tokenInfo = await ensureValidGoogleHealthAccessToken(caller.uid);
      const identityResult = await fetchGoogleHealthIdentity(tokenInfo.accessToken);
      if (!identityResult.ok) {
        saveGoogleHealthFailureState({
          uid: caller.uid,
          status:
            identityResult.code === 'ACCOUNT_NOT_LINKED' ? 'account_not_linked' : 'disconnected',
          errorCode: identityResult.code,
          errorMessage: identityResult.message,
        });
        res.status(identityResult.statusCode).json({
          error: identityResult.message,
          code: identityResult.code,
          status: getGoogleHealthUserStatus(caller.uid),
        });
        return;
      }

      res.json({
        verified: true,
        refreshedAccessToken: tokenInfo.refreshed,
        healthUserId: identityResult.healthUserId,
        legacyFitbitUserId: identityResult.legacyFitbitUserId,
        status: getGoogleHealthUserStatus(caller.uid),
      });
    } catch (err) {
      if (err instanceof GoogleHealthOAuthError) {
        res.status(toSafeProxyHttpStatus(err.statusCode)).json({
          error: err.message,
          code: err.code,
          status: getGoogleHealthUserStatus(caller.uid),
        });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to verify Google Health identity.',
        code: 'VERIFY_ERROR',
      });
    }
  });

  // Real Google Health API v4 data synchronization (authenticated Firebase user only)
  app.post('/api/google-health/sync', async (req, res) => {
    let caller;
    try {
      caller = await verifyBearerFirebaseToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpAuthError) {
        res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
        return;
      }
      res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
      return;
    }

    const rawDays = Number(req.body?.days);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.round(rawDays))) : 14;
    const startDate =
      typeof req.body?.startDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.startDate)
        ? req.body.startDate
        : undefined;
    const endDate =
      typeof req.body?.endDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.endDate)
        ? req.body.endDate
        : undefined;
    const timeZone =
      typeof req.body?.timeZone === 'string' && req.body.timeZone.trim()
        ? req.body.timeZone.trim().slice(0, 80)
        : 'UTC';

    try {
      const tokenInfo = await ensureValidGoogleHealthAccessToken(caller.uid);
      const identityResult = await fetchGoogleHealthIdentity(tokenInfo.accessToken);
      if (!identityResult.ok) {
        saveGoogleHealthFailureState({
          uid: caller.uid,
          status:
            identityResult.code === 'ACCOUNT_NOT_LINKED' ? 'account_not_linked' : 'disconnected',
          errorCode: identityResult.code,
          errorMessage: identityResult.message,
        });
        res.status(identityResult.statusCode).json({
          synced: false,
          error: identityResult.message,
          code: identityResult.code,
          status: getGoogleHealthUserStatus(caller.uid),
        });
        return;
      }

      const existingStore = await fetchAuthenticatedUserHealthStore(caller);

      const { report, writePlan } = await runGoogleHealthApiSync({
        uid: caller.uid,
        initialAccessToken: tokenInfo.accessToken,
        grantedScopes: tokenInfo.grantedScopes,
        existingStore,
        days,
        startDate,
        endDate,
        timeZone,
        refreshedAccessTokenInitially: tokenInfo.refreshed,
        onUnauthorizedRefresh: async () => {
          try {
            const refreshed = await forceRefreshGoogleHealthAccessToken(caller.uid);
            return {
              accessToken: refreshed.accessToken,
              grantedScopes: refreshed.grantedScopes,
            };
          } catch {
            return null;
          }
        },
      });

      const hasPendingWrites =
        writePlan.healthMetrics.length +
          writePlan.sleepRecords.length +
          writePlan.activityLogs.length +
          writePlan.workouts.length +
          writePlan.nutritionLogs.length +
          writePlan.bodyMeasurements.length >
        0;

      const userStatusBeforeSave = getGoogleHealthUserStatus(caller.uid);

      if (hasPendingWrites || report.success) {
        await commitGoogleHealthSyncWrites(
          caller,
          writePlan,
          report.success && report.syncedAt
            ? {
                status: 'connected',
                lastSyncedAt: report.syncedAt,
                grantedScopesCount: userStatusBeforeSave.grantedScopesCount,
              }
            : undefined
        );
      }

      const summaryToPersist: GoogleHealthLastSyncSummary = {
        success: report.success,
        syncedAt: report.syncedAt,
        startDate: report.startDate,
        endDate: report.endDate,
        windowDays: report.windowDays,
        timeZone: report.timeZone,
        retrievedTotal: report.writeCounts.retrievedTotal,
        created: report.writeCounts.created,
        updated: report.writeCounts.updated,
        unchanged: report.writeCounts.unchanged,
        skippedManual: report.writeCounts.skippedManual,
        availableMetrics: report.availableMetrics,
        unavailableMetrics: report.unavailableMetrics,
        missingPermissionMetrics: report.missingPermissionMetrics,
        provenanceSummary: report.provenanceSummary,
        devicesObserved: report.devicesObserved,
        pairedDevicesSupported: report.pairedDevicesSupported,
        pairedDevicesNote: report.pairedDevicesNote,
        warnings: report.warnings,
        errors: report.errors,
      };

      saveGoogleHealthSyncOutcome({
        uid: caller.uid,
        summary: summaryToPersist,
      });

      const updatedStatus = getGoogleHealthUserStatus(caller.uid);

      if (!report.success) {
        res.status(422).json({
          synced: false,
          error:
            report.errors[0] ||
            'One or more Google Health API requests failed. Synchronization was not marked complete.',
          code: 'GOOGLE_HEALTH_SYNC_FAILED',
          report,
          status: updatedStatus,
        });
        return;
      }

      const emptyNote =
        report.writeCounts.retrievedTotal === 0
          ? `Sync completed for ${report.startDate} to ${report.endDate}, but Google Health returned 0 records in this range.`
          : `Synced ${report.writeCounts.retrievedTotal} Google Health record(s) (${report.writeCounts.created} created, ${report.writeCounts.updated} updated, ${report.writeCounts.unchanged} unchanged, ${report.writeCounts.skippedManual} manual preserved).`;

      res.json({
        synced: true,
        message: emptyNote,
        report,
        status: updatedStatus,
      });
    } catch (err) {
      if (err instanceof GoogleHealthOAuthError) {
        res.status(toSafeProxyHttpStatus(err.statusCode)).json({
          synced: false,
          error: err.message,
          code: err.code,
          status: getGoogleHealthUserStatus(caller.uid),
        });
        return;
      }
      res.status(500).json({
        synced: false,
        error: err instanceof Error ? err.message : 'Google Health synchronization failed.',
        code: 'SYNC_ERROR',
      });
    }
  });

  // Disconnect Google Health for authenticated Firebase user
  app.post('/api/google-health/disconnect', async (req, res) => {
    let caller;
    try {
      caller = await verifyBearerFirebaseToken(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpAuthError) {
        res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
        return;
      }
      res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
      return;
    }

    await disconnectGoogleHealthUser(caller.uid);
    res.json({
      disconnected: true,
      status: getGoogleHealthUserStatus(caller.uid),
    });
  });

  // Streaming RAG + Gemini AI Coach endpoint (SSE)
  app.post('/api/coach/stream', async (req, res) => {
    const requestedMode: 'personal' | 'demo' = req.body?.mode === 'demo' ? 'demo' : 'personal';

    let caller: Awaited<ReturnType<typeof verifyBearerFirebaseToken>> | null = null;
    if (requestedMode === 'personal') {
      try {
        caller = await verifyBearerFirebaseToken(req.headers.authorization);
      } catch (err) {
        if (err instanceof HttpAuthError) {
          res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
          return;
        }
        res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
        return;
      }
    }

    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1500) : '';
    if (!question) {
      res.status(400).json({ error: 'Please enter a question for the AI Coach.', code: 'BAD_REQUEST' });
      return;
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history: ChatTurnInput[] = rawHistory
      .filter(
        (item: unknown): item is { role: 'user' | 'assistant'; content: string } =>
          typeof item === 'object' &&
          item !== null &&
          ('role' in item && (item.role === 'user' || item.role === 'assistant')) &&
          'content' in item &&
          typeof item.content === 'string'
      )
      .slice(-8);

    const referenceDate =
      typeof req.body?.referenceDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.referenceDate)
        ? req.body.referenceDate
        : new Date().toISOString().slice(0, 10);

    try {
      // Strict isolation:
      // - Demo mode makes ZERO Firestore calls and reads ONLY deterministic demonstration data.
      // - Personal mode retrieves ONLY records owned by verified caller.uid.
      const personalStore =
        requestedMode === 'personal'
          ? await fetchAuthenticatedUserHealthStore(caller!)
          : null;
      const demoBundleOverride =
        requestedMode === 'demo'
          ? sanitizeDemoBundlePayload(req.body?.demoSnapshot) ?? undefined
          : undefined;
      const userStore = personalStore ?? createEmptySnapshotForDemo();
      const rag = buildCoachRagContext(userStore, question, referenceDate, {
        mode: requestedMode,
        uid: caller?.uid,
        demoBundleOverride,
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\n`);
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      sendEvent('metadata', {
        model: GEMINI_COACH_MODEL,
        mode: requestedMode,
        retrieval: rag.metadata,
      });

      const effectiveHistory =
        requestedMode === 'demo'
          ? history
          : history.length > 0
          ? history
          : (personalStore?.coachMessages ?? []).slice(-6).map((m) => ({
              role: m.role,
              content: m.content,
            }));

      const { text: fullText, modelUsed } = await streamCoachAnswer({
        structuredContextText: rag.structuredContextText,
        history: effectiveHistory,
        userQuestion: question,
        mode: requestedMode,
        onChunk: (delta) => {
          sendEvent('chunk', { text: delta });
        },
      });

      sendEvent('done', {
        model: modelUsed,
        mode: requestedMode,
        text: fullText,
        retrieval: rag.metadata,
      });
      res.end();
    } catch (err) {
      const mapped =
        err instanceof GeminiCoachServiceError
          ? err
          : new GeminiCoachServiceError(
              500,
              'COACH_PIPELINE_ERROR',
              err instanceof Error ? err.message : 'Unable to generate AI Coach response.'
            );

      if (res.headersSent) {
        res.write(`event: error\n`);
        res.write(
          `data: ${JSON.stringify({
            statusCode: mapped.statusCode,
            code: mapped.code,
            error: mapped.message,
          })}\n\n`
        );
        res.end();
      } else {
        res.status(toSafeProxyHttpStatus(mapped.statusCode)).json({
          error: mapped.message,
          code: mapped.code,
        });
      }
    }
  });

  // Non-streaming JSON endpoint with identical ownership + RAG + Gemini pipeline
  app.post('/api/coach/chat', async (req, res) => {
    const requestedMode: 'personal' | 'demo' = req.body?.mode === 'demo' ? 'demo' : 'personal';

    let caller: Awaited<ReturnType<typeof verifyBearerFirebaseToken>> | null = null;
    if (requestedMode === 'personal') {
      try {
        caller = await verifyBearerFirebaseToken(req.headers.authorization);
      } catch (err) {
        if (err instanceof HttpAuthError) {
          res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
          return;
        }
        res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
        return;
      }
    }

    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1500) : '';
    if (!question) {
      res.status(400).json({ error: 'Please enter a question for the AI Coach.', code: 'BAD_REQUEST' });
      return;
    }

    const referenceDate =
      typeof req.body?.referenceDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.referenceDate)
        ? req.body.referenceDate
        : new Date().toISOString().slice(0, 10);

    try {
      const personalStore =
        requestedMode === 'personal'
          ? await fetchAuthenticatedUserHealthStore(caller!)
          : null;
      const demoBundleOverride =
        requestedMode === 'demo'
          ? sanitizeDemoBundlePayload(req.body?.demoSnapshot) ?? undefined
          : undefined;
      const userStore = personalStore ?? createEmptySnapshotForDemo();
      const rag = buildCoachRagContext(userStore, question, referenceDate, {
        mode: requestedMode,
        uid: caller?.uid,
        demoBundleOverride,
      });

      const { text, modelUsed } = await streamCoachAnswer({
        structuredContextText: rag.structuredContextText,
        history:
          requestedMode === 'demo'
            ? []
            : (personalStore?.coachMessages ?? []).slice(-6).map((m) => ({
                role: m.role,
                content: m.content,
              })),
        userQuestion: question,
        mode: requestedMode,
        onChunk: () => {},
      });

      res.json({
        model: modelUsed,
        mode: requestedMode,
        text,
        retrieval: rag.metadata,
      });
    } catch (err) {
      const mapped =
        err instanceof GeminiCoachServiceError
          ? err
          : new GeminiCoachServiceError(
              500,
              'COACH_PIPELINE_ERROR',
              err instanceof Error ? err.message : 'Unable to generate AI Coach response.'
            );
      res.status(toSafeProxyHttpStatus(mapped.statusCode)).json({
        error: mapped.message,
        code: mapped.code,
      });
    }
  });

  // Global + Personal Hybrid ML Insights endpoint (strict Personal/Demo isolation, zero Firestore writes)
  app.post('/api/ml/insights', async (req, res) => {
    const requestedMode: 'personal' | 'demo' = req.body?.mode === 'demo' ? 'demo' : 'personal';

    let caller: Awaited<ReturnType<typeof verifyBearerFirebaseToken>> | null = null;
    if (requestedMode === 'personal') {
      try {
        caller = await verifyBearerFirebaseToken(req.headers.authorization);
      } catch (err) {
        if (err instanceof HttpAuthError) {
          res.status(err.status).json({ error: err.message, code: 'UNAUTHORIZED' });
          return;
        }
        res.status(401).json({ error: 'Authentication failed.', code: 'UNAUTHORIZED' });
        return;
      }
    }

    try {
      if (requestedMode === 'demo') {
        // Strict isolation: Demo mode makes ZERO Firestore calls and reads ONLY deterministic or live session demo data.
        const demoBundle = sanitizeDemoBundlePayload(req.body?.demoSnapshot) ?? getDemoDashboardBundle();
        const timeline = buildAnalyticsTimelineFromUserRecords(demoBundle);
        const phase3Baselines = computePersonalBaselines(timeline, timeline);
        const phase3Anomalies = detectHealthAnomalies(
          timeline,
          timeline,
          phase3Baselines,
          demoBundle.profile.sleepTargetMinutes
        );
        const result = computeHybridMlInsights({
          timeline,
          mode: 'demo',
          ownerScope: 'demonstration_sandbox',
          excludedAuditCount: 0,
          phase3Baselines,
          phase3Anomalies,
        });
        res.json(result);
        return;
      }

      // Personal mode: strictly verified caller.uid Firestore records, never falls back to demo data.
      const personalStore = await fetchAuthenticatedUserHealthStore(caller!);
      const excludedAuditRecords = collectExcludedAuditRecords({
        healthMetrics: personalStore.healthMetrics,
        sleepRecords: personalStore.sleepRecords,
        activityLogs: personalStore.activityLogs,
        workouts: personalStore.workouts,
        nutritionLogs: personalStore.nutritionLogs,
        bodyMeasurements: personalStore.bodyMeasurements,
      });
      const timeline = buildAnalyticsTimelineFromUserRecords(personalStore);
      const phase3Baselines = computePersonalBaselines(timeline, timeline);
      const phase3Anomalies = detectHealthAnomalies(
        timeline,
        timeline,
        phase3Baselines,
        personalStore.profile.sleepTargetMinutes
      );
      const result = computeHybridMlInsights({
        timeline,
        mode: 'personal',
        ownerScope: caller!.uid,
        excludedAuditCount: excludedAuditRecords.length,
        phase3Baselines,
        phase3Anomalies,
      });
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to compute hybrid ML insights.';
      const statusRaw =
        err instanceof HttpAuthError
          ? err.status
          : typeof err === 'object' &&
            err !== null &&
            'statusCode' in err &&
            typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      res.status(toSafeProxyHttpStatus(statusRaw)).json({
        error: message,
        code: 'ML_INSIGHTS_ERROR',
      });
    }
  });

  // Ensure unknown /api/* paths or methods return structured JSON rather than SPA HTML fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API route not found.',
      code: 'API_NOT_FOUND',
    });
  });

  // Ensure Express middleware errors (e.g. malformed JSON body) under /api return JSON instead of HTML
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const statusRaw =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error ? err.message : 'Unexpected server error handling API request.';
      res.status(toSafeProxyHttpStatus(statusRaw)).json({
        error: message,
        code: 'API_ERROR',
      });
    }
  );

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FitWeb server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FitWeb server:', err);
  process.exit(1);
});
