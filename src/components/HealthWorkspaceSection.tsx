import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Info, Pencil, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDemoData } from '../contexts/DemoDataContext';
import {
  applyVerifiedDec11PrefillFlags,
  deleteWorkoutRecord,
  updateRecordProvenanceMetadata,
} from '../services/firebase/repository';
import {
  inspectDec11PrefillAudit,
  type WorkoutCategory,
} from '../services/firebase/validation';
import { formatMinutesAsHoursMinutes } from '../utils/biometrics';
import {
  assertPersonalWriteAllowed,
  formatRecordSourceProvenance,
  resolveDashboardMode,
  selectBodyMeasurementsForMode,
  type DashboardDataMode,
} from '../utils/dashboardPersonal';
import type { AppSectionId } from '../types/health';
import { AiCoachView } from './AiCoachView';
import { AnalyticsIntelligenceView } from './AnalyticsIntelligenceView';
import { AuthView } from './AuthView';
import { ConnectedDevicesView } from './ConnectedDevicesView';

interface HealthWorkspaceSectionProps {
  section: Exclude<AppSectionId, 'dashboard'>;
  onNavigate: (section: AppSectionId) => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
}

const TODAY_ISO = new Date().toISOString().slice(0, 10);
const MANUAL_HEALTH_ENTRY_DISABLED_MSG =
  'Manual health-data entry is disabled in this version. Use Connected Devices to sync Google Health records into Live Personal Data.';

export const HealthWorkspaceSection: React.FC<HealthWorkspaceSectionProps> = ({
  section,
  onNavigate,
  dataMode = 'personal',
  onDataModeChange,
}) => {
  const { user, userBundle, refreshUserData, saveProfile } = useAuth();
  const {
    demoBundle,
    addHealthMetric,
    updateHealthMetric,
    deleteHealthMetric,
    addSleepRecord,
    updateSleepRecord,
    deleteSleepRecord,
    addActivityLog,
    updateActivityLog,
    deleteActivityLog,
    addWorkout,
    updateWorkout,
    deleteWorkout,
    addNutritionLog,
    updateNutritionLog,
    deleteNutritionLog,
    addBodyMeasurement,
    updateBodyMeasurement,
    deleteBodyMeasurement,
    saveDemoProfile,
    resetDemoData,
  } = useDemoData();

  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode: dataMode,
  });
  const isDemoMode = effectiveMode === 'demo';
  const canPersistToFirestore = Boolean(user) && effectiveMode === 'personal';
  const canLogManualHealthData = isDemoMode;
  const canEditProfile = isDemoMode || canPersistToFirestore;

  const rawLastSyncedAt = userBundle?.deviceConnection?.lastSyncedAt ?? '';
  const lastSyncedLabel = rawLastSyncedAt
    ? (() => {
        const ms = Date.parse(rawLastSyncedAt);
        return Number.isFinite(ms)
          ? new Date(ms).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : rawLastSyncedAt;
      })()
    : 'Never';

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Profile form state
  const [displayName, setDisplayName] = useState('');
  const [baselineHrvMs, setBaselineHrvMs] = useState(66);
  const [baselineRhrBpm, setBaselineRhrBpm] = useState(54);
  const [sleepTargetMinutes, setSleepTargetMinutes] = useState(480);
  const [dailyCalorieTarget, setDailyCalorieTarget] = useState(2450);
  const [preferredUnitSystem, setPreferredUnitSystem] = useState<'metric' | 'imperial'>('metric');

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingBmDate, setEditingBmDate] = useState<string | null>(null);

  // Manual health metric inputs (enabled strictly in Demo Mode)
  const [metricDate, setMetricDate] = useState(TODAY_ISO);
  const [hrvMs, setHrvMs] = useState('');
  const [rhrBpm, setRhrBpm] = useState('');
  const [metricNotes, setMetricNotes] = useState('');

  const [sleepMode, setSleepMode] = useState<'stages' | 'duration_only'>('stages');
  const [totalSleepMinutes, setTotalSleepMinutes] = useState('');
  const [deepMinutes, setDeepMinutes] = useState('');
  const [remMinutes, setRemMinutes] = useState('');
  const [lightMinutes, setLightMinutes] = useState('');
  const [awakeMinutes, setAwakeMinutes] = useState('');
  const [efficiencyPct, setEfficiencyPct] = useState('');

  const [bmDate, setBmDate] = useState(TODAY_ISO);
  const [bmWeightKg, setBmWeightKg] = useState('');
  const [bmBodyFatPct, setBmBodyFatPct] = useState('');
  const [bmWaistCm, setBmWaistCm] = useState('');
  const [bmNotes, setBmNotes] = useState('');

  const [steps, setSteps] = useState('');
  const [activeCalories, setActiveCalories] = useState('');
  const [activeMinutes, setActiveMinutes] = useState('');
  const [activityStrain, setActivityStrain] = useState('');

  const [workoutTitle, setWorkoutTitle] = useState('');
  const [workoutCategory, setWorkoutCategory] = useState<WorkoutCategory>('Running');
  const [workoutDurationMin, setWorkoutDurationMin] = useState('');
  const [z1, setZ1] = useState('');
  const [z2, setZ2] = useState('');
  const [z3, setZ3] = useState('');
  const [z4, setZ4] = useState('');
  const [z5, setZ5] = useState('');
  const [workoutCalories, setWorkoutCalories] = useState('');

  const [calories, setCalories] = useState('');
  const [proteinGrams, setProteinGrams] = useState('');
  const [carbsGrams, setCarbsGrams] = useState('');
  const [fatGrams, setFatGrams] = useState('');
  const [hydrationMl, setHydrationMl] = useState('');

  const resetSectionInputs = () => {
    setEditingKey(null);
    setEditingBmDate(null);
    setMetricDate(TODAY_ISO);
    setHrvMs('');
    setRhrBpm('');
    setMetricNotes('');
    setSleepMode('stages');
    setTotalSleepMinutes('');
    setDeepMinutes('');
    setRemMinutes('');
    setLightMinutes('');
    setAwakeMinutes('');
    setEfficiencyPct('');
    setBmDate(TODAY_ISO);
    setBmWeightKg('');
    setBmBodyFatPct('');
    setBmWaistCm('');
    setBmNotes('');
    setSteps('');
    setActiveCalories('');
    setActiveMinutes('');
    setActivityStrain('');
    setWorkoutTitle('');
    setWorkoutCategory('Running');
    setWorkoutDurationMin('');
    setZ1('');
    setZ2('');
    setZ3('');
    setZ4('');
    setZ5('');
    setWorkoutCalories('');
    setCalories('');
    setProteinGrams('');
    setCarbsGrams('');
    setFatGrams('');
    setHydrationMl('');
  };

  useEffect(() => {
    if (isDemoMode) {
      setDisplayName(demoBundle.profile.displayName);
      setBaselineHrvMs(demoBundle.profile.baselineHrvMs);
      setBaselineRhrBpm(demoBundle.profile.baselineRhrBpm);
      setSleepTargetMinutes(demoBundle.profile.sleepTargetMinutes);
      setDailyCalorieTarget(demoBundle.profile.dailyCalorieTarget);
      setPreferredUnitSystem(demoBundle.profile.preferredUnitSystem);
      return;
    }
    if (userBundle?.profile) {
      setDisplayName(userBundle.profile.displayName);
      setBaselineHrvMs(userBundle.profile.baselineHrvMs);
      setBaselineRhrBpm(userBundle.profile.baselineRhrBpm);
      setSleepTargetMinutes(userBundle.profile.sleepTargetMinutes);
      setDailyCalorieTarget(userBundle.profile.dailyCalorieTarget);
      setPreferredUnitSystem(userBundle.profile.preferredUnitSystem);
    } else {
      setDisplayName('');
      setBaselineHrvMs(65);
      setBaselineRhrBpm(55);
      setSleepTargetMinutes(480);
      setDailyCalorieTarget(2400);
      setPreferredUnitSystem('metric');
    }
  }, [isDemoMode, user?.uid, userBundle?.profile, demoBundle.profile]);

  useEffect(() => {
    setStatusMessage(null);
    setErrorMessage(null);
    resetSectionInputs();
  }, [section, effectiveMode, user?.uid]);

  const sortedDemoHealthMetrics = useMemo(
    () => [...demoBundle.healthMetrics].sort((a, b) => b.date.localeCompare(a.date)),
    [demoBundle.healthMetrics]
  );
  const sortedDemoSleepRecords = useMemo(
    () => [...demoBundle.sleepRecords].sort((a, b) => b.date.localeCompare(a.date)),
    [demoBundle.sleepRecords]
  );
  const sortedDemoActivityLogs = useMemo(
    () => [...demoBundle.activityLogs].sort((a, b) => b.date.localeCompare(a.date)),
    [demoBundle.activityLogs]
  );
  const sortedDemoNutritionLogs = useMemo(
    () => [...demoBundle.nutritionLogs].sort((a, b) => b.date.localeCompare(a.date)),
    [demoBundle.nutritionLogs]
  );

  const parseRequiredNumber = (raw: string, label: string): number => {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new Error(`${label} is required.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${label} must be a valid number.`);
    }
    return parsed;
  };

  const parseOptionalNumber = (raw: string, label: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${label} must be a valid number.`);
    }
    return parsed;
  };

  const runDemoMutation = (action: () => void, successText: string) => {
    if (!isDemoMode) {
      setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
      return;
    }
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      action();
      setStatusMessage(successText);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Please check your demonstration inputs and try again.'
      );
    }
  };

  if (section === 'auth') {
    return <AuthView onBackToDashboard={() => onNavigate('dashboard')} />;
  }

  if (section === 'devices') {
    return (
      <ConnectedDevicesView
        onNavigate={onNavigate}
        dataMode={effectiveMode}
        onDataModeChange={onDataModeChange}
      />
    );
  }

  if (section === 'coach') {
    return (
      <AiCoachView
        onNavigate={onNavigate}
        dataMode={effectiveMode}
        onDataModeChange={onDataModeChange}
      />
    );
  }

  if (section === 'analytics') {
    return (
      <AnalyticsIntelligenceView
        onNavigate={onNavigate}
        dataMode={effectiveMode}
        onDataModeChange={onDataModeChange}
      />
    );
  }

  const modeBanner = !user ? (
    <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <Info className="h-4 w-4 mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true" />
        <div>
          <p className="text-xs font-medium text-[#F59E0B]">
            Demonstration Mode — Interactive Session Data (Zero Firestore Writes)
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Add, edit, or delete demonstration records to test live Dashboard charts, analytics baselines, and AI Coach context. Sign in to connect Live Personal Data in Cloud Firestore.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => onNavigate('auth')}
        className="rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors cursor-pointer whitespace-nowrap"
      >
        Sign In / Register
      </button>
    </div>
  ) : isDemoMode ? (
    <div className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <Info className="h-4 w-4 mt-0.5 shrink-0 text-[#F59E0B]" aria-hidden="true" />
        <div>
          <p className="text-xs font-medium text-[#F59E0B]">
            Demonstration Mode — Interactive Session Data (Zero Firestore Writes)
          </p>
          <p className="mt-1 text-xs text-[#CBD5E1]">
            Entries added, edited, or deleted here remain strictly in Demonstration Mode and recalculate Demo Dashboard, Analytics, and AI Coach without touching your personal Firestore records.
          </p>
        </div>
      </div>
      {onDataModeChange && (
        <button
          type="button"
          onClick={() => onDataModeChange('personal')}
          className="rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] transition-colors cursor-pointer whitespace-nowrap"
        >
          Switch to Live Personal Data
        </button>
      )}
    </div>
  ) : null;

  const manualDisabledBanner = !isDemoMode ? (
    <div className="mt-5 rounded-lg border border-[#242933] bg-[#0B0D10] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
      <div className="text-[#94A3B8]">
        <strong className="text-[#F2F4F7] font-medium">
          Manual health-data logging is disabled for this version.
        </strong>{' '}
        Live Personal reads strictly from Connected Devices &amp; synced Google Health records (Last
        sync: <span className="font-mono text-[#CBD5E1]">{lastSyncedLabel}</span>).
      </div>
      <button
        type="button"
        onClick={() => onNavigate('devices')}
        className="rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-1.5 text-xs font-medium text-[#B8F135] hover:border-[#B8F135] cursor-pointer whitespace-nowrap"
      >
        Open Connected Devices
      </button>
    </div>
  ) : null;

  const runPersist = async (action: () => Promise<void>, successText: string) => {
    try {
      assertPersonalWriteAllowed({
        isSignedIn: Boolean(user),
        dataMode: effectiveMode,
      });
    } catch (guardErr) {
      setErrorMessage(
        guardErr instanceof Error ? guardErr.message : 'Unable to save in current mode.'
      );
      return;
    }

    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await action();
      await refreshUserData();
      setStatusMessage(successText);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save record to Firestore.');
    } finally {
      setSaving(false);
    }
  };

  if (section === 'profile') {
    const bodyMeasurementRows = selectBodyMeasurementsForMode({
      effectiveMode,
      personalBodyMeasurements: isDemoMode ? [] : userBundle?.bodyMeasurements ?? [],
      demoBodyMeasurements: isDemoMode ? demoBundle.bodyMeasurements : undefined,
    });

    return (
      <div className="space-y-6">
        {modeBanner}
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#1A1D24]">
            <div>
              <p className="text-xs font-medium text-[#B8F135]">
                {isDemoMode
                  ? 'Demonstration Sample Profile · Session Editable (Zero Firestore Writes)'
                  : 'Live Personal Firestore Profile Document'}
              </p>
              <h2 className="mt-1 font-display text-3xl font-bold text-[#F2F4F7]">
                Profile &amp; Biometric Baselines
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dashboard</span>
            </button>
          </div>

          {statusMessage && (
            <p role="status" className="mt-4 text-xs text-[#B8F135] flex items-center gap-1.5">
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{statusMessage}</span>
            </p>
          )}
          {errorMessage && (
            <p role="alert" className="mt-4 text-xs text-[#FCA5A5]">
              {errorMessage}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isDemoMode) {
                runDemoMutation(() => {
                  saveDemoProfile({
                    displayName,
                    baselineHrvMs,
                    baselineRhrBpm,
                    sleepTargetMinutes,
                    dailyCalorieTarget,
                    preferredUnitSystem,
                  });
                }, 'Updated Demonstration profile & baselines and recalculated recovery scores.');
                return;
              }
              runPersist(
                () =>
                  saveProfile({
                    displayName,
                    baselineHrvMs,
                    baselineRhrBpm,
                    sleepTargetMinutes,
                    dailyCalorieTarget,
                    preferredUnitSystem,
                  }),
                'Profile and baselines saved to Firestore.'
              );
            }}
            className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2"
          >
            <div>
              <label htmlFor="prof-name" className="block text-xs font-medium text-[#CBD5E1]">
                Display Name
              </label>
              <input
                id="prof-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-sm text-[#F2F4F7] disabled:opacity-50"
              />
            </div>

            <div>
              <label htmlFor="prof-units" className="block text-xs font-medium text-[#CBD5E1]">
                Preferred Units
              </label>
              <select
                id="prof-units"
                value={preferredUnitSystem}
                onChange={(e) =>
                  setPreferredUnitSystem(e.target.value === 'imperial' ? 'imperial' : 'metric')
                }
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-sm text-[#F2F4F7] disabled:opacity-50"
              >
                <option value="metric">Metric (kg, km, ml)</option>
                <option value="imperial">Imperial (lb, mi, oz)</option>
              </select>
            </div>

            <div>
              <label htmlFor="prof-hrv" className="block text-xs font-medium text-[#CBD5E1]">
                Baseline HRV (ms)
              </label>
              <input
                id="prof-hrv"
                type="number"
                min={10}
                max={250}
                value={baselineHrvMs}
                onChange={(e) => setBaselineHrvMs(Number(e.target.value))}
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 font-mono text-sm text-[#F2F4F7] disabled:opacity-50"
              />
            </div>

            <div>
              <label htmlFor="prof-rhr" className="block text-xs font-medium text-[#CBD5E1]">
                Baseline Resting HR (bpm)
              </label>
              <input
                id="prof-rhr"
                type="number"
                min={30}
                max={120}
                value={baselineRhrBpm}
                onChange={(e) => setBaselineRhrBpm(Number(e.target.value))}
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 font-mono text-sm text-[#F2F4F7] disabled:opacity-50"
              />
            </div>

            <div>
              <label htmlFor="prof-sleep" className="block text-xs font-medium text-[#CBD5E1]">
                Nightly Sleep Target (minutes)
              </label>
              <input
                id="prof-sleep"
                type="number"
                min={240}
                max={720}
                value={sleepTargetMinutes}
                onChange={(e) => setSleepTargetMinutes(Number(e.target.value))}
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 font-mono text-sm text-[#F2F4F7] disabled:opacity-50"
              />
            </div>

            <div>
              <label htmlFor="prof-cal" className="block text-xs font-medium text-[#CBD5E1]">
                Daily Calorie Target (kcal)
              </label>
              <input
                id="prof-cal"
                type="number"
                min={800}
                max={8000}
                value={dailyCalorieTarget}
                onChange={(e) => setDailyCalorieTarget(Number(e.target.value))}
                disabled={!canEditProfile}
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 font-mono text-sm text-[#F2F4F7] disabled:opacity-50"
              />
            </div>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={!canEditProfile || saving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#B8F135] px-5 py-2.5 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {saving
                    ? 'Saving...'
                    : isDemoMode
                    ? 'Save Demo Profile & Baselines'
                    : 'Save Baselines to Firestore'}
                </span>
              </button>
            </div>
          </form>
        </div>

        {/* Body Measurements Log & History */}
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#1A1D24]">
            <div>
              <p className="text-xs font-medium text-[#B8F135]">
                {isDemoMode
                  ? 'Demonstration Body Composition History · Session Editable'
                  : `Body Composition History · /users/${user ? user.uid.slice(0, 8) : 'uid'}/bodyMeasurements`}
              </p>
              <h3 className="mt-1 font-display text-2xl font-bold text-[#F2F4F7]">
                Weight &amp; Body Measurements
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                {isDemoMode
                  ? 'Add, edit, or delete demonstration body measurements (unique per date). Changes update Dashboard & Health Analytics immediately.'
                  : `Body composition history synced via Google Health / Firestore (Last sync: ${lastSyncedLabel}).`}
              </p>
            </div>
            {isDemoMode && (
              <button
                type="button"
                onClick={() =>
                  runDemoMutation(() => {
                    resetDemoData();
                    resetSectionInputs();
                  }, 'Reset demonstration dataset to the 7-day baseline.')
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#F59E0B] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset 7-Day Demo</span>
              </button>
            )}
          </div>

          {manualDisabledBanner}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isDemoMode) {
                setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                return;
              }
              runDemoMutation(() => {
                const payload = {
                  date: bmDate,
                  weightKg: parseRequiredNumber(bmWeightKg, 'Weight (kg)'),
                  bodyFatPct: parseOptionalNumber(bmBodyFatPct, 'Body Fat %'),
                  waistCm: parseOptionalNumber(bmWaistCm, 'Waist (cm)'),
                  notes: bmNotes,
                };
                if (editingBmDate) {
                  updateBodyMeasurement(editingBmDate, payload);
                } else {
                  addBodyMeasurement(payload);
                }
                setEditingBmDate(null);
                setBmWeightKg('');
                setBmBodyFatPct('');
                setBmWaistCm('');
                setBmNotes('');
              }, editingBmDate
                ? `Updated demonstration body measurement for ${bmDate}.`
                : `Added demonstration body measurement for ${bmDate}.`);
            }}
            className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-5"
          >
            <div>
              <label htmlFor="prof-bm-date" className="block text-xs text-[#CBD5E1]">
                Date
              </label>
              <input
                id="prof-bm-date"
                type="date"
                value={bmDate}
                onChange={(e) => setBmDate(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="prof-bm-weight" className="block text-xs text-[#CBD5E1]">
                Weight (kg)
              </label>
              <input
                id="prof-bm-weight"
                type="number"
                step="0.1"
                min={20}
                max={350}
                placeholder="e.g. 72.5"
                value={bmWeightKg}
                onChange={(e) => setBmWeightKg(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="prof-bm-bf" className="block text-xs text-[#CBD5E1]">
                Body Fat % (opt.)
              </label>
              <input
                id="prof-bm-bf"
                type="number"
                step="0.1"
                min={2}
                max={70}
                value={bmBodyFatPct}
                onChange={(e) => setBmBodyFatPct(e.target.value)}
                disabled={!canLogManualHealthData}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="prof-bm-waist" className="block text-xs text-[#CBD5E1]">
                Waist cm (opt.)
              </label>
              <input
                id="prof-bm-waist"
                type="number"
                step="0.1"
                min={30}
                max={250}
                value={bmWaistCm}
                onChange={(e) => setBmWaistCm(e.target.value)}
                disabled={!canLogManualHealthData}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="prof-bm-notes" className="block text-xs text-[#CBD5E1]">
                Note (opt.)
              </label>
              <input
                id="prof-bm-notes"
                type="text"
                value={bmNotes}
                onChange={(e) => setBmNotes(e.target.value)}
                disabled={!canLogManualHealthData}
                placeholder="Morning weigh-in"
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div className="sm:col-span-5 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!canLogManualHealthData || saving}
                className={`inline-flex items-center gap-2 rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                  canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {!canLogManualHealthData
                    ? 'Manual Logging Disabled'
                    : editingBmDate
                    ? 'Update Body Measurement'
                    : 'Add Body Measurement'}
                </span>
              </button>
              {isDemoMode && editingBmDate && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBmDate(null);
                    setBmWeightKg('');
                    setBmBodyFatPct('');
                    setBmWaistCm('');
                    setBmNotes('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel Edit</span>
                </button>
              )}
            </div>
          </form>

          <div className="mt-6 border-t border-[#1A1D24] pt-4 text-xs text-[#CBD5E1]">
            {bodyMeasurementRows.length === 0 ? (
              <p className="text-[#64748B]">
                {isDemoMode
                  ? 'No demonstration body measurements remaining. Add one above or reset the demo.'
                  : 'Not logged — no body measurements recorded in Firestore yet.'}
              </p>
            ) : (
              <div className="divide-y divide-[#1A1D24]">
                {bodyMeasurementRows.map((m) => (
                  <div
                    key={m.date}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 min-w-0 items-center gap-3">
                      <span>{m.date}</span>
                      <span className="text-[#F2F4F7] font-semibold">
                        {m.weightKg !== null ? `${m.weightKg.toFixed(1)} kg` : 'Unavailable'}
                      </span>
                      <span className="text-[#94A3B8]">
                        {m.bodyFatPct !== null ? `${m.bodyFatPct.toFixed(1)}% BF` : 'BF —'}
                        {m.waistCm !== null ? ` · ${m.waistCm.toFixed(1)} cm` : ''}
                      </span>
                      <span className="text-[#64748B] truncate sm:text-right">
                        {m.notes ? `${m.notes} · ` : ''}
                        {m.sourceLabel}
                      </span>
                    </div>
                    {isDemoMode && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit body measurement for ${m.date}`}
                          onClick={() => {
                            setEditingBmDate(m.date);
                            setBmDate(m.date);
                            setBmWeightKg(m.weightKg !== null ? String(m.weightKg) : '');
                            setBmBodyFatPct(m.bodyFatPct !== null ? String(m.bodyFatPct) : '');
                            setBmWaistCm(m.waistCm !== null ? String(m.waistCm) : '');
                            setBmNotes(
                              m.notes === 'Demonstration sample' ? '' : m.notes
                            );
                            setErrorMessage(null);
                            setStatusMessage(null);
                          }}
                          className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete body measurement for ${m.date}`}
                          onClick={() =>
                            runDemoMutation(() => {
                              deleteBodyMeasurement(m.date);
                              if (editingBmDate === m.date) {
                                setEditingBmDate(null);
                              }
                            }, `Deleted demonstration body measurement for ${m.date}.`)
                          }
                          className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Synced History + Disabled Manual Entry Preview for: recovery, sleep, activity, workouts, nutrition
  return (
    <div className="space-y-6">
      {modeBanner}

      <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#1A1D24]">
          <div>
            <p className="text-xs font-medium text-[#B8F135]">
              {isDemoMode
                ? 'Demonstration Mode — Interactive Session Data (Zero Firestore Writes)'
                : `Live Personal Telemetry · Synced via Connected Devices (Last sync: ${lastSyncedLabel})`}
            </p>
            <h2 className="mt-1.5 font-display text-3xl font-bold text-[#F2F4F7]">
              {section === 'recovery'
                ? 'Recovery & Daily Health Metrics'
                : section === 'sleep'
                ? 'Sleep Analytics & Architecture'
                : section === 'activity'
                ? 'Activity & Steps Tracking'
                : section === 'workouts'
                ? 'Workout Tracking'
                : 'Nutrition & Macro Tracking'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </button>
        </div>

        {statusMessage && (
          <p role="status" className="mt-4 text-xs text-[#B8F135] flex items-center gap-1.5">
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>{statusMessage}</span>
          </p>
        )}
        {errorMessage && (
          <p role="alert" className="mt-4 text-xs text-[#FCA5A5]">
            {errorMessage}
          </p>
        )}

        {manualDisabledBanner}

        {/* Section-specific manual entry form (active strictly in Demo Mode; locked in Live Personal) */}
        {section === 'recovery' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isDemoMode) {
                setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                return;
              }
              runDemoMutation(() => {
                const payload = {
                  date: metricDate,
                  hrvMs: parseRequiredNumber(hrvMs, 'HRV (ms)'),
                  rhrBpm: parseRequiredNumber(rhrBpm, 'Resting HR (bpm)'),
                  notes: metricNotes,
                };
                if (editingKey) {
                  updateHealthMetric(editingKey, payload);
                } else {
                  addHealthMetric(payload);
                }
                setEditingKey(null);
                setHrvMs('');
                setRhrBpm('');
                setMetricNotes('');
              }, editingKey
                ? `Updated demonstration recovery record for ${metricDate}.`
                : `Added demonstration recovery record for ${metricDate}.`);
            }}
            className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-4"
          >
            <div>
              <label htmlFor="hm-date" className="block text-xs text-[#CBD5E1]">
                Date
              </label>
              <input
                id="hm-date"
                type="date"
                value={metricDate}
                onChange={(e) => setMetricDate(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="hm-hrv" className="block text-xs text-[#CBD5E1]">
                HRV (ms)
              </label>
              <input
                id="hm-hrv"
                type="number"
                min={5}
                max={300}
                placeholder="e.g. 68"
                value={hrvMs}
                onChange={(e) => setHrvMs(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="hm-rhr" className="block text-xs text-[#CBD5E1]">
                Resting HR (bpm)
              </label>
              <input
                id="hm-rhr"
                type="number"
                min={25}
                max={160}
                placeholder="e.g. 54"
                value={rhrBpm}
                onChange={(e) => setRhrBpm(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="hm-notes" className="block text-xs text-[#CBD5E1]">
                Morning Note
              </label>
              <input
                id="hm-notes"
                type="text"
                value={metricNotes}
                onChange={(e) => setMetricNotes(e.target.value)}
                disabled={!canLogManualHealthData}
                placeholder="Optional morning note"
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={!canLogManualHealthData || saving}
                  className={`rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                    canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                  }`}
                >
                  {!canLogManualHealthData
                    ? 'Manual Entry Disabled'
                    : editingKey
                    ? 'Update Recovery Record'
                    : 'Add Recovery Record'}
                </button>
                {isDemoMode && editingKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingKey(null);
                      setHrvMs('');
                      setRhrBpm('');
                      setMetricNotes('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cancel Edit</span>
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                {isDemoMode
                  ? 'Unique 1 record per date · Immediately updates Dashboard, Analytics & Demo AI Coach.'
                  : 'HRV & Resting HR are populated automatically when synced via Connected Devices.'}
              </p>
            </div>
          </form>
        )}

        {section === 'sleep' && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="group"
                aria-label="Sleep logging mode"
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E222A] bg-[#090A0C] p-1"
              >
                <button
                  type="button"
                  aria-pressed={sleepMode === 'stages'}
                  onClick={() => setSleepMode('stages')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    sleepMode === 'stages'
                      ? 'bg-[#1A1F28] text-[#B8F135]'
                      : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                  }`}
                >
                  With Sleep Stages
                </button>
                <button
                  type="button"
                  aria-pressed={sleepMode === 'duration_only'}
                  onClick={() => setSleepMode('duration_only')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    sleepMode === 'duration_only'
                      ? 'bg-[#1A1F28] text-[#B8F135]'
                      : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                  }`}
                >
                  Total Duration Only
                </button>
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                {sleepMode === 'duration_only'
                  ? 'Stage breakdown stays empty (never estimated) for duration-only imports.'
                  : 'Displays Deep, REM, and Light stage minutes alongside total sleep duration.'}
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isDemoMode) {
                  setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                  return;
                }
                runDemoMutation(() => {
                  const awakeVal = parseOptionalNumber(awakeMinutes, 'Awake (min)') ?? 0;
                  const effVal = parseRequiredNumber(efficiencyPct, 'Efficiency %');
                  const payload =
                    sleepMode === 'duration_only'
                      ? {
                          date: metricDate,
                          mode: 'duration_only' as const,
                          totalMinutesOnly: parseRequiredNumber(
                            totalSleepMinutes,
                            'Total Sleep (min)'
                          ),
                          awakeMinutes: awakeVal,
                          efficiencyPct: effVal,
                        }
                      : {
                          date: metricDate,
                          mode: 'stages' as const,
                          deepMinutes: parseRequiredNumber(deepMinutes, 'Deep (min)'),
                          remMinutes: parseRequiredNumber(remMinutes, 'REM (min)'),
                          lightMinutes: parseRequiredNumber(lightMinutes, 'Light (min)'),
                          awakeMinutes: awakeVal,
                          efficiencyPct: effVal,
                        };
                  if (editingKey) {
                    updateSleepRecord(editingKey, payload);
                  } else {
                    addSleepRecord(payload);
                  }
                  setEditingKey(null);
                  setTotalSleepMinutes('');
                  setDeepMinutes('');
                  setRemMinutes('');
                  setLightMinutes('');
                  setAwakeMinutes('');
                  setEfficiencyPct('');
                }, editingKey
                  ? `Updated demonstration sleep record for ${metricDate}.`
                  : `Added demonstration sleep record for ${metricDate}.`);
              }}
              className="grid grid-cols-2 gap-4 sm:grid-cols-6"
            >
              <div>
                <label htmlFor="sl-date" className="block text-xs text-[#CBD5E1]">
                  Date
                </label>
                <input
                  id="sl-date"
                  type="date"
                  value={metricDate}
                  onChange={(e) => setMetricDate(e.target.value)}
                  disabled={!canLogManualHealthData}
                  className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
                />
              </div>

              {sleepMode === 'duration_only' ? (
                <div className="sm:col-span-2">
                  <label htmlFor="sl-total" className="block text-xs text-[#CBD5E1]">
                    Total Sleep (min)
                  </label>
                  <input
                    id="sl-total"
                    type="number"
                    min={1}
                    max={1440}
                    placeholder="e.g. 450"
                    value={totalSleepMinutes}
                    onChange={(e) => setTotalSleepMinutes(e.target.value)}
                    disabled={!canLogManualHealthData}
                    className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor="sl-deep" className="block text-xs text-[#CBD5E1]">
                      Deep (min)
                    </label>
                    <input
                      id="sl-deep"
                      type="number"
                      min={0}
                      max={600}
                      placeholder="e.g. 85"
                      value={deepMinutes}
                      onChange={(e) => setDeepMinutes(e.target.value)}
                      disabled={!canLogManualHealthData}
                      className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label htmlFor="sl-rem" className="block text-xs text-[#CBD5E1]">
                      REM (min)
                    </label>
                    <input
                      id="sl-rem"
                      type="number"
                      min={0}
                      max={600}
                      placeholder="e.g. 100"
                      value={remMinutes}
                      onChange={(e) => setRemMinutes(e.target.value)}
                      disabled={!canLogManualHealthData}
                      className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label htmlFor="sl-light" className="block text-xs text-[#CBD5E1]">
                      Light (min)
                    </label>
                    <input
                      id="sl-light"
                      type="number"
                      min={0}
                      max={900}
                      placeholder="e.g. 240"
                      value={lightMinutes}
                      onChange={(e) => setLightMinutes(e.target.value)}
                      disabled={!canLogManualHealthData}
                      className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="sl-awake" className="block text-xs text-[#CBD5E1]">
                  Awake (min)
                </label>
                <input
                  id="sl-awake"
                  type="number"
                  min={0}
                  max={480}
                  placeholder="Optional (0)"
                  value={awakeMinutes}
                  onChange={(e) => setAwakeMinutes(e.target.value)}
                  disabled={!canLogManualHealthData}
                  className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor="sl-eff" className="block text-xs text-[#CBD5E1]">
                  Efficiency %
                </label>
                <input
                  id="sl-eff"
                  type="number"
                  min={1}
                  max={100}
                  placeholder="e.g. 92"
                  value={efficiencyPct}
                  onChange={(e) => setEfficiencyPct(e.target.value)}
                  disabled={!canLogManualHealthData}
                  className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
                />
              </div>
              <div className="col-span-2 sm:col-span-6 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={!canLogManualHealthData || saving}
                  className={`rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                    canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                  }`}
                >
                  {!canLogManualHealthData
                    ? 'Manual Entry Disabled'
                    : editingKey
                    ? 'Update Sleep Record'
                    : 'Add Sleep Record'}
                </button>
                {isDemoMode && editingKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingKey(null);
                      setTotalSleepMinutes('');
                      setDeepMinutes('');
                      setRemMinutes('');
                      setLightMinutes('');
                      setAwakeMinutes('');
                      setEfficiencyPct('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cancel Edit</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {section === 'activity' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isDemoMode) {
                setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                return;
              }
              runDemoMutation(() => {
                const payload = {
                  date: metricDate,
                  steps: parseRequiredNumber(steps, 'Daily Steps'),
                  activeCalories: parseRequiredNumber(activeCalories, 'Active Calories'),
                  activeMinutes: parseOptionalNumber(activeMinutes, 'Activity Minutes'),
                  strainScore: parseRequiredNumber(activityStrain, 'Day Strain (0-21)'),
                };
                if (editingKey) {
                  updateActivityLog(editingKey, payload);
                } else {
                  addActivityLog(payload);
                }
                setEditingKey(null);
                setSteps('');
                setActiveCalories('');
                setActiveMinutes('');
                setActivityStrain('');
              }, editingKey
                ? `Updated demonstration activity log for ${metricDate}.`
                : `Added demonstration activity log for ${metricDate}.`);
            }}
            className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-5"
          >
            <div>
              <label htmlFor="act-date" className="block text-xs text-[#CBD5E1]">
                Date
              </label>
              <input
                id="act-date"
                type="date"
                value={metricDate}
                onChange={(e) => setMetricDate(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="act-steps" className="block text-xs text-[#CBD5E1]">
                Daily Steps
              </label>
              <input
                id="act-steps"
                type="number"
                min={0}
                max={150000}
                placeholder="e.g. 8500"
                value={steps}
                onChange={(e) => setSteps(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="act-cal" className="block text-xs text-[#CBD5E1]">
                Active Calories
              </label>
              <input
                id="act-cal"
                type="number"
                min={0}
                max={12000}
                placeholder="e.g. 480"
                value={activeCalories}
                onChange={(e) => setActiveCalories(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="act-minutes" className="block text-xs text-[#CBD5E1]">
                Activity Minutes
              </label>
              <input
                id="act-minutes"
                type="number"
                min={0}
                max={1440}
                placeholder="e.g. 60"
                value={activeMinutes}
                onChange={(e) => setActiveMinutes(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="act-strain" className="block text-xs text-[#CBD5E1]">
                Day Strain (0–21)
              </label>
              <input
                id="act-strain"
                type="number"
                step="0.1"
                min={0}
                max={21}
                placeholder="e.g. 10.5"
                value={activityStrain}
                onChange={(e) => setActivityStrain(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div className="sm:col-span-5 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!canLogManualHealthData || saving}
                className={`rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                  canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                {!canLogManualHealthData
                  ? 'Manual Entry Disabled'
                  : editingKey
                  ? 'Update Activity Log'
                  : 'Add Activity Log'}
              </button>
              {isDemoMode && editingKey && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(null);
                    setSteps('');
                    setActiveCalories('');
                    setActiveMinutes('');
                    setActivityStrain('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel Edit</span>
                </button>
              )}
            </div>
          </form>
        )}

        {section === 'workouts' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isDemoMode) {
                setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                return;
              }
              runDemoMutation(() => {
                const zones = {
                  zone1: parseOptionalNumber(z1, 'Zone 1 (min)') ?? 0,
                  zone2: parseOptionalNumber(z2, 'Zone 2 (min)') ?? 0,
                  zone3: parseOptionalNumber(z3, 'Zone 3 (min)') ?? 0,
                  zone4: parseOptionalNumber(z4, 'Zone 4 (min)') ?? 0,
                  zone5: parseOptionalNumber(z5, 'Zone 5 (min)') ?? 0,
                };
                const payload = {
                  date: metricDate,
                  title: workoutTitle,
                  category: workoutCategory,
                  durationMin: parseOptionalNumber(workoutDurationMin, 'Duration (min)'),
                  zones,
                  caloriesBurned: parseRequiredNumber(workoutCalories, 'Calories Burned'),
                };
                if (editingKey) {
                  updateWorkout(editingKey, payload);
                } else {
                  addWorkout(payload);
                }
                setEditingKey(null);
                setWorkoutTitle('');
                setWorkoutDurationMin('');
                setZ1('');
                setZ2('');
                setZ3('');
                setZ4('');
                setZ5('');
                setWorkoutCalories('');
              }, editingKey
                ? `Updated demonstration workout '${workoutTitle.trim()}' for ${metricDate}.`
                : `Added demonstration workout '${workoutTitle.trim()}' for ${metricDate}.`);
            }}
            className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-5"
          >
            <div>
              <label htmlFor="wo-date" className="block text-xs text-[#CBD5E1]">
                Date
              </label>
              <input
                id="wo-date"
                type="date"
                value={metricDate}
                onChange={(e) => setMetricDate(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
              />
            </div>
            <div className="col-span-2">
              <label htmlFor="wo-title" className="block text-xs text-[#CBD5E1]">
                Workout Title
              </label>
              <input
                id="wo-title"
                type="text"
                value={workoutTitle}
                onChange={(e) => setWorkoutTitle(e.target.value)}
                disabled={!canLogManualHealthData}
                placeholder="Morning Tempo 6K"
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-cat" className="block text-xs text-[#CBD5E1]">
                Category
              </label>
              <select
                id="wo-cat"
                value={workoutCategory}
                onChange={(e) => setWorkoutCategory(e.target.value as WorkoutCategory)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 text-xs text-[#F2F4F7] disabled:opacity-50"
              >
                <option value="Running">Running</option>
                <option value="Cycling">Cycling</option>
                <option value="Strength">Strength</option>
                <option value="HIIT">HIIT</option>
                <option value="Mobility">Mobility</option>
                <option value="Rowing">Rowing</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="wo-duration" className="block text-xs text-[#CBD5E1]">
                Duration (min)
              </label>
              <input
                id="wo-duration"
                type="number"
                min={1}
                max={1440}
                placeholder="e.g. 45"
                value={workoutDurationMin}
                onChange={(e) => setWorkoutDurationMin(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-z1" className="block text-xs text-[#CBD5E1]">
                Zone 1 (min)
              </label>
              <input
                id="wo-z1"
                type="number"
                min={0}
                placeholder="0"
                value={z1}
                onChange={(e) => setZ1(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-z2" className="block text-xs text-[#CBD5E1]">
                Zone 2 (min)
              </label>
              <input
                id="wo-z2"
                type="number"
                min={0}
                placeholder="0"
                value={z2}
                onChange={(e) => setZ2(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-z3" className="block text-xs text-[#CBD5E1]">
                Zone 3 (min)
              </label>
              <input
                id="wo-z3"
                type="number"
                min={0}
                placeholder="0"
                value={z3}
                onChange={(e) => setZ3(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-z4" className="block text-xs text-[#CBD5E1]">
                Zone 4 (min)
              </label>
              <input
                id="wo-z4"
                type="number"
                min={0}
                placeholder="0"
                value={z4}
                onChange={(e) => setZ4(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-z5" className="block text-xs text-[#CBD5E1]">
                Zone 5 (min)
              </label>
              <input
                id="wo-z5"
                type="number"
                min={0}
                placeholder="0"
                value={z5}
                onChange={(e) => setZ5(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="wo-cal" className="block text-xs text-[#CBD5E1]">
                Calories Burned
              </label>
              <input
                id="wo-cal"
                type="number"
                min={0}
                placeholder="e.g. 420"
                value={workoutCalories}
                onChange={(e) => setWorkoutCalories(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div className="col-span-2 sm:col-span-5 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!canLogManualHealthData || saving}
                className={`rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                  canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                {!canLogManualHealthData
                  ? 'Manual Entry Disabled'
                  : editingKey
                  ? 'Update Workout'
                  : 'Add Workout'}
              </button>
              {isDemoMode && editingKey && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(null);
                    setWorkoutTitle('');
                    setWorkoutDurationMin('');
                    setZ1('');
                    setZ2('');
                    setZ3('');
                    setZ4('');
                    setZ5('');
                    setWorkoutCalories('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel Edit</span>
                </button>
              )}
            </div>
          </form>
        )}

        {section === 'nutrition' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isDemoMode) {
                setErrorMessage(MANUAL_HEALTH_ENTRY_DISABLED_MSG);
                return;
              }
              runDemoMutation(() => {
                const payload = {
                  date: metricDate,
                  calories: parseRequiredNumber(calories, 'Calories (kcal)'),
                  proteinGrams: parseRequiredNumber(proteinGrams, 'Protein (g)'),
                  carbsGrams: parseRequiredNumber(carbsGrams, 'Carbs (g)'),
                  fatGrams: parseRequiredNumber(fatGrams, 'Fat (g)'),
                  hydrationMl: parseRequiredNumber(hydrationMl, 'Water (ml)'),
                };
                if (editingKey) {
                  updateNutritionLog(editingKey, payload);
                } else {
                  addNutritionLog(payload);
                }
                setEditingKey(null);
                setCalories('');
                setProteinGrams('');
                setCarbsGrams('');
                setFatGrams('');
                setHydrationMl('');
              }, editingKey
                ? `Updated demonstration nutrition log for ${metricDate}.`
                : `Added demonstration nutrition log for ${metricDate}.`);
            }}
            className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-6"
          >
            <div>
              <label htmlFor="nut-date" className="block text-xs text-[#CBD5E1]">
                Date
              </label>
              <input
                id="nut-date"
                type="date"
                value={metricDate}
                onChange={(e) => setMetricDate(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="nut-cal" className="block text-xs text-[#CBD5E1]">
                Calories (kcal)
              </label>
              <input
                id="nut-cal"
                type="number"
                min={0}
                placeholder="e.g. 2200"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="nut-pro" className="block text-xs text-[#CBD5E1]">
                Protein (g)
              </label>
              <input
                id="nut-pro"
                type="number"
                min={0}
                placeholder="e.g. 150"
                value={proteinGrams}
                onChange={(e) => setProteinGrams(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="nut-carb" className="block text-xs text-[#CBD5E1]">
                Carbs (g)
              </label>
              <input
                id="nut-carb"
                type="number"
                min={0}
                placeholder="e.g. 240"
                value={carbsGrams}
                onChange={(e) => setCarbsGrams(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="nut-fat" className="block text-xs text-[#CBD5E1]">
                Fat (g)
              </label>
              <input
                id="nut-fat"
                type="number"
                min={0}
                placeholder="e.g. 70"
                value={fatGrams}
                onChange={(e) => setFatGrams(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="nut-hyd" className="block text-xs text-[#CBD5E1]">
                Water (ml)
              </label>
              <input
                id="nut-hyd"
                type="number"
                min={0}
                placeholder="e.g. 2500"
                value={hydrationMl}
                onChange={(e) => setHydrationMl(e.target.value)}
                disabled={!canLogManualHealthData}
                className="mt-1 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#475569] disabled:opacity-50"
              />
            </div>
            <div className="col-span-2 sm:col-span-6 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!canLogManualHealthData || saving}
                className={`rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] disabled:opacity-50 ${
                  canLogManualHealthData ? 'hover:bg-[#C9F75E] cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                {!canLogManualHealthData
                  ? 'Manual Entry Disabled'
                  : editingKey
                  ? 'Update Nutrition Log'
                  : 'Add Nutrition Log'}
              </button>
              {isDemoMode && editingKey && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(null);
                    setCalories('');
                    setProteinGrams('');
                    setCarbsGrams('');
                    setFatGrams('');
                    setHydrationMl('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#94A3B8] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel Edit</span>
                </button>
              )}
            </div>
          </form>
        )}
      </div>

      {/* Saved User Records Table (Strict Personal vs Demonstration Isolation) */}
      <div className="rounded-xl border border-[#1E222A] bg-[#101216] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1A1D24] flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#F2F4F7]">
            {isDemoMode
              ? 'Demonstration Session Records (Editable)'
              : 'Your Saved Firestore Records'}
          </h3>
          {isDemoMode && (
            <button
              type="button"
              onClick={() =>
                runDemoMutation(() => {
                  resetDemoData();
                  resetSectionInputs();
                }, 'Reset demonstration dataset to the 7-day baseline.')
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#242933] bg-[#090A0C] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#F59E0B] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset 7-Day Demo</span>
            </button>
          )}
        </div>

        <div className="p-6 text-xs text-[#CBD5E1]">
          {section === 'workouts' && !isDemoMode && (
            <>
              {(userBundle?.workouts.length ?? 0) === 0 ? (
                <p className="text-[#64748B]">Not logged — no workout records saved in Firestore yet.</p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {userBundle!.workouts.map((w) => {
                    const prov = formatRecordSourceProvenance({
                      source: w.source,
                      sourceDetail: w.sourceDetail,
                      provenanceOrigin: w.provenanceOrigin,
                      verificationStatus: w.verificationStatus,
                      excludeFromAnalytics: w.excludeFromAnalytics,
                      flagReason: w.flagReason,
                    });
                    return (
                      <div key={w.id} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <p className="font-semibold text-[#F2F4F7]">
                            {w.title}{' '}
                            {prov.isExcluded && (
                              <span className="ml-2 text-[11px] font-mono font-normal text-[#F59E0B]">
                                [Flagged · Excluded]
                              </span>
                            )}
                          </p>
                          <p className="text-[#94A3B8] font-mono mt-0.5">
                            {w.date} · {w.category} · {w.durationMin} min · Strain {w.strainScore} · Source:{' '}
                            {prov.label} · {prov.verificationLabel}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete '${w.title}'`}
                          disabled={!canPersistToFirestore || saving}
                          onClick={() =>
                            runPersist(
                              () => deleteWorkoutRecord(user!.uid, w.id),
                              `Deleted workout '${w.title}'.`
                            )
                          }
                          className="rounded-lg p-2 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {section === 'workouts' && isDemoMode && (
            <>
              {demoBundle.workouts.length === 0 ? (
                <p className="text-[#64748B]">No demonstration workouts logged yet.</p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {demoBundle.workouts.map((item) => (
                    <div
                      key={item.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 min-w-0 items-center gap-3">
                        <span>{item.date}</span>
                        <span className="text-[#F2F4F7]">{item.title}</span>
                        <span className="sm:text-right">
                          {item.category} · {item.durationMin}m · {item.caloriesBurned} kcal · Strain{' '}
                          {item.strainScore}
                        </span>
                        <span className="text-[#64748B] sm:text-right">Demonstration</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit '${item.title}' (${item.date})`}
                          onClick={() => {
                            setEditingKey(item.id);
                            setMetricDate(item.date);
                            setWorkoutTitle(item.title);
                            setWorkoutCategory(item.category);
                            setWorkoutDurationMin(String(item.durationMin));
                            setZ1(String(item.zone1Min));
                            setZ2(String(item.zone2Min));
                            setZ3(String(item.zone3Min));
                            setZ4(String(item.zone4Min));
                            setZ5(String(item.zone5Min));
                            setWorkoutCalories(String(item.caloriesBurned));
                            setErrorMessage(null);
                            setStatusMessage(null);
                          }}
                          className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete '${item.title}' (${item.date})`}
                          onClick={() =>
                            runDemoMutation(() => {
                              deleteWorkout(item.id);
                              if (editingKey === item.id) {
                                setEditingKey(null);
                              }
                            }, `Deleted demonstration workout '${item.title}'.`)
                          }
                          className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {section === 'recovery' && (
            <>
              {(!isDemoMode ? userBundle?.healthMetrics.length ?? 0 : sortedDemoHealthMetrics.length) === 0 ? (
                <p className="text-[#64748B]">
                  {isDemoMode
                    ? 'No demonstration recovery records remaining. Add one above or reset the demo.'
                    : 'Not logged — no synced health metrics in Firestore yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {(!isDemoMode ? userBundle?.healthMetrics ?? [] : sortedDemoHealthMetrics).map(
                    (item) => {
                      const prov = formatRecordSourceProvenance({
                        source: item.source,
                        sourceDetail: 'sourceDetail' in item ? item.sourceDetail : undefined,
                        provenanceOrigin:
                          'provenanceOrigin' in item ? item.provenanceOrigin : undefined,
                        verificationStatus:
                          'verificationStatus' in item ? item.verificationStatus : undefined,
                        excludeFromAnalytics:
                          'excludeFromAnalytics' in item ? item.excludeFromAnalytics : undefined,
                        flagReason: 'flagReason' in item ? item.flagReason : undefined,
                      });
                      return (
                        <div
                          key={item.date}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                        >
                          <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 min-w-0 items-center gap-3">
                            <span className={prov.isExcluded ? 'text-[#94A3B8]' : ''}>
                              {item.date}
                            </span>
                            <span className={prov.isExcluded ? 'text-[#64748B]' : ''}>
                              HRV {item.hrvMs !== null ? `${item.hrvMs} ms` : 'Unavailable'} · RHR{' '}
                              {item.rhrBpm !== null ? `${item.rhrBpm} bpm` : 'Unavailable'}
                            </span>
                            <span
                              className={`sm:text-right ${
                                prov.isExcluded ? 'text-[#F59E0B]' : 'text-[#B8F135]'
                              }`}
                            >
                              {prov.isExcluded
                                ? 'Flagged · Excluded'
                                : item.recoveryScore !== null
                                ? `${item.recoveryScore}%`
                                : 'Insufficient Data'}
                            </span>
                            <span className="text-[#64748B] sm:text-right">
                              {prov.label} · {prov.verificationLabel}
                            </span>
                          </div>
                          {isDemoMode && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit recovery record for ${item.date}`}
                                onClick={() => {
                                  setEditingKey(item.date);
                                  setMetricDate(item.date);
                                  setHrvMs(item.hrvMs !== null ? String(item.hrvMs) : '');
                                  setRhrBpm(item.rhrBpm !== null ? String(item.rhrBpm) : '');
                                  setMetricNotes(item.notes ?? '');
                                  setErrorMessage(null);
                                  setStatusMessage(null);
                                }}
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete recovery record for ${item.date}`}
                                onClick={() =>
                                  runDemoMutation(() => {
                                    deleteHealthMetric(item.date);
                                    if (editingKey === item.date) setEditingKey(null);
                                  }, `Deleted demonstration recovery record for ${item.date}.`)
                                }
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </>
          )}

          {section === 'sleep' && (
            <>
              {(!isDemoMode ? userBundle?.sleepRecords.length ?? 0 : sortedDemoSleepRecords.length) === 0 ? (
                <p className="text-[#64748B]">
                  {isDemoMode
                    ? 'No demonstration sleep records remaining. Add one above or reset the demo.'
                    : 'Not logged — no synced sleep records in Firestore yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {(!isDemoMode ? userBundle?.sleepRecords ?? [] : sortedDemoSleepRecords).map(
                    (item) => {
                      const mins = item.sleepActualMinutes;
                      const eff = item.efficiencyPct;
                      const hasStages =
                        item.deepMinutes + item.remMinutes + item.lightMinutes > 0;
                      const prov = formatRecordSourceProvenance({
                        source: item.source,
                        sourceDetail: 'sourceDetail' in item ? item.sourceDetail : undefined,
                        provenanceOrigin:
                          'provenanceOrigin' in item ? item.provenanceOrigin : undefined,
                        verificationStatus:
                          'verificationStatus' in item ? item.verificationStatus : undefined,
                        excludeFromAnalytics:
                          'excludeFromAnalytics' in item ? item.excludeFromAnalytics : undefined,
                        flagReason: 'flagReason' in item ? item.flagReason : undefined,
                      });
                      return (
                        <div
                          key={item.date}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                        >
                          <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 min-w-0 items-center gap-3">
                            <span className={prov.isExcluded ? 'text-[#94A3B8]' : ''}>
                              {item.date}
                            </span>
                            <span className={prov.isExcluded ? 'text-[#64748B]' : ''}>
                              {formatMinutesAsHoursMinutes(mins)}
                            </span>
                            <span
                              className={`sm:text-right ${
                                prov.isExcluded ? 'text-[#F59E0B]' : 'text-[#38BDF8]'
                              }`}
                            >
                              {prov.isExcluded
                                ? 'Flagged · Excluded'
                                : `${eff}% eff · ${hasStages ? 'Stages' : 'Duration only'}`}
                            </span>
                            <span className="text-[#64748B] sm:text-right">
                              {prov.label} · {prov.verificationLabel}
                            </span>
                          </div>
                          {isDemoMode && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit sleep record for ${item.date}`}
                                onClick={() => {
                                  setEditingKey(item.date);
                                  setMetricDate(item.date);
                                  if (hasStages) {
                                    setSleepMode('stages');
                                    setDeepMinutes(String(item.deepMinutes));
                                    setRemMinutes(String(item.remMinutes));
                                    setLightMinutes(String(item.lightMinutes));
                                    setTotalSleepMinutes('');
                                  } else {
                                    setSleepMode('duration_only');
                                    setTotalSleepMinutes(String(item.sleepActualMinutes));
                                    setDeepMinutes('');
                                    setRemMinutes('');
                                    setLightMinutes('');
                                  }
                                  setAwakeMinutes(String(item.awakeMinutes));
                                  setEfficiencyPct(String(item.efficiencyPct));
                                  setErrorMessage(null);
                                  setStatusMessage(null);
                                }}
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete sleep record for ${item.date}`}
                                onClick={() =>
                                  runDemoMutation(() => {
                                    deleteSleepRecord(item.date);
                                    if (editingKey === item.date) setEditingKey(null);
                                  }, `Deleted demonstration sleep record for ${item.date}.`)
                                }
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </>
          )}

          {section === 'activity' && (
            <>
              {(!isDemoMode ? userBundle?.activityLogs.length ?? 0 : sortedDemoActivityLogs.length) === 0 ? (
                <p className="text-[#64748B]">
                  {isDemoMode
                    ? 'No demonstration activity logs remaining. Add one above or reset the demo.'
                    : 'Not logged — no synced activity logs in Firestore yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {(!isDemoMode ? userBundle?.activityLogs ?? [] : sortedDemoActivityLogs).map(
                    (item) => {
                      const prov = formatRecordSourceProvenance({
                        source: item.source,
                        sourceDetail: 'sourceDetail' in item ? item.sourceDetail : undefined,
                        provenanceOrigin:
                          'provenanceOrigin' in item ? item.provenanceOrigin : undefined,
                        verificationStatus:
                          'verificationStatus' in item ? item.verificationStatus : undefined,
                        excludeFromAnalytics:
                          'excludeFromAnalytics' in item ? item.excludeFromAnalytics : undefined,
                        flagReason: 'flagReason' in item ? item.flagReason : undefined,
                      });
                      return (
                        <div
                          key={item.date}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                        >
                          <div className="grid grid-cols-2 sm:grid-cols-5 flex-1 min-w-0 items-center gap-3">
                            <span className={prov.isExcluded ? 'text-[#94A3B8]' : ''}>
                              {item.date}
                            </span>
                            <span className={prov.isExcluded ? 'text-[#64748B]' : ''}>
                              {item.steps.toLocaleString()} steps
                              {item.activeMinutes != null ? ` · ${item.activeMinutes}m` : ''}
                            </span>
                            <span
                              className={`sm:text-right ${prov.isExcluded ? 'text-[#64748B]' : ''}`}
                            >
                              {item.activeCalories !== null
                                ? `${item.activeCalories.toLocaleString()} active kcal`
                                : item.totalEnergyKcal != null
                                ? `${item.totalEnergyKcal.toLocaleString()} total kcal (TDEE)`
                                : 'Active kcal Unavailable'}
                            </span>
                            <span
                              className={`sm:text-right ${prov.isExcluded ? 'text-[#F59E0B]' : ''}`}
                            >
                              {prov.isExcluded ? 'Flagged · Excluded' : `Strain ${item.strainScore}`}
                            </span>
                            <span className="text-[#64748B] sm:text-right">
                              {prov.label} · {prov.verificationLabel}
                            </span>
                          </div>
                          {isDemoMode && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit activity log for ${item.date}`}
                                onClick={() => {
                                  setEditingKey(item.date);
                                  setMetricDate(item.date);
                                  setSteps(String(item.steps));
                                  setActiveCalories(
                                    item.activeCalories !== null ? String(item.activeCalories) : '0'
                                  );
                                  setActiveMinutes(
                                    item.activeMinutes != null ? String(item.activeMinutes) : ''
                                  );
                                  setActivityStrain(String(item.strainScore));
                                  setErrorMessage(null);
                                  setStatusMessage(null);
                                }}
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete activity log for ${item.date}`}
                                onClick={() =>
                                  runDemoMutation(() => {
                                    deleteActivityLog(item.date);
                                    if (editingKey === item.date) setEditingKey(null);
                                  }, `Deleted demonstration activity log for ${item.date}.`)
                                }
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </>
          )}

          {section === 'nutrition' && (
            <>
              {(!isDemoMode ? userBundle?.nutritionLogs.length ?? 0 : sortedDemoNutritionLogs.length) === 0 ? (
                <p className="text-[#64748B]">
                  {isDemoMode
                    ? 'No demonstration nutrition logs remaining. Add one above or reset the demo.'
                    : 'Not logged — no synced nutrition logs in Firestore yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#1A1D24]">
                  {(!isDemoMode ? userBundle?.nutritionLogs ?? [] : sortedDemoNutritionLogs).map(
                    (item) => {
                      const prov = formatRecordSourceProvenance({
                        source: item.source,
                        sourceDetail: 'sourceDetail' in item ? item.sourceDetail : undefined,
                        provenanceOrigin:
                          'provenanceOrigin' in item ? item.provenanceOrigin : undefined,
                        verificationStatus:
                          'verificationStatus' in item ? item.verificationStatus : undefined,
                        excludeFromAnalytics:
                          'excludeFromAnalytics' in item ? item.excludeFromAnalytics : undefined,
                        flagReason: 'flagReason' in item ? item.flagReason : undefined,
                      });
                      return (
                        <div
                          key={item.date}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono"
                        >
                          <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 min-w-0 items-center gap-3">
                            <span>{item.date}</span>
                            <span>
                              {item.calories.toLocaleString()} kcal · {item.hydrationMl.toLocaleString()} ml
                            </span>
                            <span>
                              P {item.proteinGrams}g / C {item.carbsGrams}g / F {item.fatGrams}g
                            </span>
                            <span className="text-[#64748B] sm:text-right">
                              {prov.label} · {prov.verificationLabel}
                            </span>
                          </div>
                          {isDemoMode && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit nutrition log for ${item.date}`}
                                onClick={() => {
                                  setEditingKey(item.date);
                                  setMetricDate(item.date);
                                  setCalories(String(item.calories));
                                  setProteinGrams(String(item.proteinGrams));
                                  setCarbsGrams(String(item.carbsGrams));
                                  setFatGrams(String(item.fatGrams));
                                  setHydrationMl(String(item.hydrationMl));
                                  setErrorMessage(null);
                                  setStatusMessage(null);
                                }}
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#B8F135] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete nutrition log for ${item.date}`}
                                onClick={() =>
                                  runDemoMutation(() => {
                                    deleteNutritionLog(item.date);
                                    if (editingKey === item.date) setEditingKey(null);
                                  }, `Deleted demonstration nutrition log for ${item.date}.`)
                                }
                                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#171B22] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {section === 'recovery' && !isDemoMode && user && userBundle && (() => {
        const audit = inspectDec11PrefillAudit({
          healthMetrics: userBundle.healthMetrics,
          sleepRecords: userBundle.sleepRecords,
          activityLogs: userBundle.activityLogs,
          bodyMeasurements: userBundle.bodyMeasurements,
        });
        return (
          <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#1A1D24]">
              <div>
                <p className="text-xs font-medium text-[#F59E0B]">
                  Non-Destructive Provenance &amp; Dec 11 Prefill Audit
                </p>
                <h3 className="mt-1 text-base font-semibold text-[#F2F4F7]">
                  2026-12-11 Quick-Log Prefill Fingerprint Check
                </h3>
                <p className="mt-1 text-xs text-[#94A3B8] max-w-2xl">
                  Only exact matches to the Dec 11 accidentally pre-filled defaults can be flagged as{' '}
                  <span className="font-mono text-[#CBD5E1]">unverified_prefill</span>. Historical
                  records are never deleted, and authentic weight records (Dec 11 Google Health manual
                  and Dec 12 FitWeb manual) remain active.
                </p>
              </div>
              {audit.eligibleToFlagCount > 0 && (
                <button
                  type="button"
                  disabled={!canPersistToFirestore || saving}
                  onClick={() =>
                    runPersist(async () => {
                      await applyVerifiedDec11PrefillFlags(user.uid, userBundle);
                    }, `Flagged ${audit.eligibleToFlagCount} matched Dec 11 prefill record(s) without deleting historical data.`)
                  }
                  className="rounded-lg bg-[#F59E0B] px-3.5 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#FBBF24] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Flag {audit.eligibleToFlagCount} Matched Prefill Record(s)
                </button>
              )}
            </div>

            <div className="divide-y divide-[#1A1D24] text-xs">
              {audit.targets.map((target) => (
                <div
                  key={target.collection}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-mono text-[#F2F4F7]">
                      {target.collection}/{target.docId}{' '}
                      <span className="text-[#94A3B8]">· {target.label}</span>
                    </p>
                    <p className="font-mono text-[11px] text-[#64748B] mt-0.5">
                      {target.actualSummary}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono text-[11px] ${
                        target.status === 'already_flagged'
                          ? 'text-[#F59E0B]'
                          : target.status === 'match_unflagged'
                          ? 'text-[#F59E0B]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {target.status === 'already_flagged'
                        ? 'Flagged · Excluded from analytics'
                        : target.status === 'match_unflagged'
                        ? 'Exact prefill match (unflagged)'
                        : target.status === 'different_values'
                        ? 'Different values (untouched)'
                        : 'Not present'}
                    </span>
                    {target.status === 'already_flagged' && (
                      <button
                        type="button"
                        disabled={!canPersistToFirestore || saving}
                        onClick={() =>
                          runPersist(
                            () =>
                              updateRecordProvenanceMetadata({
                                uid: user.uid,
                                collectionName: target.collection,
                                docId: target.docId,
                                provenanceOrigin: 'fitweb_manual',
                                verificationStatus: 'user_logged',
                                excludeFromAnalytics: false,
                                flagReason: '',
                              }),
                            `Restored ${target.collection}/${target.docId} as user-confirmed.`
                          )
                        }
                        className="rounded border border-[#242933] bg-[#090A0C] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#B8F135] cursor-pointer"
                      >
                        Restore as Valid
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {(audit.protectedBodyMeasurements.dec11WeightKg !== null ||
              audit.protectedBodyMeasurements.dec12WeightKg !== null) && (
              <div className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] p-3 font-mono text-[11px] text-[#94A3B8] space-y-1">
                <p className="text-[#B8F135]">Protected Body Measurements (Preserved Active):</p>
                {audit.protectedBodyMeasurements.dec11WeightKg !== null && (
                  <p>
                    2026-12-11: {audit.protectedBodyMeasurements.dec11WeightKg} kg ·{' '}
                    {audit.protectedBodyMeasurements.dec11SourceDetail ?? 'Google Health'} ·{' '}
                    {audit.protectedBodyMeasurements.dec11Excluded ? 'Excluded' : 'Active'}
                  </p>
                )}
                {audit.protectedBodyMeasurements.dec12WeightKg !== null && (
                  <p>
                    2026-12-12: {audit.protectedBodyMeasurements.dec12WeightKg} kg · FitWeb Manual ·{' '}
                    {audit.protectedBodyMeasurements.dec12Excluded ? 'Excluded' : 'Active'}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
