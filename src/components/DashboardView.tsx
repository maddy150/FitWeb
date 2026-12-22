import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Database, Info, Scale } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDemoData } from '../contexts/DemoDataContext';
import {
  collectExcludedAuditRecords,
  mergeUserRecordsToDailyBiometrics,
} from '../services/firebase/validation';
import { formatMinutesAsHoursMinutes } from '../utils/biometrics';
import {
  buildPersonalAggregate,
  formatRecordSourceProvenance,
  isRecordRecoveryComplete,
  resolveDashboardMode,
  type DashboardDataMode,
} from '../utils/dashboardPersonal';
import { CircularGauge } from './CircularGauge';
import type { AppSectionId, DailyBiometricRecord } from '../types/health';

interface DashboardViewProps {
  onNavigate: (section: AppSectionId) => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
}

function getRecoveryColor(score: number): string {
  if (score >= 67) return '#B8F135';
  if (score >= 34) return '#F59E0B';
  return '#EF4444';
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  dataMode,
  onDataModeChange,
}) => {
  const { user, userBundle, dataLoading, authError } = useAuth();
  const { demoBundle } = useDemoData();
  const [timeframe, setTimeframe] = useState<7 | 14 | 30>(7);
  const [internalMode, setInternalMode] = useState<DashboardDataMode>('personal');

  const requestedMode = dataMode ?? internalMode;
  const setMode = (next: DashboardDataMode) => {
    if (onDataModeChange) {
      onDataModeChange(next);
    } else {
      setInternalMode(next);
    }
  };

  const personalRecords = useMemo(() => {
    if (!user || !userBundle) return [];
    return mergeUserRecordsToDailyBiometrics({
      profile: userBundle.profile,
      healthMetrics: userBundle.healthMetrics,
      sleepRecords: userBundle.sleepRecords,
      activityLogs: userBundle.activityLogs,
      workouts: userBundle.workouts,
      nutritionLogs: userBundle.nutritionLogs,
      bodyMeasurements: userBundle.bodyMeasurements ?? [],
    });
  }, [user, userBundle]);

  const demoRecords = useMemo(
    () => mergeUserRecordsToDailyBiometrics(demoBundle),
    [demoBundle]
  );

  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode,
  });
  const showingPersonal = effectiveMode === 'personal';

  const excludedAuditRecords = useMemo(() => {
    if (!showingPersonal || !userBundle) return [];
    return collectExcludedAuditRecords({
      healthMetrics: userBundle.healthMetrics,
      sleepRecords: userBundle.sleepRecords,
      activityLogs: userBundle.activityLogs,
      workouts: userBundle.workouts,
      nutritionLogs: userBundle.nutritionLogs,
      bodyMeasurements: userBundle.bodyMeasurements ?? [],
    });
  }, [showingPersonal, userBundle]);

  const activeAggregate = useMemo(
    () => buildPersonalAggregate(showingPersonal ? personalRecords : demoRecords, timeframe),
    [showingPersonal, personalRecords, demoRecords, timeframe]
  );

  const activeRecords: DailyBiometricRecord[] = activeAggregate.records;

  const rawLastSyncedAt = userBundle?.deviceConnection?.lastSyncedAt ?? '';
  const lastSyncedLabel = useMemo(() => {
    if (!rawLastSyncedAt) return 'Never';
    const ms = Date.parse(rawLastSyncedAt);
    if (!Number.isFinite(ms)) return rawLastSyncedAt;
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [rawLastSyncedAt]);

  const [selectedDate, setSelectedDate] = useState<string>('');

  useEffect(() => {
    if (activeRecords.length === 0) {
      if (selectedDate !== '') setSelectedDate('');
      return;
    }
    const exists = activeRecords.some((r) => r.date === selectedDate);
    if (!exists) {
      setSelectedDate(activeRecords[activeRecords.length - 1].date);
    }
  }, [activeRecords, selectedDate]);

  const selectedRecord: DailyBiometricRecord | null = useMemo(() => {
    if (activeRecords.length === 0) return null;
    return (
      activeRecords.find((r) => r.date === selectedDate) ??
      activeRecords[activeRecords.length - 1]
    );
  }, [activeRecords, selectedDate]);

  const chartData = useMemo(
    () =>
      activeRecords.map((r) => {
        const comp = r.completeness;
        return {
          date: r.date,
          label: r.label,
          hrv: comp && !comp.hasHrv ? null : r.hrvMs,
          rhr: comp && !comp.hasRhr ? null : r.rhrBpm,
          recovery: comp && !isRecordRecoveryComplete(r) ? null : r.recovery.score,
          strain: comp && !comp.hasActivity ? null : r.strainScore,
          deepHours:
            comp && !comp.hasSleepStages
              ? null
              : Number((r.sleepStages.deepMinutes / 60).toFixed(2)),
          remHours:
            comp && !comp.hasSleepStages
              ? null
              : Number((r.sleepStages.remMinutes / 60).toFixed(2)),
          lightHours:
            comp && !comp.hasSleepStages
              ? null
              : Number((r.sleepStages.lightMinutes / 60).toFixed(2)),
        };
      }),
    [activeRecords]
  );

  const hasAnySleepStageData = useMemo(
    () =>
      chartData.some(
        (d) => d.deepHours !== null || d.remHours !== null || d.lightHours !== null
      ),
    [chartData]
  );

  const hasAnyHrvRhrData = useMemo(
    () => chartData.some((d) => d.hrv !== null || d.rhr !== null),
    [chartData]
  );

  const selectedCompleteness = selectedRecord?.completeness;
  const recoveryComplete = selectedRecord ? isRecordRecoveryComplete(selectedRecord) : false;
  const missingRecoveryInputs: string[] = [];
  if (selectedCompleteness) {
    if (!selectedCompleteness.hasHrv) missingRecoveryInputs.push('HRV');
    if (!selectedCompleteness.hasRhr) missingRecoveryInputs.push('Resting HR');
    if (!selectedCompleteness.hasSleep) missingRecoveryInputs.push('Sleep');
  }

  const recoveryAccent =
    selectedRecord && recoveryComplete
      ? getRecoveryColor(selectedRecord.recovery.score)
      : '#F59E0B';

  const hasActivity = selectedRecord
    ? !selectedCompleteness || selectedCompleteness.hasActivity
    : false;
  const hasSleep = selectedRecord
    ? !selectedCompleteness || selectedCompleteness.hasSleep
    : false;
  const hasSleepStages = selectedRecord
    ? !selectedCompleteness || selectedCompleteness.hasSleepStages
    : false;

  const selectedProvenance = selectedRecord
    ? formatRecordSourceProvenance(selectedRecord)
    : null;

  const timeframeAvgRecoveryLabel =
    activeAggregate.avgRecovery !== null ? `${activeAggregate.avgRecovery}%` : '—';

  const timeframeAvgStrainLabel =
    activeAggregate.avgStrain !== null ? activeAggregate.avgStrain.toFixed(1) : '—';

  const isLoadingPersonal = showingPersonal && dataLoading && !userBundle;

  return (
    <div className="space-y-6">
      {/* Unambiguous Data Provenance Banner + Live/Demo Mode & Timeframe Controls */}
      <div className="flex flex-col gap-4 rounded-xl border border-[#1E222A] bg-[#101216] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Info
            className={`h-4 w-4 mt-0.5 shrink-0 ${
              showingPersonal ? 'text-[#B8F135]' : 'text-[#F59E0B]'
            }`}
            aria-hidden="true"
          />
          <div className="text-xs leading-relaxed text-[#CBD5E1]">
            {showingPersonal ? (
              <p>
                <span className="inline-flex items-center gap-1.5 mr-2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider bg-[#B8F135]/15 text-[#B8F135] border border-[#B8F135]/30">
                  Live Personal Data
                </span>
                Showing only your authenticated Firestore collections under{' '}
                <span className="font-mono text-[#94A3B8]">/users/{user!.uid.slice(0, 8)}…</span>{' '}
                ({personalRecords.length} recorded day{personalRecords.length === 1 ? '' : 's'} ·{' '}
                Last sync: <span className="font-mono text-[#E2E8F0]">{lastSyncedLabel}</span>).{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('devices')}
                  className="text-[#B8F135] hover:underline font-medium cursor-pointer"
                >
                  Connected Devices
                </button>
              </p>
            ) : user ? (
              <p>
                <span className="inline-flex items-center gap-1.5 mr-2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
                  Demonstration Mode — Interactive Session
                </span>
                Previewing in-memory demonstration dataset ({demoRecords.length} day
                {demoRecords.length === 1 ? '' : 's'} · edits reflect live across Dashboard,
                Analytics &amp; AI Coach). Your Firestore records remain untouched (
                {personalRecords.length} personal day{personalRecords.length === 1 ? '' : 's'}{' '}
                saved).{' '}
                <button
                  type="button"
                  onClick={() => setMode('personal')}
                  className="text-[#B8F135] hover:underline font-medium cursor-pointer"
                >
                  Return to Live Personal Data
                </button>
              </p>
            ) : (
              <p>
                <span className="inline-flex items-center gap-1.5 mr-2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
                  Demonstration Mode — Interactive Session
                </span>
                Displaying interactive in-memory demonstration telemetry ({demoRecords.length} day
                {demoRecords.length === 1 ? '' : 's'} · zero Firestore writes).{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('auth')}
                  className="text-[#B8F135] hover:underline font-medium cursor-pointer"
                >
                  Sign In or Register
                </button>{' '}
                to view and store your personal health records in Firestore.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          {user && (
            <div
              role="group"
              aria-label="Data source mode"
              className="flex items-center gap-1 rounded-lg bg-[#090A0C] p-1 border border-[#1E222A]"
            >
              <button
                type="button"
                aria-pressed={showingPersonal}
                onClick={() => setMode('personal')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  showingPersonal
                    ? 'bg-[#1A1F28] text-[#B8F135]'
                    : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                }`}
              >
                Live Personal
              </button>
              <button
                type="button"
                aria-pressed={!showingPersonal}
                onClick={() => setMode('demo')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  !showingPersonal
                    ? 'bg-[#1A1F28] text-[#F59E0B]'
                    : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                }`}
              >
                Demonstration
              </button>
            </div>
          )}

          <div
            role="group"
            aria-label="Timeframe window"
            className="flex items-center gap-1 rounded-lg bg-[#090A0C] p-1 border border-[#1E222A]"
          >
            {([7, 14, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                aria-pressed={timeframe === days}
                onClick={() => setTimeframe(days)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  timeframe === days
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

      {authError && (
        <div
          role="alert"
          className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3.5 text-xs text-[#FCA5A5]"
        >
          {authError}
        </div>
      )}

      {showingPersonal && excludedAuditRecords.length > 0 && (
        <div className="rounded-lg border border-[#242933] bg-[#0B0D10] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
          <span>
            <strong className="font-medium text-[#F59E0B]">
              {excludedAuditRecords.length} flagged/unverified record
              {excludedAuditRecords.length === 1 ? '' : 's'}
            </strong>{' '}
            preserved in Firestore and excluded from KPIs, baselines, and recovery calculations.
          </span>
          <button
            type="button"
            onClick={() => onNavigate('recovery')}
            className="font-medium text-[#CBD5E1] hover:text-[#B8F135] hover:underline cursor-pointer"
          >
            Review Provenance Audit
          </button>
        </div>
      )}

      {/* Loading State for Signed-In User */}
      {isLoadingPersonal && (
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-8">
          <p className="text-sm text-[#94A3B8]">
            Loading your personal Firestore health records...
          </p>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-24 rounded-lg bg-[#161920] animate-pulse" />
            ))}
          </div>
        </div>
      )}

      {/* Compact Notice Banner when Live Personal has 0 synced records (shared dashboard layout remains rendered below) */}
      {showingPersonal && !isLoadingPersonal && activeRecords.length === 0 && (
        <div
          data-testid="personal-empty-state"
          className="rounded-xl border border-[#1E222A] bg-[#101216] px-5 py-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <Database className="h-4 w-4 mt-0.5 text-[#B8F135] shrink-0" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-[#94A3B8]">
              <p className="font-semibold text-[#F2F4F7]">
                No synced health records yet in Live Personal Data
              </p>
              <p className="mt-0.5">
                Last sync: <span className="font-mono text-[#CBD5E1]">{lastSyncedLabel}</span> ·
                Manual health-data entry is disabled; sync Google Health in Connected Devices or
                preview the 7-day demonstration dataset.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="rounded-lg bg-[#B8F135] px-3.5 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] cursor-pointer whitespace-nowrap"
            >
              Connected Devices
            </button>
            <button
              type="button"
              onClick={() => setMode('demo')}
              className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2 text-xs font-medium text-[#F59E0B] hover:border-[#F59E0B] cursor-pointer whitespace-nowrap"
            >
              Switch to 7-Day Demo
            </button>
          </div>
        </div>
      )}

      {/* Unified Shared Dashboard Layout (identical structure for Demonstration & Live Personal) */}
      {!isLoadingPersonal && (
        <>
          {/* Primary Circular Metric Gauges + Period Averages */}
          <section
            aria-label="Daily Readiness Summary"
            className="grid grid-cols-1 gap-6 lg:grid-cols-12"
          >
            <div className="lg:col-span-8 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-5 border-b border-[#1A1D24]">
                <div>
                  <p className="text-xs text-[#94A3B8]">
                    {selectedRecord && selectedProvenance ? (
                      <>
                        Selected Day · {selectedRecord.date} · Source: {selectedProvenance.label} ·{' '}
                        <span className="text-[#CBD5E1]">{selectedProvenance.verificationLabel}</span>
                      </>
                    ) : (
                      `Live Personal · No synced biometric day selected · Last sync: ${lastSyncedLabel}`
                    )}
                  </p>
                  {selectedProvenance?.detailText && (
                    <p className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                      Origin detail: {selectedProvenance.detailText}
                      {selectedProvenance.originKind === 'google_health_manual'
                        ? ' · Non-wearable entry'
                        : ''}
                    </p>
                  )}
                  <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#F2F4F7]">
                    Daily Biometric Readiness
                  </h2>
                </div>
                {selectedRecord ? (
                  <label className="flex items-center gap-2 text-xs text-[#94A3B8]">
                    <span>Inspect date</span>
                    <select
                      value={selectedRecord.date}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="rounded-lg border border-[#242933] bg-[#090A0C] px-2.5 py-1.5 font-mono text-xs text-[#F2F4F7] focus:outline-none focus:border-[#B8F135]"
                    >
                      {activeRecords.map((r) => (
                        <option key={r.date} value={r.date}>
                          {r.label} (
                          {isRecordRecoveryComplete(r)
                            ? `${r.recovery.score}%`
                            : r.weightKg != null
                            ? `${r.weightKg} kg · Partial`
                            : 'Incomplete'}
                          )
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="rounded-lg border border-[#242933] bg-[#090A0C] px-2.5 py-1.5 font-mono text-xs text-[#64748B]">
                    No synced dates
                  </span>
                )}
              </div>

              <div className="mt-6 grid grid-cols-1 gap-8 sm:grid-cols-3">
                <CircularGauge
                  value={selectedRecord && recoveryComplete ? selectedRecord.recovery.score : 0}
                  max={100}
                  unit="%"
                  displayValue={selectedRecord && recoveryComplete ? undefined : '—'}
                  label="Recovery"
                  statusText={
                    !selectedRecord
                      ? 'Unavailable'
                      : recoveryComplete
                      ? selectedRecord.recovery.readinessState
                      : 'Incomplete Data'
                  }
                  accentColor={selectedRecord ? recoveryAccent : '#64748B'}
                  subtitle={
                    !selectedRecord
                      ? 'HRV — · RHR —'
                      : `HRV ${
                          selectedCompleteness && !selectedCompleteness.hasHrv
                            ? '—'
                            : `${selectedRecord.hrvMs} ms`
                        } · RHR ${
                          selectedCompleteness && !selectedCompleteness.hasRhr
                            ? '—'
                            : `${selectedRecord.rhrBpm} bpm`
                        }`
                  }
                />
                <CircularGauge
                  value={selectedRecord && hasActivity ? selectedRecord.strainScore : 0}
                  max={21}
                  displayValue={selectedRecord && hasActivity ? undefined : '—'}
                  label="Day Strain"
                  statusText={
                    !selectedRecord
                      ? 'Unavailable'
                      : !hasActivity
                      ? 'Not Logged'
                      : selectedRecord.strainScore >= 14
                      ? 'High Load'
                      : selectedRecord.strainScore >= 9
                      ? 'Moderate'
                      : 'Restorative'
                  }
                  accentColor={selectedRecord && hasActivity ? '#F8FAFC' : '#64748B'}
                  subtitle={
                    !selectedRecord
                      ? 'Sync via Connected Devices'
                      : hasActivity
                      ? `${
                          selectedRecord.activeCalories !== null
                            ? `${selectedRecord.activeCalories.toLocaleString()} active kcal`
                            : selectedRecord.totalEnergyKcal != null
                            ? `${selectedRecord.totalEnergyKcal.toLocaleString()} total kcal (TDEE)`
                            : 'Active kcal N/A'
                        } · ${selectedRecord.steps.toLocaleString()} steps`
                      : 'No activity synced for this date'
                  }
                />
                <CircularGauge
                  value={selectedRecord && hasSleep ? selectedRecord.sleepPerformancePct : 0}
                  max={100}
                  unit="%"
                  displayValue={selectedRecord && hasSleep ? undefined : '—'}
                  label="Sleep Performance"
                  statusText={
                    !selectedRecord
                      ? 'Unavailable'
                      : !hasSleep
                      ? 'Not Logged'
                      : hasSleepStages
                      ? `${selectedRecord.sleepStages.efficiencyPct}% Eff.`
                      : `${selectedRecord.sleepStages.efficiencyPct}% · No Stages`
                  }
                  accentColor={selectedRecord && hasSleep ? '#38BDF8' : '#64748B'}
                  subtitle={
                    !selectedRecord
                      ? 'No sleep synced'
                      : hasSleep
                      ? `${formatMinutesAsHoursMinutes(
                          selectedRecord.sleepActualMinutes
                        )} / ${formatMinutesAsHoursMinutes(selectedRecord.sleepTargetMinutes)}`
                      : 'No sleep record for this date'
                  }
                />
              </div>

              {selectedRecord && selectedRecord.weightKg != null && selectedProvenance && (
                <div className="mt-6 pt-4 border-t border-[#1A1D24] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-[#CBD5E1]">
                    <Scale className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                    <span>
                      Body Measurement on {selectedRecord.date}:{' '}
                      <strong className="font-mono text-[#F2F4F7]">
                        {selectedRecord.weightKg} kg
                      </strong>
                      {selectedRecord.bodyFatPct != null
                        ? ` · ${selectedRecord.bodyFatPct}% body fat`
                        : ''}
                      {selectedRecord.waistCm != null
                        ? ` · ${selectedRecord.waistCm} cm waist`
                        : ''}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#94A3B8]">
                    {selectedProvenance.label} · {selectedProvenance.verificationLabel}
                  </span>
                </div>
              )}
            </div>

            {/* Transparent Recovery Formula Breakdown */}
            <div className="lg:col-span-4 rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
              <div>
                <p className="text-xs text-[#94A3B8]">
                  Transparent Wellness Estimate · Non-Medical
                </p>
                <h3 className="mt-1 text-lg font-semibold text-[#F2F4F7]">
                  Recovery Formula Breakdown
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                  {!selectedRecord
                    ? 'Insufficient biometric data — no synced recovery inputs available yet. Missing metrics are never estimated.'
                    : recoveryComplete
                    ? `Weighted score for ${selectedRecord.label} computed from your baseline:`
                    : `Insufficient biometric data for ${selectedRecord.label}. Missing ${missingRecoveryInputs.join(', ')} — missing inputs are never estimated.`}
                </p>

                <div className="mt-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#CBD5E1]">HRV vs. Baseline (45%)</span>
                      <span className="font-mono text-[#B8F135] tabular-nums">
                        {!selectedRecord || (selectedCompleteness && !selectedCompleteness.hasHrv)
                          ? 'Unavailable'
                          : `+${selectedRecord.recovery.hrvContribution} pts (${selectedRecord.hrvMs} vs ${selectedRecord.baselineHrvMs} ms)`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#1A1D24] overflow-hidden">
                      <div
                        className="h-full bg-[#B8F135] rounded-full"
                        style={{
                          width:
                            !selectedRecord || (selectedCompleteness && !selectedCompleteness.hasHrv)
                              ? '0%'
                              : `${Math.min(
                                  100,
                                  (selectedRecord.recovery.hrvContribution / 45) * 100
                                )}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#CBD5E1]">Resting HR Delta (30%)</span>
                      <span className="font-mono text-[#F2F4F7] tabular-nums">
                        {!selectedRecord || (selectedCompleteness && !selectedCompleteness.hasRhr)
                          ? 'Unavailable'
                          : `+${selectedRecord.recovery.rhrContribution} pts (${selectedRecord.rhrBpm} vs ${selectedRecord.baselineRhrBpm} bpm)`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#1A1D24] overflow-hidden">
                      <div
                        className="h-full bg-[#E2E8F0] rounded-full"
                        style={{
                          width:
                            !selectedRecord || (selectedCompleteness && !selectedCompleteness.hasRhr)
                              ? '0%'
                              : `${Math.min(
                                  100,
                                  (selectedRecord.recovery.rhrContribution / 30) * 100
                                )}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#CBD5E1]">Sleep Performance (25%)</span>
                      <span className="font-mono text-[#38BDF8] tabular-nums">
                        {!selectedRecord || !hasSleep
                          ? 'Unavailable'
                          : `+${selectedRecord.recovery.sleepContribution} pts (${selectedRecord.sleepPerformancePct}%)`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#1A1D24] overflow-hidden">
                      <div
                        className="h-full bg-[#38BDF8] rounded-full"
                        style={{
                          width:
                            !selectedRecord || !hasSleep
                              ? '0%'
                              : `${Math.min(
                                  100,
                                  (selectedRecord.recovery.sleepContribution / 25) * 100
                                )}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-[#1A1D24] grid grid-cols-3 gap-4">
                <div>
                  <p className="text-[11px] text-[#94A3B8]">Computed Score</p>
                  <p
                    className="mt-0.5 font-mono text-lg font-semibold tabular-nums"
                    style={{ color: selectedRecord ? recoveryAccent : '#64748B' }}
                  >
                    {!selectedRecord
                      ? '—'
                      : recoveryComplete
                      ? `${selectedRecord.recovery.score}%`
                      : 'Incomplete'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#94A3B8]">{timeframe}D Avg</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold text-[#F2F4F7] tabular-nums">
                    {timeframeAvgRecoveryLabel}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#94A3B8]">{timeframe}D Strain</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold text-[#F2F4F7] tabular-nums">
                    {timeframeAvgStrainLabel}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Secondary KPI Summary Strip (including Body Measurements) */}
          <section
            aria-label="Period Aggregates"
            className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5"
          >
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-4">
              <p className="text-xs text-[#94A3B8]">{timeframe}D Avg HRV</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                {activeAggregate.avgHrvMs !== null ? (
                  <>
                    {activeAggregate.avgHrvMs}{' '}
                    <span className="text-xs font-normal text-[#94A3B8]">ms</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              {activeAggregate.avgHrvMs === null && (
                <p className="mt-1 text-[11px] font-mono text-[#64748B]">Unavailable</p>
              )}
            </div>
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-4">
              <p className="text-xs text-[#94A3B8]">{timeframe}D Avg Resting HR</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                {activeAggregate.avgRhrBpm !== null ? (
                  <>
                    {activeAggregate.avgRhrBpm}{' '}
                    <span className="text-xs font-normal text-[#94A3B8]">bpm</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              {activeAggregate.avgRhrBpm === null && (
                <p className="mt-1 text-[11px] font-mono text-[#64748B]">Unavailable</p>
              )}
            </div>
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-4">
              <p className="text-xs text-[#94A3B8]">{timeframe}D Avg Sleep</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                {activeAggregate.avgSleepHours !== null ? (
                  <>
                    {activeAggregate.avgSleepHours.toFixed(1)}{' '}
                    <span className="text-xs font-normal text-[#94A3B8]">hrs</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              {activeAggregate.avgSleepHours === null && (
                <p className="mt-1 text-[11px] font-mono text-[#64748B]">Unavailable</p>
              )}
            </div>
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-4">
              <p className="text-xs text-[#94A3B8]">{timeframe}D Avg Intake</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                {activeAggregate.avgNutritionCalories !== null ? (
                  <>
                    {activeAggregate.avgNutritionCalories.toLocaleString()}{' '}
                    <span className="text-xs font-normal text-[#94A3B8]">kcal</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              {activeAggregate.avgNutritionCalories === null && (
                <p className="mt-1 text-[11px] font-mono text-[#64748B]">Not logged</p>
              )}
            </div>
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-4 col-span-2 sm:col-span-1">
              <p className="text-xs text-[#94A3B8]">Latest Weight</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                {activeAggregate.latestWeightKg !== null ? (
                  <>
                    {activeAggregate.latestWeightKg}{' '}
                    <span className="text-xs font-normal text-[#94A3B8]">kg</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              <p className="mt-1 text-[11px] leading-snug font-mono text-[#64748B]">
                {activeAggregate.latestWeightKg !== null
                  ? `${activeAggregate.latestWeightDate} · ${activeAggregate.latestWeightSourceLabel}`
                  : 'Not logged'}
              </p>
            </div>
          </section>

          {/* Recharts Visualizations */}
          <section
            aria-label="Biometric Trend Charts"
            className="grid grid-cols-1 gap-6 lg:grid-cols-2"
          >
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    HRV &amp; Resting Heart Rate ({timeframe}D)
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    {hasAnyHrvRhrData
                      ? 'Daily morning autonomic recovery trend'
                      : 'No HRV or Resting HR records logged in this window yet'}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-[#B8F135]" aria-hidden="true" />
                    <span>HRV (ms)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-[#94A3B8]" aria-hidden="true" />
                    <span>RHR (bpm)</span>
                  </span>
                </div>
              </div>
              <div className="h-64 w-full" data-testid="hrv-rhr-chart">
                {hasAnyHrvRhrData ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={chartData}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="hrvGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#B8F135" stopOpacity={0.28} />
                          <stop offset="100%" stopColor="#B8F135" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="left"
                        domain={['auto', 'auto']}
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis yAxisId="right" orientation="right" domain={['auto', 'auto']} hide />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0D10',
                          borderColor: '#242933',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F2F4F7',
                        }}
                      />
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="hrv"
                        name="HRV (ms)"
                        stroke="#B8F135"
                        strokeWidth={2}
                        fill="url(#hrvGradient)"
                        connectNulls={false}
                      />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="rhr"
                        name="RHR (bpm)"
                        stroke="#94A3B8"
                        strokeWidth={2}
                        dot={{ r: 2.5, fill: '#94A3B8' }}
                        connectNulls={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[#242933] bg-[#0B0D10] p-6 text-center text-xs text-[#94A3B8]">
                    HRV &amp; Resting HR are unavailable in this {timeframe}D window. Sync wearable
                    or health telemetry in Connected Devices.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    Sleep Stages Architecture ({timeframe}D)
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    {hasAnySleepStageData
                      ? 'Hours across Deep, REM, and Light stages'
                      : 'Sleep stage breakdown unavailable for logged duration-only or empty records'}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-[#38BDF8]" aria-hidden="true" />
                    <span>Deep</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-[#818CF8]" aria-hidden="true" />
                    <span>REM</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-[#334155]" aria-hidden="true" />
                    <span>Light</span>
                  </span>
                </div>
              </div>
              <div className="h-64 w-full" data-testid="sleep-stages-chart">
                {hasAnySleepStageData ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0D10',
                          borderColor: '#242933',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F2F4F7',
                        }}
                      />
                      <Bar dataKey="deepHours" name="Deep (hrs)" stackId="sleep" fill="#38BDF8" />
                      <Bar dataKey="remHours" name="REM (hrs)" stackId="sleep" fill="#818CF8" />
                      <Bar
                        dataKey="lightHours"
                        name="Light (hrs)"
                        stackId="sleep"
                        fill="#334155"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[#242933] bg-[#0B0D10] p-6 text-center text-xs text-[#94A3B8]">
                    No sleep stage minutes synced yet in this window. Sync Google Health telemetry
                    or inspect Health Analytics for total sleep duration.
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Daily Telemetry Log Table */}
          <section className="rounded-xl border border-[#1E222A] bg-[#101216] overflow-hidden">
            <div className="px-6 py-4 border-b border-[#1A1D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#F2F4F7]">
                  Daily Biometric &amp; Body Log ({timeframe}D)
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Click any row to inspect its readiness dials above
                </p>
              </div>
              <span className="text-xs font-mono text-[#8A94A6] tabular-nums">
                {activeRecords.length} record{activeRecords.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E222A] text-xs font-medium text-[#94A3B8]">
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3">Source</th>
                    <th className="px-5 py-3">Primary Entry</th>
                    <th className="px-5 py-3 text-right">Recovery</th>
                    <th className="px-5 py-3 text-right">Strain</th>
                    <th className="px-5 py-3 text-right">Sleep</th>
                    <th className="px-5 py-3 text-right">HRV</th>
                    <th className="px-5 py-3 text-right">Weight</th>
                    <th className="px-5 py-3 text-right">Intake</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A1D24] text-sm">
                  {activeRecords.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-8 text-center text-xs text-[#94A3B8]">
                        No daily biometric records synced yet in Live Personal mode. Open{' '}
                        <button
                          type="button"
                          onClick={() => onNavigate('devices')}
                          className="text-[#B8F135] hover:underline font-medium cursor-pointer"
                        >
                          Connected Devices
                        </button>{' '}
                        to sync Google Health records.
                      </td>
                    </tr>
                  ) : (
                    [...activeRecords].reverse().map((row) => {
                      const isSelected = selectedRecord ? row.date === selectedRecord.date : false;
                      const rowComplete = isRecordRecoveryComplete(row);
                      const comp = row.completeness;
                      const rowProvenance = formatRecordSourceProvenance(row);
                      const primaryEntryText =
                        row.workoutTitle ??
                        (row.weightKg != null && (!comp || !comp.hasActivity)
                          ? 'Body Measurement Logged'
                          : 'Rest / Recovery Day');
                      return (
                        <tr
                          key={row.date}
                          onClick={() => setSelectedDate(row.date)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#171C24]' : 'hover:bg-[#14171D]'
                          }`}
                        >
                          <td className="px-5 py-3 font-mono text-xs text-[#F2F4F7] whitespace-nowrap">
                            {row.label}
                          </td>
                          <td className="px-5 py-3 text-xs text-[#94A3B8] whitespace-nowrap">
                            <span>{rowProvenance.label}</span>
                            <span className="block text-[11px] font-mono text-[#64748B]">
                              {rowProvenance.verificationLabel}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-xs text-[#CBD5E1] whitespace-nowrap">
                            {primaryEntryText}
                          </td>
                          <td
                            className="px-5 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap"
                            style={{
                              color: rowComplete ? getRecoveryColor(row.recovery.score) : '#F59E0B',
                            }}
                          >
                            {rowComplete ? `${row.recovery.score}%` : 'Incomplete'}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#F2F4F7] tabular-nums whitespace-nowrap">
                            {comp && !comp.hasActivity ? '—' : row.strainScore.toFixed(1)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#38BDF8] tabular-nums whitespace-nowrap">
                            {comp && !comp.hasSleep
                              ? '—'
                              : formatMinutesAsHoursMinutes(row.sleepActualMinutes)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#CBD5E1] tabular-nums whitespace-nowrap">
                            {comp && !comp.hasHrv ? '—' : `${row.hrvMs} ms`}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#F2F4F7] tabular-nums whitespace-nowrap">
                            {row.weightKg != null ? `${row.weightKg} kg` : '—'}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                            {comp && !comp.hasNutrition
                              ? '—'
                              : `${row.nutritionCalories.toLocaleString()} kcal`}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
