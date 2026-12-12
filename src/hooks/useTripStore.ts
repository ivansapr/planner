import { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  buildBookingCreatePayload,
  buildBookingUpdatePayload,
  buildPreferencesPayload,
  buildTripCreatePayload,
  buildTripUpdatePayload,
  db,
  generateSafeId,
  handleFirestoreError,
  OperationType,
  subscribeAuth,
} from '../lib/firebase';
import { createSampleWorkspace } from '../lib/sampleData';
import {
  Booking,
  DEFAULT_PREFERENCES,
  DEFAULT_SHORTCUTS,
  Trip,
  UserPreferences,
} from '../types/trip';

const GUEST_STORAGE_KEY = 'wayline_guest_workspace_v1';
const PREFS_STORAGE_KEY = 'wayline_local_prefs_v1';
/**
 * Set while a user is signed in. On reload, Firebase takes a moment to restore the
 * session; this hint lets the app wait for the account's trips instead of flashing
 * the guest (sample) workspace in the meantime.
 */
const SIGNED_IN_HINT_KEY = 'tp.signedIn';

function readSignedInHint(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSignedInHint(on: boolean): void {
  try {
    if (on) localStorage.setItem(SIGNED_IN_HINT_KEY, '1');
    else localStorage.removeItem(SIGNED_IN_HINT_KEY);
  } catch {
    /* ignore */
  }
}

interface GuestSnapshot {
  trips: Trip[];
  bookings: Booking[];
}

function loadLocalGuestWorkspace(): GuestSnapshot {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GuestSnapshot;
      if (Array.isArray(parsed.trips) && Array.isArray(parsed.bookings)) {
        return parsed;
      }
    }
  } catch {
    // fallback to sample
  }
  const sample = createSampleWorkspace('local-preview');
  return { trips: sample.trips, bookings: sample.bookings };
}

function loadLocalPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        ...DEFAULT_PREFERENCES,
        ...parsed,
        shortcuts: {
          ...DEFAULT_SHORTCUTS,
          ...(parsed.shortcuts ?? {}),
        },
        panelWidths:
          Array.isArray(parsed.panelWidths) && parsed.panelWidths.length === 3
            ? (parsed.panelWidths as [number, number, number])
            : DEFAULT_PREFERENCES.panelWidths,
        layout: parsed.layout === 'bottomTimeline' ? 'bottomTimeline' : 'columns',
        collapsedPanels: {
          ...DEFAULT_PREFERENCES.collapsedPanels,
          ...(parsed.collapsedPanels ?? {}),
        },
        bottomTimelineHeight:
          typeof parsed.bottomTimelineHeight === 'number'
            ? Math.min(80, Math.max(15, parsed.bottomTimelineHeight))
            : DEFAULT_PREFERENCES.bottomTimelineHeight,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_PREFERENCES };
}

export type SyncMode = 'local' | 'synced' | 'pending' | 'offline';

export function useTripStore(isOnline: boolean) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hasCalendarToken, setHasCalendarToken] = useState(false);

  // Returning signed-in users start empty and wait for their account; guests get the
  // local (or sample) workspace straight away.
  const expectSignedIn = useRef(readSignedInHint());
  const initialGuest = useRef<GuestSnapshot | null>(null);
  if (!initialGuest.current) {
    initialGuest.current = expectSignedIn.current
      ? { trips: [], bookings: [] }
      : loadLocalGuestWorkspace();
  }

  const [trips, setTrips] = useState<Trip[]>(initialGuest.current.trips);
  const [bookings, setBookings] = useState<Booking[]>(initialGuest.current.bookings);
  const [preferences, setPreferences] = useState<UserPreferences>(loadLocalPreferences);
  const [loadingCloud, setLoadingCloud] = useState(expectSignedIn.current);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [hasPendingWrites, setHasPendingWrites] = useState(false);

  const uid = user?.uid ?? null;
  const prefsSaveTimerRef = useRef<number | null>(null);

  // Persist guest workspace locally when not signed in
  useEffect(() => {
    // Wait for auth: before it resolves a returning user's view is empty on purpose,
    // and saving that would wipe the guest workspace.
    if (!uid && authReady) {
      try {
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify({ trips, bookings }));
      } catch {
        // ignore quota errors
      }
    }
  }, [uid, authReady, trips, bookings]);

  // Persist preferences locally always so dark mode & layout stay instant on boot
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // ignore
    }
  }, [preferences]);

  // Subscribe to Firebase Auth
  useEffect(() => {
    let lastUid: string | null = null;
    const unsub = subscribeAuth((u, hasToken) => {
      setUser(u);
      setHasCalendarToken(hasToken);
      setAuthReady(true);
      writeSignedInHint(Boolean(u));
      if (u && u.uid !== lastUid) {
        // Never show guest or sample trips to a signed-in user: clear them and wait
        // for the account's own data from Firestore.
        setTrips([]);
        setBookings([]);
        setLoadingCloud(true);
        setCloudError(null);
      }
      lastUid = u?.uid ?? null;
      if (!u) {
        const guest = loadLocalGuestWorkspace();
        setTrips(guest.trips);
        setBookings(guest.bookings);
        setLoadingCloud(false);
        setHasPendingWrites(false);
      }
    });
    return unsub;
  }, []);

  // Subscribe to real-time Firestore trips, bookings, and preferences when signed in
  useEffect(() => {
    if (!authReady || !uid) return;

    setLoadingCloud(true);
    let tripsLoaded = false;
    let bookingsLoaded = false;
    const markLoaded = () => {
      if (tripsLoaded && bookingsLoaded) {
        setLoadingCloud(false);
      }
    };

    const tripsPath = 'trips';
    const tripsQuery = query(
      collection(db, tripsPath),
      where('ownerId', '==', uid),
      limit(50)
    );
    const unsubTrips = onSnapshot(
      tripsQuery,
      { includeMetadataChanges: true },
      (snap) => {
        tripsLoaded = true;
        setHasPendingWrites(snap.metadata.hasPendingWrites);
        const list: Trip[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? uid),
            title: String(data.title ?? 'Untitled Trip'),
            color: (data.color as Trip['color']) ?? 'cobalt',
            notes: String(data.notes ?? ''),
            visible: data.visible !== false,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        });
        setTrips(list);
        markLoaded();
      },
      (err) => {
        setLoadingCloud(false);
        setCloudError(
          `Couldn't load your trips from the cloud: ${err instanceof Error ? err.message : String(err)}`
        );
        try {
          handleFirestoreError(err, OperationType.LIST, tripsPath);
        } catch {
          /* already logged; shown via cloudError */
        }
      }
    );

    const bookingsPath = 'bookings';
    const bookingsQuery = query(
      collection(db, bookingsPath),
      where('ownerId', '==', uid),
      limit(120)
    );
    const unsubBookings = onSnapshot(
      bookingsQuery,
      { includeMetadataChanges: true },
      (snap) => {
        bookingsLoaded = true;
        setHasPendingWrites((prev) => prev || snap.metadata.hasPendingWrites);
        const list: Booking[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? uid),
            tripId: String(data.tripId ?? ''),
            type: (data.type as Booking['type']) ?? 'train',
            title: String(data.title ?? 'Untitled Booking'),
            startTime: String(data.startTime ?? new Date().toISOString()),
            endTime: String(data.endTime ?? new Date().toISOString()),
            originName: String(data.originName ?? ''),
            originAddress: String(data.originAddress ?? ''),
            originPlaceId: String(data.originPlaceId ?? ''),
            originLat: typeof data.originLat === 'number' ? data.originLat : null,
            originLng: typeof data.originLng === 'number' ? data.originLng : null,
            destinationName: String(data.destinationName ?? ''),
            destinationAddress: String(data.destinationAddress ?? ''),
            destinationPlaceId: String(data.destinationPlaceId ?? ''),
            destinationLat: typeof data.destinationLat === 'number' ? data.destinationLat : null,
            destinationLng: typeof data.destinationLng === 'number' ? data.destinationLng : null,
            provider: String(data.provider ?? ''),
            confirmationCode: String(data.confirmationCode ?? ''),
            notes: String(data.notes ?? ''),
            googleEventId: String(data.googleEventId ?? ''),
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        });
        setBookings(list);
        markLoaded();
      },
      (err) => {
        setLoadingCloud(false);
        setCloudError(
          `Couldn't load your trips from the cloud: ${err instanceof Error ? err.message : String(err)}`
        );
        try {
          handleFirestoreError(err, OperationType.LIST, bookingsPath);
        } catch {
          /* already logged; shown via cloudError */
        }
      }
    );

    // One-time load of synced user preferences
    const prefsPath = `userPreferences/${uid}`;
    void getDoc(doc(db, 'userPreferences', uid))
      .then((snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setPreferences((prev) => ({
            ...prev,
            ownerId: uid,
            theme: d.theme === 'light' ? 'light' : 'dark',
            panelWidths:
              Array.isArray(d.panelWidths) && d.panelWidths.length === 3
                ? (d.panelWidths as [number, number, number])
                : prev.panelWidths,
            showTimeline: typeof d.showTimeline === 'boolean' ? d.showTimeline : prev.showTimeline,
            showMap: typeof d.showMap === 'boolean' ? d.showMap : prev.showMap,
            showCalendar: typeof d.showCalendar === 'boolean' ? d.showCalendar : prev.showCalendar,
            minTransferMinutes:
              typeof d.minTransferMinutes === 'number'
                ? d.minTransferMinutes
                : prev.minTransferMinutes,
            shortcuts: {
              ...DEFAULT_SHORTCUTS,
              ...(d.shortcuts ?? {}),
            },
          }));
        }
      })
      .catch((err) => {
        // Non-fatal if offline without cached pref doc
        if (!(err instanceof Error && err.message.includes('offline'))) {
          handleFirestoreError(err, OperationType.GET, prefsPath);
        }
      });

    return () => {
      unsubTrips();
      unsubBookings();
    };
  }, [authReady, uid]);

  const updatePreferences = useCallback(
    (updater: (prev: UserPreferences) => UserPreferences) => {
      setPreferences((prev) => {
        const next = updater(prev);
        if (uid) {
          if (prefsSaveTimerRef.current) {
            window.clearTimeout(prefsSaveTimerRef.current);
          }
          prefsSaveTimerRef.current = window.setTimeout(() => {
            const path = `userPreferences/${uid}`;
            setDoc(doc(db, 'userPreferences', uid), buildPreferencesPayload(next, uid)).catch(
              (err) => handleFirestoreError(err, OperationType.WRITE, path)
            );
          }, 1200);
        }
        return next;
      });
    },
    [uid]
  );

  const createTrip = useCallback(
    async (input: Omit<Trip, 'id' | 'ownerId'>): Promise<Trip> => {
      const id = generateSafeId('trip');
      const newTrip: Trip = {
        ...input,
        id,
        ownerId: uid ?? 'local-preview',
      };
      if (!uid) {
        setTrips((prev) => [...prev, newTrip]);
        return newTrip;
      }
      const path = `trips/${id}`;
      try {
        await setDoc(doc(db, 'trips', id), buildTripCreatePayload(newTrip, uid));
        return newTrip;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid]
  );

  const updateTrip = useCallback(
    async (tripId: string, patch: Partial<Trip>): Promise<void> => {
      if (!uid) {
        setTrips((prev) => prev.map((t) => (t.id === tripId ? { ...t, ...patch } : t)));
        return;
      }
      const path = `trips/${tripId}`;
      try {
        await updateDoc(doc(db, 'trips', tripId), buildTripUpdatePayload(patch));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [uid]
  );

  const deleteTrip = useCallback(
    async (tripId: string): Promise<void> => {
      if (!uid) {
        setTrips((prev) => prev.filter((t) => t.id !== tripId));
        setBookings((prev) => prev.filter((b) => b.tripId !== tripId));
        return;
      }
      const path = `trips/${tripId}`;
      try {
        const batch = writeBatch(db);
        bookings
          .filter((b) => b.tripId === tripId)
          .forEach((b) => {
            batch.delete(doc(db, 'bookings', b.id));
          });
        batch.delete(doc(db, 'trips', tripId));
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [uid, bookings]
  );

  const createBooking = useCallback(
    async (input: Omit<Booking, 'id' | 'ownerId'>): Promise<Booking> => {
      const id = generateSafeId('bk');
      const newBooking: Booking = {
        ...input,
        id,
        ownerId: uid ?? 'local-preview',
      };
      if (!uid) {
        setBookings((prev) => [...prev, newBooking]);
        return newBooking;
      }
      const path = `bookings/${id}`;
      try {
        await setDoc(doc(db, 'bookings', id), buildBookingCreatePayload(newBooking, uid));
        return newBooking;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid]
  );

  const updateBooking = useCallback(
    async (bookingId: string, patch: Partial<Booking>): Promise<void> => {
      if (!uid) {
        setBookings((prev) => prev.map((b) => (b.id === bookingId ? { ...b, ...patch } : b)));
        return;
      }
      const path = `bookings/${bookingId}`;
      try {
        await updateDoc(doc(db, 'bookings', bookingId), buildBookingUpdatePayload(patch));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [uid]
  );

  const batchUpdateBookings = useCallback(
    async (updates: Array<{ id: string; patch: Partial<Booking> }>): Promise<void> => {
      if (updates.length === 0) return;
      if (!uid) {
        const map: Record<string, Partial<Booking>> = {};
        updates.forEach((u) => {
          map[u.id] = u.patch;
        });
        setBookings((prev) =>
          prev.map((b) => (map[b.id] ? { ...b, ...map[b.id] } : b))
        );
        return;
      }
      const path = 'bookings';
      try {
        const batch = writeBatch(db);
        updates.forEach((u) => {
          batch.update(doc(db, 'bookings', u.id), buildBookingUpdatePayload(u.patch));
        });
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [uid]
  );

  const deleteBooking = useCallback(
    async (bookingId: string): Promise<void> => {
      if (!uid) {
        setBookings((prev) => prev.filter((b) => b.id !== bookingId));
        return;
      }
      const path = `bookings/${bookingId}`;
      try {
        await deleteDoc(doc(db, 'bookings', bookingId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [uid]
  );

  // Explicit user-triggered action to load the sample overlapping weekend workspace
  const seedSampleTrips = useCallback(async (): Promise<void> => {
    const sample = createSampleWorkspace(uid ?? 'local-preview');
    if (!uid) {
      setTrips(sample.trips);
      setBookings(sample.bookings);
      return;
    }
    const path = 'trips';
    try {
      const batch = writeBatch(db);
      const idMap: Record<string, string> = {};
      sample.trips.forEach((t) => {
        const safeId = generateSafeId('trip');
        idMap[t.id] = safeId;
        batch.set(doc(db, 'trips', safeId), buildTripCreatePayload({ ...t, id: safeId }, uid));
      });
      sample.bookings.forEach((b) => {
        const safeId = generateSafeId('bk');
        const mappedTripId = idMap[b.tripId] ?? b.tripId;
        batch.set(
          doc(db, 'bookings', safeId),
          buildBookingCreatePayload({ ...b, id: safeId, tripId: mappedTripId }, uid)
        );
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }, [uid]);

  const syncMode: SyncMode = !isOnline
    ? 'offline'
    : !uid
      ? 'local'
      : hasPendingWrites
        ? 'pending'
        : 'synced';

  return {
    user,
    authReady,
    hasCalendarToken,
    setHasCalendarToken,
    trips,
    bookings,
    preferences,
    loadingCloud,
    cloudError,
    syncMode,
    updatePreferences,
    createTrip,
    updateTrip,
    deleteTrip,
    createBooking,
    updateBooking,
    batchUpdateBookings,
    deleteBooking,
    seedSampleTrips,
  };
}
