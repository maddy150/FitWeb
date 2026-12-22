import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';

export const GEMINI_COACH_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export interface GeminiKeyStatus {
  configured: boolean;
  envVarPresent: 'GEMINI_API_KEY1' | 'GEMINI_API_KEY' | 'none';
  model: string;
  verifiedByLiveRequest: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

const runtimeVerificationState: {
  verifiedByLiveRequest: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
  lastModelUsed: string;
} = {
  verifiedByLiveRequest: false,
  lastVerifiedAt: null,
  lastError: null,
  lastModelUsed: GEMINI_COACH_MODEL,
};

function resolveGeminiApiKey(): {
  apiKey: string | null;
  envVarPresent: 'GEMINI_API_KEY1' | 'GEMINI_API_KEY' | 'none';
} {
  const primary = process.env.GEMINI_API_KEY1?.trim();
  if (primary && !primary.startsWith('MY_GEMINI_API_KEY')) {
    return { apiKey: primary, envVarPresent: 'GEMINI_API_KEY1' };
  }
  const fallback = process.env.GEMINI_API_KEY?.trim();
  if (fallback && !fallback.startsWith('MY_GEMINI_API_KEY')) {
    return { apiKey: fallback, envVarPresent: 'GEMINI_API_KEY' };
  }
  return { apiKey: null, envVarPresent: 'none' };
}

export function getGeminiCoachStatus(): GeminiKeyStatus {
  const { apiKey, envVarPresent } = resolveGeminiApiKey();
  return {
    configured: Boolean(apiKey),
    envVarPresent,
    model: runtimeVerificationState.lastModelUsed || GEMINI_COACH_MODEL,
    verifiedByLiveRequest: runtimeVerificationState.verifiedByLiveRequest,
    lastVerifiedAt: runtimeVerificationState.lastVerifiedAt,
    lastError: runtimeVerificationState.lastError,
  };
}

export class GeminiCoachServiceError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function mapGeminiUpstreamError(error: unknown): GeminiCoachServiceError {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return new GeminiCoachServiceError(
      429,
      'RATE_LIMITED',
      'Gemini API rate limit or quota reached. Please wait a moment before sending another question.'
    );
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid')
  ) {
    return new GeminiCoachServiceError(
      403,
      'API_KEY_INVALID',
      'The configured Gemini API key (GEMINI_API_KEY1 / GEMINI_API_KEY) was rejected by the Gemini API. Please check your secret in Settings -> Secrets.'
    );
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return new GeminiCoachServiceError(
      404,
      'MODEL_NOT_FOUND',
      `Requested Gemini model (${GEMINI_COACH_MODEL}) was not found or is unavailable.`
    );
  }
  if (lower.includes('503') || lower.includes('502') || lower.includes('unavailable') || lower.includes('timeout')) {
    return new GeminiCoachServiceError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'Gemini service is temporarily unavailable. Please retry in a few seconds.'
    );
  }
  return new GeminiCoachServiceError(
    502,
    'GEMINI_UPSTREAM_ERROR',
    `Gemini request failed: ${rawMessage.slice(0, 260)}`
  );
}

const SYSTEM_INSTRUCTION = `You are FitWeb AI Coach, a personal wellness and fitness information assistant grounded strictly in the authenticated user's FitWeb records and Phase 3 statistical analytics.

MANDATORY SAFETY, HONESTY & GROUNDING RULES:
1. WELLNESS ONLY — NOT MEDICAL ADVICE: Never diagnose medical conditions, prescribe treatments, or claim clinical authority. Include a brief reminder when appropriate that FitWeb insights are wellness/fitness estimates, not medical advice.
2. NEVER FABRICATE DATA: Rely ONLY on the retrieved context provided under [1. USER PROFILE & TARGETS], [2. ACTUAL RECORDED LOGS IN RETRIEVED WINDOW], [3. CALCULATED PHASE 3 ANALYTICS & PERSONAL BASELINES], [4. MISSING OR INSUFFICIENT DATA], [5. FLAGGED OR EXCLUDED AUDIT RECORDS], and [6. HYBRID GLOBAL + PERSONAL ML INTELLIGENCE]. Never invent biometric numbers, dates, sleep stages, workouts, baselines, ML scores, cluster assignments, or medical predictions.
3. DISTINGUISH RECORDED vs. CALCULATED vs. MISSING:
   - Explicitly cite actual logged values and dates/comparison windows when available (e.g. "HRV 72 ms vs. your 66 ms personal baseline across Dec 1–11").
   - Label Recovery Readiness (45% HRV / 30% RHR / 25% Sleep), Sleep Debt, and Anomalies as calculated wellness estimates.
   - If data required to answer the question is missing or <5 baseline days exist, explicitly state what is missing and suggest logging those metrics in FitWeb.
4. PROVENANCE & EXCLUDED RECORDS:
   - Distinguish Verified Wearable data from User Logged (FitWeb Manual or Google Health Manual Entry) and Imported Non-Wearable data; never describe manual or non-wearable entries as wearable sensor readings.
   - Any record listed under [5. FLAGGED OR EXCLUDED AUDIT RECORDS] is excluded from baselines, recovery, and trends; never use flagged records as verified metrics, and mention they are excluded pending verification if the user asks about that date.
5. CORRELATION IS NOT CAUSATION: When discussing patterns (e.g. sleep vs. workouts, Spearman relationships), frame them strictly as observed statistical associations in logged records—never claim causation.
6. HYBRID ML EXPLANATION RULES: When referencing [6. HYBRID GLOBAL + PERSONAL ML INTELLIGENCE], clearly state (a) whether the pattern comes from the global research cohort (LifeSnaps/PMData, never a medical norm) or the user's personal baseline/history, (b) the contributing measurements and supporting sample count (days), (c) confidence and hybrid personal/global weighting, and (d) any skipped variants or missing features and limitations. Never run or invent ML predictions yourself—only explain the validated outputs provided.
7. STYLE: Be concise, structured, encouraging, and directly answer the user's question using crisp headings or bullet points with concrete numbers.`;

function buildContents(
  structuredContextText: string,
  history: ChatTurnInput[],
  userQuestion: string
): Content[] {
  const recentHistory = history
    .filter((t) => t.content.trim().length > 0)
    .slice(-6)
    .map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: t.content.trim().slice(0, 2000) }],
    }));

  const groundedPrompt = `${structuredContextText}\n\n[USER QUESTION]\n${userQuestion.trim()}`;

  return [
    ...recentHistory,
    {
      role: 'user',
      parts: [{ text: groundedPrompt }],
    },
  ];
}

function isRetryableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('503') || msg.includes('502') || msg.includes('timeout') || msg.includes('econnreset');
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function streamCoachAnswer(params: {
  structuredContextText: string;
  history: ChatTurnInput[];
  userQuestion: string;
  mode?: 'personal' | 'demo';
  onChunk: (textDelta: string) => void;
}): Promise<{ text: string; modelUsed: string }> {
  const { apiKey } = resolveGeminiApiKey();
  if (!apiKey) {
    const err = new GeminiCoachServiceError(
      503,
      'API_NOT_CONFIGURED',
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY1 (or GEMINI_API_KEY) in Settings -> Secrets.'
    );
    runtimeVerificationState.lastError = err.message;
    throw err;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const activeInstruction =
    params.mode === 'demo'
      ? `${SYSTEM_INSTRUCTION}\n7. DEMONSTRATION SAMPLE DATA LABEL: The user is exploring FitWeb in Demonstration Mode (Read-Only Sample Dataset). Begin or clearly label your response as referencing Demonstration Sample Data rather than personal user records.`
      : SYSTEM_INSTRUCTION;

  const contents = buildContents(
    params.structuredContextText,
    params.history,
    params.userQuestion
  );

  // Primary model with 1 transient retry, then fallback to GEMINI_FALLBACK_MODEL only on transient 502/503/timeout before any output
  const candidatePlans: Array<{ model: string; waitBeforeMs: number }> = [
    { model: GEMINI_COACH_MODEL, waitBeforeMs: 0 },
    { model: GEMINI_COACH_MODEL, waitBeforeMs: 500 },
    { model: GEMINI_FALLBACK_MODEL, waitBeforeMs: 250 },
  ];

  let lastErr: unknown = null;

  for (let idx = 0; idx < candidatePlans.length; idx++) {
    const plan = candidatePlans[idx];
    if (plan.waitBeforeMs > 0) {
      await sleep(plan.waitBeforeMs);
    }

    let emittedAnyChunk = false;
    let fullText = '';
    try {
      const config =
        plan.model === GEMINI_COACH_MODEL
          ? {
              systemInstruction: activeInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            }
          : {
              systemInstruction: activeInstruction,
            };

      const stream = await ai.models.generateContentStream({
        model: plan.model,
        contents,
        config,
      });

      for await (const chunk of stream) {
        const delta = chunk.text ?? '';
        if (delta) {
          emittedAnyChunk = true;
          fullText += delta;
          params.onChunk(delta);
        }
      }

      if (!fullText.trim()) {
        throw new Error('Gemini returned an empty response.');
      }

      runtimeVerificationState.verifiedByLiveRequest = true;
      runtimeVerificationState.lastVerifiedAt = new Date().toISOString();
      runtimeVerificationState.lastError = null;
      runtimeVerificationState.lastModelUsed = plan.model;
      return { text: fullText, modelUsed: plan.model };
    } catch (err) {
      lastErr = err;
      const canRetryOrFallback = !emittedAnyChunk && idx < candidatePlans.length - 1 && isRetryableError(err);
      if (canRetryOrFallback) {
        continue;
      }
      const mapped = mapGeminiUpstreamError(err);
      runtimeVerificationState.lastError = mapped.message;
      throw mapped;
    }
  }

  const mapped = mapGeminiUpstreamError(lastErr);
  runtimeVerificationState.lastError = mapped.message;
  throw mapped;
}

export async function generateCoachAnswer(params: {
  structuredContextText: string;
  history: ChatTurnInput[];
  userQuestion: string;
}): Promise<{ text: string; modelUsed: string }> {
  let combined = '';
  const res = await streamCoachAnswer({
    ...params,
    onChunk: (delta) => {
      combined += delta;
    },
  });
  return { text: res.text || combined, modelUsed: res.modelUsed };
}
