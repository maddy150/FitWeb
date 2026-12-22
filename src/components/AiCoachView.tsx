import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  ChevronDown,
  ChevronUp,
  Database,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDemoData } from '../contexts/DemoDataContext';
import {
  addCoachMessageRecord,
  clearCoachMessagesHistory,
  deleteCoachMessageRecord,
} from '../services/firebase/repository';
import {
  collectExcludedAuditRecords,
  type CoachMessageDoc,
} from '../services/firebase/validation';
import type { AppSectionId } from '../types/health';
import { resolveDashboardMode, type DashboardDataMode } from '../utils/dashboardPersonal';
import { getLatestDateFromDemoBundle } from '../utils/demoStore';

interface AiCoachViewProps {
  onNavigate: (section: AppSectionId) => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
}

interface CoachStatusResponse {
  configured: boolean;
  envVarPresent: 'GEMINI_API_KEY1' | 'GEMINI_API_KEY' | 'none';
  model: string;
  verifiedByLiveRequest: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface RetrievalMetadata {
  method: string;
  topics: string[];
  rangeMode: string;
  startDate: string;
  endDate: string;
  windowDays: number;
  hasAnyData: boolean;
  retrievedCounts: {
    daysInWindow: number;
    healthMetricDays: number;
    sleepDays: number;
    activityDays: number;
    workoutCount: number;
    nutritionDays: number;
    bodyMeasurementDays: number;
    anomaliesDetected: number;
    excludedFlaggedCount?: number;
  };
  missingDomains: string[];
  mlSummary?: {
    status: string;
    selectedPrimaryVariant: string | null;
    executedVariants: string[];
    personalInfluencePct: number;
    globalInfluencePct: number;
    isSimulatedDemo: boolean;
    hybridFindingsCount: number;
  };
}

const SUGGESTED_QUESTIONS: string[] = [
  'How has my recovery changed over the last 7 days?',
  'Why was my recovery estimate low yesterday?',
  'Am I sleeping consistently?',
  'How has my resting heart rate changed?',
  'Am I improving my activity levels?',
  'What patterns do you notice between my sleep and workouts?',
  'How has my weight changed?',
  'Am I meeting my nutrition targets?',
  'What should I focus on today based on my recent data?',
];

function renderBoldInline(text: string): React.ReactNode[] {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#F2F4F7]">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  });
}

function FormattedCoachMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-[#CBD5E1]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
          const cleanHeading = line.replace(/^#{1,3}\s+/, '');
          return (
            <p key={idx} className="pt-1 text-xs font-semibold uppercase tracking-wide text-[#B8F135]">
              {cleanHeading}
            </p>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1 w-1 rounded-full bg-[#B8F135] shrink-0" aria-hidden="true" />
              <p className="flex-1">{renderBoldInline(line.slice(2))}</p>
            </div>
          );
        }
        return <p key={idx}>{renderBoldInline(line)}</p>;
      })}
    </div>
  );
}

export const AiCoachView: React.FC<AiCoachViewProps> = ({
  onNavigate,
  dataMode = 'personal',
  onDataModeChange,
}) => {
  const { user, userBundle, refreshUserData } = useAuth();
  const { demoBundle } = useDemoData();
  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode: dataMode,
  });
  const isDemoMode = effectiveMode === 'demo';

  const excludedAuditRecords = useMemo(() => {
    if (isDemoMode || !userBundle) return [];
    return collectExcludedAuditRecords({
      healthMetrics: userBundle.healthMetrics,
      sleepRecords: userBundle.sleepRecords,
      activityLogs: userBundle.activityLogs,
      workouts: userBundle.workouts,
      nutritionLogs: userBundle.nutritionLogs,
      bodyMeasurements: userBundle.bodyMeasurements ?? [],
    });
  }, [isDemoMode, userBundle]);

  const [status, setStatus] = useState<CoachStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  const [demoMessages, setDemoMessages] = useState<CoachMessageDoc[]>([]);
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamingAnswer, setStreamingAnswer] = useState('');
  const [pendingUserPrompt, setPendingUserPrompt] = useState<string | null>(null);
  const [latestRetrieval, setLatestRetrieval] = useState<RetrievalMetadata | null>(null);
  const [showRetrievalDetails, setShowRetrievalDetails] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const fetchCoachStatus = async () => {
    setStatusLoading(true);
    try {
      const res = await fetch('/api/coach/status');
      if (res.ok) {
        const data = (await res.json()) as CoachStatusResponse;
        setStatus(data);
      }
    } catch {
      // Leave status null if unreachable
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    void fetchCoachStatus();
  }, []);

  useEffect(() => {
    setLatestRetrieval(null);
    setShowRetrievalDetails(false);
    setErrorMessage(null);
    setConfirmClear(false);
    setStreamingAnswer('');
    setPendingUserPrompt(null);
  }, [effectiveMode, user?.uid]);

  useEffect(() => {
    setDemoMessages([]);
  }, [user?.uid]);

  const messages = useMemo(
    () => (isDemoMode ? demoMessages : userBundle?.coachMessages ?? []),
    [isDemoMode, demoMessages, userBundle?.coachMessages]
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingAnswer]);

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question) {
      setErrorMessage('Enter a question for your AI Coach.');
      return;
    }
    if (!isDemoMode && !user) {
      setErrorMessage('Please sign in first to ask the AI Coach about your personal health records.');
      return;
    }
    if (streaming) return;

    setErrorMessage(null);
    setConfirmClear(false);
    setStreaming(true);
    setPendingUserPrompt(question);
    setStreamingAnswer('');
    setPrompt('');

    const todayIso = new Date().toISOString().slice(0, 10);
    const latestDemoDate = isDemoMode ? getLatestDateFromDemoBundle(demoBundle) : null;
    const effectiveReferenceDate =
      latestDemoDate && latestDemoDate > todayIso ? latestDemoDate : todayIso;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (!isDemoMode && user) {
        const idToken = await user.getIdToken();
        headers['Authorization'] = `Bearer ${idToken}`;
      }
      const historyPayload = messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch('/api/coach/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: effectiveMode,
          question,
          history: historyPayload,
          referenceDate: effectiveReferenceDate,
          ...(isDemoMode ? { demoSnapshot: demoBundle } : {}),
        }),
      });

      if (!res.ok) {
        let serverError = `AI Coach request failed (HTTP ${res.status}).`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson.error) serverError = errJson.error;
        } catch {
          // ignore non-json error body
        }
        throw new Error(serverError);
      }

      if (!res.body) {
        throw new Error('Streaming response body unavailable from server.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalAnswer = '';
      let currentEvent = 'message';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (!line) {
            currentEvent = 'message';
            continue;
          }
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (line.startsWith('data:')) {
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            let payload: {
              text?: string;
              error?: string;
              retrieval?: RetrievalMetadata;
            };
            try {
              payload = JSON.parse(jsonStr) as {
                text?: string;
                error?: string;
                retrieval?: RetrievalMetadata;
              };
            } catch {
              continue;
            }

            if (currentEvent === 'metadata' && payload.retrieval) {
              setLatestRetrieval(payload.retrieval);
            } else if (currentEvent === 'chunk' && payload.text) {
              finalAnswer += payload.text;
              setStreamingAnswer(finalAnswer);
            } else if (currentEvent === 'done') {
              if (payload.text) {
                finalAnswer = payload.text;
                setStreamingAnswer(finalAnswer);
              }
              if (payload.retrieval) {
                setLatestRetrieval(payload.retrieval);
              }
            } else if (currentEvent === 'error') {
              throw new Error(payload.error || 'Gemini streaming error occurred.');
            }
          }
        }
      }

      if (!finalAnswer.trim()) {
        throw new Error('Gemini returned an empty answer.');
      }

      if (isDemoMode) {
        // Ephemeral in-memory only — NEVER persist demonstration chat turns to Firestore
        const nowMs = Date.now();
        setDemoMessages((prev) => [
          ...prev,
          {
            id: `demo_user_${nowMs}`,
            uid: 'demonstration',
            role: 'user',
            content: question,
            contextDate: effectiveReferenceDate,
            createdAtMs: nowMs,
          },
          {
            id: `demo_assistant_${nowMs + 1}`,
            uid: 'demonstration',
            role: 'assistant',
            content: finalAnswer.slice(0, 4000),
            contextDate: effectiveReferenceDate,
            createdAtMs: nowMs + 1,
          },
        ]);
        await fetchCoachStatus();
      } else {
        // Persist both turns in the authenticated user's isolated Firestore collection
        await addCoachMessageRecord(user!.uid, {
          role: 'user',
          content: question,
          contextDate: todayIso,
        });
        await addCoachMessageRecord(user!.uid, {
          role: 'assistant',
          content: finalAnswer.slice(0, 4000),
          contextDate: todayIso,
        });

        await Promise.all([refreshUserData(), fetchCoachStatus()]);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to reach AI Coach. Please try again.'
      );
      void fetchCoachStatus();
    } finally {
      setStreaming(false);
      setPendingUserPrompt(null);
      setStreamingAnswer('');
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (deletingId) return;
    if (isDemoMode) {
      setDemoMessages((prev) => prev.filter((m) => m.id !== messageId));
      return;
    }
    if (!user) return;
    setDeletingId(messageId);
    setErrorMessage(null);
    try {
      await deleteCoachMessageRecord(user.uid, messageId);
      await refreshUserData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete message.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    if (messages.length === 0) return;
    if (isDemoMode) {
      setDemoMessages([]);
      setLatestRetrieval(null);
      setConfirmClear(false);
      return;
    }
    if (!user) return;
    setDeletingId('ALL');
    setErrorMessage(null);
    try {
      await clearCoachMessagesHistory(
        user.uid,
        messages.map((m) => m.id)
      );
      setLatestRetrieval(null);
      setConfirmClear(false);
      await refreshUserData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to clear conversation.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Honest Server / RAG / Auth Status */}
      <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#1A1D24]">
          <div>
            <p className={`text-xs font-medium ${isDemoMode ? 'text-[#F59E0B]' : 'text-[#B8F135]'}`}>
              {isDemoMode
                ? 'Demonstration Mode — Interactive Session · Not Saved to Firestore'
                : `Gemini RAG Wellness Coach · Scoped to /users/${user!.uid.slice(0, 8)}…/coachMessages`}
            </p>
            <h2 className="mt-1.5 font-display text-3xl font-bold text-[#F2F4F7]">AI Coach</h2>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#94A3B8]">
              {isDemoMode ? (
                <>
                  Answers are generated server-side using{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    {status?.model ?? 'gemini-4-hydrogen'}
                  </span>{' '}
                  grounded in your active in-memory Demonstration dataset (including any records
                  added or edited this session · zero Firestore access).
                </>
              ) : (
                <>
                  Answers are generated server-side using{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    {status?.model ?? 'gemini-4-hydrogen'}
                  </span>{' '}
                  grounded exclusively in your authenticated Firestore records and Phase 3 baseline
                  analytics.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {messages.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={streaming || deletingId !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#EF4444] hover:text-[#FCA5A5] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Conversation</span>
              </button>
            )}

            {confirmClear && (
              <div className="inline-flex items-center gap-2 rounded-lg border border-[#7F1D1D] bg-[#180C0E] px-3 py-1.5 text-xs">
                <span className="text-[#FCA5A5]">
                  {isDemoMode
                    ? `Clear ${messages.length} session message(s)?`
                    : `Delete all ${messages.length} messages?`}
                </span>
                <button
                  type="button"
                  onClick={handleClearAll}
                  disabled={deletingId === 'ALL'}
                  className="font-semibold text-[#F87171] hover:underline cursor-pointer"
                >
                  {deletingId === 'ALL' ? 'Clearing...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-[#94A3B8] hover:text-[#F2F4F7] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {user && isDemoMode && onDataModeChange && (
              <button
                type="button"
                onClick={() => onDataModeChange('personal')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#B8F135] px-3.5 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] cursor-pointer whitespace-nowrap"
              >
                Switch to Live Personal
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dashboard</span>
            </button>
          </div>
        </div>

        {/* Server & Gemini Verification Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-[#94A3B8]">
            <span className="inline-flex items-center gap-1.5">
              <Database
                className={`h-3.5 w-3.5 ${isDemoMode ? 'text-[#F59E0B]' : 'text-[#38BDF8]'}`}
                aria-hidden="true"
              />
              <span>
                {isDemoMode
                  ? 'Retrieval: Demonstration Sample Dataset (Zero Firestore Access)'
                  : 'Retrieval: Structured Topic & Date-Range Firestore Context'}
              </span>
            </span>
            <span className="font-mono text-[11px] text-[#CBD5E1]">
              {statusLoading
                ? 'Checking server coach status...'
                : !status?.configured
                ? 'Server secret missing (configure GEMINI_API_KEY1)'
                : status.verifiedByLiveRequest
                ? `Gemini Live Verified (${status.envVarPresent})`
                : `Secret present (${status.envVarPresent}) · Unverified until first live reply`}
            </span>
          </div>

          {!user && (
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="rounded-lg bg-[#B8F135] px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors cursor-pointer whitespace-nowrap"
            >
              Sign In / Register
            </button>
          )}
        </div>

        {!isDemoMode && excludedAuditRecords.length > 0 && (
          <p className="mt-3 text-[11px] text-[#94A3B8]">
            <span className="font-medium text-[#F59E0B]">
              {excludedAuditRecords.length} flagged/unverified record
              {excludedAuditRecords.length === 1 ? '' : 's'}
            </span>{' '}
            excluded from Coach trend and recovery grounding (surfaced only under flagged audit transparency).
          </p>
        )}
      </div>

      {/* Suggested Questions Grid */}
      <section aria-label="Suggested Coaching Questions" className="rounded-xl border border-[#1E222A] bg-[#101216] p-5">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#CBD5E1]">
            {isDemoMode
              ? 'Suggested Questions Grounded in Demonstration Sample Data'
              : 'Suggested Questions Grounded in Your Personal Data'}
          </h3>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={streaming}
              onClick={() => sendQuestion(q)}
              className="text-left rounded-lg border border-[#1E222A] bg-[#0B0D10] px-3.5 py-2.5 text-xs text-[#CBD5E1] hover:border-[#B8F135] hover:text-[#F2F4F7] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>
      </section>

      {/* Conversation Timeline */}
      <section aria-label="AI Coach Conversation" className="rounded-xl border border-[#1E222A] bg-[#101216] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1A1D24] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F2F4F7]">
            Conversation History ({messages.length})
          </h3>
          {latestRetrieval && (
            <button
              type="button"
              onClick={() => setShowRetrievalDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] hover:underline cursor-pointer"
            >
              <span>
                Retrieved {latestRetrieval.retrievedCounts.daysInWindow} day(s) ({latestRetrieval.startDate} →{' '}
                {latestRetrieval.endDate})
              </span>
              {showRetrievalDetails ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {showRetrievalDetails && latestRetrieval && (
          <div className="px-6 py-4 border-b border-[#1A1D24] bg-[#0B0D10] text-xs space-y-2">
            <div className="flex flex-wrap gap-4 font-mono text-[#CBD5E1]">
              <span>Method: {latestRetrieval.method}</span>
              <span>Topics: {latestRetrieval.topics.join(', ')}</span>
              <span>
                Records: HRV/RHR {latestRetrieval.retrievedCounts.healthMetricDays}d · Sleep{' '}
                {latestRetrieval.retrievedCounts.sleepDays}d · Activity{' '}
                {latestRetrieval.retrievedCounts.activityDays}d · Workouts{' '}
                {latestRetrieval.retrievedCounts.workoutCount} · Nutrition{' '}
                {latestRetrieval.retrievedCounts.nutritionDays}d · Weight{' '}
                {latestRetrieval.retrievedCounts.bodyMeasurementDays}d
              </span>
            </div>
            {latestRetrieval.missingDomains.length > 0 && (
              <p className="text-[#F59E0B]">
                Missing / Insufficient in window: {latestRetrieval.missingDomains.join(' · ')}
              </p>
            )}
            {(latestRetrieval.retrievedCounts.excludedFlaggedCount ?? 0) > 0 && (
              <p className="font-mono text-[#94A3B8]">
                Excluded from calculations: {latestRetrieval.retrievedCounts.excludedFlaggedCount}{' '}
                flagged audit record(s) (surfaced in audit context only)
              </p>
            )}
            {latestRetrieval.mlSummary && (
              <p className="font-mono text-[#B8F135]">
                Hybrid ML: {latestRetrieval.mlSummary.status} ·{' '}
                {latestRetrieval.mlSummary.selectedPrimaryVariant ?? 'no active global variant'} ·{' '}
                Personal {latestRetrieval.mlSummary.personalInfluencePct}% / Global{' '}
                {latestRetrieval.mlSummary.globalInfluencePct}% ·{' '}
                {latestRetrieval.mlSummary.hybridFindingsCount} finding(s)
                {latestRetrieval.mlSummary.isSimulatedDemo ? ' [SIMULATED DEMO]' : ''}
              </p>
            )}
          </div>
        )}

        <div className="p-6 space-y-4 max-h-[540px] overflow-y-auto">
          {messages.length === 0 && !pendingUserPrompt ? (
            <div className="rounded-lg border border-dashed border-[#242933] bg-[#0B0D10] p-6 text-center space-y-2">
              <p className="text-sm font-medium text-[#F2F4F7]">
                {isDemoMode
                  ? 'Demonstration AI Coach Session (Zero Firestore Access)'
                  : 'No personal coaching messages yet'}
              </p>
              <p className="text-xs text-[#94A3B8] max-w-lg mx-auto">
                {isDemoMode
                  ? 'Ask any question above or below to test the RAG + Gemini pipeline on your active in-memory Demonstration dataset, including any added or edited records. Messages stay in this session only.'
                  : 'Click any suggested question above or ask your own question below. Answers retrieve exclusively from your private Firestore health collections.'}
              </p>
            </div>
          ) : (
            <>
              {messages.map((m) => {
                const isUserMsg = m.role === 'user';
                return (
                  <div
                    key={m.id}
                    className={`rounded-lg border p-4 flex items-start gap-3 ${
                      isUserMsg
                        ? 'border-[#242933] bg-[#141820]'
                        : 'border-[#1E222A] bg-[#0B0D10]'
                    }`}
                  >
                    {isUserMsg ? (
                      <UserIcon
                        className="h-4 w-4 text-[#38BDF8] mt-1 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Bot
                        className="h-4 w-4 text-[#B8F135] mt-1 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11px] font-mono text-[#94A3B8]">
                          {isUserMsg
                            ? isDemoMode
                              ? 'Demo Presenter'
                              : userBundle?.profile.displayName || 'You'
                            : isDemoMode
                            ? 'FitWeb AI Coach (Demo Sample Mode)'
                            : 'FitWeb AI Coach'}{' '}
                          · {m.contextDate}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete message from ${m.contextDate}`}
                          onClick={() => handleDeleteMessage(m.id)}
                          disabled={deletingId === m.id || streaming}
                          className="rounded p-1 text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#171B22] disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      {isUserMsg ? (
                        <p className="text-sm text-[#F2F4F7]">{m.content}</p>
                      ) : (
                        <FormattedCoachMessage content={m.content} />
                      )}
                    </div>
                  </div>
                );
              })}

              {pendingUserPrompt && (
                <div className="rounded-lg border border-[#242933] bg-[#141820] p-4 flex items-start gap-3">
                  <UserIcon className="h-4 w-4 text-[#38BDF8] mt-1 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-mono text-[#94A3B8]">
                      {isDemoMode ? 'Demo Presenter' : userBundle?.profile.displayName || 'You'} ·
                      Sending
                    </span>
                    <p className="mt-1 text-sm text-[#F2F4F7]">{pendingUserPrompt}</p>
                  </div>
                </div>
              )}

              {streaming && (
                <div className="rounded-lg border border-[#2C3720] bg-[#0B0D10] p-4 flex items-start gap-3">
                  <Bot className="h-4 w-4 text-[#B8F135] mt-1 shrink-0 animate-pulse" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-mono text-[#B8F135]">
                      {isDemoMode
                        ? 'FitWeb AI Coach (Demo Sample Mode) · Streaming...'
                        : 'FitWeb AI Coach · Streaming grounded reply...'}
                    </span>
                    <div className="mt-1.5">
                      {streamingAnswer ? (
                        <FormattedCoachMessage content={streamingAnswer} />
                      ) : (
                        <p className="text-xs text-[#94A3B8]">
                          {isDemoMode
                            ? 'Retrieving Demonstration Sample Dataset records...'
                            : 'Retrieving your Firestore records and computing baseline comparisons...'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Error Display */}
        {errorMessage && (
          <div
            role="alert"
            className="mx-6 mb-4 rounded-lg border border-[#7F1D1D] bg-[#180C0E] p-3.5 flex items-start gap-2.5 text-xs text-[#FCA5A5]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Composer Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(prompt);
          }}
          className="border-t border-[#1A1D24] bg-[#0B0D10] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <label htmlFor="coach-question-input" className="sr-only">
              Ask FitWeb AI Coach
            </label>
            <input
              id="coach-question-input"
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={(!isDemoMode && !user) || streaming}
              placeholder={
                isDemoMode
                  ? 'Ask about your active Demonstration session data (never saved to Firestore)...'
                  : 'Ask about your personal recovery, sleep, workouts, nutrition, or weight...'
              }
              className="flex-1 rounded-lg border border-[#242933] bg-[#090A0C] px-4 py-2.5 text-sm text-[#F2F4F7] placeholder:text-[#64748B] focus:outline-none focus:border-[#B8F135] disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={(!isDemoMode && !user) || streaming || !prompt.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#B8F135] px-5 py-2.5 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{streaming ? 'Thinking...' : 'Ask Coach'}</span>
            </button>
          </div>
          <p className="text-[11px] text-[#64748B]">
            Wellness &amp; fitness information tool only — not a medical diagnosis. Correlations observed in your logs do not establish medical causation.
          </p>
        </form>
      </section>
    </div>
  );
};
