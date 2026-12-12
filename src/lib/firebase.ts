import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  serverTimestamp,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';
import {
  BLUEPRINT_LIMITS,
  Booking,
  BookingType,
  DEFAULT_SHORTCUTS,
  ShortcutAction,
  Trip,
  TripColor,
  UserPreferences,
} from '../types/trip';

export const CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.events'] as const;

// Firebase config comes from VITE_FIREBASE_* build variables when VITE_FIREBASE_PROJECT_ID
// is set (Docker / Coolify), otherwise from firebase-applet-config.json (Google AI Studio).
// The two sources are never mixed, so a deploy cannot half-point at the old project.
const env = import.meta.env;
const firebaseConfig: {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  firestoreDatabaseId?: string;
} = env.VITE_FIREBASE_PROJECT_ID
  ? {
      apiKey: env.VITE_FIREBASE_API_KEY ?? '',
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${env.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
      appId: env.VITE_FIREBASE_APP_ID ?? '',
      measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
      firestoreDatabaseId: env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || undefined,
    }
  : appletConfig;

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  const dbId = firebaseConfig.firestoreDatabaseId;
  try {
    return dbId
      ? initializeFirestore(
          app,
          {
            localCache: persistentLocalCache({
              tabManager: persistentMultipleTabManager(),
            }),
          },
          dbId
        )
      : initializeFirestore(app, {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        });
  } catch {
    return dbId ? getFirestore(app, dbId) : getFirestore(app);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
CALENDAR_SCOPES.forEach((scope) => googleProvider.addScope(scope));
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Google OAuth access tokens from the sign-in popup live about an hour. Keep it in
// sessionStorage (this tab only, cleared when the tab closes) so a page reload doesn't
// drop the user's calendar overlay; never in localStorage.
const TOKEN_STORAGE_KEY = 'tp.gcalToken';
const TOKEN_LIFETIME_MS = 55 * 60 * 1000;

function loadStoredToken(): { token: string; expiresAt: number } | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (!parsed.token || !parsed.expiresAt || parsed.expiresAt <= Date.now()) {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      return null;
    }
    return { token: parsed.token, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function storeToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify({ token, expiresAt: Date.now() + TOKEN_LIFETIME_MS })
      );
    } else {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    /* storage unavailable: token stays in memory only */
  }
}

const restored = loadStoredToken();
let cachedCalendarAccessToken: string | null = restored?.token ?? null;
let cachedTokenExpiresAt = restored?.expiresAt ?? 0;


export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connection verification
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeAuth(
  onUpdate: (user: User | null, hasCalendarToken: boolean) => void
) {
  return onAuthStateChanged(auth, (user) => {
    // Always report the user, including while a sign-in popup is still open: the
    // listener fires once per change, so skipping it would leave the app signed out
    // until a reload. The calendar token is reported separately by the sign-in call.
    if (!user) {
      clearCalendarAccessToken();
      onUpdate(null, false);
    } else {
      onUpdate(user, Boolean(getCalendarAccessToken()));
    }
  });
}

export async function signInWithGoogleCalendar(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedCalendarAccessToken = credential?.accessToken ?? null;
  cachedTokenExpiresAt = Date.now() + TOKEN_LIFETIME_MS;
  storeToken(cachedCalendarAccessToken);
  return {
    user: result.user,
    accessToken: cachedCalendarAccessToken,
  };
}

export function getCalendarAccessToken(): string | null {
  if (cachedCalendarAccessToken && cachedTokenExpiresAt <= Date.now()) {
    clearCalendarAccessToken();
  }
  return cachedCalendarAccessToken;
}

export function clearCalendarAccessToken(): void {
  cachedCalendarAccessToken = null;
  cachedTokenExpiresAt = 0;
  storeToken(null);
}

export async function signOutUser(): Promise<void> {
  clearCalendarAccessToken();
  await auth.signOut();
}

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const stamp = Date.now().toString(36);
  const raw = `${prefix}-${stamp}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
  return raw.slice(0, BLUEPRINT_LIMITS.idMax);
}

const VALID_COLORS: TripColor[] = ['cobalt', 'emerald', 'violet', 'amber', 'rose', 'teal'];
const VALID_TYPES: BookingType[] = ['flight', 'train', 'car', 'hotel'];

function clampString(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function sanitizeLat(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || Number.isNaN(val) || val < -90 || val > 90) return null;
  return val;
}

function sanitizeLng(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || Number.isNaN(val) || val < -180 || val > 180) return null;
  return val;
}

export function buildTripCreatePayload(trip: Trip, ownerId: string) {
  const title = clampString(trip.title, BLUEPRINT_LIMITS.tripTitleMax) || 'Untitled Trip';
  const color = VALID_COLORS.includes(trip.color) ? trip.color : 'cobalt';
  return {
    ownerId,
    title,
    color,
    notes: clampString(trip.notes, BLUEPRINT_LIMITS.notesMax),
    visible: Boolean(trip.visible),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export function buildTripUpdatePayload(patch: Partial<Trip>) {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) {
    payload.title = clampString(patch.title, BLUEPRINT_LIMITS.tripTitleMax) || 'Untitled Trip';
  }
  if (patch.color !== undefined && VALID_COLORS.includes(patch.color)) {
    payload.color = patch.color;
  }
  if (patch.notes !== undefined) {
    payload.notes = clampString(patch.notes, BLUEPRINT_LIMITS.notesMax);
  }
  if (patch.visible !== undefined) {
    payload.visible = Boolean(patch.visible);
  }
  return payload;
}

export function buildBookingCreatePayload(booking: Booking, ownerId: string) {
  const type = VALID_TYPES.includes(booking.type) ? booking.type : 'train';
  return {
    ownerId,
    tripId: clampString(booking.tripId, BLUEPRINT_LIMITS.idMax),
    type,
    title: clampString(booking.title, BLUEPRINT_LIMITS.bookingTitleMax) || 'Untitled Booking',
    startTime: clampString(booking.startTime, BLUEPRINT_LIMITS.isoMax),
    endTime: clampString(booking.endTime, BLUEPRINT_LIMITS.isoMax),
    originName: clampString(booking.originName, BLUEPRINT_LIMITS.placeNameMax),
    originAddress: clampString(booking.originAddress, BLUEPRINT_LIMITS.addressMax),
    originPlaceId: clampString(booking.originPlaceId, BLUEPRINT_LIMITS.placeIdMax),
    originLat: sanitizeLat(booking.originLat),
    originLng: sanitizeLng(booking.originLng),
    destinationName: clampString(booking.destinationName, BLUEPRINT_LIMITS.placeNameMax),
    destinationAddress: clampString(booking.destinationAddress, BLUEPRINT_LIMITS.addressMax),
    destinationPlaceId: clampString(booking.destinationPlaceId, BLUEPRINT_LIMITS.placeIdMax),
    destinationLat: sanitizeLat(booking.destinationLat),
    destinationLng: sanitizeLng(booking.destinationLng),
    provider: clampString(booking.provider, BLUEPRINT_LIMITS.providerMax),
    confirmationCode: clampString(booking.confirmationCode, BLUEPRINT_LIMITS.confirmationCodeMax),
    notes: clampString(booking.notes, BLUEPRINT_LIMITS.notesMax),
    googleEventId: clampString(booking.googleEventId, BLUEPRINT_LIMITS.googleEventIdMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export function buildBookingUpdatePayload(patch: Partial<Booking>) {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.tripId !== undefined) payload.tripId = clampString(patch.tripId, BLUEPRINT_LIMITS.idMax);
  if (patch.type !== undefined && VALID_TYPES.includes(patch.type)) payload.type = patch.type;
  if (patch.title !== undefined) {
    payload.title = clampString(patch.title, BLUEPRINT_LIMITS.bookingTitleMax) || 'Untitled Booking';
  }
  if (patch.startTime !== undefined) payload.startTime = clampString(patch.startTime, BLUEPRINT_LIMITS.isoMax);
  if (patch.endTime !== undefined) payload.endTime = clampString(patch.endTime, BLUEPRINT_LIMITS.isoMax);
  if (patch.originName !== undefined) payload.originName = clampString(patch.originName, BLUEPRINT_LIMITS.placeNameMax);
  if (patch.originAddress !== undefined) payload.originAddress = clampString(patch.originAddress, BLUEPRINT_LIMITS.addressMax);
  if (patch.originPlaceId !== undefined) payload.originPlaceId = clampString(patch.originPlaceId, BLUEPRINT_LIMITS.placeIdMax);
  if (patch.originLat !== undefined) payload.originLat = sanitizeLat(patch.originLat);
  if (patch.originLng !== undefined) payload.originLng = sanitizeLng(patch.originLng);
  if (patch.destinationName !== undefined) payload.destinationName = clampString(patch.destinationName, BLUEPRINT_LIMITS.placeNameMax);
  if (patch.destinationAddress !== undefined) payload.destinationAddress = clampString(patch.destinationAddress, BLUEPRINT_LIMITS.addressMax);
  if (patch.destinationPlaceId !== undefined) payload.destinationPlaceId = clampString(patch.destinationPlaceId, BLUEPRINT_LIMITS.placeIdMax);
  if (patch.destinationLat !== undefined) payload.destinationLat = sanitizeLat(patch.destinationLat);
  if (patch.destinationLng !== undefined) payload.destinationLng = sanitizeLng(patch.destinationLng);
  if (patch.provider !== undefined) payload.provider = clampString(patch.provider, BLUEPRINT_LIMITS.providerMax);
  if (patch.confirmationCode !== undefined) payload.confirmationCode = clampString(patch.confirmationCode, BLUEPRINT_LIMITS.confirmationCodeMax);
  if (patch.notes !== undefined) payload.notes = clampString(patch.notes, BLUEPRINT_LIMITS.notesMax);
  if (patch.googleEventId !== undefined) payload.googleEventId = clampString(patch.googleEventId, BLUEPRINT_LIMITS.googleEventIdMax);
  return payload;
}

export function buildPreferencesPayload(prefs: UserPreferences, ownerId: string) {
  const shortcuts: Record<string, string> = {};
  (Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]).forEach((k) => {
    const raw = clampString(prefs.shortcuts?.[k] || DEFAULT_SHORTCUTS[k], BLUEPRINT_LIMITS.shortcutMax);
    shortcuts[k] = raw || DEFAULT_SHORTCUTS[k];
  });
  const widths = prefs.panelWidths.map((w) => Math.min(80, Math.max(10, Math.round(w)))) as [
    number,
    number,
    number,
  ];
  return {
    ownerId,
    theme: prefs.theme === 'light' ? 'light' : 'dark',
    panelWidths: widths,
    showTimeline: Boolean(prefs.showTimeline),
    showMap: Boolean(prefs.showMap),
    showCalendar: Boolean(prefs.showCalendar),
    minTransferMinutes: Math.min(360, Math.max(0, Math.round(prefs.minTransferMinutes))),
    shortcuts,
    updatedAt: serverTimestamp(),
  };
}
