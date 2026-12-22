import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, testFirestoreConnection } from '../services/firebase/client';
import {
  fetchUserDashboardBundle,
  updateUserProfileRecord,
  type UserDashboardBundle,
} from '../services/firebase/repository';
import type { UserProfileRecord } from '../services/firebase/validation';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  dataLoading: boolean;
  userBundle: UserDashboardBundle | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (displayName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  saveProfile: (updates: Partial<UserProfileRecord>) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in your Firebase Console. Open Authentication → Sign-in method → Email/Password and toggle Enable on.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment before trying again.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [userBundle, setUserBundle] = useState<UserDashboardBundle | null>(null);
  const registeringRef = useRef(false);

  const loadBundleForUser = useCallback(async (firebaseUser: User, preferredDisplayName?: string) => {
    setDataLoading(true);
    try {
      const bundle = await fetchUserDashboardBundle(firebaseUser, preferredDisplayName);
      setUserBundle(bundle);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to load your Firestore health records.'
      );
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    testFirestoreConnection();
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        if (!registeringRef.current) {
          await loadBundleForUser(firebaseUser);
        }
      } else {
        setUserBundle(null);
      }
    });
    return unsubscribe;
  }, [loadBundleForUser]);

  const signInWithGoogle = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const registerWithEmail = async (displayName: string, email: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    registeringRef.current = true;
    try {
      const cleanName = displayName.trim();
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName });
      }
      await loadBundleForUser(cred.user, cleanName);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      registeringRef.current = false;
      setAuthBusy(false);
    }
  };

  const logout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
      setUserBundle(null);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const refreshUserData = async () => {
    if (!auth.currentUser) return;
    await loadBundleForUser(auth.currentUser);
  };

  const saveProfile = async (updates: Partial<UserProfileRecord>) => {
    if (!auth.currentUser) return;
    const mergedUpdates: Partial<UserProfileRecord> = {
      ...userBundle?.profile,
      ...updates,
      email: updates.email ?? userBundle?.profile?.email ?? auth.currentUser.email ?? undefined,
    };
    const saved = await updateUserProfileRecord(auth.currentUser.uid, mergedUpdates);
    setUserBundle((prev) => (prev ? { ...prev, profile: saved } : prev));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        authBusy,
        authError,
        dataLoading,
        userBundle,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle,
        loginWithEmail,
        registerWithEmail,
        logout,
        refreshUserData,
        saveProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
