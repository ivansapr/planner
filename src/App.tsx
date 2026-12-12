import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Calendar,
  Cloud,
  CloudOff,
  Download,
  Keyboard,
  LogOut,
  Moon,
  Plus,
  Search,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { BookingModal } from './components/BookingModal';
import { CalendarPanel } from './components/CalendarPanel';
import { CalendarSyncModal } from './components/CalendarSyncModal';
import { ExportModal } from './components/ExportModal';
import { GoogleSignInButton, PWAInstallButton } from './components/GoogleSignInButton';
import { MapPanel } from './components/MapPanel';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TimelinePanel } from './components/TimelinePanel';
import { TripModal } from './components/TripModal';
import { useOnlineStatus } from './hooks/usePWA';
import { useTripStore } from './hooks/useTripStore';
import {
  computeShiftBooking,
  computeSplitBooking,
  computeTripShiftDeltaMs,
  detectConflicts,
} from './lib/conflicts';
import { signInWithGoogleCalendar, signOutUser } from './lib/firebase';
import {
  Booking,
  Conflict,
  ExternalCalendarEvent,
  TRIP_COLOR_META,
  Trip,
} from './types/trip';

const MS_PER_DAY = 86_400_000;

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export default function App() {
  const isOnline = useOnlineStatus();
  const store = useTripStore(isOnline);
  const {
    user,
    hasCalendarToken,
    setHasCalendarToken,
    trips,
    bookings,
    preferences,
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
  } = store;

  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [externalEvents, setExternalEvents] = useState<ExternalCalendarEvent[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [hoveredBookingId, setHoveredBookingId] = useState<string | null>(null);
  const [showConflictsFocus, setShowConflictsFocus] = useState(true);
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);

  // Active Timeline & Calendar date anchors — initialize to earliest booking so sample weekend is centered
  const initialFocusDate = useMemo(() => {
    if (bookings.length > 0) {
      const earliest = Math.min(...bookings.map((b) => Date.parse(b.startTime)));
      if (!Number.isNaN(earliest)) {
        return startOfDay(new Date(earliest));
      }
    }
    return startOfDay(new Date());
  }, []);

  const [windowStart, setWindowStart] = useState<Date>(initialFocusDate);
  const [selectedDate, setSelectedDate] = useState<Date>(initialFocusDate);

  // Modals & Drawers
  const [bookingModal, setBookingModal] = useState<{
    open: boolean;
    booking: Booking | null;
    defaultTripId?: string;
    defaultStartIso?: string;
  }>({ open: false, booking: null });
  const [tripModal, setTripModal] = useState<{ open: boolean; trip: Trip | null }>({
    open: false,
    trip: null,
  });
  const [calendarSyncOpen, setCalendarSyncOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [preferences.theme]);

  // Listen for Google Maps Platform quota events
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Auto-dismiss transient toast
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const showToast = useCallback((message: string, undo?: () => void) => {
    setToast({ message, undo });
  }, []);

  // Live filtered bookings based on search query
  const filteredBookings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bookings;
    return bookings.filter((b) =>
      [b.title, b.originName, b.destinationName, b.provider, b.confirmationCode, b.notes]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [bookings, searchQuery]);

  // Reactive Smart Conflict Detection
  const conflicts = useMemo(
    () =>
      detectConflicts(
        filteredBookings,
        trips,
        externalEvents,
        preferences.minTransferMinutes
      ),
    [filteredBookings, trips, externalEvents, preferences.minTransferMinutes]
  );

  // Focus date sync when selecting a booking
  const handleSelectBooking = useCallback(
    (id: string | null) => {
      setSelectedBookingId(id);
      if (!id) return;
      const found = bookings.find((b) => b.id === id);
      if (found) {
        const d = startOfDay(new Date(found.startTime));
        setSelectedDate(d);
        const wStart = windowStart.getTime();
        const wEnd = wStart + 7 * MS_PER_DAY;
        if (d.getTime() < wStart || d.getTime() >= wEnd) {
          setWindowStart(new Date(d.getTime() - MS_PER_DAY));
        }
      }
    },
    [bookings, windowStart]
  );

  // Drag-and-drop reschedule on Timeline
  const handleRescheduleBooking = useCallback(
    async (bookingId: string, startTime: string, endTime: string, newTripId?: string) => {
      const prev = bookings.find((b) => b.id === bookingId);
      if (!prev) return;
      const patch: Partial<Booking> = { startTime, endTime };
      if (newTripId) patch.tripId = newTripId;
      await updateBooking(bookingId, patch);
      showToast(`Rescheduled "${prev.title}"`, () => {
        void updateBooking(bookingId, {
          startTime: prev.startTime,
          endTime: prev.endTime,
          tripId: prev.tripId,
        });
      });
    },
    [bookings, updateBooking, showToast]
  );

  // Drag-and-drop onto Calendar day cell
  const handleDropBookingOnDate = useCallback(
    async (bookingId: string, targetDay: Date) => {
      const prev = bookings.find((b) => b.id === bookingId);
      if (!prev) return;
      const oldStart = new Date(prev.startTime);
      const durationMs = Math.max(1_800_000, Date.parse(prev.endTime) - oldStart.getTime());
      const newStart = new Date(
        targetDay.getFullYear(),
        targetDay.getMonth(),
        targetDay.getDate(),
        oldStart.getHours(),
        oldStart.getMinutes(),
        0,
        0
      );
      const newEnd = new Date(newStart.getTime() + durationMs);
      await updateBooking(bookingId, {
        startTime: newStart.toISOString(),
        endTime: newEnd.toISOString(),
      });
      showToast(
        `Moved "${prev.title}" to ${targetDay.toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        })}`,
        () => {
          void updateBooking(bookingId, {
            startTime: prev.startTime,
            endTime: prev.endTime,
          });
        }
      );
    },
    [bookings, updateBooking, showToast]
  );

  // One-click Conflict Resolution: Shift single booking
  const handleResolveShiftBooking = useCallback(
    async (conflict: Conflict) => {
      const bookingA = bookings.find((b) => b.id === conflict.bookingAId);
      const bookingB = conflict.bookingBId
        ? bookings.find((b) => b.id === conflict.bookingBId)
        : null;
      const extEv = conflict.externalEventId
        ? externalEvents.find((e) => e.id === conflict.externalEventId)
        : null;

      // Prefer shifting the later-starting booking (or the non-hotel leg if one is a hotel)
      const target =
        bookingB && bookingA
          ? bookingB.type !== 'hotel'
            ? bookingB
            : bookingA
          : bookingA;
      if (!target) return;

      const blockerEnd =
        bookingB && target.id === bookingB.id && bookingA
          ? bookingA.endTime
          : bookingB && target.id === bookingA?.id
            ? bookingB.endTime
            : extEv?.endTime || conflict.overlapEnd;

      const shifted = computeShiftBooking(target, blockerEnd, preferences.minTransferMinutes);
      const prevStart = target.startTime;
      const prevEnd = target.endTime;

      await updateBooking(target.id, shifted);
      showToast(`Shifted "${target.title}" past the conflict`, () => {
        void updateBooking(target.id, { startTime: prevStart, endTime: prevEnd });
      });
    },
    [bookings, externalEvents, preferences.minTransferMinutes, updateBooking, showToast]
  );

  // One-click Conflict Resolution: Shift entire colliding trip forward
  const handleResolveShiftTrip = useCallback(
    async (conflict: Conflict) => {
      const bookingA = bookings.find((b) => b.id === conflict.bookingAId);
      const bookingB = conflict.bookingBId
        ? bookings.find((b) => b.id === conflict.bookingBId)
        : null;
      if (!bookingA || !bookingB) return;

      const movingBooking =
        Date.parse(bookingB.startTime) >= Date.parse(bookingA.startTime) ? bookingB : bookingA;
      const blocker = movingBooking.id === bookingB.id ? bookingA : bookingB;

      const deltaMs = computeTripShiftDeltaMs(
        movingBooking.startTime,
        blocker.endTime,
        preferences.minTransferMinutes
      );

      const tripItems = bookings.filter((b) => b.tripId === movingBooking.tripId);
      const prevSnapshots = tripItems.map((b) => ({
        id: b.id,
        startTime: b.startTime,
        endTime: b.endTime,
      }));

      await batchUpdateBookings(
        tripItems.map((b) => ({
          id: b.id,
          patch: {
            startTime: new Date(Date.parse(b.startTime) + deltaMs).toISOString(),
            endTime: new Date(Date.parse(b.endTime) + deltaMs).toISOString(),
          },
        }))
      );

      const tripName = trips.find((t) => t.id === movingBooking.tripId)?.title || 'Trip';
      showToast(`Shifted "${tripName}" (${tripItems.length} bookings) past the overlap`, () => {
        void batchUpdateBookings(
          prevSnapshots.map((s) => ({
            id: s.id,
            patch: { startTime: s.startTime, endTime: s.endTime },
          }))
        );
      });
    },
    [bookings, trips, preferences.minTransferMinutes, batchUpdateBookings, showToast]
  );

  // One-click Conflict Resolution: Split or trim spanning stay around overlap
  const handleResolveSplit = useCallback(
    async (conflict: Conflict) => {
      const bookingA = bookings.find((b) => b.id === conflict.bookingAId);
      const bookingB = conflict.bookingBId
        ? bookings.find((b) => b.id === conflict.bookingBId)
        : null;
      if (!bookingA) return;

      // Pick the longer / hotel spanning booking to split/trim
      const spanA = Date.parse(bookingA.endTime) - Date.parse(bookingA.startTime);
      const spanB = bookingB ? Date.parse(bookingB.endTime) - Date.parse(bookingB.startTime) : 0;
      const target =
        bookingB && (bookingB.type === 'hotel' || (bookingA.type !== 'hotel' && spanB > spanA))
          ? bookingB
          : bookingA;

      const split = computeSplitBooking(target, conflict.overlapStart, conflict.overlapEnd, 15);
      const prevStart = target.startTime;
      const prevEnd = target.endTime;

      await updateBooking(target.id, split.updatedPrimary);
      let createdId: string | null = null;
      if (split.secondSegment) {
        const { ownerId: _ignored, ...rest } = split.secondSegment;
        const created = await createBooking(rest);
        createdId = created.id;
      }

      showToast(
        split.secondSegment
          ? `Split "${target.title}" into two segments around the overlap`
          : `Trimmed "${target.title}" to clear the overlap`,
        () => {
          void updateBooking(target.id, { startTime: prevStart, endTime: prevEnd });
          if (createdId) void deleteBooking(createdId);
        }
      );
    },
    [bookings, updateBooking, createBooking, deleteBooking, showToast]
  );

  // Hydrate resolved Google Places coordinates back onto booking
  const handleHydrateBookingPlaces = useCallback(
    (bookingId: string, patch: Partial<Booking>) => {
      void updateBooking(bookingId, patch);
    },
    [updateBooking]
  );

  // Google Sign-In + Calendar Access
  const handleGoogleSignIn = useCallback(async () => {
    setSigningIn(true);
    try {
      const res = await signInWithGoogleCalendar();
      setHasCalendarToken(Boolean(res.accessToken));
      showToast(`Signed in as ${res.user.displayName || res.user.email}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';
      if (!msg.includes('popup-closed')) {
        showToast(msg);
      }
    } finally {
      setSigningIn(false);
    }
  }, [setHasCalendarToken, showToast]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    setExternalEvents([]);
    setHasCalendarToken(false);
    showToast('Signed out · Switched to local preview');
  }, [setHasCalendarToken, showToast]);

  // Toggle Column visibility (ensure at least 1 column stays visible)
  const toggleColumn = useCallback(
    (col: 'showTimeline' | 'showMap' | 'showCalendar') => {
      updatePreferences((prev) => {
        const next = { ...prev, [col]: !prev[col] };
        if (!next.showTimeline && !next.showMap && !next.showCalendar) {
          return prev;
        }
        return next;
      });
    },
    [updatePreferences]
  );

  // Customizable Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditing =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (e.target as HTMLElement | null)?.isContentEditable;

      if (e.key === 'Escape') {
        setBookingModal({ open: false, booking: null });
        setTripModal({ open: false, trip: null });
        setCalendarSyncOpen(false);
        setExportOpen(false);
        setShortcutsOpen(false);
        return;
      }

      if (
        isEditing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        bookingModal.open ||
        tripModal.open ||
        calendarSyncOpen ||
        exportOpen ||
        shortcutsOpen
      ) {
        return;
      }

      const pressed = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const sc = preferences.shortcuts;

      if (pressed === sc.newBooking.toLowerCase()) {
        e.preventDefault();
        setBookingModal({ open: true, booking: null });
      } else if (pressed === sc.newTrip.toLowerCase()) {
        e.preventDefault();
        setTripModal({ open: true, trip: null });
      } else if (pressed === sc.search.toLowerCase()) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (pressed === sc.toggleTheme.toLowerCase()) {
        e.preventDefault();
        updatePreferences((p) => ({ ...p, theme: p.theme === 'dark' ? 'light' : 'dark' }));
      } else if (pressed === sc.toggleTimeline.toLowerCase()) {
        e.preventDefault();
        toggleColumn('showTimeline');
      } else if (pressed === sc.toggleMap.toLowerCase()) {
        e.preventDefault();
        toggleColumn('showMap');
      } else if (pressed === sc.toggleCalendar.toLowerCase()) {
        e.preventDefault();
        toggleColumn('showCalendar');
      } else if (pressed === sc.exportMenu.toLowerCase()) {
        e.preventDefault();
        setExportOpen(true);
      } else if (pressed === sc.calendarSync.toLowerCase()) {
        e.preventDefault();
        setCalendarSyncOpen(true);
      } else if (pressed === sc.shortcutsHelp.toLowerCase()) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    preferences.shortcuts,
    bookingModal.open,
    tripModal.open,
    calendarSyncOpen,
    exportOpen,
    shortcutsOpen,
    updatePreferences,
    toggleColumn,
  ]);

  // Resizable Panels Pointer Dragging
  const visibleColumns = useMemo(() => {
    const cols: Array<'timeline' | 'map' | 'calendar'> = [];
    if (preferences.showTimeline) cols.push('timeline');
    if (preferences.showMap) cols.push('map');
    if (preferences.showCalendar) cols.push('calendar');
    return cols;
  }, [preferences.showTimeline, preferences.showMap, preferences.showCalendar]);

  const normalizedWidths = useMemo(() => {
    const raw: Record<'timeline' | 'map' | 'calendar', number> = {
      timeline: preferences.showTimeline ? preferences.panelWidths[0] : 0,
      map: preferences.showMap ? preferences.panelWidths[1] : 0,
      calendar: preferences.showCalendar ? preferences.panelWidths[2] : 0,
    };
    const sum = raw.timeline + raw.map + raw.calendar || 100;
    return {
      timeline: (raw.timeline / sum) * 100,
      map: (raw.map / sum) * 100,
      calendar: (raw.calendar / sum) * 100,
    };
  }, [preferences.panelWidths, preferences.showTimeline, preferences.showMap, preferences.showCalendar]);

  const startResize = (leftCol: 'timeline' | 'map', rightCol: 'map' | 'calendar') => (
    e: React.PointerEvent
  ) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const totalPx = container.getBoundingClientRect().width;
    if (totalPx <= 0) return;

    const startX = e.clientX;
    const colIndex = { timeline: 0, map: 1, calendar: 2 } as const;
    const idxL = colIndex[leftCol];
    const idxR = colIndex[rightCol];
    const origWidths = [...preferences.panelWidths] as [number, number, number];

    const onMove = (moveEvent: PointerEvent) => {
      const dxPct = ((moveEvent.clientX - startX) / totalPx) * 100;
      const combined = origWidths[idxL] + origWidths[idxR];
      const minW = 18;
      const nextL = Math.max(minW, Math.min(combined - minW, origWidths[idxL] + dxPct));
      const nextR = combined - nextL;
      const updated = [...origWidths] as [number, number, number];
      updated[idxL] = Math.round(nextL * 10) / 10;
      updated[idxR] = Math.round(nextR * 10) / 10;
      updatePreferences((p) => ({ ...p, panelWidths: updated }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetPanelWidths = () => {
    updatePreferences((p) => ({ ...p, panelWidths: [38, 30, 32] }));
  };

  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  const workspaceShell = (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Demo Key Quota Banner (Section 8 Case A of Google Maps Platform Skill) */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setMapsQuotaExceeded(false)}
            className="text-amber-800 hover:text-amber-950 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Bar — Strict 3-Zone Contract */}
      <header className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex items-center justify-between gap-8 shrink-0">
        {/* Zone 1: Single-element brand wordmark */}
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          Trip Planner
        </span>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => toggleColumn('showTimeline')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              preferences.showTimeline
                ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Timeline
          </button>
          <button
            type="button"
            onClick={() => toggleColumn('showMap')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              preferences.showMap
                ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Map
          </button>
          <button
            type="button"
            onClick={() => toggleColumn('showCalendar')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              preferences.showCalendar
                ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Calendar
          </button>
          <button
            type="button"
            onClick={() => {
              if (!preferences.showTimeline) toggleColumn('showTimeline');
              setShowConflictsFocus((v) => !v);
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              conflicts.length > 0
                ? 'border-transparent text-red-600 dark:text-red-400 hover:border-red-500'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {conflicts.length > 0 ? `Conflicts (${conflicts.length})` : 'Conflicts'}
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setBookingModal({ open: true, booking: null })}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Booking
          </button>
        </div>
      </header>

      {/* Workspace Utility Toolbar */}
      <div className="px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D1320] flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Left: Search & Trip Track Filters */}
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search bookings (${preferences.shortcuts.search})`}
              className="w-44 sm:w-56 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] pl-8 pr-6 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

          {/* Interactive Trip Filter Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {trips.map((trip) => {
              const color = TRIP_COLOR_META[trip.color];
              return (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => void updateTrip(trip.id, { visible: !trip.visible })}
                  onDoubleClick={() => setTripModal({ open: true, trip })}
                  title="Click to toggle track · Double-click to edit trip"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    trip.visible
                      ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100'
                      : 'border-transparent bg-transparent text-slate-400 dark:text-slate-500 line-through'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color.hex }}
                  />
                  <span className="max-w-[140px] truncate">{trip.title}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setTripModal({ open: true, trip: null })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" />
              New trip
            </button>
          </div>
        </div>

        {/* Right: Sync, Calendar, Export, Shortcuts, Theme, Auth */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCalendarSyncOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="hidden sm:inline">Google Calendar</span>
            {externalEvents.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                ({externalEvents.length})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts and settings"
            title={`Shortcuts (${preferences.shortcuts.shortcutsHelp})`}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              updatePreferences((p) => ({
                ...p,
                theme: p.theme === 'dark' ? 'light' : 'dark',
              }))
            }
            aria-label="Toggle color theme"
            title={`Toggle theme (${preferences.shortcuts.toggleTheme.toUpperCase()})`}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            {preferences.theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>

          <PWAInstallButton />

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 mx-0.5" />

          {user ? (
            <div className="flex items-center gap-2">
              <span
                title={
                  syncMode === 'offline'
                    ? 'Offline — changes cached locally'
                    : syncMode === 'pending'
                      ? 'Syncing changes across devices'
                      : 'Synced in real time across devices'
                }
                className="hidden xl:inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                {syncMode === 'offline' ? (
                  <CloudOff className="w-3.5 h-3.5 text-amber-500" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-emerald-500" />
                )}
                {syncMode === 'offline' ? 'Offline' : syncMode === 'pending' ? 'Syncing' : 'Synced'}
              </span>
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[110px] truncate hidden md:inline">
                {user.displayName || user.email}
              </span>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                aria-label="Sign out"
                title="Sign out"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <GoogleSignInButton
              onClick={() => void handleGoogleSignIn()}
              disabled={signingIn}
              label={signingIn ? 'Signing in...' : 'Sign in with Google'}
            />
          )}
        </div>
      </div>

      {/* Main Resizable 3-Column Workspace */}
      <main
        ref={workspaceRef}
        className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden"
      >
        {visibleColumns.map((col, idx) => {
          const widthPct = normalizedWidths[col];
          const nextCol = visibleColumns[idx + 1];
          return (
            <React.Fragment key={col}>
              <div
                style={{ flexBasis: `${widthPct}%` }}
                className="min-h-[420px] lg:min-h-0 lg:h-full min-w-0 flex-1 lg:flex-none flex flex-col"
              >
                {col === 'timeline' && (
                  <TimelinePanel
                    trips={trips}
                    bookings={filteredBookings}
                    externalEvents={externalEvents}
                    conflicts={conflicts}
                    windowStart={windowStart}
                    onShiftWindow={(days) =>
                      setWindowStart((prev) => new Date(prev.getTime() + days * MS_PER_DAY))
                    }
                    onJumpToday={() => {
                      if (bookings.length > 0) {
                        const earliest = Math.min(...bookings.map((b) => Date.parse(b.startTime)));
                        if (!Number.isNaN(earliest)) {
                          const d = startOfDay(new Date(earliest));
                          setWindowStart(d);
                          setSelectedDate(d);
                          return;
                        }
                      }
                      const today = startOfDay(new Date());
                      setWindowStart(today);
                      setSelectedDate(today);
                    }}
                    selectedBookingId={selectedBookingId}
                    hoveredBookingId={hoveredBookingId}
                    onSelectBooking={handleSelectBooking}
                    onHoverBooking={setHoveredBookingId}
                    onEditBooking={(b) => setBookingModal({ open: true, booking: b })}
                    onCreateBooking={(tId, startIso) =>
                      setBookingModal({
                        open: true,
                        booking: null,
                        defaultTripId: tId,
                        defaultStartIso: startIso,
                      })
                    }
                    onToggleTripVisibility={(tripId) => {
                      const t = trips.find((x) => x.id === tripId);
                      if (t) void updateTrip(tripId, { visible: !t.visible });
                    }}
                    onEditTrip={(t) => setTripModal({ open: true, trip: t })}
                    onRescheduleBooking={(id, s, e, nextTrip) =>
                      void handleRescheduleBooking(id, s, e, nextTrip)
                    }
                    onResolveShiftBooking={(c) => void handleResolveShiftBooking(c)}
                    onResolveShiftTrip={(c) => void handleResolveShiftTrip(c)}
                    onResolveSplit={(c) => void handleResolveSplit(c)}
                    showConflictsFocus={showConflictsFocus}
                    onToggleConflictsFocus={() => setShowConflictsFocus((v) => !v)}
                    onSeedSample={() => void seedSampleTrips()}
                  />
                )}

                {col === 'map' && (
                  <MapPanel
                    trips={trips}
                    bookings={filteredBookings}
                    conflicts={conflicts}
                    theme={preferences.theme}
                    isOnline={isOnline}
                    selectedBookingId={selectedBookingId}
                    hoveredBookingId={hoveredBookingId}
                    onSelectBooking={handleSelectBooking}
                    onHoverBooking={setHoveredBookingId}
                    onEditBooking={(b) => setBookingModal({ open: true, booking: b })}
                    onHydrateBookingPlaces={handleHydrateBookingPlaces}
                  />
                )}

                {col === 'calendar' && (
                  <CalendarPanel
                    trips={trips}
                    bookings={filteredBookings}
                    externalEvents={externalEvents}
                    conflicts={conflicts}
                    selectedDate={selectedDate}
                    onSelectDate={(d) => {
                      setSelectedDate(d);
                      const wStart = windowStart.getTime();
                      const wEnd = wStart + 7 * MS_PER_DAY;
                      if (d.getTime() < wStart || d.getTime() >= wEnd) {
                        setWindowStart(new Date(d.getTime() - MS_PER_DAY));
                      }
                    }}
                    selectedBookingId={selectedBookingId}
                    hoveredBookingId={hoveredBookingId}
                    onSelectBooking={handleSelectBooking}
                    onHoverBooking={setHoveredBookingId}
                    onEditBooking={(b) => setBookingModal({ open: true, booking: b })}
                    onCreateBookingOnDate={(day) => {
                      const start = new Date(
                        day.getFullYear(),
                        day.getMonth(),
                        day.getDate(),
                        10,
                        0,
                        0,
                        0
                      );
                      setBookingModal({
                        open: true,
                        booking: null,
                        defaultStartIso: start.toISOString(),
                      });
                    }}
                    onDropBookingOnDate={(id, day) => void handleDropBookingOnDate(id, day)}
                  />
                )}
              </div>

              {/* Resizable Column Splitter (Desktop) */}
              {nextCol && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${col} and ${nextCol} panels`}
                  title="Drag to resize · Double-click to reset widths"
                  onPointerDown={startResize(
                    col as 'timeline' | 'map',
                    nextCol as 'map' | 'calendar'
                  )}
                  onDoubleClick={resetPanelWidths}
                  className="hidden lg:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent hover:bg-blue-500/20 active:bg-blue-500/35 transition-colors group"
                >
                  <div className="w-px h-8 bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500 transition-colors" />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </main>

      {/* Modals & Slide-Over Drawers */}
      {bookingModal.open && (
        <BookingModal
          trips={trips}
          initialBooking={bookingModal.booking}
          defaultTripId={bookingModal.defaultTripId}
          defaultStartIso={bookingModal.defaultStartIso}
          onSave={async (data, existingId) => {
            if (existingId) {
              await updateBooking(existingId, data);
              showToast(`Updated "${data.title}"`);
            } else {
              const created = await createBooking(data);
              setSelectedBookingId(created.id);
              showToast(`Added "${data.title}"`);
            }
          }}
          onDelete={async (id) => {
            await deleteBooking(id);
            if (selectedBookingId === id) setSelectedBookingId(null);
            showToast('Booking deleted');
          }}
          onCreateNewTripQuick={() => setTripModal({ open: true, trip: null })}
          onClose={() => setBookingModal({ open: false, booking: null })}
        />
      )}

      {tripModal.open && (
        <TripModal
          initialTrip={tripModal.trip}
          onSave={async (data, existingId) => {
            if (existingId) {
              await updateTrip(existingId, data);
              showToast(`Updated trip "${data.title}"`);
            } else {
              await createTrip(data);
              showToast(`Created trip "${data.title}"`);
            }
          }}
          onDelete={async (tripId) => {
            await deleteTrip(tripId);
            showToast('Trip removed');
          }}
          onClose={() => setTripModal({ open: false, trip: null })}
        />
      )}

      {calendarSyncOpen && (
        <CalendarSyncModal
          isSignedIn={Boolean(user)}
          hasCalendarToken={hasCalendarToken}
          trips={trips}
          bookings={bookings}
          externalEvents={externalEvents}
          onSignIn={handleGoogleSignIn}
          onExternalEventsLoaded={(events) => setExternalEvents(events)}
          onBookingLinkedEvent={async (bookingId, googleEventId) => {
            await updateBooking(bookingId, { googleEventId });
          }}
          onClose={() => setCalendarSyncOpen(false)}
        />
      )}

      {exportOpen && (
        <ExportModal
          trips={trips}
          bookings={bookings}
          conflicts={conflicts}
          onClose={() => setExportOpen(false)}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsModal
          shortcuts={preferences.shortcuts}
          minTransferMinutes={preferences.minTransferMinutes}
          onUpdateShortcuts={(next) =>
            updatePreferences((p) => ({ ...p, shortcuts: next }))
          }
          onUpdateMinTransfer={(mins) =>
            updatePreferences((p) => ({ ...p, minTransferMinutes: mins }))
          }
          onClose={() => setShortcutsOpen(false)}
        />
      )}

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          Offline Mode — Changes are saved locally and sync on reconnect.
        </div>
      )}

      {/* Action Feedback Toast with Optional Undo */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#172033] px-3.5 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 shadow-xl">
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
              className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
            >
              Undo
            </button>
          )}
          <button
            type="button"
            aria-label="Close notification"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  if (!mapsApiKey) {
    return workspaceShell;
  }

  return (
    <APIProvider
      apiKey={mapsApiKey}
      language="en"
      region="US"
    >
      {workspaceShell}
    </APIProvider>
  );
}
