import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';
import type { FirebaseArchitectureStatus } from '../../types/health';

const app: FirebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);
export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Ensure auth session persists cleanly across page reloads in browser storage
if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn('Auth persistence setup warning:', err);
  });
}

let connectionChecked = false;

export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionChecked) return true;
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore connection check failed: client is offline. Verify Firebase config.');
      return false;
    }
    // A permission-denied or not-found response proves the server is reachable
    return true;
  }
}

export function getFirebaseStatus(): FirebaseArchitectureStatus {
  return {
    configured: Boolean(firebaseConfig.apiKey && firebaseConfig.projectId),
    authInitialized: Boolean(auth),
    firestoreInitialized: Boolean(db),
    databaseId: firebaseConfig.firestoreDatabaseId,
    projectId: firebaseConfig.projectId,
    pendingReason: '',
  };
}

export function getFirebaseClients(): { app: FirebaseApp; auth: Auth; db: Firestore } {
  return { app, auth, db };
}
