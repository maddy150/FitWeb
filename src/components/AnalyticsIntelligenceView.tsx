import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Database,
  Info,
  Scale,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useDemoData } from '../contexts/DemoDataContext';
import { collectExcludedAuditRecords } from '../services/firebase/validation';
import type { AppSectionId } from '../types/health';
import {
  buildAnalyticsTimelineFromUserRecords,
  computeActivityAndSleepIntelligence,
  computeNutritionAndBodySummary,
  computePersonalBaselines,
  computeRecoveryIntelligence,
  detectHealthAnomalies,
  filterTimelineByRange,
  type AnalyticsRangeMode,
} from '../utils/analyticsEngine';
import { formatMinutesAsHoursMinutes } from '../utils/biometrics';
import { resolveDashboardMode, type DashboardDataMode } from '../utils/dashboardPersonal';
import { MlIntelligencePanel } from './MlIntelligencePanel';

interface AnalyticsIntelligenceViewProps {
  onNavigate: (section: AppSectionId) => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
}

const TODAY_ISO = new Date().toISOString().slice(0, 10);

export const AnalyticsIntelligenceView: React.FC<AnalyticsIntelligenceViewProps> = ({
  onNavigate,
  dataMode = 'personal',
  onDataModeChange,
}) => {
  const { user, userBundle, dataLoading, authError } = useAuth();
  const { demoBundle } = useDemoData();

  const [rangeMode, setRangeMode] = useState<AnalyticsRangeMode>('7d');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [customStart, setCustomStart] = useState<string>('2026-12-07');
  const [customEnd, setCustomEnd] = useState<string>(TODAY_ISO);

  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode: dataMode,
  });
  const usingDemoData = effectiveMode === 'demo';

  const excludedAuditRecords = useMemo(() => {
    if (usingDemoData || !userBundle) return [];
    return collectExcludedAuditRecords({
      healthMetrics: userBundle.healthMetrics,
      sleepRecords: userBundle.sleepRecords,
      activityLogs: userBundle.activityLogs,
      workouts: userBundle.workouts,
      nutritionLogs: userBundle.nutritionLogs,
      bodyMeasurements: userBundle.bodyMeasurements ?? [],
    });
  }, [usingDemoData, userBundle]);

  const personalTimeline = useMemo(() => {
    if (!user || !userBundle) return [];
    return buildAnalyticsTimelineFromUserRecords({
      profile: userBundle.profile,
      healthMetrics: userBundle.healthMetrics,
      sleepRecords: userBundle.sleepRecords,
      activityLogs: userBundle.activityLogs,
      workouts: userBundle.workouts,
      nutritionLogs: userBundle.nutritionLogs,
      bodyMeasurements: userBundle.bodyMeasurements ?? [],
    });
  }, [user, userBundle]);

  const demoTimeline = useMemo(
    () => buildAnalyticsTimelineFromUserRecords(demoBundle),
    [demoBundle]
  );

  const hasPersonalData = Boolean(user && personalTimeline.length > 0);
  const activeTimeline = usingDemoData ? demoTimeline : personalTimeline;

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

  const profileForCalc = useMemo(() => {
    if (!usingDemoData && userBundle?.profile) {
      return {
        baselineHrvMs: userBundle.profile.baselineHrvMs,
        baselineRhrBpm: userBundle.profile.baselineRhrBpm,
        sleepTargetMinutes: userBundle.profile.sleepTargetMinutes,
      };
    }
    return {
      baselineHrvMs: demoBundle.profile.baselineHrvMs,
      baselineRhrBpm: demoBundle.profile.baselineRhrBpm,
      sleepTargetMinutes: demoBundle.profile.sleepTargetMinutes,
    };
  }, [usingDemoData, userBundle?.profile, demoBundle.profile]);

  const filtered = useMemo(() => {
    const defaultCustomStart =
      activeTimeline.length > 0 ? activeTimeline[0].date : customStart;
    const defaultCustomEnd =
      activeTimeline.length > 0 ? activeTimeline[activeTimeline.length - 1].date : customEnd;
    return filterTimelineByRange(activeTimeline, {
      mode: rangeMode,
      selectedDate: selectedDate || undefined,
      customStart: rangeMode === 'custom' ? customStart || defaultCustomStart : undefined,
      customEnd: rangeMode === 'custom' ? customEnd || defaultCustomEnd : undefined,
    });
  }, [activeTimeline, rangeMode, selectedDate, customStart, customEnd]);

  const inspectedDay = useMemo(() => {
    if (filtered.records.length === 0) return null;
    if (selectedDate) {
      const match = filtered.records.find((r) => r.date === selectedDate);
      if (match) return match;
    }
    return filtered.records[filtered.records.length - 1];
  }, [filtered.records, selectedDate]);

  const baselines = useMemo(
    () => computePersonalBaselines(activeTimeline, filtered.records),
    [activeTimeline, filtered.records]
  );

  const recoveryIntel = useMemo(
    () => computeRecoveryIntelligence(inspectedDay, baselines, profileForCalc),
    [inspectedDay, baselines, profileForCalc]
  );

  const activitySleepIntel = useMemo(
    () =>
      computeActivityAndSleepIntelligence(
        filtered.records,
        Math.max(1, filtered.windowDays),
        profileForCalc.sleepTargetMinutes
      ),
    [filtered.records, filtered.windowDays, profileForCalc.sleepTargetMinutes]
  );

  const nutritionBody = useMemo(
    () => computeNutritionAndBodySummary(filtered.records, activeTimeline),
    [filtered.records, activeTimeline]
  );

  const anomalies = useMemo(
    () =>
      detectHealthAnomalies(
        filtered.records,
        activeTimeline,
        baselines,
        profileForCalc.sleepTargetMinutes
      ),
    [filtered.records, activeTimeline, baselines, profileForCalc.sleepTargetMinutes]
  );

  const chartRows = useMemo(
    () =>
      filtered.records.map((r) => ({
        date: r.date,
        label: r.label,
        hrv: r.hrvMs,
        rhr: r.rhrBpm,
        sleepHours:
          r.sleepActualMinutes !== null ? Number((r.sleepActualMinutes / 60).toFixed(2)) : null,
        deepHours: r.sleepStages ? Number((r.sleepStages.deepMinutes / 60).toFixed(2)) : null,
        remHours: r.sleepStages ? Number((r.sleepStages.remMinutes / 60).toFixed(2)) : null,
        lightHours: r.sleepStages ? Number((r.sleepStages.lightMinutes / 60).toFixed(2)) : null,
        steps: r.steps,
        activeCalories: r.activeCalories,
        totalEnergyKcal: r.totalEnergyKcal,
        workoutDurationMin: r.workoutDurationMin,
        workoutCount: r.workoutCount,
        calories: r.nutritionCalories,
        protein: r.proteinGrams,
        carbs: r.carbsGrams,
        fat: r.fatGrams,
        weightKg: r.weightKg,
      })),
    [filtered.records]
  );

  const hasAnySleepStagesInWindow = useMemo(
    () => filtered.records.some((r) => r.sleepStages !== null),
    [filtered.records]
  );
  const hasAnySleepInWindow = useMemo(
    () => filtered.records.some((r) => r.sleepActualMinutes !== null),
    [filtered.records]
  );
  const hasAnyHrvRhrInWindow = useMemo(
    () => filtered.records.some((r) => r.hrvMs !== null || r.rhrBpm !== null),
    [filtered.records]
  );
  const hasAnyActivityInWindow = useMemo(
    () => filtered.records.some((r) => r.steps !== null || r.workoutCount > 0),
    [filtered.records]
  );
  const hasAnyNutritionInWindow = useMemo(
    () => filtered.records.some((r) => r.nutritionCalories !== null),
    [filtered.records]
  );
  const hasAnyWeightInWindow = useMemo(
    () => chartRows.some((r) => r.weightKg !== null),
    [chartRows]
  );

  if (user && dataLoading && !userBundle) {
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-8">
          <p className="text-sm text-[#94A3B8]">Loading your personal Firestore health analytics...</p>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-24 rounded-lg bg-[#161920] animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Data Source Provenance + Date Range Controls */}
      <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#1A1D24]">
          <div>
            <p className={`text-xs font-medium ${usingDemoData ? 'text-[#F59E0B]' : 'text-[#B8F135]'}`}>
              {usingDemoData
                ? 'Demonstration Mode — Interactive Session Data (Zero Firestore Writes)'
                : 'Live Personal Health Analytics · Authenticated Firestore Records'}
            </p>
            <h2 className="mt-1.5 font-display text-3xl font-bold text-[#F2F4F7]">
              Health Analytics &amp; Intelligence Engine
            </h2>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#94A3B8]">
              {usingDemoData
                ? user
                  ? 'Analyzing the in-memory demonstration dataset (including any entries added or edited this session). Your personal Firestore collections remain strictly isolated.'
                  : 'Sign in to analyze your own Firestore records. Currently analyzing the interactive demonstration dataset in memory.'
                : `Analyzing ${personalTimeline.length} recorded day${personalTimeline.length === 1 ? '' : 's'} from your private Firestore history (Last sync: ${lastSyncedLabel}). Missing metrics are never invented.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!usingDemoData && (
              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] whitespace-nowrap cursor-pointer"
              >
                <span>Connected Devices</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dashboard</span>
            </button>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3.5 text-xs text-[#FCA5A5]"
          >
            {authError}
          </div>
        )}

        {!usingDemoData && excludedAuditRecords.length > 0 && (
          <p className="mt-3 text-xs text-[#94A3B8]">
            <span className="font-medium text-[#F59E0B]">
              {excludedAuditRecords.length} flagged/unverified prefill record
              {excludedAuditRecords.length === 1 ? '' : 's'}
            </span>{' '}
            preserved in Firestore and excluded from Personal Historical Baselines and anomaly checks.
          </p>
        )}

        {/* Range Switcher + Date Picker */}
        <div className="mt-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="group"
            aria-label="Analytics timeframe"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E222A] bg-[#090A0C] p-1 w-fit"
          >
            {(
              [
                { id: '1d', label: 'Daily' },
                { id: '7d', label: '7-Day' },
                { id: '14d', label: '14-Day' },
                { id: '30d', label: '30-Day' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={rangeMode === opt.id}
                onClick={() => setRangeMode(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  rangeMode === opt.id
                    ? 'bg-[#1A1F28] text-[#B8F135]'
                    : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {rangeMode === 'custom' && (
              <>
                <label className="flex items-center gap-2 text-[#94A3B8]">
                  <span>From</span>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="rounded-lg border border-[#242933] bg-[#090A0C] px-2.5 py-1.5 font-mono text-xs text-[#F2F4F7]"
                  />
                </label>
                <label className="flex items-center gap-2 text-[#94A3B8]">
                  <span>To</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="rounded-lg border border-[#242933] bg-[#090A0C] px-2.5 py-1.5 font-mono text-xs text-[#F2F4F7]"
                  />
                </label>
              </>
            )}

            {filtered.records.length > 0 && (
              <label className="flex items-center gap-2 text-[#94A3B8]">
                <span>Inspect day</span>
                <select
                  value={inspectedDay?.date ?? ''}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="rounded-lg border border-[#242933] bg-[#090A0C] px-2.5 py-1.5 font-mono text-xs text-[#F2F4F7]"
                >
                  {filtered.records.map((r) => (
                    <option key={r.date} value={r.date}>
                      {r.label} ({r.date})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <span className="font-mono text-[#64748B] tabular-nums">
              {filtered.startDate} → {filtered.endDate} · {filtered.records.length} day(s)
            </span>
          </div>
        </div>

        {filtered.error && (
          <p role="alert" className="mt-4 text-xs text-[#FCA5A5]">
            {filtered.error}
          </p>
        )}

      </div>

      {/* Compact Notice when Live Personal has 0 synced records (shared analytics layout stays rendered below) */}
      {!usingDemoData && !hasPersonalData && (
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Database className="h-4 w-4 mt-0.5 text-[#B8F135] shrink-0" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-[#94A3B8]">
              <p className="font-semibold text-[#F2F4F7]">
                No synced historical records yet in Live Personal Data
              </p>
              <p className="mt-0.5">
                Last sync: <span className="font-mono text-[#CBD5E1]">{lastSyncedLabel}</span> ·
                Manual health-data entry is disabled; sync Google Health in Connected Devices or
                switch to the 7-day Demonstration dataset.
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
            {onDataModeChange && (
              <button
                type="button"
                onClick={() => onDataModeChange('demo')}
                className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2 text-xs font-medium text-[#F59E0B] hover:border-[#F59E0B] cursor-pointer whitespace-nowrap"
              >
                Switch to 7-Day Demo
              </button>
            )}
          </div>
        </div>
      )}

      {user && usingDemoData && (
        <div className="rounded-xl border border-[#F59E0B]/40 bg-[#1A1308] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#CBD5E1] flex items-center gap-2">
            <Info className="h-4 w-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
            <span>
              Viewing <strong className="text-[#F59E0B]">Demonstration Mode — Interactive Session Data</strong>. Your
              personal Firestore collections remain strictly separated and untouched.
            </span>
          </p>
          {onDataModeChange && (
            <button
              type="button"
              onClick={() => onDataModeChange('personal')}
              className="text-xs font-medium text-[#B8F135] hover:underline cursor-pointer"
            >
              Return to Live Personal Data
            </button>
          )}
        </div>
      )}

      {/* Unified Shared Analytics Layout (identical structure for Demonstration & Live Personal) */}
      <>
          {/* 1. Personal Baselines Strip */}
          <section aria-label="Personal Historical Baselines" className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#1A1D24]">
              <div>
                <h3 className="text-base font-semibold text-[#F2F4F7]">
                  Personal Historical Baselines
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Computed from recorded history (minimum 5 recorded days required per metric for reliable baseline comparisons)
                </p>
              </div>
              <span className="text-xs font-mono text-[#64748B]">
                {usingDemoData ? 'Demonstration History' : 'Personal Firestore History'}
              </span>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {(
                [
                  baselines.hrvMs,
                  baselines.rhrBpm,
                  baselines.sleepMinutes,
                  baselines.steps,
                  baselines.activityDurationMin,
                ] as const
              ).map((b) => (
                <div
                  key={b.metric}
                  className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4 flex flex-col justify-between"
                >
                  <div>
                    <p className="text-xs text-[#94A3B8]">{b.label}</p>
                    <p className="mt-1.5 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                      {b.mean === null
                        ? '—'
                        : b.metric === 'sleepMinutes'
                        ? formatMinutesAsHoursMinutes(b.mean)
                        : b.metric === 'steps'
                        ? b.mean.toLocaleString()
                        : `${b.mean} ${b.unit}`}
                    </p>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[#161920] text-[11px] font-mono">
                    {b.isSufficient ? (
                      <p className="text-[#CBD5E1]">
                        {b.sampleCount}d avg · Window:{' '}
                        <span
                          className={
                            b.deltaPct === null
                              ? 'text-[#94A3B8]'
                              : b.metric === 'rhrBpm'
                              ? b.delta! <= 0
                                ? 'text-[#B8F135]'
                                : 'text-[#F59E0B]'
                              : b.deltaPct >= 0
                              ? 'text-[#B8F135]'
                              : 'text-[#F59E0B]'
                          }
                        >
                          {b.deltaPct !== null
                            ? `${b.deltaPct > 0 ? '+' : ''}${b.deltaPct}%`
                            : 'No window data'}
                        </span>
                      </p>
                    ) : (
                      <p className="text-[#F59E0B]">
                        Insufficient history ({b.sampleCount}/{b.minRequired} days)
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 2. Transparent Recovery & Readiness + Activity & Sleep Intelligence */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-6 rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[#1A1D24]">
                  <div>
                    <p className="text-xs text-[#94A3B8]">
                      Selected Day · {recoveryIntel.date ?? 'None'} · Weighted 45 / 30 / 25 Model
                    </p>
                    <h3 className="mt-1 text-lg font-semibold text-[#F2F4F7]">
                      Recovery &amp; Readiness Estimate
                    </h3>
                  </div>
                  <div className="text-right">
                    <p
                      className="font-mono text-3xl font-bold tabular-nums"
                      style={{
                        color: !recoveryIntel.isComplete
                          ? '#F59E0B'
                          : (recoveryIntel.definitiveScore ?? 0) >= 67
                          ? '#B8F135'
                          : (recoveryIntel.definitiveScore ?? 0) >= 34
                          ? '#F59E0B'
                          : '#EF4444',
                      }}
                    >
                      {recoveryIntel.isComplete
                        ? `${recoveryIntel.definitiveScore}%`
                        : 'Incomplete'}
                    </p>
                    <p className="text-[11px] font-mono text-[#94A3B8]">
                      {recoveryIntel.isComplete
                        ? recoveryIntel.readinessState
                        : `${recoveryIntel.availableWeightPct}% inputs available`}
                    </p>
                  </div>
                </div>

                {!recoveryIntel.isComplete && (
                  <div className="mt-4 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs text-[#FDE68A]">
                    Incomplete recovery inputs — missing:{' '}
                    <strong>{recoveryIntel.missingComponents.join(', ')}</strong>. Missing metrics
                    are not invented.
                    {recoveryIntel.partialEstimateScore !== null && (
                      <span className="block mt-1 font-mono text-[11px]">
                        Partial normalized estimate from available inputs only:{' '}
                        {recoveryIntel.partialEstimateScore}% (not definitive)
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-5 space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[#CBD5E1] font-medium">HRV vs. Baseline (45% weight)</p>
                      <p className="text-[#64748B] font-mono">
                        {recoveryIntel.hrvComponent.available
                          ? `${recoveryIntel.hrvComponent.valueMs} ms vs. ${recoveryIntel.hrvComponent.baselineMs} ms (${recoveryIntel.hrvComponent.deltaPct! >= 0 ? '+' : ''}${recoveryIntel.hrvComponent.deltaPct}%)`
                          : 'Not recorded for this date'}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold text-[#B8F135] tabular-nums">
                      {recoveryIntel.hrvComponent.contributionPts !== null
                        ? `+${recoveryIntel.hrvComponent.contributionPts} / 45`
                        : '—'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[#CBD5E1] font-medium">Resting HR Delta (30% weight)</p>
                      <p className="text-[#64748B] font-mono">
                        {recoveryIntel.rhrComponent.available
                          ? `${recoveryIntel.rhrComponent.valueBpm} bpm vs. ${recoveryIntel.rhrComponent.baselineBpm} bpm (${recoveryIntel.rhrComponent.deltaBpm! >= 0 ? '+' : ''}${recoveryIntel.rhrComponent.deltaBpm} bpm)`
                          : 'Not recorded for this date'}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold text-[#F2F4F7] tabular-nums">
                      {recoveryIntel.rhrComponent.contributionPts !== null
                        ? `+${recoveryIntel.rhrComponent.contributionPts} / 30`
                        : '—'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[#CBD5E1] font-medium">Sleep Performance (25% weight)</p>
                      <p className="text-[#64748B] font-mono">
                        {recoveryIntel.sleepComponent.available
                          ? `${formatMinutesAsHoursMinutes(recoveryIntel.sleepComponent.sleepMinutes!)} (${recoveryIntel.sleepComponent.sleepPerformancePct}%)`
                          : 'Not recorded for this date'}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
                      {recoveryIntel.sleepComponent.contributionPts !== null
                        ? `+${recoveryIntel.sleepComponent.contributionPts} / 25`
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-[#1A1D24] space-y-1.5 text-[11px] text-[#94A3B8]">
                <p>{recoveryIntel.explanation}</p>
                <p className="text-[#64748B]">{recoveryIntel.disclaimer}</p>
              </div>
            </div>

            {/* Activity & Sleep Intelligence Grid */}
            <div className="lg:col-span-6 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="pb-4 border-b border-[#1A1D24]">
                <p className="text-xs text-[#94A3B8]">
                  Window Intelligence · {filtered.records.length} recorded day(s)
                </p>
                <h3 className="mt-1 text-lg font-semibold text-[#F2F4F7]">
                  Activity &amp; Sleep Intelligence
                </h3>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Activity Consistency</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#B8F135] tabular-nums">
                    {activitySleepIntel.consistencySufficient &&
                    activitySleepIntel.weeklyConsistencyPct !== null
                      ? `${activitySleepIntel.weeklyConsistencyPct}%`
                      : 'Insufficient'}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.evaluatedDaysCount > 0
                      ? `${activitySleepIntel.activeDaysCount} of ${activitySleepIntel.evaluatedDaysCount} logged days active`
                      : 'No activity logs in range'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Average Daily Steps</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                    {activitySleepIntel.avgDailySteps !== null
                      ? activitySleepIntel.avgDailySteps.toLocaleString()
                      : '—'}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.stepsSampleCount} day(s) recorded
                  </p>
                </div>

                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Sleep Regularity</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#38BDF8] tabular-nums">
                    {activitySleepIntel.sleepRegularitySufficient &&
                    activitySleepIntel.sleepRegularityScore !== null
                      ? `${activitySleepIntel.sleepRegularityScore}/100`
                      : 'Insufficient'}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.sleepDurationStdDevMin !== null
                      ? `±${activitySleepIntel.sleepDurationStdDevMin} min variation (${activitySleepIntel.sleepSampleCount} nights)`
                      : 'Need ≥ 3 nights'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Cumulative Sleep Debt</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                    {activitySleepIntel.sleepDebtSufficient &&
                    activitySleepIntel.sleepDebtMinutes !== null
                      ? formatMinutesAsHoursMinutes(activitySleepIntel.sleepDebtMinutes)
                      : 'Insufficient'}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.sleepSampleCount > 0
                      ? `vs. ${formatMinutesAsHoursMinutes(profileForCalc.sleepTargetMinutes)} nightly target`
                      : 'No sleep logs in range'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Workout Frequency &amp; Load</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                    {activitySleepIntel.workoutCount} sessions
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.totalWorkoutDurationMin} min total
                    {activitySleepIntel.workoutsPerWeek !== null
                      ? ` · ${activitySleepIntel.workoutsPerWeek}/wk`
                      : ''}
                  </p>
                </div>

                <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4">
                  <p className="text-xs text-[#94A3B8]">Activity Change Over Time</p>
                  <div className="mt-1 flex items-center gap-2 font-mono text-lg font-semibold tabular-nums">
                    {activitySleepIntel.activityChangeStepsPct !== null ? (
                      <>
                        {activitySleepIntel.activityChangeStepsPct >= 0 ? (
                          <TrendingUp className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                        ) : (
                          <TrendingDown className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                        )}
                        <span
                          className={
                            activitySleepIntel.activityChangeStepsPct >= 0
                              ? 'text-[#B8F135]'
                              : 'text-[#F59E0B]'
                          }
                        >
                          {activitySleepIntel.activityChangeStepsPct > 0 ? '+' : ''}
                          {activitySleepIntel.activityChangeStepsPct}% steps
                        </span>
                      </>
                    ) : (
                      <span className="text-[#64748B] text-base">Need ≥ 4 days</span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] font-mono text-[#64748B]">
                    {activitySleepIntel.activityChangeComparisonLabel ?? 'Compare halves of range'}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Interactive Trend Charts Grid */}
          <section aria-label="Trend Charts" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* HRV & RHR Trends */}
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    HRV &amp; Resting Heart Rate Trends
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Autonomic recovery markers across selected range
                  </p>
                </div>
                <span className="text-xs font-mono text-[#64748B]">ms / bpm</span>
              </div>
              {hasAnyHrvRhrInWindow ? (
                <div className="h-64 w-full" data-testid="analytics-hrv-rhr-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartRows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <defs>
                        <linearGradient id="analyticsHrvGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#B8F135" stopOpacity={0.28} />
                          <stop offset="100%" stopColor="#B8F135" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="left" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="right" orientation="right" hide />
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
                        fill="url(#analyticsHrvGrad)"
                        connectNulls={false}
                      />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="rhr"
                        name="Resting HR (bpm)"
                        stroke="#94A3B8"
                        strokeWidth={2}
                        dot={{ r: 2.5, fill: '#94A3B8' }}
                        connectNulls={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center rounded-lg border border-dashed border-[#1E222A] text-xs text-[#64748B]">
                  No HRV or resting heart rate logs recorded in this date range.
                </div>
              )}
            </div>

            {/* Sleep Duration & Stages (Stages ONLY when available) */}
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    {hasAnySleepStagesInWindow
                      ? 'Sleep Duration & Stage Architecture'
                      : 'Sleep Duration (Stages Unavailable)'}
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    {hasAnySleepStagesInWindow
                      ? 'Deep, REM, and Light sleep hours per night'
                      : 'Total nightly hours logged without sleep-stage breakdown'}
                  </p>
                </div>
                <span className="text-xs font-mono text-[#64748B]">hrs</span>
              </div>
              {hasAnySleepInWindow ? (
                <div className="h-64 w-full" data-testid="analytics-sleep-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    {hasAnySleepStagesInWindow ? (
                      <BarChart data={chartRows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0B0D10',
                            borderColor: '#242933',
                            borderRadius: '8px',
                            fontSize: '12px',
                            color: '#F2F4F7',
                          }}
                        />
                        <Bar dataKey="deepHours" name="Deep (hrs)" stackId="s" fill="#38BDF8" />
                        <Bar dataKey="remHours" name="REM (hrs)" stackId="s" fill="#818CF8" />
                        <Bar dataKey="lightHours" name="Light (hrs)" stackId="s" fill="#334155" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    ) : (
                      <BarChart data={chartRows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0B0D10',
                            borderColor: '#242933',
                            borderRadius: '8px',
                            fontSize: '12px',
                            color: '#F2F4F7',
                          }}
                        />
                        <Bar dataKey="sleepHours" name="Total Sleep (hrs)" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center rounded-lg border border-dashed border-[#1E222A] text-xs text-[#64748B]">
                  No sleep records logged in this date range.
                </div>
              )}
            </div>

            {/* Daily Steps & Workout Duration */}
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    Daily Steps &amp; Workout Duration
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Step volume and logged training minutes
                  </p>
                </div>
                <span className="text-xs font-mono text-[#64748B]">steps / min</span>
              </div>
              {hasAnyActivityInWindow ? (
                <div className="h-64 w-full" data-testid="analytics-activity-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartRows} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="left" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="right" orientation="right" hide />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0D10',
                          borderColor: '#242933',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F2F4F7',
                        }}
                      />
                      <Bar yAxisId="left" dataKey="steps" name="Daily Steps" fill="#1E293B" radius={[4, 4, 0, 0]} />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="workoutDurationMin"
                        name="Workout (min)"
                        stroke="#B8F135"
                        strokeWidth={2}
                        dot={{ r: 2.5, fill: '#B8F135' }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center rounded-lg border border-dashed border-[#1E222A] text-xs text-[#64748B]">
                  No daily step logs or workouts recorded in this date range.
                </div>
              )}
            </div>

            {/* Calories Consumed & Macronutrient Breakdown */}
            <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    Calories &amp; Nutritional Breakdown
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    {nutritionBody.avgCalories !== null
                      ? `Avg ${nutritionBody.avgCalories.toLocaleString()} kcal · P ${nutritionBody.proteinCaloriePct ?? 0}% / C ${nutritionBody.carbsCaloriePct ?? 0}% / F ${nutritionBody.fatCaloriePct ?? 0}%`
                      : 'Daily calorie intake and macro balance'}
                  </p>
                </div>
                <span className="text-xs font-mono text-[#64748B]">kcal / g</span>
              </div>
              {hasAnyNutritionInWindow ? (
                <div className="h-64 w-full" data-testid="analytics-nutrition-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartRows} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0D10',
                          borderColor: '#242933',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F2F4F7',
                        }}
                      />
                      <Bar dataKey="calories" name="Calories (kcal)" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center rounded-lg border border-dashed border-[#1E222A] text-xs text-[#64748B]">
                  No nutrition logs recorded in this date range.
                </div>
              )}
            </div>
          </section>

          {/* 4. Weight & Body Measurements + Anomaly Detection */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Weight & Body Measurement Changes */}
            <div className="lg:col-span-5 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="flex items-start justify-between gap-2 pb-4 border-b border-[#1A1D24]">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7] flex items-center gap-2">
                    <Scale className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                    <span>Weight &amp; Body Measurements</span>
                  </h3>
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    {nutritionBody.latestWeightKg !== null
                      ? `Latest: ${nutritionBody.latestWeightKg} kg${
                          nutritionBody.weightDeltaKg !== null
                            ? ` (${nutritionBody.weightDeltaKg > 0 ? '+' : ''}${nutritionBody.weightDeltaKg} kg change)`
                            : ''
                        }`
                      : 'No weight logs recorded yet'}
                  </p>
                </div>
                {nutritionBody.latestBodyFatPct !== null && (
                  <span className="font-mono text-xs text-[#CBD5E1] tabular-nums">
                    {nutritionBody.latestBodyFatPct}% BF
                    {nutritionBody.latestWaistCm !== null ? ` · ${nutritionBody.latestWaistCm} cm` : ''}
                  </span>
                )}
              </div>

              {hasAnyWeightInWindow ? (
                <div className="mt-4 h-56 w-full" data-testid="analytics-weight-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid stroke="#1A1D24" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis domain={['auto', 'auto']} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B0D10',
                          borderColor: '#242933',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F2F4F7',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="weightKg"
                        name="Weight (kg)"
                        stroke="#B8F135"
                        strokeWidth={2}
                        dot={{ r: 3, fill: '#B8F135' }}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="mt-4 h-56 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[#1E222A] p-4 text-center">
                  <p className="text-xs text-[#64748B]">
                    No weight measurements synced in this range.
                  </p>
                  {!usingDemoData && (
                    <button
                      type="button"
                      onClick={() => onNavigate('devices')}
                      className="rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-1.5 text-xs font-medium text-[#B8F135] hover:border-[#B8F135] cursor-pointer"
                    >
                      Open Connected Devices
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Anomaly Detection & Personal Insights */}
            <div className="lg:col-span-7 rounded-xl border border-[#1E222A] bg-[#101216] p-6">
              <div className="pb-4 border-b border-[#1A1D24] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">
                    Anomaly Detection &amp; Pattern Insights
                  </h3>
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    Deterministic deviations vs. your own historical baselines (not a medical diagnosis)
                  </p>
                </div>
                <span className="font-mono text-xs text-[#64748B] tabular-nums">
                  {anomalies.length} finding(s)
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {anomalies.length === 0 ? (
                  <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-4 text-xs text-[#94A3B8]">
                    {baselines.hrvMs.isSufficient ||
                    baselines.rhrBpm.isSufficient ||
                    baselines.steps.isSufficient
                      ? 'No significant negative deviations detected against your personal baselines in this window.'
                      : 'Insufficient historical baseline data yet (need at least 5 recorded days per metric to flag deviations reliably).'}
                  </div>
                ) : (
                  anomalies.map((insight) => (
                    <div
                      key={insight.id}
                      className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 flex items-start gap-3"
                    >
                      <AlertTriangle
                        className={`h-4 w-4 mt-0.5 shrink-0 ${
                          insight.severity === 'attention' ? 'text-[#F59E0B]' : 'text-[#38BDF8]'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#F2F4F7]">{insight.title}</p>
                          <span className="font-mono text-[11px] text-[#64748B]">
                            {insight.comparisonPeriod}
                          </span>
                        </div>
                        <p className="text-xs text-[#CBD5E1]">{insight.observation}</p>
                        <p className="font-mono text-xs text-[#B8F135] tabular-nums">
                          {insight.supportingValues}
                        </p>
                        <p className="text-[11px] text-[#64748B]">{insight.disclaimer}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* 5. Hybrid Global + Personal ML Intelligence */}
          <MlIntelligencePanel
            usingDemoData={usingDemoData}
            user={user}
            demoBundle={demoBundle}
            dataRevisionKey={`${effectiveMode}:${user?.uid ?? 'anon'}:${activeTimeline.length}:${
              activeTimeline.length > 0 ? activeTimeline[activeTimeline.length - 1].date : 'empty'
            }:${excludedAuditRecords.length}`}
          />
      </>
    </div>
  );
};
