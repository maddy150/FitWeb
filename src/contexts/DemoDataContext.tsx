import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import type { DemoDashboardBundle } from '../utils/biometrics';
import type { UserProfileRecord } from '../services/firebase/validation';
import {
  addDemoActivityLog,
  addDemoBodyMeasurement,
  addDemoHealthMetric,
  addDemoNutritionLog,
  addDemoSleepRecord,
  addDemoWorkout,
  createInitialDemoBundle,
  deleteDemoActivityLog,
  deleteDemoBodyMeasurement,
  deleteDemoHealthMetric,
  deleteDemoNutritionLog,
  deleteDemoSleepRecord,
  deleteDemoWorkout,
  updateDemoActivityLog,
  updateDemoBodyMeasurement,
  updateDemoHealthMetric,
  updateDemoNutritionLog,
  updateDemoProfile,
  updateDemoSleepRecord,
  updateDemoWorkout,
  type DemoActivityLogInput,
  type DemoBodyMeasurementInput,
  type DemoHealthMetricInput,
  type DemoNutritionLogInput,
  type DemoSleepRecordInput,
  type DemoWorkoutInput,
} from '../utils/demoStore';

interface DemoDataContextValue {
  demoBundle: DemoDashboardBundle;
  addHealthMetric: (input: DemoHealthMetricInput) => void;
  updateHealthMetric: (originalDate: string, input: DemoHealthMetricInput) => void;
  deleteHealthMetric: (date: string) => void;
  addSleepRecord: (input: DemoSleepRecordInput) => void;
  updateSleepRecord: (originalDate: string, input: DemoSleepRecordInput) => void;
  deleteSleepRecord: (date: string) => void;
  addActivityLog: (input: DemoActivityLogInput) => void;
  updateActivityLog: (originalDate: string, input: DemoActivityLogInput) => void;
  deleteActivityLog: (date: string) => void;
  addWorkout: (input: DemoWorkoutInput) => void;
  updateWorkout: (workoutId: string, input: DemoWorkoutInput) => void;
  deleteWorkout: (workoutId: string) => void;
  addNutritionLog: (input: DemoNutritionLogInput) => void;
  updateNutritionLog: (originalDate: string, input: DemoNutritionLogInput) => void;
  deleteNutritionLog: (date: string) => void;
  addBodyMeasurement: (input: DemoBodyMeasurementInput) => void;
  updateBodyMeasurement: (originalDate: string, input: DemoBodyMeasurementInput) => void;
  deleteBodyMeasurement: (date: string) => void;
  saveDemoProfile: (updates: Partial<UserProfileRecord>) => void;
  resetDemoData: () => void;
}

const DemoDataContext = createContext<DemoDataContextValue | null>(null);

export const DemoDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [demoBundle, setDemoBundle] = useState<DemoDashboardBundle>(() =>
    createInitialDemoBundle()
  );
  const demoBundleRef = useRef<DemoDashboardBundle>(demoBundle);
  demoBundleRef.current = demoBundle;

  const applyMutation = useCallback(
    (mutator: (current: DemoDashboardBundle) => DemoDashboardBundle) => {
      const nextBundle = mutator(demoBundleRef.current);
      demoBundleRef.current = nextBundle;
      setDemoBundle(nextBundle);
    },
    []
  );

  const addHealthMetric = useCallback(
    (input: DemoHealthMetricInput) => applyMutation((b) => addDemoHealthMetric(b, input)),
    [applyMutation]
  );
  const updateHealthMetric = useCallback(
    (originalDate: string, input: DemoHealthMetricInput) =>
      applyMutation((b) => updateDemoHealthMetric(b, originalDate, input)),
    [applyMutation]
  );
  const deleteHealthMetric = useCallback(
    (date: string) => applyMutation((b) => deleteDemoHealthMetric(b, date)),
    [applyMutation]
  );

  const addSleepRecord = useCallback(
    (input: DemoSleepRecordInput) => applyMutation((b) => addDemoSleepRecord(b, input)),
    [applyMutation]
  );
  const updateSleepRecord = useCallback(
    (originalDate: string, input: DemoSleepRecordInput) =>
      applyMutation((b) => updateDemoSleepRecord(b, originalDate, input)),
    [applyMutation]
  );
  const deleteSleepRecord = useCallback(
    (date: string) => applyMutation((b) => deleteDemoSleepRecord(b, date)),
    [applyMutation]
  );

  const addActivityLog = useCallback(
    (input: DemoActivityLogInput) => applyMutation((b) => addDemoActivityLog(b, input)),
    [applyMutation]
  );
  const updateActivityLog = useCallback(
    (originalDate: string, input: DemoActivityLogInput) =>
      applyMutation((b) => updateDemoActivityLog(b, originalDate, input)),
    [applyMutation]
  );
  const deleteActivityLog = useCallback(
    (date: string) => applyMutation((b) => deleteDemoActivityLog(b, date)),
    [applyMutation]
  );

  const addWorkout = useCallback(
    (input: DemoWorkoutInput) => applyMutation((b) => addDemoWorkout(b, input)),
    [applyMutation]
  );
  const updateWorkout = useCallback(
    (workoutId: string, input: DemoWorkoutInput) =>
      applyMutation((b) => updateDemoWorkout(b, workoutId, input)),
    [applyMutation]
  );
  const deleteWorkout = useCallback(
    (workoutId: string) => applyMutation((b) => deleteDemoWorkout(b, workoutId)),
    [applyMutation]
  );

  const addNutritionLog = useCallback(
    (input: DemoNutritionLogInput) => applyMutation((b) => addDemoNutritionLog(b, input)),
    [applyMutation]
  );
  const updateNutritionLog = useCallback(
    (originalDate: string, input: DemoNutritionLogInput) =>
      applyMutation((b) => updateDemoNutritionLog(b, originalDate, input)),
    [applyMutation]
  );
  const deleteNutritionLog = useCallback(
    (date: string) => applyMutation((b) => deleteDemoNutritionLog(b, date)),
    [applyMutation]
  );

  const addBodyMeasurement = useCallback(
    (input: DemoBodyMeasurementInput) => applyMutation((b) => addDemoBodyMeasurement(b, input)),
    [applyMutation]
  );
  const updateBodyMeasurement = useCallback(
    (originalDate: string, input: DemoBodyMeasurementInput) =>
      applyMutation((b) => updateDemoBodyMeasurement(b, originalDate, input)),
    [applyMutation]
  );
  const deleteBodyMeasurement = useCallback(
    (date: string) => applyMutation((b) => deleteDemoBodyMeasurement(b, date)),
    [applyMutation]
  );

  const saveDemoProfile = useCallback(
    (updates: Partial<UserProfileRecord>) => applyMutation((b) => updateDemoProfile(b, updates)),
    [applyMutation]
  );

  const resetDemoData = useCallback(() => {
    setDemoBundle(createInitialDemoBundle());
  }, []);

  return (
    <DemoDataContext.Provider
      value={{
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
      }}
    >
      {children}
    </DemoDataContext.Provider>
  );
};

export function useDemoData(): DemoDataContextValue {
  const ctx = useContext(DemoDataContext);
  if (!ctx) {
    throw new Error('useDemoData must be used inside DemoDataProvider');
  }
  return ctx;
}
