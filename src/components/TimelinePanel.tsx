import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar as CalendarIcon,
  Car,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Plane,
  Plus,
  Scissors,
  TrainFront,
  MoveRight,
} from 'lucide-react';
import {
  BOOKING_TYPE_LABEL,
  Booking,
  BookingType,
  Conflict,
  ExternalCalendarEvent,
  TRIP_COLOR_META,
  Trip,
} from '../types/trip';

interface TimelinePanelProps {
  trips: Trip[];
  bookings: Booking[];
  externalEvents: ExternalCalendarEvent[];
  conflicts: Conflict[];
  windowStart: Date;
  onShiftWindow: (days: number) => void;
  onJumpToday: () => void;
  selectedBookingId: string | null;
  hoveredBookingId: string | null;
  onSelectBooking: (id: string | null) => void;
  onHoverBooking: (id: string | null) => void;
  onEditBooking: (booking: Booking) => void;
  onCreateBooking: (tripId?: string, startIso?: string) => void;
  onToggleTripVisibility: (tripId: string) => void;
  onEditTrip: (trip: Trip) => void;
  onRescheduleBooking: (
    bookingId: string,
    startTime: string,
    endTime: string,
    newTripId?: string
  ) => void;
  onResolveShiftBooking: (conflict: Conflict) => void;
  onResolveShiftTrip: (conflict: Conflict) => void;
  onResolveSplit: (conflict: Conflict) => void;
  showConflictsFocus: boolean;
  onToggleConflictsFocus: () => void;
  onSeedSample?: () => void;
  /** Extra control rendered at the right end of the panel header (e.g. collapse button). */
  headerAction?: React.ReactNode;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const DAYS_IN_WINDOW = 7;

type ZoomPreset = 'compact' | 'balanced' | 'detailed';
const ZOOM_PX_PER_HOUR: Record<ZoomPreset, number> = {
  compact: 10,
  balanced: 16,
  detailed: 26,
};

function BookingTypeIcon({ type, className = 'w-3.5 h-3.5' }: { type: BookingType; className?: string }) {
  switch (type) {
    case 'flight':
      return <Plane className={className} />;
    case 'train':
      return <TrainFront className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'hotel':
      return <Building2 className={className} />;
  }
}

function formatShortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDayShort(d: Date): { weekday: string; label: string } {
  return {
    weekday: d.toLocaleDateString(undefined, { weekday: 'short' }),
    label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
  };
}

interface DragState {
  bookingId: string;
  mode: 'move' | 'resize-start' | 'resize-end';
  initialClientX: number;
  initialClientY: number;
  origStartMs: number;
  origEndMs: number;
  origTripId: string;
  previewStartMs: number;
  previewEndMs: number;
  previewTripId: string;
}

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  trips,
  bookings,
  externalEvents,
  conflicts,
  windowStart,
  onShiftWindow,
  onJumpToday,
  selectedBookingId,
  hoveredBookingId,
  onSelectBooking,
  onHoverBooking,
  onEditBooking,
  onCreateBooking,
  onToggleTripVisibility,
  onEditTrip,
  onRescheduleBooking,
  onResolveShiftBooking,
  onResolveShiftTrip,
  onResolveSplit,
  showConflictsFocus,
  onToggleConflictsFocus,
  onSeedSample,
  headerAction,
}) => {
  const [zoom, setZoom] = useState<ZoomPreset>('balanced');
  const [viewMode, setViewMode] = useState<'tracks' | 'list'>('tracks');
  const [dragState, setDragState] = useState<DragState | null>(null);
  const trackRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const pxPerHour = ZOOM_PX_PER_HOUR[zoom];
  const totalWidth = DAYS_IN_WINDOW * 24 * pxPerHour;
  const windowStartMs = useMemo(() => {
    const d = new Date(windowStart);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [windowStart]);
  const windowEndMs = windowStartMs + DAYS_IN_WINDOW * MS_PER_DAY;

  const days = useMemo(() => {
    return Array.from({ length: DAYS_IN_WINDOW }, (_, i) => {
      const d = new Date(windowStartMs + i * MS_PER_DAY);
      return d;
    });
  }, [windowStartMs]);

  const conflictBookingIds = useMemo(() => {
    const map: Record<string, Conflict['severity']> = {};
    conflicts.forEach((c) => {
      const assign = (id: string | null) => {
        if (!id) return;
        if (map[id] === 'hard') return;
        map[id] = c.severity;
      };
      assign(c.bookingAId);
      assign(c.bookingBId);
    });
    return map;
  }, [conflicts]);

  const visibleTrips = useMemo(() => trips.filter((t) => t.visible), [trips]);

  const handlePointerDownBar = (
    e: React.PointerEvent,
    booking: Booking,
    mode: DragState['mode']
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const startMs = Date.parse(booking.startTime);
    const endMs = Date.parse(booking.endTime);
    setDragState({
      bookingId: booking.id,
      mode,
      initialClientX: e.clientX,
      initialClientY: e.clientY,
      origStartMs: startMs,
      origEndMs: endMs,
      origTripId: booking.tripId,
      previewStartMs: startMs,
      previewEndMs: endMs,
      previewTripId: booking.tripId,
    });
    onSelectBooking(booking.id);
  };

  const handlePointerMoveBar = (e: React.PointerEvent) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.initialClientX;
    const deltaHours = dx / pxPerHour;
    const snapQuarterHours = Math.round(deltaHours * 4) / 4;
    const deltaMs = snapQuarterHours * MS_PER_HOUR;
    const minDuration = 30 * 60_000;

    let nextStart = dragState.origStartMs;
    let nextEnd = dragState.origEndMs;
    let nextTripId = dragState.origTripId;

    if (dragState.mode === 'move') {
      nextStart = dragState.origStartMs + deltaMs;
      nextEnd = dragState.origEndMs + deltaMs;

      // Detect vertical drop onto another visible trip track
      for (const t of visibleTrips) {
        const el = trackRefs.current[t.id];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
          nextTripId = t.id;
          break;
        }
      }
    } else if (dragState.mode === 'resize-start') {
      nextStart = Math.min(dragState.origEndMs - minDuration, dragState.origStartMs + deltaMs);
    } else if (dragState.mode === 'resize-end') {
      nextEnd = Math.max(dragState.origStartMs + minDuration, dragState.origEndMs + deltaMs);
    }

    setDragState((prev) =>
      prev
        ? {
            ...prev,
            previewStartMs: nextStart,
            previewEndMs: nextEnd,
            previewTripId: nextTripId,
          }
        : null
    );
  };

  const handlePointerUpBar = (e: React.PointerEvent) => {
    if (!dragState) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const changed =
      dragState.previewStartMs !== dragState.origStartMs ||
      dragState.previewEndMs !== dragState.origEndMs ||
      dragState.previewTripId !== dragState.origTripId;

    const finalState = dragState;
    setDragState(null);

    if (changed) {
      onRescheduleBooking(
        finalState.bookingId,
        new Date(finalState.previewStartMs).toISOString(),
        new Date(finalState.previewEndMs).toISOString(),
        finalState.previewTripId !== finalState.origTripId ? finalState.previewTripId : undefined
      );
    }
  };

  const getBarGeometry = (startMs: number, endMs: number) => {
    const clampedStart = Math.max(startMs, windowStartMs);
    const clampedEnd = Math.min(endMs, windowEndMs);
    if (clampedEnd <= windowStartMs || clampedStart >= windowEndMs) {
      return null;
    }
    const left = ((clampedStart - windowStartMs) / MS_PER_HOUR) * pxPerHour;
    const width = Math.max(24, ((clampedEnd - clampedStart) / MS_PER_HOUR) * pxPerHour);
    return { left, width };
  };

  const chronologicalBookings = useMemo(() => {
    const visIds = new Set(visibleTrips.map((t) => t.id));
    return bookings
      .filter((b) => visIds.has(b.tripId))
      .slice()
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  }, [bookings, visibleTrips]);

  const tripById = useMemo(() => {
    const map: Record<string, Trip> = {};
    trips.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [trips]);

  return (
    <section className="flex flex-col h-full min-w-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
      {/* Column Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Timeline
          </h2>
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setViewMode('tracks')}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'tracks'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Tracks
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              List
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {viewMode === 'tracks' && (
            <div className="hidden xl:flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80 mr-1">
              {(['compact', 'balanced', 'detailed'] as ZoomPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setZoom(preset)}
                  className={`px-2 py-1 text-[11px] font-medium rounded capitalize transition-colors ${
                    zoom === preset
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {preset === 'compact' ? '7d' : preset === 'balanced' ? '4d' : '2d'}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => onShiftWindow(-3)}
            aria-label="Previous days"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onJumpToday}
            className="px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Focus
          </button>
          <button
            type="button"
            onClick={() => onShiftWindow(3)}
            aria-label="Next days"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {headerAction}
        </div>
      </div>

      {/* Smart Conflict Alerts Panel */}
      {conflicts.length > 0 && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-red-50/60 dark:bg-red-950/20 px-4 py-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleConflictsFocus}
              className="flex items-center gap-2 text-left min-w-0"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span className="text-xs font-semibold text-red-700 dark:text-red-300 truncate">
                {conflicts.length} scheduling {conflicts.length === 1 ? 'conflict' : 'conflicts'} detected
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleConflictsFocus}
              className="text-xs font-medium text-red-700 dark:text-red-300 hover:underline whitespace-nowrap shrink-0"
            >
              {showConflictsFocus ? 'Hide details' : 'Resolve'}
            </button>
          </div>

          {showConflictsFocus && (
            <div className="mt-2.5 space-y-2 max-h-48 overflow-y-auto pr-1">
              {conflicts.map((conflict) => {
                const isHard = conflict.severity === 'hard';
                const isCal = conflict.severity === 'calendar';
                return (
                  <div
                    key={conflict.id}
                    className="rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-[#0B0F17] p-2.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span
                            className={
                              isHard
                                ? 'text-red-600 dark:text-red-400'
                                : isCal
                                  ? 'text-violet-600 dark:text-violet-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {conflict.title}
                          </span>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatShortTime(conflict.overlapStart)}–{formatShortTime(conflict.overlapEnd)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                          {conflict.message}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onResolveShiftBooking(conflict)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-2.5 py-1 text-[11px] font-medium hover:opacity-90 transition-opacity whitespace-nowrap"
                      >
                        <MoveRight className="w-3 h-3" />
                        Shift booking
                      </button>

                      {conflict.bookingBId && (
                        <button
                          type="button"
                          onClick={() => onResolveShiftTrip(conflict)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                        >
                          <ArrowRight className="w-3 h-3" />
                          Shift trip
                        </button>
                      )}

                      {conflict.canSplit && (
                        <button
                          type="button"
                          onClick={() => onResolveSplit(conflict)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                        >
                          <Scissors className="w-3 h-3" />
                          Split around
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSelectBooking(conflict.bookingAId)}
                        className="ml-auto text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 whitespace-nowrap"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      {trips.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
          <Clock className="w-8 h-8 text-slate-400" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No trips scheduled yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              Create your first trip track or load the sample overlapping weekend to test visual conflict resolution.
            </p>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onCreateBooking()}
              className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 transition-colors"
            >
              Add booking
            </button>
            {onSeedSample && (
              <button
                type="button"
                onClick={onSeedSample}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Load sample weekend
              </button>
            )}
          </div>
        </div>
      ) : viewMode === 'list' ? (
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {chronologicalBookings.map((b) => {
            const trip = tripById[b.tripId];
            const color = trip ? TRIP_COLOR_META[trip.color] : TRIP_COLOR_META.cobalt;
            const conflictSev = conflictBookingIds[b.id];
            const isSelected = selectedBookingId === b.id;
            const isHovered = hoveredBookingId === b.id;
            return (
              <div
                key={b.id}
                onMouseEnter={() => onHoverBooking(b.id)}
                onMouseLeave={() => onHoverBooking(null)}
                onClick={() => onSelectBooking(b.id)}
                onDoubleClick={() => onEditBooking(b)}
                className={`px-4 py-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                    : isHovered
                      ? 'bg-slate-50 dark:bg-slate-800/40'
                      : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-0.5 p-1.5 rounded-md ${color.bgSoft} ${color.text} shrink-0`}
                    >
                      <BookingTypeIcon type={b.type} className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {b.title}
                        </span>
                        {conflictSev && (
                          <AlertTriangle
                            className={`w-3.5 h-3.5 shrink-0 ${
                              conflictSev === 'hard'
                                ? 'text-red-500'
                                : conflictSev === 'calendar'
                                  ? 'text-violet-500'
                                  : 'text-amber-500'
                            }`}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        <span>{trip?.title}</span>
                        <span aria-hidden="true">·</span>
                        <span>{BOOKING_TYPE_LABEL[b.type]}</span>
                        {b.confirmationCode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{b.confirmationCode}</span>
                          </>
                        )}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 mt-1">
                        {new Date(b.startTime).toLocaleDateString(undefined, {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                        })}{' '}
                        {formatShortTime(b.startTime)} →{' '}
                        {new Date(b.endTime).toLocaleDateString(undefined, {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                        })}{' '}
                        {formatShortTime(b.endTime)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditBooking(b);
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 shrink-0"
                  >
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-auto relative select-none">
          <div style={{ width: `${totalWidth}px` }} className="min-w-full relative">
            {/* Day Header Axis */}
            <div className="sticky top-0 z-20 flex bg-slate-50 dark:bg-[#0D1320] border-b border-slate-200 dark:border-slate-800">
              {days.map((d) => {
                const { weekday, label } = formatDayShort(d);
                const isToday = new Date().toDateString() === d.toDateString();
                return (
                  <div
                    key={d.toISOString()}
                    style={{ width: `${24 * pxPerHour}px` }}
                    className={`shrink-0 px-2.5 py-2 border-r border-slate-200/80 dark:border-slate-800/80 ${
                      isToday ? 'bg-blue-500/5 dark:bg-blue-500/10' : ''
                    }`}
                  >
                    <div className="flex items-baseline justify-between">
                      <span
                        className={`text-xs font-semibold ${
                          isToday
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {weekday} {label}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-slate-400">
                        12:00
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Vertical Day Grid Lines + Conflict Overlap Bands */}
            <div className="relative">
              <div className="pointer-events-none absolute inset-0 flex">
                {days.map((d) => (
                  <div
                    key={d.toISOString()}
                    style={{ width: `${24 * pxPerHour}px` }}
                    className="shrink-0 h-full border-r border-slate-100 dark:border-slate-800/60 relative"
                  >
                    <div
                      style={{ left: `${12 * pxPerHour}px` }}
                      className="absolute top-0 bottom-0 border-l border-dashed border-slate-200/60 dark:border-slate-800/50"
                    />
                  </div>
                ))}
              </div>

              {/* Conflict highlight vertical bands */}
              <div className="pointer-events-none absolute inset-0 z-0">
                {conflicts.map((c) => {
                  const geom = getBarGeometry(Date.parse(c.overlapStart), Date.parse(c.overlapEnd));
                  if (!geom) return null;
                  return (
                    <div
                      key={c.id}
                      style={{ left: `${geom.left}px`, width: `${Math.max(6, geom.width)}px` }}
                      className={`absolute top-0 bottom-0 ${
                        c.severity === 'hard'
                          ? 'bg-red-500/10 dark:bg-red-500/15 border-x border-red-500/30'
                          : c.severity === 'calendar'
                            ? 'bg-violet-500/10 dark:bg-violet-500/15 border-x border-violet-500/30'
                            : 'bg-amber-500/10 dark:bg-amber-500/15 border-x border-amber-500/30'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Stacked Trip Tracks */}
              <div className="relative z-10 divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {trips.map((trip) => {
                  const color = TRIP_COLOR_META[trip.color];
                  const tripBookings = bookings.filter((b) => {
                    const effectiveTripId =
                      dragState?.bookingId === b.id ? dragState.previewTripId : b.tripId;
                    return effectiveTripId === trip.id;
                  });

                  // Stack lanes inside the same trip (e.g. hotel spanning underneath a daytime rental car)
                  const sorted = tripBookings
                    .slice()
                    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
                  const laneEnds: number[] = [];
                  const laneAssignments: Record<string, number> = {};
                  sorted.forEach((b) => {
                    const isDragging = dragState?.bookingId === b.id;
                    const s = isDragging ? dragState.previewStartMs : Date.parse(b.startTime);
                    const e = isDragging ? dragState.previewEndMs : Date.parse(b.endTime);
                    let laneIdx = laneEnds.findIndex((endMs) => endMs <= s);
                    if (laneIdx === -1) {
                      laneIdx = laneEnds.length;
                      laneEnds.push(e);
                    } else {
                      laneEnds[laneIdx] = e;
                    }
                    laneAssignments[b.id] = laneIdx;
                  });
                  const laneCount = Math.max(1, laneEnds.length);
                  const trackBodyHeight = trip.visible ? laneCount * 46 + 18 : 0;

                  return (
                    <div
                      key={trip.id}
                      ref={(el) => {
                        trackRefs.current[trip.id] = el;
                      }}
                      className={`transition-opacity ${trip.visible ? '' : 'opacity-50'}`}
                    >
                      {/* Sticky Trip Track Header */}
                      <div className="sticky left-0 z-20 flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50/90 dark:bg-[#0E1525]/95 backdrop-blur-xs border-b border-slate-100 dark:border-slate-800/70 w-full max-w-full">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: color.hex }}
                          />
                          <button
                            type="button"
                            onClick={() => onEditTrip(trip)}
                            className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:underline truncate"
                          >
                            {trip.title}
                          </button>
                          <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
                            {tripBookings.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onCreateBooking(trip.id)}
                            aria-label={`Add booking to ${trip.title}`}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleTripVisibility(trip.id)}
                            aria-label={trip.visible ? 'Hide trip track' : 'Show trip track'}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors"
                          >
                            {trip.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Track Lanes */}
                      {trip.visible && (
                        <div
                          style={{ height: `${trackBodyHeight}px` }}
                          className="relative"
                        >
                          {sorted.map((b) => {
                            const isDragging = dragState?.bookingId === b.id;
                            const startMs = isDragging
                              ? dragState.previewStartMs
                              : Date.parse(b.startTime);
                            const endMs = isDragging
                              ? dragState.previewEndMs
                              : Date.parse(b.endTime);
                            const geom = getBarGeometry(startMs, endMs);
                            if (!geom) return null;

                            const lane = laneAssignments[b.id] ?? 0;
                            const isSelected = selectedBookingId === b.id;
                            const isHovered = hoveredBookingId === b.id;
                            const conflictSev = conflictBookingIds[b.id];

                            return (
                              <div
                                key={b.id}
                                style={{
                                  left: `${geom.left}px`,
                                  width: `${geom.width}px`,
                                  top: `${lane * 46 + 9}px`,
                                  height: '38px',
                                }}
                                onPointerDown={(e) => handlePointerDownBar(e, b, 'move')}
                                onPointerMove={handlePointerMoveBar}
                                onPointerUp={handlePointerUpBar}
                                onMouseEnter={() => onHoverBooking(b.id)}
                                onMouseLeave={() => onHoverBooking(null)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  onEditBooking(b);
                                }}
                                className={`group absolute rounded-md border px-2 flex items-center gap-1.5 cursor-grab active:cursor-grabbing transition-shadow ${
                                  color.bgSoft
                                } ${
                                  conflictSev === 'hard'
                                    ? 'border-red-500 dark:border-red-400'
                                    : conflictSev === 'warning'
                                      ? 'border-amber-500 dark:border-amber-400'
                                      : conflictSev === 'calendar'
                                        ? 'border-violet-500 dark:border-violet-400'
                                        : color.border
                                } ${
                                  isSelected || isHovered
                                    ? 'ring-2 ring-blue-500/60 z-20'
                                    : 'z-10'
                                } ${isDragging ? 'opacity-90 shadow-md z-30' : ''}`}
                              >
                                {/* Left Resize Handle */}
                                <div
                                  onPointerDown={(e) => handlePointerDownBar(e, b, 'resize-start')}
                                  className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-slate-900/10 dark:hover:bg-white/15 rounded-l-md"
                                />

                                <span className={`${color.text} shrink-0`}>
                                  <BookingTypeIcon type={b.type} className="w-3.5 h-3.5" />
                                </span>

                                <div className="min-w-0 flex-1 leading-tight">
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {b.title}
                                    </span>
                                    {conflictSev && (
                                      <AlertTriangle
                                        className={`w-3 h-3 shrink-0 ${
                                          conflictSev === 'hard'
                                            ? 'text-red-600 dark:text-red-400'
                                            : conflictSev === 'calendar'
                                              ? 'text-violet-600 dark:text-violet-400'
                                              : 'text-amber-600 dark:text-amber-400'
                                        }`}
                                      />
                                    )}
                                  </div>
                                  <div className="font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300 truncate">
                                    {formatShortTime(new Date(startMs).toISOString())}–
                                    {formatShortTime(new Date(endMs).toISOString())}
                                    {b.destinationName && geom.width > 140
                                      ? ` · ${b.destinationName}`
                                      : ''}
                                  </div>
                                </div>

                                {/* Right Resize Handle */}
                                <div
                                  onPointerDown={(e) => handlePointerDownBar(e, b, 'resize-end')}
                                  className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-slate-900/10 dark:hover:bg-white/15 rounded-r-md"
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Imported Google Calendar Reference Overlay Track */}
                {externalEvents.length > 0 && (
                  <div>
                    <div className="sticky left-0 z-20 flex items-center gap-2 px-3 py-1.5 bg-slate-50/90 dark:bg-[#0E1525]/95 border-b border-slate-100 dark:border-slate-800/70">
                      <CalendarIcon className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Google Calendar Overlay
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        {externalEvents.length}
                      </span>
                    </div>
                    <div className="relative h-12">
                      {externalEvents.map((ev) => {
                        const geom = getBarGeometry(
                          Date.parse(ev.startTime),
                          Date.parse(ev.endTime)
                        );
                        if (!geom) return null;
                        return (
                          <div
                            key={ev.id}
                            style={{ left: `${geom.left}px`, width: `${geom.width}px`, top: '7px', height: '32px' }}
                            title={`${ev.summary} (${formatShortTime(ev.startTime)}–${formatShortTime(ev.endTime)})`}
                            className="absolute rounded-md border border-dashed border-violet-400/60 dark:border-violet-500/50 bg-violet-500/10 px-2 flex items-center gap-1.5 overflow-hidden"
                          >
                            <span className="text-[11px] font-medium text-violet-800 dark:text-violet-200 truncate">
                              {ev.summary}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Drag Hint Footer */}
          <div className="sticky bottom-0 left-0 right-0 px-3 py-1.5 bg-slate-50/95 dark:bg-[#0D1320]/95 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
            <span>
              {dragState
                ? `Moving to ${formatShortTime(new Date(dragState.previewStartMs).toISOString())} – ${formatShortTime(new Date(dragState.previewEndMs).toISOString())}`
                : 'Drag bars to reschedule · Drag edges to resize · Double-click to edit'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
