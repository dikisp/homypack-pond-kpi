/**
 * Konfigurasi Firebase HOMYPACK ERP (modul KPI Pond).
 * Dibaca dari environment variable Vite (.env).
 *
 * - Jika VITE_FIREBASE_API_KEY terisi  → mode LIVE (Firebase Auth + Firestore).
 * - Jika kosong                        → MODE DEMO (data lokal browser),
 *   agar modul bisa langsung diuji / dipresentasikan tanpa project Firebase.
 *
 * Untuk integrasi ke HOMYPACK ERP yang sudah berjalan: cukup arahkan
 * variable ini ke project Firebase yang sama dengan ERP. Sistem login
 * terpusat ERP (jika sudah ada) dapat menggantikan AuthContext tanpa
 * mengubah engine KPI maupun halaman.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app'
import { getAuth, type Auth } from 'firebase/auth'
import { getFirestore, type Firestore } from 'firebase/firestore'
import { getFunctions, type Functions } from 'firebase/functions'

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
)

let app: FirebaseApp | null = null
let auth: Auth | null = null
let db: Firestore | null = null
let functions: Functions | null = null

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig)
  auth = getAuth(app)
  db = getFirestore(app)
  functions = getFunctions(app, 'asia-southeast2')
}

export { app, auth, db, functions }
export const DATA_MODE: 'firebase' | 'demo' = isFirebaseConfigured ? 'firebase' : 'demo'
