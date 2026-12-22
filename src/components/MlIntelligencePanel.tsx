import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  ChevronRight,
  GitBranch,
  Info,
  Layers,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { DemoDashboardBundle } from '../utils/biometrics';
import type { HybridMlInsightsResponse, VariantInferenceResult } from '../types/ml';

interface MlIntelligencePanelProps {
  usingDemoData: boolean;
  user: User | null;
  demoBundle: DemoDashboardBundle;
  dataRevisionKey: string;
}

const VARIANT_LABELS: Record<string, string> = {
  full_biometric_hrv: 'Full Biometric + HRV',
  activity_sleep_stages: 'Activity + Sleep Stages',
  cardio_activity_sleep: 'Cardio + Activity + Sleep',
  energy_activity_sleep: 'Energy + Activity + Sleep',
  core_activity_sleep: 'Core Activity + Sleep',
};

const STAGE_LABELS: Record<HybridMlInsightsResponse['weighting']['stage'], string> = {
  cold_start: 'Cold Start',
  early_adaptation: 'Early Adaptation',
  growing_history: 'Growing History',
  personalized: 'Personalized Lead',
};

export const MlIntelligencePanel: React.FC<MlIntelligencePanelProps> = ({
  usingDemoData,
  user,
  demoBundle,
  dataRevisionKey,
}) => {
  const [data, setData] = useState<HybridMlInsightsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVariantName, setSelectedVariantName] = useState<string>('');
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadInsights() {
      // Never request demo ML outputs when in signed-out Personal mode.
      if (!usingDemoData && !user) {
        setData(null);
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        let body: Record<string, unknown>;

        if (usingDemoData) {
          body = {
            mode: 'demo',
            demoSnapshot: demoBundle,
          };
        } else {
          const token = await user!.getIdToken();
          headers.Authorization = `Bearer ${token}`;
          body = {
            mode: 'personal',
          };
        }

        const resp = await fetch('/api/ml/insights', {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });

        const payload = await resp.json().catch(() => null);
        if (!resp.ok) {
          const msg =
            payload && typeof payload.error === 'string'
              ? payload.error
              : `Failed to load hybrid ML insights (${resp.status}).`;
          throw new Error(msg);
        }

        if (!cancelled) {
          const parsed = payload as HybridMlInsightsResponse;
          setData(parsed);
          setSelectedVariantName((prev) =>
            prev && parsed.executedVariants.some((v) => v.variantName === prev)
              ? prev
              : parsed.selectedPrimaryVariant ?? ''
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load hybrid ML insights.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadInsights();
    return () => {
      cancelled = true;
    };
  }, [usingDemoData, user, demoBundle, dataRevisionKey, reloadNonce]);

  const activeVariant: VariantInferenceResult | null = useMemo(() => {
    if (!data || data.executedVariants.length === 0) return null;
    return (
      data.executedVariants.find((v) => v.variantName === selectedVariantName) ??
      data.executedVariants.find((v) => v.variantName === data.selectedPrimaryVariant) ??
      data.executedVariants[0]
    );
  }, [data, selectedVariantName]);

  if (!usingDemoData && !user) {
    return (
      <section
        className="rounded-xl border border-[#1E222A] bg-[#101216] p-6"
        data-testid="ml-intelligence-panel"
      >
        <div className="flex items-start gap-3">
          <Brain className="h-5 w-5 text-[#64748B] mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-[#F2F4F7]">
              Hybrid Global + Personal ML Intelligence
            </h3>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Sign in to evaluate your personal health records against the trained global research-cohort models and personal robust baselines. Live Personal mode never falls back to demonstration data.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 space-y-5"
      data-testid="ml-intelligence-panel"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#1A1D24]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Brain className="h-5 w-5 text-[#B8F135]" aria-hidden="true" />
            <h3 className="text-base font-semibold text-[#F2F4F7]">
              Hybrid Global + Personal ML Intelligence
            </h3>
            {data && (
              <span
                className={`text-[11px] font-mono uppercase tracking-wide ${
                  data.status === 'ok'
                    ? 'text-[#B8F135]'
                    : data.status === 'partial'
                    ? 'text-[#38BDF8]'
                    : 'text-[#F59E0B]'
                }`}
              >
                · {data.status.replace('_', ' ')}
              </span>
            )}
          </div>
          <p className="text-xs text-[#94A3B8]">
            K-Means archetypes &amp; Isolation Forest scores (LifeSnaps / PMData research cohorts — never medical norms) combined with personal robust median/MAD baselines.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#0B0D10] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#B8F135] hover:text-[#F2F4F7] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{loading ? 'Running models...' : 'Refresh ML'}</span>
        </button>
      </div>

      {/* Simulated Demo Warning Banner */}
      {usingDemoData && (
        <div
          className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-4 py-3 flex items-start gap-2.5"
          data-testid="ml-demo-banner"
        >
          <ShieldAlert className="h-4 w-4 text-[#F59E0B] mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-xs text-[#FCD34D]">
            <span className="font-semibold">Simulated Demonstration ML Output:</span> Trained global models are running strictly on FitWeb&apos;s demonstration dataset (zero Firestore reads). Never treat demo results as personal health findings.
          </p>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="rounded-lg border border-[#F59E0B]/40 bg-[#0B0D10] p-4 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-[#F59E0B] mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-xs text-[#CBD5E1]">{error}</p>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !data && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-28 rounded-lg bg-[#161920] animate-pulse" />
          ))}
        </div>
      )}

      {/* Insufficient Data State */}
      {!loading && data && data.status === 'insufficient_data' && (
        <div className="rounded-lg border border-dashed border-[#242933] bg-[#0B0D10] p-5 space-y-2">
          <p className="text-sm font-medium text-[#F2F4F7]">{data.statusMessage}</p>
          <p className="text-xs text-[#94A3B8]">
            Sync verified wearable data or log daily health metrics to unlock global cohort inference and personal baselines (minimum 5 days for personal baselines, 10 complete days for Within-Person Isolation Forest, 30 days for personal ML readiness).
          </p>
        </div>
      )}

      {/* Active ML Results */}
      {data && data.status !== 'insufficient_data' && (
        <>
          {/* Hybrid Weighting Bar + Provenance Counts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F2F4F7]">
                  Hybrid Influence Weighting · {STAGE_LABELS[data.weighting.stage]}
                </span>
                <span className="font-mono text-xs tabular-nums">
                  <span className="text-[#B8F135]">Personal {data.weighting.personalInfluencePct}%</span>
                  <span className="text-[#475569]"> / </span>
                  <span className="text-[#38BDF8]">Global {data.weighting.globalInfluencePct}%</span>
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#1A1D24] overflow-hidden flex">
                <div
                  className="h-full bg-[#B8F135] transition-all"
                  style={{ width: `${data.weighting.personalInfluencePct}%` }}
                />
                <div
                  className="h-full bg-[#38BDF8] transition-all"
                  style={{ width: `${data.weighting.globalInfluencePct}%` }}
                />
              </div>
              <p className="text-[11px] text-[#94A3B8]">{data.weighting.rationale}</p>
            </div>

            <div className="lg:col-span-5 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#F2F4F7]">Analyzed History</span>
                <span className="font-mono text-xs text-[#B8F135] tabular-nums">
                  {data.historyDaysTotal} day(s)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-[#94A3B8] font-mono tabular-nums">
                <span>Wearable: {data.provenanceSummary.verifiedWearableDays}</span>
                <span>User logged: {data.provenanceSummary.userLoggedDays}</span>
                <span>Demo: {data.provenanceSummary.demonstrationDays}</span>
                <span>Excluded audit: {data.provenanceSummary.excludedAuditCount}</span>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Personal ML Gate: {data.personal.personalModelReady ? 'Ready' : `${data.personal.totalDaysAnalyzed}/${data.personal.personalModelMinDays} days`}
              </p>
            </div>
          </div>

          {/* Compatible Variant Selector */}
          {data.executedVariants.length > 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-[#CBD5E1]">
                  <Layers className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                  <span>Executed Global Model Variants ({data.executedVariants.length})</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.executedVariants.map((variant) => {
                    const isSelected = activeVariant?.variantName === variant.variantName;
                    return (
                      <button
                        key={variant.variantName}
                        type="button"
                        onClick={() => setSelectedVariantName(variant.variantName)}
                        className={`rounded-lg border px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#B8F135] bg-[#B8F135]/10 text-[#B8F135]'
                            : 'border-[#242933] bg-[#0B0D10] text-[#94A3B8] hover:text-[#F2F4F7]'
                        }`}
                      >
                        {VARIANT_LABELS[variant.variantName] ?? variant.variantName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeVariant && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  {/* Global K-Means Archetype */}
                  <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wide text-[#38BDF8]">
                        Global K-Means Cohort
                      </span>
                      <span className="text-[11px] font-mono text-[#64748B]">
                        {activeVariant.globalCluster.date}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#F2F4F7]">
                      Cluster #{activeVariant.globalCluster.clusterId}: {activeVariant.globalCluster.label}
                    </p>
                    <p className="text-xs text-[#94A3B8]">
                      Similarity <span className="font-mono text-[#F2F4F7] tabular-nums">{activeVariant.globalCluster.similarityScorePct}%</span> · Cohort share{' '}
                      <span className="font-mono text-[#CBD5E1] tabular-nums">{activeVariant.globalCluster.trainSharePct}%</span>
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {activeVariant.globalCluster.isWithinCohortCore
                        ? 'Inside typical 95% research-cohort radius.'
                        : 'Outside typical 95% research-cohort radius.'}{' '}
                      Trained on {activeVariant.trainRows.toLocaleString()} rows ({activeVariant.trainParticipants} participants).
                    </p>
                    <div className="pt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-[#CBD5E1]">
                      {activeVariant.globalCluster.topDrivers.slice(0, 3).map((d) => (
                        <span key={d.feature}>
                          {d.feature} {d.direction === 'above_median' ? '↑' : '↓'}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Global Isolation Forest */}
                  <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wide text-[#38BDF8]">
                        Global Isolation Forest
                      </span>
                      <span
                        className={`text-[11px] font-mono uppercase ${
                          activeVariant.globalAnomaly.isAnomalous ? 'text-[#F59E0B]' : 'text-[#B8F135]'
                        }`}
                      >
                        {activeVariant.globalAnomaly.severity}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-mono font-semibold text-[#F2F4F7] tabular-nums">
                        p{activeVariant.globalAnomaly.percentileRankEstimate}
                      </span>
                      <span className="text-xs text-[#94A3B8]">
                        cohort percentile · decision {activeVariant.globalAnomaly.decisionFunction}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      Evaluated {activeVariant.globalAnomaly.date} across {activeVariant.features.length} features ({activeVariant.eligibleDaysCount} eligible day(s)).
                    </p>
                    <div className="space-y-1 pt-1">
                      {activeVariant.globalAnomaly.topContributors.slice(0, 3).map((c) => (
                        <div key={c.feature} className="flex items-center justify-between text-[11px]">
                          <span className="text-[#CBD5E1]">{c.label}</span>
                          <span className="font-mono text-[#94A3B8] tabular-nums">
                            {c.value} {c.unit} ({c.scaledValue >= 0 ? '+' : ''}
                            {c.scaledValue} IQR)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Within-Person Isolation Forest */}
                  <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wide text-[#B8F135]">
                        Within-Person IF
                      </span>
                      <span
                        className={`text-[11px] font-mono uppercase ${
                          !activeVariant.withinPersonAnomaly
                            ? 'text-[#64748B]'
                            : activeVariant.withinPersonAnomaly.isAnomalous
                            ? 'text-[#F59E0B]'
                            : 'text-[#B8F135]'
                        }`}
                      >
                        {activeVariant.withinPersonAnomaly
                          ? activeVariant.withinPersonAnomaly.severity
                          : 'deferred'}
                      </span>
                    </div>
                    {activeVariant.withinPersonAnomaly ? (
                      <>
                        <div className="flex items-baseline gap-2">
                          <span className="text-lg font-mono font-semibold text-[#F2F4F7] tabular-nums">
                            p{activeVariant.withinPersonAnomaly.percentileRankEstimate}
                          </span>
                          <span className="text-xs text-[#94A3B8]">
                            vs personal center · decision {activeVariant.withinPersonAnomaly.decisionFunction}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#64748B]">
                          Evaluated {activeVariant.withinPersonAnomaly.date} using {activeVariant.withinPersonStatus.actualDays} complete day(s).
                        </p>
                        <div className="space-y-1 pt-1">
                          {activeVariant.withinPersonAnomaly.topContributors.slice(0, 3).map((c) => (
                            <div key={c.feature} className="flex items-center justify-between text-[11px]">
                              <span className="text-[#CBD5E1]">{c.label}</span>
                              <span className="font-mono text-[#94A3B8] tabular-nums">
                                {c.value} {c.unit} ({c.scaledValue >= 0 ? '+' : ''}
                                {c.scaledValue}z)
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-xs text-[#CBD5E1]">
                          {activeVariant.withinPersonStatus.actualDays}/{activeVariant.withinPersonStatus.requiredDays} complete days available
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          {activeVariant.withinPersonStatus.reason}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Personal Robust Baselines & Deviations + Exploratory Relationships */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Personal Robust Baselines */}
            <div className="lg:col-span-7 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
                  <h4 className="text-xs font-semibold text-[#F2F4F7]">
                    Personal Robust Baselines (Median / MAD)
                  </h4>
                </div>
                <span className="text-[11px] font-mono text-[#64748B]">
                  {data.personal.deviations.length} deviation(s)
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1A1D24] text-[11px] text-[#64748B]">
                      <th className="py-1.5 pr-3 font-medium">Metric</th>
                      <th className="py-1.5 pr-3 font-medium">Median (IQR)</th>
                      <th className="py-1.5 pr-3 font-medium">Latest</th>
                      <th className="py-1.5 font-medium text-right">n / Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#161920]">
                    {data.personal.baselines
                      .filter((b) => b.sampleCount > 0)
                      .map((b) => (
                        <tr key={b.metric}>
                          <td className="py-2 pr-3 text-[#CBD5E1]">{b.label}</td>
                          <td className="py-2 pr-3 font-mono text-[#94A3B8] tabular-nums">
                            {b.isSufficient && b.median !== null
                              ? `${b.median} ${b.unit}`
                              : 'Accumulating'}
                            {b.isSufficient && b.q25 !== null && b.q75 !== null
                              ? ` (${b.q25}–${b.q75})`
                              : ''}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[#F2F4F7] tabular-nums">
                            {b.latestValue !== null ? `${b.latestValue} ${b.unit}` : '—'}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            <span
                              className={
                                b.deviationStatus === 'strong_shift'
                                  ? 'text-[#F59E0B]'
                                  : b.deviationStatus === 'notable_shift'
                                  ? 'text-[#38BDF8]'
                                  : b.isSufficient
                                  ? 'text-[#B8F135]'
                                  : 'text-[#64748B]'
                              }
                            >
                              {b.sampleCount}d · {b.deviationStatus.replace('_', ' ')}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              {data.personal.trendChanges.length > 0 && (
                <div className="pt-2 border-t border-[#1A1D24] flex flex-wrap gap-3">
                  {data.personal.trendChanges.slice(0, 4).map((t) => (
                    <div key={t.metric} className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      {t.direction === 'increasing' ? (
                        <TrendingUp className="h-3.5 w-3.5 text-[#B8F135]" aria-hidden="true" />
                      ) : t.direction === 'decreasing' ? (
                        <TrendingDown className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
                      )}
                      <span>
                        {t.label}:{' '}
                        <span className="font-mono tabular-nums">
                          {t.delta >= 0 ? '+' : ''}
                          {t.delta} {t.unit}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Metric Relationships & Skipped Variants */}
            <div className="lg:col-span-5 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                <h4 className="text-xs font-semibold text-[#F2F4F7]">
                  Exploratory Relationships (Not Causation)
                </h4>
              </div>

              {data.personal.relationships.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No strong rank associations (|ρ| ≥ 0.35 across ≥ 6 paired days) detected yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {data.personal.relationships.slice(0, 4).map((rel) => (
                    <div key={rel.id} className="rounded-md border border-[#1A1D24] bg-[#101216] p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#F2F4F7]">
                          {rel.sourceLabel} ↔ {rel.targetLabel}
                        </span>
                        <span className="font-mono text-[#38BDF8] tabular-nums">
                          ρ={rel.spearmanRho} · n={rel.pairedDays}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">
                        {rel.strength} {rel.direction} · {rel.confidence} (association only)
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {data.skippedVariants.length > 0 && (
                <div className="pt-2 border-t border-[#1A1D24] space-y-1.5">
                  <p className="text-[11px] font-medium text-[#94A3B8]">
                    Skipped Variants (Missing Required Features)
                  </p>
                  {data.skippedVariants.map((s) => (
                    <p key={s.variantName} className="text-[11px] text-[#64748B]">
                      <span className="font-mono text-[#CBD5E1]">
                        {VARIANT_LABELS[s.variantName] ?? s.variantName}:
                      </span>{' '}
                      missing {s.missingFeaturesOnLatest.join(', ') || 'eligible complete days'}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Disclaimer */}
          <div className="flex items-start gap-2 pt-2 border-t border-[#1A1D24] text-[11px] text-[#64748B]">
            <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <p>{data.disclaimer}</p>
          </div>
        </>
      )}
    </section>
  );
};
