import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  Link2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unlink,
  Watch,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { updateDeviceConnectionMetadata } from '../services/firebase/repository';
import type { AppSectionId } from '../types/health';
import { resolveDashboardMode, type DashboardDataMode } from '../utils/dashboardPersonal';

interface ConnectedDevicesViewProps {
  onNavigate: (section: AppSectionId) => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
}

interface GoogleHealthScopeItem {
  key: 'activity' | 'health_metrics' | 'sleep' | 'nutrition';
  label: string;
  scope: string;
  granted?: boolean;
}

interface GoogleHealthConfigResponse {
  clientIdConfigured: boolean;
  clientSecretConfigured: boolean;
  encryptionKeyConfigured: boolean;
  readyForOAuth: boolean;
  missingSecrets: string[];
  callbackUrl: string;
  expectedOrigin: string;
  requestedScopes: GoogleHealthScopeItem[];
}

interface ObservedDeviceItem {
  key: string;
  displayName: string;
  manufacturer: string | null;
  model: string | null;
  formFactor: string | null;
  platform: string | null;
  sourceCategory: string;
  lastTimestamp: string | null;
  metricsObserved: string[];
}

interface MetricSyncStatusItem {
  key: string;
  label: string;
  endpoint: string;
  requiredScope: string;
  status: 'available' | 'empty' | 'missing_permission' | 'error';
  retrievedCount: number;
  wearableCount: number;
  otherSourceCount: number;
  manualGoogleHealthCount: number;
  note: string;
}

interface LastSyncSummaryResponse {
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
  devicesObserved: ObservedDeviceItem[];
  pairedDevicesSupported: boolean;
  pairedDevicesNote: string;
  warnings: string[];
  errors: string[];
}

interface SyncReportPayload {
  success: boolean;
  syncedAt: string | null;
  startDate: string;
  endDate: string;
  windowDays: number;
  timeZone: string;
  refreshedAccessToken: boolean;
  availableMetrics: string[];
  unavailableMetrics: string[];
  missingPermissionMetrics: string[];
  metricStatuses: MetricSyncStatusItem[];
  provenanceSummary: LastSyncSummaryResponse['provenanceSummary'];
  devicesObserved: ObservedDeviceItem[];
  pairedDevicesSupported: boolean;
  pairedDevicesNote: string;
  writeCounts: {
    retrievedTotal: number;
    created: number;
    updated: number;
    unchanged: number;
    skippedManual: number;
  };
  warnings: string[];
  errors: string[];
}

interface GoogleHealthUserStatusResponse {
  status: 'not_configured' | 'disconnected' | 'account_not_linked' | 'connected';
  identityVerified: boolean;
  healthUserId: string | null;
  legacyFitbitUserId: string | null;
  hasRefreshToken: boolean;
  grantedReadonlyScopes: GoogleHealthScopeItem[];
  grantedScopesCount: number;
  partialPermissions: boolean;
  connectedAt: string | null;
  identityVerifiedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncSummary: LastSyncSummaryResponse | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  config: GoogleHealthConfigResponse;
}

function formatSyncTimestamp(raw: string | null | undefined): string {
  if (!raw || raw === 'Never') return 'Never';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toLocaleString();
}

function formatSourceCategoryLabel(cat: string): string {
  if (cat === 'wearable') return 'Wearable Hardware';
  if (cat === 'phone') return 'Phone Sensor / Estimated';
  if (cat === 'manual_google_health') return 'Manual Entry inside Google Health';
  if (cat === 'scale_or_other') return 'Connected Scale / App';
  return 'Other Google Health Source';
}

async function parseJsonResponseSafely<T>(res: Response, endpointLabel: string): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  if (!contentType.includes('application/json')) {
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(
      `${endpointLabel} returned non-JSON response (HTTP ${res.status}, Content-Type: ${contentType || 'unknown'})${snippet ? `: ${snippet}` : ''}`
    );
  }
  try {
    return (rawText ? JSON.parse(rawText) : {}) as T;
  } catch {
    throw new Error(`${endpointLabel} returned malformed JSON (HTTP ${res.status}).`);
  }
}

export const ConnectedDevicesView: React.FC<ConnectedDevicesViewProps> = ({
  onNavigate,
  dataMode = 'personal',
  onDataModeChange,
}) => {
  const { user, userBundle, refreshUserData } = useAuth();
  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode: dataMode,
  });
  const isDemoMode = effectiveMode === 'demo';
  const canOperateLiveDevices = Boolean(user) && !isDemoMode;

  const [serverConfig, setServerConfig] = useState<GoogleHealthConfigResponse | null>(null);
  const [liveStatus, setLiveStatus] = useState<GoogleHealthUserStatusResponse | null>(null);
  const [latestSyncReport, setLatestSyncReport] = useState<SyncReportPayload | null>(null);
  const [syncDays, setSyncDays] = useState<7 | 14 | 30>(14);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const syncFirestoreMetadataFromServer = useCallback(
    async (statusData: GoogleHealthUserStatusResponse) => {
      if (!user) return;
      const firestoreStatus: 'not_configured' | 'disconnected' | 'connected' =
        statusData.status === 'connected'
          ? 'connected'
          : statusData.status === 'not_configured'
          ? 'not_configured'
          : 'disconnected';

      const targetSyncedAt =
        statusData.lastSyncedAt || userBundle?.deviceConnection?.lastSyncedAt || 'Never';
      const currentDoc = userBundle?.deviceConnection;
      if (
        currentDoc &&
        currentDoc.status === firestoreStatus &&
        currentDoc.grantedScopesCount === statusData.grantedScopesCount &&
        currentDoc.lastSyncedAt === targetSyncedAt
      ) {
        return;
      }

      await updateDeviceConnectionMetadata(user.uid, {
        status: firestoreStatus,
        lastSyncedAt: targetSyncedAt,
        grantedScopesCount: statusData.grantedScopesCount,
      });
      await refreshUserData();
    },
    [refreshUserData, user, userBundle?.deviceConnection]
  );

  const fetchStatus = useCallback(
    async (syncFirestore = false) => {
      setLoadingStatus(true);
      try {
        const cfgRes = await fetch('/api/google-health/config');
        if (cfgRes.ok) {
          const cfg = await parseJsonResponseSafely<GoogleHealthConfigResponse>(
            cfgRes,
            'Google Health Config'
          );
          setServerConfig(cfg);
        }

        if (!user) {
          setLiveStatus(null);
          setLatestSyncReport(null);
          return;
        }

        const idToken = await user.getIdToken();
        const stRes = await fetch('/api/google-health/status', {
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        });
        if (stRes.ok) {
          const data = await parseJsonResponseSafely<GoogleHealthUserStatusResponse>(
            stRes,
            'Google Health Status'
          );
          setLiveStatus(data);
          setServerConfig(data.config);
          if (syncFirestore) {
            await syncFirestoreMetadataFromServer(data);
          }
        }
      } catch {
        // Leave existing state if transient fetch failure
      } finally {
        setLoadingStatus(false);
      }
    },
    [syncFirestoreMetadataFromServer, user]
  );

  useEffect(() => {
    void fetchStatus(false);
  }, [fetchStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      const msgType = event.data?.type;
      if (msgType === 'GOOGLE_HEALTH_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setErrorMessage(null);
        setNotice(
          'Google Health OAuth connected and account identity verified via /v4/users/me/identity. You can now run Sync Now.'
        );
        void fetchStatus(true);
      } else if (msgType === 'GOOGLE_HEALTH_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setNotice(null);
        setErrorMessage(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Google Health authorization failed.'
        );
        void fetchStatus(true);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [fetchStatus, stopPolling]);

  const handleConnect = async () => {
    if (!canOperateLiveDevices || !user) {
      setErrorMessage(
        isDemoMode
          ? 'Demonstration Mode is read-only. Switch to Live Personal Data mode to connect Google Health.'
          : 'Sign in to your FitWeb account before connecting Google Health.'
      );
      return;
    }

    setErrorMessage(null);
    setNotice(null);
    setConnecting(true);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/google-health/oauth/url', {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
      });

      const body = await parseJsonResponseSafely<{ url?: string; error?: string }>(
        res,
        'Google Health OAuth Init'
      );
      if (!res.ok || !body.url) {
        throw new Error(body.error || 'Unable to generate Google Health OAuth authorization URL.');
      }

      const popup = window.open(body.url, 'google_health_oauth', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setErrorMessage('Popup window was blocked. Allow popups for this site and try again.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await fetchStatus(true);
      }, 600);
    } catch (err) {
      setConnecting(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start Google Health OAuth flow.'
      );
    }
  };

  const handleVerifyIdentity = async () => {
    if (!canOperateLiveDevices || !user) return;
    setVerifying(true);
    setErrorMessage(null);
    setNotice(null);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/google-health/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await parseJsonResponseSafely<{
        verified?: boolean;
        healthUserId?: string;
        refreshedAccessToken?: boolean;
        error?: string;
        status?: GoogleHealthUserStatusResponse;
      }>(res, 'Google Health Verify');
      if (data.status) {
        setLiveStatus(data.status);
        await syncFirestoreMetadataFromServer(data.status);
      }
      if (!res.ok || !data.verified) {
        throw new Error(data.error || 'Google Health identity verification failed.');
      }
      setNotice(
        `Verified live identity (${data.healthUserId})${
          data.refreshedAccessToken ? ' after refreshing access token.' : '.'
        }`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Identity verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSyncNow = async () => {
    if (!canOperateLiveDevices || !user) return;
    setSyncing(true);
    setErrorMessage(null);
    setNotice(null);

    try {
      const idToken = await user.getIdToken();
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const res = await fetch('/api/google-health/sync', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          days: syncDays,
          timeZone,
        }),
      });
      const data = await parseJsonResponseSafely<{
        synced?: boolean;
        message?: string;
        error?: string;
        report?: SyncReportPayload;
        status?: GoogleHealthUserStatusResponse;
      }>(res, 'Google Health Sync');
      if (data.status) {
        setLiveStatus(data.status);
      }
      if (data.report) {
        setLatestSyncReport(data.report);
      }
      await refreshUserData();

      if (!res.ok || !data.synced) {
        throw new Error(data.error || `Google Health synchronization failed (HTTP ${res.status}).`);
      }
      setNotice(
        data.message ||
          `Synchronized Google Health data for the past ${syncDays} days.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Google Health synchronization failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    if (!canOperateLiveDevices || !user) return;
    setDisconnecting(true);
    setErrorMessage(null);
    setNotice(null);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/google-health/disconnect', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await parseJsonResponseSafely<{
        disconnected?: boolean;
        error?: string;
        status?: GoogleHealthUserStatusResponse;
      }>(res, 'Google Health Disconnect');
      if (!res.ok) {
        throw new Error(data.error || 'Unable to disconnect Google Health.');
      }
      if (data.status) {
        setLiveStatus(data.status);
      }
      setLatestSyncReport(null);
      await updateDeviceConnectionMetadata(user.uid, {
        status: 'disconnected',
        lastSyncedAt: userBundle?.deviceConnection?.lastSyncedAt || 'Never',
        grantedScopesCount: 0,
      });
      await refreshUserData();
      setNotice('Google Health disconnected and encrypted server tokens removed.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Disconnect failed.');
    } finally {
      setDisconnecting(false);
    }
  };

  const firestoreConn = isDemoMode ? null : userBundle?.deviceConnection;
  const scopedLiveStatus = isDemoMode ? null : liveStatus;
  const scopedSyncReport = isDemoMode ? null : latestSyncReport;
  const effectiveConfig = scopedLiveStatus?.config ?? serverConfig;
  const effectiveStatus = scopedLiveStatus?.status ?? firestoreConn?.status ?? 'not_configured';
  const callbackDisplayUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/google-health/callback`
      : effectiveConfig?.callbackUrl ?? '';

  const statusLabel = !user
    ? 'Sign In Required'
    : isDemoMode
    ? 'Demonstration Mode (OAuth Isolated)'
    : effectiveStatus === 'connected'
    ? 'Connected (Identity Verified)'
    : effectiveStatus === 'account_not_linked'
    ? 'Account Not Linked (ACCOUNT_NOT_LINKED)'
    : effectiveStatus === 'disconnected'
    ? 'Disconnected'
    : effectiveConfig?.readyForOAuth
    ? 'Ready to Connect'
    : 'Server Secrets Not Configured';

  const statusColorClass = isDemoMode
    ? 'text-[#F59E0B]'
    : effectiveStatus === 'connected'
    ? 'text-[#B8F135]'
    : effectiveStatus === 'account_not_linked'
    ? 'text-[#F59E0B]'
    : 'text-[#F2F4F7]';

  const scopesToDisplay = isDemoMode
    ? effectiveConfig?.requestedScopes ?? []
    : scopedLiveStatus?.grantedReadonlyScopes ?? effectiveConfig?.requestedScopes ?? [];

  const lastSyncedDisplay = isDemoMode
    ? 'Hidden in Demonstration Mode'
    : formatSyncTimestamp(scopedLiveStatus?.lastSyncedAt ?? firestoreConn?.lastSyncedAt ?? null);

  const summarySource = scopedSyncReport
    ? {
        success: scopedSyncReport.success,
        syncedAt: scopedSyncReport.syncedAt,
        startDate: scopedSyncReport.startDate,
        endDate: scopedSyncReport.endDate,
        windowDays: scopedSyncReport.windowDays,
        timeZone: scopedSyncReport.timeZone,
        retrievedTotal: scopedSyncReport.writeCounts.retrievedTotal,
        created: scopedSyncReport.writeCounts.created,
        updated: scopedSyncReport.writeCounts.updated,
        unchanged: scopedSyncReport.writeCounts.unchanged,
        skippedManual: scopedSyncReport.writeCounts.skippedManual,
        availableMetrics: scopedSyncReport.availableMetrics,
        unavailableMetrics: scopedSyncReport.unavailableMetrics,
        missingPermissionMetrics: scopedSyncReport.missingPermissionMetrics,
        provenanceSummary: scopedSyncReport.provenanceSummary,
        devicesObserved: scopedSyncReport.devicesObserved,
        pairedDevicesSupported: scopedSyncReport.pairedDevicesSupported,
        pairedDevicesNote: scopedSyncReport.pairedDevicesNote,
        warnings: scopedSyncReport.warnings,
        errors: scopedSyncReport.errors,
        metricStatuses: scopedSyncReport.metricStatuses,
      }
    : scopedLiveStatus?.lastSyncSummary
    ? {
        ...scopedLiveStatus.lastSyncSummary,
        metricStatuses: null as MetricSyncStatusItem[] | null,
      }
    : null;

  return (
    <div className="space-y-6">
      {isDemoMode && (
        <div
          role="status"
          className="rounded-xl border border-[#F59E0B]/40 bg-[#1A1308] p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <p className="text-xs font-medium text-[#F59E0B]">
              Demonstration Mode — Sample Data (Read-Only)
            </p>
            <p className="mt-1 text-xs text-[#CBD5E1]">
              {user
                ? 'Live Google Health OAuth tokens, healthUserId, and sync telemetry are hidden while in Demonstration Mode. Your Firestore connection remains untouched.'
                : 'Demonstration Mode never simulates wearable connections. Sign in to bind a Google Health v4 OAuth connection exclusively to your Firebase account.'}
            </p>
          </div>
          {user && onDataModeChange ? (
            <button
              type="button"
              onClick={() => onDataModeChange('personal')}
              className="rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors cursor-pointer whitespace-nowrap"
            >
              Switch to Live Personal Data
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors cursor-pointer whitespace-nowrap"
            >
              Sign In / Register
            </button>
          )}
        </div>
      )}

      {/* Main Connection Card */}
      <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#B8F135]">
              Wearable Integration · Google Health API v4 (OAuth 2.0 + Real Data Sync)
            </p>
            <h2 className="mt-1.5 font-display text-3xl font-bold text-[#F2F4F7]">
              Connected Devices
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-[#94A3B8]">
              Synchronizes verified activity, sleep, heart rate, HRV, body measurements, and nutrition
              directly from Google Health API v4 into your isolated Firestore collections while
              preserving manual logs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Dashboard</span>
          </button>
        </div>

        {/* Status Grid */}
        <div className="mt-8 grid grid-cols-1 divide-y divide-[#1E222A] border-y border-[#1E222A] md:grid-cols-3 md:divide-y-0 md:divide-x">
          <div className="py-4 md:pr-6">
            <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
              <Watch className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
              <span>Connection Status</span>
            </div>
            <p className={`mt-2 font-mono text-sm font-semibold ${statusColorClass}`}>
              {loadingStatus ? 'Checking status...' : statusLabel}
            </p>
            {scopedLiveStatus?.healthUserId && (
              <p className="mt-1 font-mono text-[11px] text-[#94A3B8] truncate">
                healthUserId: {scopedLiveStatus.healthUserId}
              </p>
            )}
          </div>

          <div className="py-4 md:px-6">
            <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
              <Database className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
              <span>Firestore Metadata Path</span>
            </div>
            <p className="mt-2 font-mono text-xs text-[#CBD5E1] break-all">
              {canOperateLiveDevices && user
                ? `/users/${user.uid}/connections/google_health`
                : isDemoMode
                ? 'Isolated in Demonstration Mode'
                : 'Sign in to inspect'}
            </p>
            <p className="mt-1 text-[11px] text-[#64748B]">
              {scopedLiveStatus?.hasRefreshToken
                ? 'Refresh token encrypted server-side (AES-256-GCM)'
                : 'No wearable tokens stored in browser or Firestore'}
            </p>
          </div>

          <div className="py-4 md:pl-6">
            <p className="text-xs text-[#94A3B8]">Last Synced</p>
            <p className="mt-2 font-mono text-sm text-[#F2F4F7]" data-testid="last-synced-value">
              {lastSyncedDisplay}
            </p>
            <p className="mt-1 font-mono text-[11px] text-[#64748B]">
              {isDemoMode
                ? 'Switch to Live Personal Data to inspect'
                : scopedLiveStatus?.identityVerifiedAt
                ? `Identity verified: ${new Date(scopedLiveStatus.identityVerifiedAt).toLocaleString()}`
                : 'Identity not yet verified'}
            </p>
          </div>
        </div>

        {/* Missing Secrets Warning */}
        {effectiveConfig && !effectiveConfig.readyForOAuth && (
          <div
            role="status"
            className="mt-5 rounded-lg border border-[#78350F] bg-[#1A1308] p-4 flex items-start gap-3 text-xs text-[#FCD34D]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Server OAuth credentials not detected</p>
              <p className="mt-1 text-[#FDE68A]/80">
                Missing in server environment:{' '}
                <span className="font-mono">{effectiveConfig.missingSecrets.join(', ')}</span>.
                Ensure those secrets are configured in Settings &rarr; Secrets and restart the server.
              </p>
            </div>
          </div>
        )}

        {/* Action Notices & Errors */}
        {notice && (
          <div
            role="status"
            className="mt-5 rounded-lg border border-[#2C3720] bg-[#11160C] p-4 flex items-start gap-2.5 text-xs text-[#B8F135]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {(errorMessage || scopedLiveStatus?.lastErrorMessage) && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-[#7F1D1D] bg-[#180C0E] p-4 flex items-start gap-2.5 text-xs text-[#FCA5A5]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p>{errorMessage || scopedLiveStatus?.lastErrorMessage}</p>
              {(scopedLiveStatus?.lastErrorCode === 'ACCOUNT_NOT_LINKED' ||
                errorMessage?.includes('ACCOUNT_NOT_LINKED')) && (
                <p className="mt-1 text-[#CBD5E1]">
                  Ensure your Google Account is linked to Google Health / Fitbit before retrying
                  OAuth authorization.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Controls + Sync Range */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleConnect}
              disabled={!canOperateLiveDevices || connecting || !effectiveConfig?.readyForOAuth}
              className="inline-flex items-center gap-2 rounded-lg bg-[#B8F135] px-4 py-2.5 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {connecting
                  ? 'Waiting for Google OAuth...'
                  : effectiveStatus === 'connected'
                  ? 'Reconnect Google Health'
                  : 'Connect Google Health'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleVerifyIdentity}
              disabled={!canOperateLiveDevices || verifying || effectiveStatus !== 'connected'}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] hover:border-[#38BDF8] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
              <span>{verifying ? 'Verifying...' : 'Verify Identity'}</span>
            </button>

            <button
              type="button"
              onClick={handleSyncNow}
              disabled={!canOperateLiveDevices || syncing || effectiveStatus !== 'connected'}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncing ? `Syncing ${syncDays}D...` : 'Sync Now'}</span>
            </button>

            <button
              type="button"
              onClick={handleDisconnect}
              disabled={
                !canOperateLiveDevices ||
                disconnecting ||
                (effectiveStatus !== 'connected' && effectiveStatus !== 'account_not_linked')
              }
              className="inline-flex items-center gap-2 rounded-lg border border-[#3B1D22] bg-[#140B0D] px-4 py-2.5 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{disconnecting ? 'Disconnecting...' : 'Disconnect'}</span>
            </button>
          </div>

          {/* Sync Window Selector */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#94A3B8]">Sync Window</span>
            <div
              role="group"
              aria-label="Google Health sync timeframe"
              className="flex items-center gap-1 rounded-lg border border-[#1E222A] bg-[#090A0C] p-1"
            >
              {([7, 14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={syncDays === days}
                  onClick={() => setSyncDays(days)}
                  className={`rounded-md px-2.5 py-1 text-xs font-mono font-medium transition-colors cursor-pointer ${
                    syncDays === days
                      ? 'bg-[#1A1F28] text-[#B8F135]'
                      : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                  }`}
                >
                  {days}D
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Sync Summary, Source Provenance & Metric Availability */}
      {summarySource && (
        <div className="space-y-6">
          {/* Records & Provenance Strip */}
          <section
            aria-label="Last Google Health Sync Summary"
            className="rounded-xl border border-[#1E222A] bg-[#101216] p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#1A1D24]">
              <div>
                <p className="text-xs font-medium text-[#38BDF8]">
                  Sync Window · {summarySource.startDate} to {summarySource.endDate} ({summarySource.timeZone})
                </p>
                <h3 className="mt-1 text-base font-semibold text-[#F2F4F7]">
                  Synchronization Telemetry &amp; Source Attribution
                </h3>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  summarySource.success ? 'text-[#B8F135]' : 'text-[#FCA5A5]'
                }`}
              >
                {summarySource.success ? 'Sync Completed' : 'Sync Incomplete / Error'}
              </span>
            </div>

            {/* KPI Strip */}
            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Records Retrieved</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#F2F4F7] tabular-nums">
                  {summarySource.retrievedTotal}
                </p>
              </div>
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Saved (New)</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#B8F135] tabular-nums">
                  {summarySource.created}
                </p>
              </div>
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Updated</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#38BDF8] tabular-nums">
                  {summarySource.updated}
                </p>
              </div>
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Manual Preserved</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#F59E0B] tabular-nums">
                  {summarySource.skippedManual}
                </p>
              </div>
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Wearable Points</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#B8F135] tabular-nums">
                  {summarySource.provenanceSummary.wearableRecords}
                </p>
              </div>
              <div className="rounded-lg border border-[#1E222A] bg-[#090A0C] p-3.5">
                <p className="text-[11px] text-[#94A3B8]">Non-Wearable GH</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#CBD5E1] tabular-nums">
                  {summarySource.provenanceSummary.otherGoogleHealthRecords +
                    summarySource.provenanceSummary.manualGoogleHealthRecords}
                </p>
              </div>
            </div>

            {/* Warnings / Errors */}
            {summarySource.warnings.length > 0 && (
              <div className="mt-4 space-y-1.5 text-xs text-[#FCD34D]">
                {summarySource.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}
            {summarySource.errors.length > 0 && (
              <div className="mt-4 space-y-1.5 text-xs text-[#FCA5A5]">
                {summarySource.errors.map((e, i) => (
                  <p key={i}>• {e}</p>
                ))}
              </div>
            )}
          </section>

          {/* Available vs Unavailable Metrics + Device Provenance */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section
              aria-label="Metric Availability Breakdown"
              className="rounded-xl border border-[#1E222A] bg-[#101216] p-6"
            >
              <h3 className="text-sm font-semibold text-[#F2F4F7]">
                Available vs. Unavailable Metrics
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Every Google Health v4 metric is verified against your granted OAuth scopes. Missing
                metrics remain unavailable and are never fabricated.
              </p>

              {summarySource.metricStatuses ? (
                <div className="mt-4 divide-y divide-[#1A1D24]">
                  {summarySource.metricStatuses.map((m) => {
                    const statusText =
                      m.status === 'available'
                        ? `Available (${m.retrievedCount})`
                        : m.status === 'empty'
                        ? 'No Data (Empty)'
                        : m.status === 'missing_permission'
                        ? 'Missing Scope'
                        : 'API Error';
                    const statusCls =
                      m.status === 'available'
                        ? 'text-[#B8F135]'
                        : m.status === 'empty'
                        ? 'text-[#94A3B8]'
                        : m.status === 'missing_permission'
                        ? 'text-[#F59E0B]'
                        : 'text-[#FCA5A5]';

                    return (
                      <div key={m.key} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F2F4F7]">{m.label}</p>
                          <p className="mt-0.5 text-[11px] text-[#64748B]">{m.note}</p>
                          {m.status === 'available' && (
                            <p className="mt-1 font-mono text-[11px] text-[#94A3B8]">
                              Wearable: {m.wearableCount} · Phone/Other: {m.otherSourceCount} · Manual-GH:{' '}
                              {m.manualGoogleHealthCount}
                            </p>
                          )}
                        </div>
                        <span className={`font-mono text-[11px] shrink-0 ${statusCls}`}>
                          {statusText}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 space-y-4 text-xs">
                  <div>
                    <p className="text-[#94A3B8] font-medium">Available Metrics</p>
                    <p className="mt-1 text-[#B8F135]">
                      {summarySource.availableMetrics.length > 0
                        ? summarySource.availableMetrics.join(', ')
                        : 'None returned in last sync'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#94A3B8] font-medium">Unavailable / Empty Metrics</p>
                    <p className="mt-1 text-[#CBD5E1]">
                      {summarySource.unavailableMetrics.length > 0
                        ? summarySource.unavailableMetrics.join(', ')
                        : 'None'}
                    </p>
                  </div>
                  {summarySource.missingPermissionMetrics.length > 0 && (
                    <div>
                      <p className="text-[#94A3B8] font-medium">Missing Permission Metrics</p>
                      <p className="mt-1 text-[#F59E0B]">
                        {summarySource.missingPermissionMetrics.join(', ')}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Latest Device Sync & Source Provenance */}
            <section
              aria-label="Latest Device Sync Information"
              className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between gap-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-[#F2F4F7]">
                  Wearable vs. Other Source Provenance &amp; Device Info
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                  {summarySource.pairedDevicesNote}
                </p>

                {summarySource.devicesObserved.length === 0 ? (
                  <div className="mt-4 rounded-lg border border-dashed border-[#242933] bg-[#090A0C] p-4 text-xs text-[#94A3B8]">
                    No device-attributed data points were returned in this sync window yet.
                  </div>
                ) : (
                  <div className="mt-4 divide-y divide-[#1A1D24]">
                    {summarySource.devicesObserved.map((dev) => {
                      const isWearable = dev.sourceCategory === 'wearable';
                      return (
                        <div key={dev.key} className="py-3 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            {isWearable ? (
                              <Watch className="h-4 w-4 text-[#B8F135] mt-0.5 shrink-0" aria-hidden="true" />
                            ) : dev.sourceCategory === 'phone' ? (
                              <Smartphone className="h-4 w-4 text-[#38BDF8] mt-0.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Cpu className="h-4 w-4 text-[#94A3B8] mt-0.5 shrink-0" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[#F2F4F7] truncate">
                                {dev.displayName}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                                {formatSourceCategoryLabel(dev.sourceCategory)}
                                {dev.formFactor ? ` · ${dev.formFactor}` : ''}
                                {dev.platform ? ` · ${dev.platform}` : ''}
                              </p>
                              <p className="mt-0.5 font-mono text-[10px] text-[#64748B]">
                                Metrics: {dev.metricsObserved.join(', ')}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
                            {dev.lastTimestamp ? formatSyncTimestamp(dev.lastTimestamp) : 'Observed'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <p className="text-[11px] text-[#64748B] border-t border-[#1A1D24] pt-3">
                Wearable rollups come strictly from{' '}
                <span className="font-mono text-[#CBD5E1]">dataSourceFamilies/google-wearables</span>.
                Phone-estimated and manually entered Google Health records are never labeled as
                wearable hardware.
              </p>
            </section>
          </div>
        </div>
      )}

      {/* Read-Only Scopes & Callback Reference */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section
          aria-label="Requested Google Health Read-Only Scopes"
          className="rounded-xl border border-[#1E222A] bg-[#101216] p-6"
        >
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#1A1D24]">
            <div>
              <h3 className="text-sm font-semibold text-[#F2F4F7]">
                Read-Only Google Health Scopes
              </h3>
              <p className="mt-0.5 text-xs text-[#94A3B8]">
                Least-privilege scopes requested during OAuth consent
              </p>
            </div>
            {liveStatus?.partialPermissions && (
              <span className="font-mono text-[11px] text-[#F59E0B]">Partial Permissions</span>
            )}
          </div>

          <div className="mt-4 divide-y divide-[#1A1D24]">
            {scopesToDisplay.map((s) => (
              <div key={s.key} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#F2F4F7]">{s.label}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#64748B] break-all">{s.scope}</p>
                </div>
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    s.granted ? 'text-[#B8F135]' : 'text-[#64748B]'
                  }`}
                >
                  {s.granted ? 'Granted' : effectiveStatus === 'connected' ? 'Not Granted' : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-label="OAuth Redirect Configuration"
          className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between gap-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-[#F2F4F7]">
              Authorized Redirect URI (Google Cloud Console)
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Register the callback URL below in your Google Cloud Console OAuth 2.0 Web Client
              under <strong className="text-[#CBD5E1]">Authorized redirect URIs</strong>. The server
              derives its <span className="font-mono text-[#CBD5E1]">redirect_uri</span> from{' '}
              <span className="font-mono text-[#CBD5E1]">APP_URL</span>.
            </p>

            <div className="mt-4 rounded-lg border border-[#1E222A] bg-[#090A0C] p-3 flex items-center justify-between gap-2">
              <code className="font-mono text-[11px] text-[#38BDF8] break-all">
                {effectiveConfig?.callbackUrl || callbackDisplayUrl}
              </code>
              <button
                type="button"
                aria-label="Copy OAuth callback URL"
                onClick={async () => {
                  const target = effectiveConfig?.callbackUrl || callbackDisplayUrl;
                  try {
                    await navigator.clipboard.writeText(target);
                    setCopiedCallback(true);
                    window.setTimeout(() => setCopiedCallback(false), 2000);
                  } catch {
                    // Clipboard unavailable
                  }
                }}
                className="rounded p-1.5 text-[#94A3B8] hover:text-[#F2F4F7] hover:bg-[#171B22] shrink-0 cursor-pointer"
              >
                {copiedCallback ? (
                  <Check className="h-3.5 w-3.5 text-[#B8F135]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[#64748B] border-t border-[#1A1D24] pt-3">
            Note: FitWeb keeps Demo Mode, manual records (<span className="font-mono">source: &quot;manual&quot;</span>),
            and Google Health records (<span className="font-mono">source: &quot;google_health&quot;</span>) strictly
            distinguishable and never overwrites manual entries.
          </p>
        </section>
      </div>
    </div>
  );
};
