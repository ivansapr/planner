import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Cloud,
  Columns3,
  CloudOff,
  Download,
  Keyboard,
  LogOut,
  Moon,
  PanelBottom,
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
import { CollapsedPanelBar, PanelCollapseButton } from './components/PanelChrome';
import { RATE_LIMIT_EVENT } from './lib/osm';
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
import {
  clearCalendarAccessToken,
  getCalendarAccessToken,
  signInWithGoogleCalendar,
  signOutUser,
} from './lib/firebase';
import { fetchGoogleCalendarEvents, needsReconnect } from './lib/googleCalendar';
import { BookingPrefill, eventToBookingPrefill, suggestTripId } from './lib/eventToBooking';
import {
  Booking,
  Conflict,
  ExternalCalendarEvent,
  PanelId,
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
    loadingCloud,
    cloudError,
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
  const [allExternalEvents, setExternalEvents] = useState<ExternalCalendarEvent[]>([]);
  // Calendar events that already became (or came from) a booking are shown as the booking only.
  const externalEvents = useMemo(() => {
    const linked = new Set(bookings.map((b) => b.googleEventId).filter(Boolean));
    return linked.size ? allExternalEvents.filter((ev) => !linked.has(ev.id)) : allExternalEvents;
  }, [allExternalEvents, bookings]);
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
    prefill?: BookingPrefill;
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

  // Listen for rate-limit events from the free OSM search/routing servers
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener(RATE_LIMIT_EVENT, onQuota);
    return () => window.removeEventListener(RATE_LIMIT_EVENT, onQuota);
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

  useEffect(() => {
    if (cloudError) showToast(cloudError);
  }, [cloudError, showToast]);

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
  const [calendarRange, setCalendarRange] = useState<{ start: number; end: number } | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const handleGoogleSignIn = useCallback(async () => {
    setSigningIn(true);
    try {
      const res = await signInWithGoogleCalendar();
      setHasCalendarToken(Boolean(res.accessToken));
      setCalendarError(
        res.accessToken ? null : 'Signed in, but Google returned no calendar access. Try Connect again.'
      );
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

  // Keep the signed-in user's Google Calendar events loaded for whatever the Calendar
  // panel and the Timeline are showing, so they appear without a manual import.
  const handleCalendarRangeChange = useCallback((start: Date, end: Date) => {
    setCalendarRange((prev) =>
      prev && prev.start === start.getTime() && prev.end === end.getTime()
        ? prev
        : { start: start.getTime(), end: end.getTime() }
    );
  }, []);

  useEffect(() => {
    if (!user || !hasCalendarToken || !isOnline) return;
    const token = getCalendarAccessToken();
    if (!token) {
      setHasCalendarToken(false);
      return;
    }
    const wStart = windowStart.getTime();
    const wEnd = wStart + 7 * MS_PER_DAY;
    // Load a month either side of what's on screen so paging around feels instant.
    const from = Math.min(calendarRange?.start ?? wStart, wStart) - 31 * MS_PER_DAY;
    const to = Math.max(calendarRange?.end ?? wEnd, wEnd) + 31 * MS_PER_DAY;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCalendarLoading(true);
      try {
        const events = await fetchGoogleCalendarEvents(
          token,
          new Date(from).toISOString(),
          new Date(to).toISOString()
        );
        if (!cancelled) {
          setExternalEvents(events);
          setCalendarError(null);
        }
      } catch (err) {
        if (cancelled) return;
        if (needsReconnect(err)) {
          clearCalendarAccessToken();
          setHasCalendarToken(false);
        }
        const msg = err instanceof Error ? err.message : String(err);
        setCalendarError(
          msg === 'AUTH_EXPIRED' ? 'Google Calendar access expired. Connect again to see your events.' : msg
        );
      } finally {
        if (!cancelled) setCalendarLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Re-fetch only when the visible range moves by whole months, not on every hover.
  }, [
    user?.uid,
    hasCalendarToken,
    isOnline,
    calendarRange ? Math.floor(calendarRange.start / (28 * MS_PER_DAY)) : null,
    calendarRange ? Math.floor(calendarRange.end / (28 * MS_PER_DAY)) : null,
    Math.floor(windowStart.getTime() / (28 * MS_PER_DAY)),
    setHasCalendarToken,
    showToast,
  ]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    setExternalEvents([]);
    setHasCalendarToken(false);
    showToast('Signed out · Switched to local preview');
  }, [setHasCalendarToken, showToast]);

  // Toggle Column visibility (ensure at least 1 column stays visible).
  // A collapsed panel is expanded first instead of being removed.
  const toggleColumn = useCallback(
    (col: 'showTimeline' | 'showMap' | 'showCalendar') => {
      const panel: PanelId = col === 'showTimeline' ? 'timeline' : col === 'showMap' ? 'map' : 'calendar';
      updatePreferences((prev) => {
        if (prev[col] && prev.collapsedPanels[panel]) {
          return { ...prev, collapsedPanels: { ...prev.collapsedPanels, [panel]: false } };
        }
        const next = { ...prev, [col]: !prev[col] };
        if (!next.showTimeline && !next.showMap && !next.showCalendar) {
          return prev;
        }
        return next;
      });
    },
    [updatePreferences]
  );

  // Collapse / expand a panel. Collapsed panels stay mounted (state, map view and scroll are kept).
  const setPanelCollapsed = useCallback(
    (panel: PanelId, collapsed: boolean) => {
      updatePreferences((prev) => ({
        ...prev,
        collapsedPanels: { ...prev.collapsedPanels, [panel]: collapsed },
      }));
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
    const cols: PanelId[] = [];
    if (preferences.showTimeline) cols.push('timeline');
    if (preferences.showMap) cols.push('map');
    if (preferences.showCalendar) cols.push('calendar');
    return cols;
  }, [preferences.showTimeline, preferences.showMap, preferences.showCalendar]);

  const isCollapsed = (col: PanelId) => Boolean(preferences.collapsedPanels[col]);
  const expandedVisibleCount = visibleColumns.filter((c) => !isCollapsed(c)).length;
  const layout = preferences.layout;

  const PANEL_INDEX = { timeline: 0, map: 1, calendar: 2 } as const;

  const startResize = (leftCol: PanelId, rightCol: PanelId, rowCols: PanelId[]) => (
    e: React.PointerEvent
  ) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const totalPx = container.getBoundingClientRect().width;
    if (totalPx <= 0) return;

    const startX = e.clientX;
    const idxL = PANEL_INDEX[leftCol];
    const idxR = PANEL_INDEX[rightCol];
    const origWidths = [...preferences.panelWidths] as [number, number, number];
    // Panel widths are flex-grow weights of the expanded panels in this row.
    const rowWeight =
      rowCols
        .filter((c) => !isCollapsed(c))
        .reduce((sum, c) => sum + origWidths[PANEL_INDEX[c]], 0) || 100;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startX) / totalPx) * rowWeight;
      const combined = origWidths[idxL] + origWidths[idxR];
      const minW = Math.min(18, combined / 3);
      const nextL = Math.max(minW, Math.min(combined - minW, origWidths[idxL] + dx));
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

  // Drag the divider above the bottom-docked timeline to change its height
  const startResizeTimelineHeight = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const totalPx = container.getBoundingClientRect().height;
    if (totalPx <= 0) return;
    const startY = e.clientY;
    const orig = preferences.bottomTimelineHeight;

    const onMove = (moveEvent: PointerEvent) => {
      const dyPct = ((moveEvent.clientY - startY) / totalPx) * 100;
      const next = Math.max(15, Math.min(80, orig - dyPct));
      updatePreferences((p) => ({ ...p, bottomTimelineHeight: Math.round(next * 10) / 10 }));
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

  const PANEL_LABEL: Record<PanelId, string> = {
    timeline: 'Timeline',
    map: 'Map',
    calendar: 'Calendar',
  };

  const panelSummary = (col: PanelId): string | undefined => {
    if (col === 'timeline') {
      return conflicts.length > 0
        ? `${filteredBookings.length} bookings · ${conflicts.length} ${conflicts.length === 1 ? 'conflict' : 'conflicts'}`
        : `${filteredBookings.length} bookings`;
    }
    if (col === 'calendar') {
      return selectedDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    return undefined;
  };

  const renderPanel = (col: PanelId) => {
    const headerAction = (
      <PanelCollapseButton
        label={PANEL_LABEL[col]}
        direction={layout === 'bottomTimeline' && col === 'timeline' ? 'down' : 'left'}
        disabled={expandedVisibleCount <= 1}
        onClick={() => setPanelCollapsed(col, true)}
      />
    );
    if (col === 'timeline') {
      return (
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
            headerAction={headerAction}
          />
      );
    }
    if (col === 'map') {
      return (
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
            headerAction={headerAction}
          />
      );
    }
    return (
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
            onEditTrip={(t) => setTripModal({ open: true, trip: t })}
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
            onVisibleRangeChange={handleCalendarRangeChange}
            onAddEventToTrip={(ev) => {
              if (trips.length === 0) {
                showToast('Create a trip first, then add the event to it.');
                setTripModal({ open: true, trip: null });
                return;
              }
              setBookingModal({
                open: true,
                booking: null,
                prefill: eventToBookingPrefill(ev, suggestTripId(ev, trips, bookings)),
              });
            }}
            calendarStatus={
              !user ? 'signedOut' : hasCalendarToken ? (calendarLoading ? 'loading' : 'connected') : 'needsAccess'
            }
            calendarError={user ? calendarError : null}
            onConnectCalendar={() => void handleGoogleSignIn()}
            headerAction={headerAction}
          />
    );
  };

  // A row of side-by-side panels. Collapsed panels shrink to a slim bar but stay mounted.
  const renderPanelRow = (rowCols: PanelId[], barOrientation: 'vertical' | 'horizontal') => {
    const rowWeight =
      rowCols
        .filter((c) => !isCollapsed(c))
        .reduce((sum, c) => sum + preferences.panelWidths[PANEL_INDEX[c]], 0) || 100;
    return rowCols.map((col, idx) => {
      const collapsed = isCollapsed(col);
      const nextCol = rowCols[idx + 1];
      const showSplitter = nextCol && !collapsed && !isCollapsed(nextCol);
      const weight = preferences.panelWidths[PANEL_INDEX[col]];
      return (
        <React.Fragment key={col}>
          {collapsed && (
            <CollapsedPanelBar
              label={PANEL_LABEL[col]}
              summary={panelSummary(col)}
              orientation={barOrientation}
              onExpand={() => setPanelCollapsed(col, false)}
            />
          )}
          <div
            style={collapsed ? undefined : { flex: `${(weight / rowWeight) * 100} 1 0%` }}
            className={
              collapsed
                ? 'hidden'
                : 'min-h-[420px] lg:min-h-0 lg:h-full min-w-0 flex flex-col'
            }
          >
            {renderPanel(col)}
          </div>

          {/* Resizable Column Splitter (Desktop) */}
          {showSplitter && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={`Resize ${col} and ${nextCol} panels`}
              title="Drag to resize · Double-click to reset widths"
              onPointerDown={startResize(col, nextCol, rowCols)}
              onDoubleClick={resetPanelWidths}
              className="hidden lg:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent hover:bg-blue-500/20 active:bg-blue-500/35 transition-colors group"
            >
              <div className="w-px h-8 bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500 transition-colors" />
            </div>
          )}
        </React.Fragment>
      );
    });
  };

  const topCols = visibleColumns.filter((c) => c !== 'timeline');
  const topExpanded = topCols.some((c) => !isCollapsed(c));
  const timelineCollapsed = isCollapsed('timeline');

  const workspaceShell = (
    <div className="relative h-screen flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-hidden">
      {loadingCloud && trips.length === 0 && (
        <div
          role="status"
          className="absolute inset-0 top-14 z-40 flex items-center justify-center bg-slate-50/80 dark:bg-[#0B0F17]/80 backdrop-blur-sm"
        >
          <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
            <span className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-600 border-t-blue-500 animate-spin" />
            Loading your trips…
          </div>
        </div>
      )}
      {/* Rate-limit banner for the free OSM place search / routing servers */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span>
            Map search or routing is busy right now (free OpenStreetMap servers are rate-limited). Try again in a minute.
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
              if (!preferences.showTimeline || preferences.collapsedPanels.timeline) {
                toggleColumn('showTimeline');
              }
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
          {/* Layout switcher: side-by-side columns or timeline docked at the bottom */}
          <div
            role="group"
            aria-label="Workspace layout"
            className="hidden lg:flex items-center gap-0.5 p-0.5 rounded-md bg-slate-200/60 dark:bg-slate-800/80 mr-1"
          >
            {(
              [
                { id: 'columns', label: 'Columns layout', Icon: Columns3 },
                { id: 'bottomTimeline', label: 'Timeline at the bottom', Icon: PanelBottom },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => updatePreferences((p) => ({ ...p, layout: id }))}
                aria-label={label}
                aria-pressed={layout === id}
                title={label}
                className={`p-1 rounded transition-colors ${
                  layout === id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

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

      {layout === 'columns' ? (
        /* Main Resizable 3-Column Workspace */
        <main
          ref={workspaceRef}
          className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden"
        >
          {renderPanelRow(visibleColumns, 'vertical')}
        </main>
      ) : (
        /* Bottom-docked Timeline Workspace: map & calendar on top, wide horizontal timeline below */
        <main
          ref={workspaceRef}
          className="flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden"
        >
          {topCols.length > 0 && (
            <div
              className={
                topExpanded || !preferences.showTimeline || timelineCollapsed
                  ? 'flex-1 min-h-0 flex flex-col lg:flex-row'
                  : 'shrink-0 flex flex-col'
              }
            >
              {renderPanelRow(topCols, topExpanded ? 'vertical' : 'horizontal')}
            </div>
          )}

          {preferences.showTimeline && topCols.length > 0 && topExpanded && !timelineCollapsed && (
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize timeline height"
              title="Drag to resize · Double-click to reset height"
              onPointerDown={startResizeTimelineHeight}
              onDoubleClick={() => updatePreferences((p) => ({ ...p, bottomTimelineHeight: 40 }))}
              className="hidden lg:flex h-1.5 shrink-0 cursor-row-resize items-center justify-center border-t border-slate-200 dark:border-slate-800 bg-transparent hover:bg-blue-500/20 active:bg-blue-500/35 transition-colors group"
            >
              <div className="h-px w-8 bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500 transition-colors" />
            </div>
          )}

          {preferences.showTimeline && (
            <>
              {timelineCollapsed && (
                <CollapsedPanelBar
                  label={PANEL_LABEL.timeline}
                  summary={panelSummary('timeline')}
                  orientation="horizontal"
                  onExpand={() => setPanelCollapsed('timeline', false)}
                />
              )}
              <div
                style={{ '--tl-h': `${preferences.bottomTimelineHeight}%` } as React.CSSProperties}
                className={
                  timelineCollapsed
                    ? 'hidden'
                    : topCols.length > 0 && topExpanded
                      ? 'min-h-[420px] lg:min-h-0 lg:h-(--tl-h) shrink-0 min-w-0 flex flex-col'
                      : 'min-h-[420px] lg:min-h-0 flex-1 min-w-0 flex flex-col'
                }
              >
                {renderPanel('timeline')}
              </div>
            </>
          )}
        </main>
      )}

      {/* Modals & Slide-Over Drawers */}
      {bookingModal.open && (
        <BookingModal
          trips={trips}
          initialBooking={bookingModal.booking}
          defaultTripId={bookingModal.defaultTripId}
          defaultStartIso={bookingModal.defaultStartIso}
          prefill={bookingModal.prefill}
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

  return workspaceShell;
}
