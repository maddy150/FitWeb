import {
  buildAnalyticsTimelineFromUserRecords,
  computeActivityAndSleepIntelligence,
  computeNutritionAndBodySummary,
  computePersonalBaselines,
  computeRecoveryIntelligence,
  detectHealthAnomalies,
  filterTimelineByRange,
  formatShortDateLabel,
  shiftIsoDate,
  type AnalyticsDayRecord,
  type AnalyticsRangeMode,
} from '../src/utils/analyticsEngine.ts';
import { getDemoDashboardBundle, type DemoDashboardBundle } from '../src/utils/biometrics.ts';
import {
  collectExcludedAuditRecords,
  isRecordExcludedFromAnalytics,
  resolveRecordProvenance,
  type ActivityLogDoc,
  type BodyMeasurementDoc,
  type HealthMetricDoc,
  type NutritionLogDoc,
  type SleepRecordDoc,
  type UserProfileRecord,
  type WorkoutRecordDoc,
} from '../src/services/firebase/validation.ts';
import {
  formatRecordSourceProvenance,
  formatVerificationLabel,
} from '../src/utils/dashboardPersonal.ts';
import { computeHybridMlInsights } from './mlEngine.ts';

export type CoachTopic =
  | 'recovery'
  | 'sleep'
  | 'activity'
  | 'workouts'
  | 'nutrition'
  | 'body'
  | 'overview';

export interface UserHealthDataSnapshot {
  profile: UserProfileRecord;
  healthMetrics: HealthMetricDoc[];
  sleepRecords: SleepRecordDoc[];
  activityLogs: ActivityLogDoc[];
  workouts: WorkoutRecordDoc[];
  nutritionLogs: NutritionLogDoc[];
  bodyMeasurements: BodyMeasurementDoc[];
}

export interface CoachQueryIntent {
  topics: CoachTopic[];
  rangeMode: AnalyticsRangeMode;
  targetDate: string;
  customStart?: string;
  customEnd?: string;
  windowLabel: string;
}

export interface SleepWorkoutCorrelationSummary {
  pairedDaysCount: number;
  workoutNightCount: number;
  restNightCount: number;
  avgSleepOnWorkoutDaysMin: number | null;
  avgSleepOnRestDaysMin: number | null;
  avgNextDayRecoveryAfterWorkout: number | null;
  avgNextDayRecoveryAfterRest: number | null;
}

export type CoachDataMode = 'personal' | 'demo';

export interface CoachRetrievalMetadata {
  mode: CoachDataMode;
  method:
    | 'Structured Topic + Date-Range Firestore Retrieval'
    | 'Demonstration Sample Dataset Retrieval (Read-Only · Zero Firestore Access)';
  topics: CoachTopic[];
  rangeMode: AnalyticsRangeMode;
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
    excludedFlaggedCount: number;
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

export interface CoachRagResult {
  intent: CoachQueryIntent;
  metadata: CoachRetrievalMetadata;
  structuredContextText: string;
}

function roundToOne(n: number): number {
  return Number(n.toFixed(1));
}

function formatMinAsHoursMin(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return 'Not recorded';
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${h}h ${String(m).padStart(2, '0')}m (${rounded} min)`;
}

export function analyzeCoachQueryIntent(
  rawQuery: string,
  referenceDateIso: string
): CoachQueryIntent {
  const q = rawQuery.toLowerCase();
  const topics = new Set<CoachTopic>();

  if (/\b(recovery|readiness|hrv|rhr|resting heart rate|heart rate|strain|fatigue)\b/.test(q)) {
    topics.add('recovery');
  }
  if (/\b(sleep|sleeping|slept|rem|deep sleep|light sleep|debt|nap|consistent|consistency|regularity|tired)\b/.test(q)) {
    topics.add('sleep');
  }
  if (/\b(activity|steps|step|walk|walking|active|movement|sedentary|improving)\b/.test(q)) {
    topics.add('activity');
  }
  if (/\b(workout|workouts|train|training|exercise|run|running|cycling|strength|hiit|mobility|rowing|session)\b/.test(q)) {
    topics.add('workouts');
  }
  if (/\b(nutrition|calorie|calories|kcal|protein|carb|carbs|fat|macro|macros|hydration|water|food|eat|diet|target|targets)\b/.test(q)) {
    topics.add('nutrition');
  }
  if (/\b(weight|body|fat|waist|kg|lbs|pounds|composition|measurement|measurements)\b/.test(q)) {
    topics.add('body');
  }
  if (
    topics.size === 0 ||
    /\b(focus|today|overall|summary|pattern|patterns|between|recommend|plan|coach|how am i doing)\b/.test(q)
  ) {
    topics.add('overview');
  }

  // If asking about sleep + workouts patterns, ensure both topics + recovery are included
  if (topics.has('sleep') && topics.has('workouts')) {
    topics.add('recovery');
  }

  // Date-range detection
  const explicitDates = rawQuery.match(/\b20[0-9]{2}-[0-9]{2}-[0-9]{2}\b/g) ?? [];
  if (explicitDates.length >= 2) {
    const sorted = [...explicitDates].sort((a, b) => a.localeCompare(b));
    return {
      topics: Array.from(topics),
      rangeMode: 'custom',
      targetDate: sorted[sorted.length - 1],
      customStart: sorted[0],
      customEnd: sorted[sorted.length - 1],
      windowLabel: `${sorted[0]} to ${sorted[sorted.length - 1]}`,
    };
  }
  if (explicitDates.length === 1) {
    return {
      topics: Array.from(topics),
      rangeMode: '1d',
      targetDate: explicitDates[0],
      windowLabel: explicitDates[0],
    };
  }

  if (/\byesterday\b/.test(q)) {
    const yesterday = shiftIsoDate(referenceDateIso, -1);
    return {
      topics: Array.from(topics),
      rangeMode: '1d',
      targetDate: yesterday,
      windowLabel: `Yesterday (${yesterday})`,
    };
  }

  if (/\b(30\s*days?|last\s*month|past\s*month|monthly)\b/.test(q)) {
    return {
      topics: Array.from(topics),
      rangeMode: '30d',
      targetDate: referenceDateIso,
      windowLabel: 'Last 30 days',
    };
  }

  if (/\b(14\s*days?|two\s*weeks?|2\s*weeks?|fortnight)\b/.test(q)) {
    return {
      topics: Array.from(topics),
      rangeMode: '14d',
      targetDate: referenceDateIso,
      windowLabel: 'Last 14 days',
    };
  }

  if (/\b(7\s*days?|last\s*week|past\s*week|this\s*week|weekly)\b/.test(q)) {
    return {
      topics: Array.from(topics),
      rangeMode: '7d',
      targetDate: referenceDateIso,
      windowLabel: 'Last 7 days',
    };
  }

  // "What should I focus on today based on my recent data?" needs recent 7d context + today's check-in
  if (/\btoday\b/.test(q) && /\b(recent|lately|based on|focus)\b/.test(q)) {
    return {
      topics: Array.from(topics),
      rangeMode: '7d',
      targetDate: referenceDateIso,
      windowLabel: 'Recent 7 days (focusing on today)',
    };
  }

  if (/\btoday\b/.test(q) && !/\b(trend|changed|month|week|patterns|consistent)\b/.test(q)) {
    return {
      topics: Array.from(topics),
      rangeMode: '1d',
      targetDate: referenceDateIso,
      windowLabel: `Today (${referenceDateIso})`,
    };
  }

  return {
    topics: Array.from(topics),
    rangeMode: '14d',
    targetDate: referenceDateIso,
    windowLabel: 'Last 14 days (default window)',
  };
}

function computeSleepWorkoutCorrelation(
  timeline: AnalyticsDayRecord[],
  baselines: ReturnType<typeof computePersonalBaselines>,
  profile: UserProfileRecord
): SleepWorkoutCorrelationSummary {
  const workoutSleepMins: number[] = [];
  const restSleepMins: number[] = [];
  const nextRecAfterWorkout: number[] = [];
  const nextRecAfterRest: number[] = [];

  for (let i = 0; i < timeline.length; i++) {
    const day = timeline[i];
    if (day.sleepActualMinutes !== null) {
      if (day.workoutCount > 0) {
        workoutSleepMins.push(day.sleepActualMinutes);
      } else {
        restSleepMins.push(day.sleepActualMinutes);
      }
    }

    const nextDay = i + 1 < timeline.length ? timeline[i + 1] : null;
    if (nextDay) {
      const nextRec = computeRecoveryIntelligence(nextDay, baselines, profile);
      if (nextRec.isComplete && nextRec.definitiveScore !== null) {
        if (day.workoutCount > 0) {
          nextRecAfterWorkout.push(nextRec.definitiveScore);
        } else {
          nextRecAfterRest.push(nextRec.definitiveScore);
        }
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? roundToOne(arr.reduce((a, b) => a + b, 0) / arr.length) : null;

  return {
    pairedDaysCount: workoutSleepMins.length + restSleepMins.length,
    workoutNightCount: workoutSleepMins.length,
    restNightCount: restSleepMins.length,
    avgSleepOnWorkoutDaysMin: avg(workoutSleepMins),
    avgSleepOnRestDaysMin: avg(restSleepMins),
    avgNextDayRecoveryAfterWorkout: avg(nextRecAfterWorkout),
    avgNextDayRecoveryAfterRest: avg(nextRecAfterRest),
  };
}

export function createEmptySnapshotForDemo(): UserHealthDataSnapshot {
  return {
    profile: getDemoDashboardBundle().profile,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };
}

export function buildCoachRagContext(
  userData: UserHealthDataSnapshot,
  rawQuery: string,
  referenceDateIso = new Date().toISOString().slice(0, 10),
  options?: { mode?: CoachDataMode; uid?: string; demoBundleOverride?: DemoDashboardBundle }
): CoachRagResult {
  const mode: CoachDataMode = options?.mode === 'demo' ? 'demo' : 'personal';
  const isDemo = mode === 'demo';
  const intent = analyzeCoachQueryIntent(rawQuery, referenceDateIso);

  // Strict isolation: Demo Mode ignores userData completely and reads ONLY demonstration data
  // (either live session override or deterministic seed).
  // Personal Mode reads ONLY authenticated userData and NEVER touches demonstration constants.
  const demoBundle = isDemo ? (options?.demoBundleOverride ?? getDemoDashboardBundle()) : null;
  const activeProfile: UserProfileRecord = isDemo ? demoBundle!.profile : userData.profile;
  const excludedAuditRecords = isDemo
    ? []
    : collectExcludedAuditRecords({
        healthMetrics: userData.healthMetrics,
        sleepRecords: userData.sleepRecords,
        activityLogs: userData.activityLogs,
        workouts: userData.workouts,
        nutritionLogs: userData.nutritionLogs,
        bodyMeasurements: userData.bodyMeasurements,
      });

  const fullTimeline = isDemo
    ? buildAnalyticsTimelineFromUserRecords(demoBundle!)
    : buildAnalyticsTimelineFromUserRecords(userData);
  const allWorkoutsForSource = isDemo
    ? demoBundle!.workouts
    : userData.workouts.filter((w) => !isRecordExcludedFromAnalytics(w));

  const hasAnyData = fullTimeline.length > 0;

  const filtered = filterTimelineByRange(fullTimeline, {
    mode: intent.rangeMode,
    selectedDate: intent.targetDate,
    customStart: intent.customStart,
    customEnd: intent.customEnd,
  });

  // For single-day questions like "yesterday" or "today", retrieve both the exact day AND a 14-day comparison window
  const comparisonWindow =
    intent.rangeMode === '1d'
      ? filterTimelineByRange(fullTimeline, { mode: '14d', selectedDate: intent.targetDate })
      : filtered;

  const windowRecords = filtered.records;
  const inspectedDay =
    windowRecords[windowRecords.length - 1] ??
    fullTimeline.find((d) => d.date === intent.targetDate) ??
    null;

  const activeWindow =
    comparisonWindow.records.length > 0 ? comparisonWindow.records : windowRecords;
  const activeWindowDays = Math.max(
    1,
    (comparisonWindow.records.length > 0 ? comparisonWindow.windowDays : filtered.windowDays) || 1
  );

  const baselines = computePersonalBaselines(fullTimeline, activeWindow);
  const recovery = computeRecoveryIntelligence(inspectedDay, baselines, activeProfile);
  const activitySleep = computeActivityAndSleepIntelligence(
    activeWindow,
    activeWindowDays,
    activeProfile.sleepTargetMinutes
  );
  const nutritionBody = computeNutritionAndBodySummary(activeWindow, fullTimeline);
  const anomalies = detectHealthAnomalies(
    activeWindow,
    fullTimeline,
    baselines,
    activeProfile.sleepTargetMinutes
  );
  const sleepWorkoutPattern = computeSleepWorkoutCorrelation(
    activeWindow,
    baselines,
    activeProfile
  );
  const mlInsights = computeHybridMlInsights({
    timeline: fullTimeline,
    mode,
    ownerScope: isDemo ? 'demonstration_sandbox' : (options?.uid ?? activeProfile.uid),
    excludedAuditCount: excludedAuditRecords.length,
    phase3Baselines: baselines,
    phase3Anomalies: anomalies,
  });

  // Count actual records in retrieved window
  const healthMetricDays = windowRecords.filter(
    (r) => r.hrvMs !== null || r.rhrBpm !== null
  ).length;
  const sleepDays = windowRecords.filter((r) => r.sleepActualMinutes !== null).length;
  const activityDays = windowRecords.filter(
    (r) =>
      r.steps !== null ||
      r.activeCalories !== null ||
      r.totalEnergyKcal !== null ||
      r.strainScore !== null
  ).length;
  const workoutsInWindow = allWorkoutsForSource.filter(
    (w) => w.date >= filtered.startDate && w.date <= filtered.endDate
  );
  const nutritionDays = windowRecords.filter((r) => r.nutritionCalories !== null).length;
  const bodyMeasurementDays = windowRecords.filter((r) => r.weightKg !== null).length;

  const missingDomains: string[] = [];
  if (!hasAnyData) {
    missingDomains.push('All collections are currently empty (0 personal records logged).');
  } else {
    if (healthMetricDays === 0) missingDomains.push(`No HRV or Resting HR records in ${filtered.startDate} to ${filtered.endDate}`);
    if (sleepDays === 0) missingDomains.push(`No sleep records in ${filtered.startDate} to ${filtered.endDate}`);
    if (activityDays === 0) missingDomains.push(`No daily step/activity records in ${filtered.startDate} to ${filtered.endDate}`);
    if (workoutsInWindow.length === 0) missingDomains.push(`No logged workouts in ${filtered.startDate} to ${filtered.endDate}`);
    if (nutritionDays === 0) missingDomains.push(`No nutrition logs in ${filtered.startDate} to ${filtered.endDate}`);
    if (bodyMeasurementDays === 0) missingDomains.push(`No body/weight measurements in ${filtered.startDate} to ${filtered.endDate}`);
    if (!baselines.hrvMs.isSufficient) {
      missingDomains.push(`HRV personal baseline insufficient (${baselines.hrvMs.sampleCount}/5 days)`);
    }
    if (!baselines.rhrBpm.isSufficient) {
      missingDomains.push(`Resting HR personal baseline insufficient (${baselines.rhrBpm.sampleCount}/5 days)`);
    }
    if (!baselines.sleepMinutes.isSufficient) {
      missingDomains.push(`Sleep personal baseline insufficient (${baselines.sleepMinutes.sampleCount}/5 days)`);
    }
  }

  const lines: string[] = [];
  lines.push(
    isDemo
      ? '=== FITWEB DEMONSTRATION SESSION DATA CONTEXT (ZERO FIRESTORE ACCESS) ==='
      : `=== FITWEB RETRIEVED PERSONAL HEALTH CONTEXT (UID: ${options?.uid ?? activeProfile.uid}) ===`
  );
  lines.push(`Data Mode: ${isDemo ? 'DEMONSTRATION SAMPLE DATA (NOT REAL USER DATA)' : 'LIVE PERSONAL FIRESTORE DATA'}`);
  lines.push(`Reference Date: ${referenceDateIso}`);
  lines.push(`Query Intent Topics: ${intent.topics.join(', ')}`);
  lines.push(`Retrieved Date Window: ${filtered.startDate} to ${filtered.endDate} (${intent.windowLabel})`);
  lines.push('');

  lines.push('[1. USER PROFILE & TARGETS (ACTUAL)]');
  lines.push(`- Display Name: ${activeProfile.displayName}`);
  lines.push(`- Preferred Units: ${activeProfile.preferredUnitSystem}`);
  lines.push(`- Configured Profile Target HRV: ${activeProfile.baselineHrvMs} ms`);
  lines.push(`- Configured Profile Target Resting HR: ${activeProfile.baselineRhrBpm} bpm`);
  lines.push(`- Nightly Sleep Target: ${formatMinAsHoursMin(activeProfile.sleepTargetMinutes)}`);
  lines.push(`- Daily Calorie Target: ${activeProfile.dailyCalorieTarget} kcal`);
  lines.push(`- Total Historical Days With Any Record: ${fullTimeline.length}`);
  lines.push('');

  lines.push('[2. ACTUAL RECORDED LOGS IN RETRIEVED WINDOW]');
  if (!hasAnyData) {
    lines.push('- NONE: This authenticated user has 0 personal records in Firestore.');
  } else if (windowRecords.length === 0) {
    lines.push(`- NONE in exact range ${filtered.startDate} to ${filtered.endDate}. (User has ${fullTimeline.length} historical days outside this range from ${fullTimeline[0].date} to ${fullTimeline[fullTimeline.length - 1].date}.)`);
  } else {
    const recentSlice = windowRecords.slice(-30);
    for (const r of recentSlice) {
      const parts: string[] = [];
      if (r.hrvMs !== null) parts.push(`HRV=${r.hrvMs}ms`);
      if (r.rhrBpm !== null) parts.push(`RHR=${r.rhrBpm}bpm`);
      if (r.sleepActualMinutes !== null) {
        const stagesText = r.sleepStages
          ? ` (Deep ${r.sleepStages.deepMinutes}m, REM ${r.sleepStages.remMinutes}m, Light ${r.sleepStages.lightMinutes}m)`
          : ' (stages unavailable)';
        parts.push(`Sleep=${formatMinAsHoursMin(r.sleepActualMinutes)}, Eff=${r.sleepEfficiencyPct ?? 'N/A'}%${stagesText}`);
      }
      if (r.steps !== null) parts.push(`Steps=${r.steps}`);
      if (r.activeCalories !== null) parts.push(`ActiveCal=${r.activeCalories}kcal`);
      if (r.activeMinutes !== null) parts.push(`ActiveMin=${r.activeMinutes}m`);
      if (r.totalEnergyKcal !== null) parts.push(`TotalEnergy(TDEE)=${r.totalEnergyKcal}kcal`);
      if (r.strainScore !== null) parts.push(`Strain=${r.strainScore}`);
      if (r.workoutCount > 0) {
        parts.push(`Workouts=${r.workoutTitles.join('; ')} (${r.workoutDurationMin}m, ${r.workoutCalories}kcal)`);
      }
      if (r.nutritionCalories !== null) {
        parts.push(
          `Nutrition=${r.nutritionCalories}kcal (P ${r.proteinGrams}g / C ${r.carbsGrams}g / F ${r.fatGrams}g, Water ${r.hydrationMl}ml)`
        );
      }
      if (r.weightKg !== null) {
        parts.push(
          `Weight=${r.weightKg}kg${r.bodyFatPct !== null ? `, BF=${r.bodyFatPct}%` : ''}${r.waistCm !== null ? `, Waist=${r.waistCm}cm` : ''}`
        );
      }
      const prov = formatRecordSourceProvenance({
        source: r.source,
        sourceDetail: r.sourceDetail,
        sourcesPresent: r.sourcesPresent,
        provenanceOrigin: r.provenanceOrigin,
        verificationStatus: r.verificationStatus,
      });
      lines.push(
        `- ${r.date} (${formatShortDateLabel(r.date)}, provenance=${prov.label}, verification=${prov.verificationLabel}): ${parts.join(' | ')}`
      );
    }
    if (workoutsInWindow.length > 0) {
      lines.push('- Detailed Workout Sessions in Window:');
      for (const w of workoutsInWindow.slice(0, 15)) {
        const wProv = isDemo
          ? { verificationStatus: 'demonstration' as const }
          : resolveRecordProvenance(w);
        lines.push(
          `  * ${w.date}: "${w.title}" [${w.category}] ${w.durationMin} min, Strain ${w.strainScore}, ${w.caloriesBurned} kcal (Z1:${w.zone1Min}m Z2:${w.zone2Min}m Z3:${w.zone3Min}m Z4:${w.zone4Min}m Z5:${w.zone5Min}m) [${formatVerificationLabel(wProv.verificationStatus)}]`
        );
      }
    }
  }
  lines.push('');

  lines.push('[3. CALCULATED PHASE 3 ANALYTICS & PERSONAL BASELINES (WELLNESS ESTIMATES)]');
  if (!hasAnyData) {
    lines.push('- No analytics can be calculated until personal records are logged.');
  } else {
    lines.push('Personal Historical Baselines (minimum 5 days required):');
    for (const summary of [
      baselines.hrvMs,
      baselines.rhrBpm,
      baselines.sleepMinutes,
      baselines.steps,
      baselines.activityDurationMin,
    ]) {
      if (summary.isSufficient && summary.mean !== null) {
        lines.push(
          `- ${summary.label}: Historical avg ${roundToOne(summary.mean)} ${summary.unit} (${summary.sampleCount} days)` +
            (summary.recentMean !== null
              ? `; window avg ${roundToOne(summary.recentMean)} ${summary.unit} (delta ${summary.delta !== null && summary.delta >= 0 ? '+' : ''}${roundToOne(summary.delta ?? 0)} ${summary.unit}, ${summary.deltaPct !== null && summary.deltaPct >= 0 ? '+' : ''}${summary.deltaPct ?? 0}%)`
              : '')
        );
      } else {
        lines.push(
          `- ${summary.label}: INSUFFICIENT HISTORY (${summary.sampleCount}/${summary.minRequired} required days)` +
            (summary.mean !== null ? `; raw sample mean=${roundToOne(summary.mean)} ${summary.unit}` : '')
        );
      }
    }

    lines.push('');
    lines.push(`Recovery & Readiness Estimate (45% HRV / 30% RHR / 25% Sleep) for ${recovery.date ?? intent.targetDate}:`);
    if (recovery.date === null || (!recovery.hrvComponent.available && !recovery.rhrComponent.available && !recovery.sleepComponent.available)) {
      lines.push(`- No biometric inputs logged for ${intent.targetDate}. Recovery cannot be computed.`);
    } else {
      lines.push(
        `- Status: ${recovery.isComplete ? `Complete (${recovery.definitiveScore}% — ${recovery.readinessState})` : `INCOMPLETE (Missing: ${recovery.missingComponents.join(', ')}; partial available weight ${recovery.availableWeightPct}%)`}`
      );
      lines.push(`- Baseline source used: ${recovery.baselineSource} (HRV ${recovery.baselineHrvUsed}ms, RHR ${recovery.baselineRhrUsed}bpm)`);
      lines.push(
        `- HRV (45%): ${recovery.hrvComponent.available ? `${recovery.hrvComponent.valueMs}ms vs ${recovery.hrvComponent.baselineMs}ms -> +${recovery.hrvComponent.contributionPts} pts` : 'MISSING'}`
      );
      lines.push(
        `- RHR (30%): ${recovery.rhrComponent.available ? `${recovery.rhrComponent.valueBpm}bpm vs ${recovery.rhrComponent.baselineBpm}bpm -> +${recovery.rhrComponent.contributionPts} pts` : 'MISSING'}`
      );
      lines.push(
        `- Sleep (25%): ${recovery.sleepComponent.available ? `${formatMinAsHoursMin(recovery.sleepComponent.sleepMinutes)} (${recovery.sleepComponent.sleepPerformancePct}%) -> +${recovery.sleepComponent.contributionPts} pts` : 'MISSING'}`
      );
      lines.push(`- Explanation: ${recovery.explanation}`);
    }

    lines.push('');
    lines.push(`Activity, Sleep & Nutrition Intelligence (${comparisonWindow.startDate} to ${comparisonWindow.endDate}):`);
    lines.push(
      `- Activity Consistency: ${activitySleep.consistencySufficient && activitySleep.weeklyConsistencyPct !== null ? `${activitySleep.weeklyConsistencyPct}% (${activitySleep.activeDaysCount}/${activitySleep.evaluatedDaysCount} active days)` : `Insufficient (${activitySleep.evaluatedDaysCount}/3 days)`}`
    );
    lines.push(
      `- Avg Daily Steps: ${activitySleep.avgDailySteps !== null ? `${activitySleep.avgDailySteps} steps (${activitySleep.stepsSampleCount} days)` : 'Not recorded'}`
    );
    lines.push(
      `- Sleep Regularity: ${activitySleep.sleepRegularitySufficient && activitySleep.sleepRegularityScore !== null ? `${activitySleep.sleepRegularityScore}/100 (std dev ${activitySleep.sleepDurationStdDevMin} min over ${activitySleep.sleepSampleCount} nights)` : `Insufficient (${activitySleep.sleepSampleCount}/3 nights)`}`
    );
    lines.push(
      `- Cumulative Sleep Debt vs Target: ${activitySleep.sleepDebtSufficient && activitySleep.sleepDebtMinutes !== null ? `${formatMinAsHoursMin(activitySleep.sleepDebtMinutes)} (avg delta ${activitySleep.avgNightlySleepDeltaMin} min/night)` : `Insufficient (${activitySleep.sleepSampleCount}/3 nights)`}`
    );
    lines.push(
      `- Workouts: ${activitySleep.workoutCount} session(s), ${activitySleep.totalWorkoutDurationMin} min total` +
        (activitySleep.workoutsPerWeek !== null ? ` (${activitySleep.workoutsPerWeek}/week)` : '')
    );
    if (activitySleep.activityChangeComparisonLabel) {
      lines.push(
        `- Activity Change (${activitySleep.activityChangeComparisonLabel}): Steps ${activitySleep.activityChangeStepsPct ?? 'N/A'}%, Workout min ${activitySleep.activityChangeWorkoutMinPct ?? 'N/A'}%`
      );
    }
    if (sleepWorkoutPattern.pairedDaysCount >= 2) {
      lines.push(
        `- Observed Sleep vs. Workout Pattern (correlation only, not causation): On ${sleepWorkoutPattern.workoutNightCount} workout day(s) avg sleep=${formatMinAsHoursMin(sleepWorkoutPattern.avgSleepOnWorkoutDaysMin)}; on ${sleepWorkoutPattern.restNightCount} rest day(s) avg sleep=${formatMinAsHoursMin(sleepWorkoutPattern.avgSleepOnRestDaysMin)}. Next-day complete recovery avg after workout=${sleepWorkoutPattern.avgNextDayRecoveryAfterWorkout ?? 'N/A'}% vs after rest=${sleepWorkoutPattern.avgNextDayRecoveryAfterRest ?? 'N/A'}%.`
      );
    }
    lines.push(
      `- Nutrition Summary: ${nutritionBody.nutritionSampleCount > 0 ? `Avg ${nutritionBody.avgCalories} kcal/day vs ${activeProfile.dailyCalorieTarget} kcal target (${nutritionBody.nutritionSampleCount} days), Avg P ${nutritionBody.avgProteinGrams}g / C ${nutritionBody.avgCarbsGrams}g / F ${nutritionBody.avgFatGrams}g, Water ${nutritionBody.avgHydrationMl} ml` : 'No nutrition logs in window'}`
    );
    lines.push(
      `- Body Measurements: ${nutritionBody.measurementSampleCount > 0 ? `Earliest ${nutritionBody.earliestWeightKg} kg -> Latest ${nutritionBody.latestWeightKg} kg (delta ${nutritionBody.weightDeltaKg !== null && nutritionBody.weightDeltaKg >= 0 ? '+' : ''}${nutritionBody.weightDeltaKg ?? 0} kg over ${nutritionBody.measurementSampleCount} logs)` : 'No body measurements in window'}`
    );

    lines.push('');
    lines.push('Detected Statistical Anomalies (vs. User History):');
    if (anomalies.length === 0) {
      lines.push('- None triggered in current history.');
    } else {
      for (const a of anomalies) {
        lines.push(`- [${a.severity.toUpperCase()}] ${a.title} (${a.comparisonPeriod}): ${a.observation} Supporting: ${a.supportingValues}`);
      }
    }
  }
  lines.push('');

  lines.push('[4. MISSING OR INSUFFICIENT DATA — DO NOT INVENT]');
  if (missingDomains.length === 0) {
    lines.push('- All primary health domains have records in the retrieved window.');
  } else {
    for (const m of missingDomains) {
      lines.push(`- ${m}`);
    }
  }
  lines.push('');

  lines.push('[5. FLAGGED OR EXCLUDED AUDIT RECORDS]');
  if (excludedAuditRecords.length === 0) {
    lines.push('- None.');
  } else {
    for (const ex of excludedAuditRecords) {
      lines.push(
        `- ${ex.date} [${ex.collection}]: ${ex.summary} — status=${ex.verificationStatus} (${ex.flagReason}); excluded from baselines, recovery, and trend calculations.`
      );
    }
  }
  lines.push('');

  lines.push('[6. HYBRID GLOBAL + PERSONAL ML INTELLIGENCE (VALIDATED MODEL OUTPUTS)]');
  lines.push(`- ML Status: ${mlInsights.status} — ${mlInsights.statusMessage}`);
  lines.push(
    `- Hybrid Weighting Stage: ${mlInsights.weighting.stage} (Personal ${mlInsights.weighting.personalInfluencePct}% / Global Cohort ${mlInsights.weighting.globalInfluencePct}%) — ${mlInsights.weighting.rationale}`
  );
  lines.push(
    `- Data Provenance in ML Timeline: verified_wearable=${mlInsights.provenanceSummary.verifiedWearableDays}, user_logged=${mlInsights.provenanceSummary.userLoggedDays}, imported_non_wearable=${mlInsights.provenanceSummary.importedNonWearableDays}, demonstration=${mlInsights.provenanceSummary.demonstrationDays}, excluded_flagged=${mlInsights.provenanceSummary.excludedAuditCount}`
  );
  if (isDemo) {
    lines.push('- SOURCE WARNING: SIMULATED DEMONSTRATION ML OUTPUT (NOT REAL PERSONAL HEALTH FINDINGS).');
  }
  if (mlInsights.executedVariants.length === 0) {
    lines.push('- Global ML Variants Executed: NONE (insufficient complete in-bounds features for trained models).');
  } else {
    const primaryV = mlInsights.executedVariants.find(
      (v) => v.variantName === mlInsights.selectedPrimaryVariant
    );
    lines.push(
      `- Global ML Variants Executed (${mlInsights.executedVariants.length}): ${mlInsights.executedVariants.map((v) => v.variantName).join(', ')} (primary: ${mlInsights.selectedPrimaryVariant ?? 'none'})`
    );
    if (primaryV) {
      lines.push(
        `- Primary Global Research Cohort Reference (NOT a medical norm): ${primaryV.datasetLabel} | Features: ${primaryV.features.join(', ')} | Train rows: ${primaryV.trainRows} (${primaryV.trainParticipants} participants)`
      );
      if (primaryV.globalCluster) {
        const gc = primaryV.globalCluster;
        lines.push(
          `  * Global K-Means Archetype (evaluated ${gc.date}): Cluster #${gc.clusterId} "${gc.label}" (similarity ${gc.similarityScorePct}%, dist=${gc.distanceScaled} vs p95 radius=${gc.radiusP95Scaled}, train share=${gc.trainSharePct}%, withinCore=${gc.isWithinCohortCore}).`
        );
      }
      if (primaryV.globalAnomaly) {
        const ga = primaryV.globalAnomaly;
        const contribs = ga.topContributors
          .slice(0, 3)
          .map((c) => `${c.label}=${c.value} ${c.unit} (z=${c.scaledValue >= 0 ? '+' : ''}${c.scaledValue})`)
          .join(', ');
        lines.push(
          `  * Global Isolation Forest (evaluated ${ga.date}): decisionScore=${ga.decisionFunction}, rawScore=${ga.rawScore} (p${ga.percentileRankEstimate} vs cohort, flagged=${ga.isAnomalous}, severity=${ga.severity}). Top drivers: ${contribs || 'none'}.`
        );
      }
      if (primaryV.withinPersonAnomaly) {
        const wp = primaryV.withinPersonAnomaly;
        const contribs = wp.topContributors
          .slice(0, 3)
          .map((c) => `${c.label}=${c.value} ${c.unit} (within-z=${c.scaledValue >= 0 ? '+' : ''}${c.scaledValue})`)
          .join(', ');
        lines.push(
          `  * Within-Person Isolation Forest (evaluated ${wp.date}, ${primaryV.withinPersonStatus.actualDays} complete days): decisionScore=${wp.decisionFunction}, rawScore=${wp.rawScore} (p${wp.percentileRankEstimate}, flagged=${wp.isAnomalous}, severity=${wp.severity}). Top drivers: ${contribs || 'none'}.`
        );
      } else {
        lines.push(
          `  * Within-Person Isolation Forest: SKIPPED (${primaryV.withinPersonStatus.actualDays}/${primaryV.withinPersonStatus.requiredDays} complete days required — ${primaryV.withinPersonStatus.reason}).`
        );
      }
    }
  }
  if (mlInsights.skippedVariants.length > 0) {
    lines.push(
      `- Global ML Variants Skipped (${mlInsights.skippedVariants.length}): ${mlInsights.skippedVariants.map((s) => `${s.variantName} (missing: ${s.missingFeaturesOnLatest.join(', ') || 'insufficient valid days'})`).join('; ')}`
    );
  }
  lines.push(
    `- Personal ML Readiness: ${mlInsights.personal.personalModelReady ? 'READY' : 'DEFERRED'} (${mlInsights.personal.totalDaysAnalyzed}/${mlInsights.personal.personalModelMinDays} days) — ${mlInsights.personal.personalModelNote}`
  );
  if (mlInsights.personal.deviations.length > 0) {
    lines.push('- Personal Robust Median/MAD Deviations:');
    for (const dev of mlInsights.personal.deviations.slice(0, 4)) {
      lines.push(
        `  * ${dev.date} ${dev.label}: ${dev.value} ${dev.unit} vs personal median ${dev.personalMedian} ${dev.unit} (${dev.direction}, modified z=${dev.modifiedZ}).`
      );
    }
  }
  if (mlInsights.personal.relationships.length > 0) {
    lines.push('- Personal Spearman Relationships (exploratory statistical associations, NOT causation):');
    for (const rel of mlInsights.personal.relationships.slice(0, 4)) {
      lines.push(`  * ${rel.summary}`);
    }
  }
  if (mlInsights.hybridFindings.length > 0) {
    lines.push('- Validated Hybrid Findings:');
    for (const f of mlInsights.hybridFindings.slice(0, 6)) {
      lines.push(
        `  * [${f.scope.toUpperCase()} · ${f.confidence}] ${f.title}: ${f.summary} (supporting days=${f.supportingDays}; limitation: ${f.limitation})`
      );
    }
  }
  lines.push(`- ML Limitations & Disclaimer: ${mlInsights.disclaimer}`);

  return {
    intent,
    metadata: {
      mode,
      method: isDemo
        ? 'Demonstration Sample Dataset Retrieval (Read-Only · Zero Firestore Access)'
        : 'Structured Topic + Date-Range Firestore Retrieval',
      topics: intent.topics,
      rangeMode: intent.rangeMode,
      startDate: filtered.startDate,
      endDate: filtered.endDate,
      windowDays: filtered.windowDays,
      hasAnyData,
      retrievedCounts: {
        daysInWindow: windowRecords.length,
        healthMetricDays,
        sleepDays,
        activityDays,
        workoutCount: workoutsInWindow.length,
        nutritionDays,
        bodyMeasurementDays,
        anomaliesDetected: anomalies.length,
        excludedFlaggedCount: excludedAuditRecords.length,
      },
      missingDomains,
      mlSummary: {
        status: mlInsights.status,
        selectedPrimaryVariant: mlInsights.selectedPrimaryVariant,
        executedVariants: mlInsights.executedVariants.map((v) => v.variantName),
        personalInfluencePct: mlInsights.weighting.personalInfluencePct,
        globalInfluencePct: mlInsights.weighting.globalInfluencePct,
        isSimulatedDemo: mlInsights.isSimulatedDemo,
        hybridFindingsCount: mlInsights.hybridFindings.length,
      },
    },
    structuredContextText: lines.join('\n'),
  };
}
