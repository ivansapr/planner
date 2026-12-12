import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar as CalendarIcon,
  Car,
  ChevronLeft,
  ChevronRight,
  Plane,
  Plus,
  TrainFront,
} from 'lucide-react';
import {
  Booking,
  BookingType,
  Conflict,
  ExternalCalendarEvent,
  TRIP_COLOR_META,
  Trip,
} from '../types/trip';

interface CalendarPanelProps {
  trips: Trip[];
  bookings: Booking[];
  externalEvents: ExternalCalendarEvent[];
  conflicts: Conflict[];
  selectedDate: Date;
  onSelectDate: (d: Date) => void;
  selectedBookingId: string | null;
  hoveredBookingId: string | null;
  onSelectBooking: (id: string | null) => void;
  onHoverBooking: (id: string | null) => void;
  onEditBooking: (booking: Booking) => void;
  onCreateBookingOnDate: (day: Date) => void;
  onDropBookingOnDate: (bookingId: string, targetDay: Date) => void;
  /** Reports the first and last+1 day currently drawn in the grid. */
  onVisibleRangeChange?: (start: Date, end: Date) => void;
  /** Google Calendar overlay state, for the connect prompt under the header. */
  calendarStatus?: 'signedOut' | 'needsAccess' | 'loading' | 'connected';
  onConnectCalendar?: () => void;
  /** Opens the booking form prefilled from a Google Calendar event. */
  onAddEventToTrip?: (event: ExternalCalendarEvent) => void;
  /** Last Google Calendar error, shown in the prompt under the header. */
  calendarError?: string | null;
  /** Opens the trip editor (double-click on a trip bar). */
  onEditTrip?: (trip: Trip) => void;
  /** Extra control rendered at the right end of the panel header (e.g. collapse button). */
  headerAction?: React.ReactNode;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function overlapsDay(startIso: string, endIso: string, day: Date): boolean {
  const dayStart = startOfDay(day).getTime();
  const dayEnd = dayStart + 86_400_000;
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  return s < dayEnd && e > dayStart;
}

const MS_DAY = 86_400_000;
/** Height of one bar lane (18px bar + 2px gap) and of the day-number strip above the lanes. */
const LANE_PX = 20;
const LANE_HEADER_PX = 28;

/** Whole days from a to b (both local midnights), robust to DST shifts. */
function dayDiff(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / MS_DAY);
}

/** Last calendar day an interval touches; an end at exactly midnight belongs to the previous day. */
function lastDayOf(endMs: number, startMs: number): Date {
  return startOfDay(new Date(Math.max(startMs, endMs - 1)));
}

function formatRange(startMs: number, endMs: number): string {
  const fmt: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  const a = new Date(startMs).toLocaleDateString(undefined, fmt);
  const b = lastDayOf(endMs, startMs).toLocaleDateString(undefined, fmt);
  return a === b ? a : `${a} – ${b}`;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}

type SpanItem =
  | { kind: 'trip'; key: string; start: number; end: number; trip: Trip }
  | { kind: 'booking'; key: string; start: number; end: number; booking: Booking }
  | { kind: 'external'; key: string; start: number; end: number; event: ExternalCalendarEvent };

interface PlacedItem {
  item: SpanItem;
  lane: number;
  startCol: number;
  endCol: number;
  /** The item continues from the previous week / into the next week. */
  contLeft: boolean;
  contRight: boolean;
}

/**
 * Lays out items for one week row, Google Calendar style: each item becomes one
 * bar spanning its days in this week, packed into the first free lane. Items that
 * don't fit in maxLanes are counted per day for a "+N more" hint.
 */
function layoutWeek(
  week: Date[],
  items: SpanItem[],
  maxLanes: number
): { placed: PlacedItem[]; hiddenPerDay: number[] } {
  const weekStart = week[0];
  const lastCol = week.length - 1;
  const lanes: boolean[][] = [];
  const placed: PlacedItem[] = [];
  const hiddenPerDay = new Array(week.length).fill(0);

  for (const item of items) {
    const first = dayDiff(weekStart, new Date(item.start));
    const last = dayDiff(weekStart, lastDayOf(item.end, item.start));
    if (last < 0 || first > lastCol) continue;
    const startCol = Math.max(0, first);
    const endCol = Math.min(lastCol, last);

    let lane = 0;
    for (;;) {
      if (!lanes[lane]) lanes[lane] = new Array(week.length).fill(false);
      let free = true;
      for (let c = startCol; c <= endCol; c++) {
        if (lanes[lane][c]) {
          free = false;
          break;
        }
      }
      if (free) break;
      lane++;
    }
    for (let c = startCol; c <= endCol; c++) lanes[lane][c] = true;

    if (lane < maxLanes) {
      placed.push({
        item,
        lane,
        startCol,
        endCol,
        contLeft: first < 0,
        contRight: last > lastCol,
      });
    } else {
      for (let c = startCol; c <= endCol; c++) hiddenPerDay[c]++;
    }
  }

  return { placed, hiddenPerDay };
}

function MiniTypeIcon({ type }: { type: BookingType }) {
  const cls = 'w-3 h-3 shrink-0';
  switch (type) {
    case 'flight':
      return <Plane className={cls} />;
    case 'train':
      return <TrainFront className={cls} />;
    case 'car':
      return <Car className={cls} />;
    case 'hotel':
      return <Building2 className={cls} />;
  }
}

export const CalendarPanel: React.FC<CalendarPanelProps> = ({
  trips,
  bookings,
  externalEvents,
  conflicts,
  selectedDate,
  onSelectDate,
  selectedBookingId,
  hoveredBookingId,
  onSelectBooking,
  onHoverBooking,
  onEditBooking,
  onCreateBookingOnDate,
  onDropBookingOnDate,
  onEditTrip,
  onVisibleRangeChange,
  calendarStatus,
  onConnectCalendar,
  calendarError,
  onAddEventToTrip,
  headerAction,
}) => {
  const [calMode, setCalMode] = useState<'month' | 'week'>('month');
  const [viewAnchor, setViewAnchor] = useState<Date>(() => startOfDay(selectedDate));
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const [gridHeight, setGridHeight] = useState(0);

  React.useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setGridHeight(entry.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    setViewAnchor(startOfDay(selectedDate));
  }, [selectedDate.getFullYear(), selectedDate.getMonth()]);

  const tripLookup = useMemo(() => {
    const map: Record<string, Trip> = {};
    trips.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [trips]);

  const visibleBookings = useMemo(
    () => bookings.filter((b) => tripLookup[b.tripId]?.visible),
    [bookings, tripLookup]
  );

  const gridDays = useMemo(() => {
    if (calMode === 'week') {
      const d = startOfDay(viewAnchor);
      const dayOfWeek = (d.getDay() + 6) % 7; // Mon=0..Sun=6
      const monday = new Date(d);
      monday.setDate(d.getDate() - dayOfWeek);
      return Array.from({ length: 7 }, (_, i) => {
        const cell = new Date(monday);
        cell.setDate(monday.getDate() + i);
        return cell;
      });
    }

    const firstOfMonth = new Date(viewAnchor.getFullYear(), viewAnchor.getMonth(), 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(firstOfMonth);
    gridStart.setDate(firstOfMonth.getDate() - startOffset);

    const daysInMonth = new Date(viewAnchor.getFullYear(), viewAnchor.getMonth() + 1, 0).getDate();
    const weekCount = Math.ceil((startOffset + daysInMonth) / 7);

    return Array.from({ length: weekCount * 7 }, (_, i) => {
      const cell = new Date(gridStart);
      cell.setDate(gridStart.getDate() + i);
      return cell;
    });
  }, [calMode, viewAnchor]);

  React.useEffect(() => {
    if (!onVisibleRangeChange || gridDays.length === 0) return;
    const end = new Date(gridDays[gridDays.length - 1]);
    end.setDate(end.getDate() + 1);
    onVisibleRangeChange(gridDays[0], end);
  }, [gridDays, onVisibleRangeChange]);

  const weeks = useMemo(() => {
    const rows: Date[][] = [];
    for (let i = 0; i < gridDays.length; i += 7) rows.push(gridDays.slice(i, i + 7));
    return rows;
  }, [gridDays]);

  /**
   * Everything drawn as a bar, in stacking order: each visible trip as one
   * continuous bar from its first booking to its last, then bookings, then
   * Google Calendar events. Earlier and longer items get the upper lanes.
   */
  const spanItems = useMemo<SpanItem[]>(() => {
    const byStart = (a: SpanItem, b: SpanItem) =>
      a.start - b.start || b.end - b.start - (a.end - a.start);

    const tripRanges: Record<string, { start: number; end: number }> = {};
    visibleBookings.forEach((b) => {
      const s = Date.parse(b.startTime);
      const e = Date.parse(b.endTime);
      if (Number.isNaN(s) || Number.isNaN(e)) return;
      const r = tripRanges[b.tripId];
      if (!r) tripRanges[b.tripId] = { start: s, end: e };
      else {
        r.start = Math.min(r.start, s);
        r.end = Math.max(r.end, e);
      }
    });

    const tripItems: SpanItem[] = Object.entries(tripRanges)
      .filter(([id]) => tripLookup[id])
      .map(([id, r]) => ({ kind: 'trip', key: `trip-${id}`, ...r, trip: tripLookup[id] }));

    const bookingItems: SpanItem[] = visibleBookings
      .filter((b) => !Number.isNaN(Date.parse(b.startTime)) && !Number.isNaN(Date.parse(b.endTime)))
      .map((b) => ({
        kind: 'booking',
        key: `bk-${b.id}`,
        start: Date.parse(b.startTime),
        end: Date.parse(b.endTime),
        booking: b,
      }));

    const externalItems: SpanItem[] = externalEvents.map((ev) => ({
      kind: 'external',
      key: `ext-${ev.id}`,
      start: Date.parse(ev.startTime),
      end: Date.parse(ev.endTime),
      event: ev,
    }));

    return [
      ...tripItems.sort(byStart),
      ...bookingItems.sort(byStart),
      ...externalItems.sort(byStart),
    ];
  }, [visibleBookings, tripLookup, externalEvents]);

  // How many 20px lanes fit under the day number in each week row (leaving room for "+N more").
  const lanesThatFit = useMemo(() => {
    const rowHeight = weeks.length ? gridHeight / weeks.length : 0;
    const fit = Math.floor((rowHeight - LANE_HEADER_PX - LANE_PX) / LANE_PX);
    return Math.max(calMode === 'week' ? 4 : 2, fit);
  }, [gridHeight, weeks.length, calMode]);

  const navigate = (dir: -1 | 1) => {
    const next = new Date(viewAnchor);
    if (calMode === 'month') {
      next.setMonth(next.getMonth() + dir);
    } else {
      next.setDate(next.getDate() + dir * 7);
    }
    setViewAnchor(next);
  };

  const selectedDayBookings = useMemo(
    () =>
      visibleBookings
        .filter((b) => overlapsDay(b.startTime, b.endTime, selectedDate))
        .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime)),
    [visibleBookings, selectedDate]
  );

  const selectedDayExternal = useMemo(
    () =>
      externalEvents.filter((ev) => overlapsDay(ev.startTime, ev.endTime, selectedDate)),
    [externalEvents, selectedDate]
  );

  const conflictBookingSet = useMemo(() => {
    const s = new Set<string>();
    conflicts.forEach((c) => {
      s.add(c.bookingAId);
      if (c.bookingBId) s.add(c.bookingBId);
    });
    return s;
  }, [conflicts]);

  const monthHeading = viewAnchor.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  return (
    <section className="flex flex-col h-full min-w-0 bg-white dark:bg-[#111827]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Calendar
          </h2>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
            {monthHeading}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80">
            {(['month', 'week'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setCalMode(m)}
                className={`px-2 py-1 text-[11px] font-medium rounded capitalize transition-colors ${
                  calMode === m
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Previous period"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate(1)}
            aria-label="Next period"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {headerAction}
        </div>
      </div>

      {(calendarStatus === 'signedOut' || calendarStatus === 'needsAccess' || calendarError) && onConnectCalendar && (
        <div
          role={calendarError ? 'alert' : undefined}
          className={`px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 ${
            calendarError ? 'bg-red-50/80 dark:bg-red-950/30' : 'bg-violet-50/60 dark:bg-violet-950/20'
          }`}
        >
          <span
            className={`text-xs min-w-0 ${
              calendarError ? 'text-red-700 dark:text-red-300 break-words' : 'text-slate-600 dark:text-slate-300 truncate'
            }`}
          >
            {calendarError
              ? calendarError.split(/(https:\/\/\S+?)(?=[,.]?(?:\s|$))/).map((part, i) =>
                  part.startsWith('https://') ? (
                    <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline">
                      {i === 1 ? 'Google Cloud Console' : part}
                    </a>
                  ) : (
                    <React.Fragment key={i}>{part}</React.Fragment>
                  )
                )
              : calendarStatus === 'signedOut'
                ? 'Sign in with Google to see your calendar events here.'
                : 'Show your Google Calendar events next to your trips.'}
          </span>
          {calendarStatus !== 'connected' && calendarStatus !== 'loading' && (
            <button
              type="button"
              onClick={onConnectCalendar}
              className="text-xs font-medium text-violet-700 dark:text-violet-300 hover:underline whitespace-nowrap"
            >
              {calendarStatus === 'signedOut' ? 'Sign in' : 'Connect Google Calendar'}
            </button>
          )}
        </div>
      )}

      {/* Weekday Row */}
      <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1320] shrink-0">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className="px-2 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-center"
          >
            {day}
          </div>
        ))}
      </div>

      {/* Calendar Grid: one row per week, with multi-day items drawn as continuous bars */}
      <div ref={gridRef} className="flex-1 overflow-y-auto flex flex-col">
        {weeks.map((week) => {
          const maxLanes = lanesThatFit;
          const { placed, hiddenPerDay } = layoutWeek(week, spanItems, maxLanes);
          const hasHidden = hiddenPerDay.some((n) => n > 0);
          const weekKey = dateKey(week[0]);

          const dayFromEvent = (e: React.MouseEvent | React.DragEvent): Date => {
            const rect = (e.currentTarget as HTMLElement)
              .closest('[data-week-row]')!
              .getBoundingClientRect();
            const idx = Math.min(
              6,
              Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * 7))
            );
            return week[idx];
          };

          return (
            <div
              key={weekKey}
              data-week-row
              onDragOver={(e) => {
                e.preventDefault();
                const k = dateKey(dayFromEvent(e));
                if (dragOverKey !== k) setDragOverKey(k);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragOverKey(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverKey(null);
                const day = dayFromEvent(e);
                const bookingId = e.dataTransfer.getData('text/plain');
                if (bookingId) {
                  onDropBookingOnDate(bookingId, day);
                  onSelectDate(day);
                }
              }}
              className={`relative border-b border-slate-100 dark:border-slate-800/70 ${
                calMode === 'week' ? 'flex-1 min-h-[200px]' : 'flex-1 min-h-[74px]'
              }`}
            >
              {/* Background day cells: click targets, selection and drag highlight */}
              <div className="absolute inset-0 grid grid-cols-7">
                {week.map((day) => {
                  const key = dateKey(day);
                  const inCurrentMonth = day.getMonth() === viewAnchor.getMonth();
                  const isSelected = isSameDay(day, selectedDate);
                  return (
                    <div
                      key={key}
                      onClick={() => onSelectDate(day)}
                      className={`border-r border-slate-100 dark:border-slate-800/70 cursor-pointer transition-colors ${
                        dragOverKey === key
                          ? 'bg-blue-500/15 dark:bg-blue-500/20'
                          : isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/25'
                            : !inCurrentMonth && calMode === 'month'
                              ? 'bg-slate-50/60 dark:bg-[#0B0F17]/50'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/30'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Foreground: day numbers, then lanes of bars */}
              <div className="relative pointer-events-none pb-1">
                <div className="grid grid-cols-7">
                  {week.map((day) => {
                    const isSelected = isSameDay(day, selectedDate);
                    const isToday = isSameDay(day, new Date());
                    const dayConflicts = conflicts.filter((c) =>
                      overlapsDay(c.overlapStart, c.overlapEnd, day)
                    );
                    return (
                      <div
                        key={dateKey(day)}
                        className="flex items-center justify-between px-1.5 pt-1.5 pb-1"
                      >
                        <span
                          className={`font-mono text-[11px] tabular-nums leading-none px-1 py-0.5 rounded ${
                            isToday
                              ? 'bg-blue-600 text-white font-semibold'
                              : isSelected
                                ? 'text-blue-600 dark:text-blue-400 font-semibold'
                                : day.getMonth() !== viewAnchor.getMonth() && calMode === 'month'
                                  ? 'text-slate-400 dark:text-slate-600'
                                  : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {day.getDate()}
                        </span>
                        {dayConflicts.length > 0 && (
                          <span
                            title={`${dayConflicts.length} conflict(s)`}
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums text-red-600 dark:text-red-400"
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {dayConflicts.length}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-7 auto-rows-[18px] gap-y-0.5">
                  {placed.map(({ item, lane, startCol, endCol, contLeft, contRight }) => {
                    const gridStyle: React.CSSProperties = {
                      gridColumn: `${startCol + 1} / ${endCol + 2}`,
                      gridRow: lane + 1,
                    };
                    const radius = `${contLeft ? 'rounded-l-none' : 'rounded-l'} ${
                      contRight ? 'rounded-r-none' : 'rounded-r'
                    }`;
                    const margin = `${contLeft ? 'ml-0' : 'ml-1'} ${contRight ? 'mr-0' : 'mr-1'}`;

                    if (item.kind === 'trip') {
                      const color = TRIP_COLOR_META[item.trip.color];
                      return (
                        <div
                          key={`${item.key}-${weekKey}`}
                          style={gridStyle}
                          title={`${item.trip.title} · ${formatRange(item.start, item.end)}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectDate(dayFromEvent(e));
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onEditTrip?.(item.trip);
                          }}
                          className={`pointer-events-auto ${radius} ${margin} px-1.5 text-[10px] font-semibold text-white flex items-center gap-1 min-w-0 cursor-pointer shadow-xs ${color.solid}`}
                        >
                          {contLeft && <ChevronLeft className="w-3 h-3 shrink-0 -ml-1 opacity-80" />}
                          <span className="truncate">{item.trip.title}</span>
                          {contRight && (
                            <ChevronRight className="w-3 h-3 shrink-0 ml-auto -mr-1 opacity-80" />
                          )}
                        </div>
                      );
                    }

                    if (item.kind === 'external') {
                      return (
                        <div
                          key={`${item.key}-${weekKey}`}
                          style={gridStyle}
                          title={`${item.event.summary} · ${
                            item.event.allDay ? formatRange(item.start, item.end) : formatTime(item.start)
                          }${item.event.location ? ` · ${item.event.location}` : ''}${
                            onAddEventToTrip ? ' · Double-click to add to a trip' : ''
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectDate(dayFromEvent(e));
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (onAddEventToTrip) onAddEventToTrip(item.event);
                            else if (item.event.htmlLink) window.open(item.event.htmlLink, '_blank', 'noopener');
                          }}
                          className={`pointer-events-auto cursor-pointer ${radius} ${margin} px-1.5 text-[10px] leading-[16px] text-violet-700 dark:text-violet-300 bg-violet-500/10 border border-dashed border-violet-400/50 truncate`}
                        >
                          {!item.event.allDay && !contLeft && calMode === 'week' && (
                            <span className="font-mono tabular-nums opacity-75 mr-1">
                              {formatTime(item.start)}
                            </span>
                          )}
                          {item.event.summary}
                        </div>
                      );
                    }

                    const b = item.booking;
                    const trip = tripLookup[b.tripId];
                    const color = trip ? TRIP_COLOR_META[trip.color] : TRIP_COLOR_META.cobalt;
                    const isEmphasized = selectedBookingId === b.id || hoveredBookingId === b.id;
                    const hasConflict = conflictBookingSet.has(b.id);
                    return (
                      <div
                        key={`${item.key}-${weekKey}`}
                        style={gridStyle}
                        title={`${b.title} · ${formatRange(item.start, item.end)}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', b.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectBooking(b.id);
                          onSelectDate(dayFromEvent(e));
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onEditBooking(b);
                        }}
                        onMouseEnter={() => onHoverBooking(b.id)}
                        onMouseLeave={() => onHoverBooking(null)}
                        className={`pointer-events-auto ${radius} ${margin} px-1.5 text-[10px] font-medium flex items-center gap-1 min-w-0 cursor-grab active:cursor-grabbing border ${
                          color.bgSoft
                        } ${color.text} ${
                          hasConflict
                            ? 'border-red-500/70'
                            : isEmphasized
                              ? 'border-blue-500'
                              : 'border-transparent'
                        }`}
                      >
                        <MiniTypeIcon type={b.type} />
                        <span className="truncate">{b.title}</span>
                      </div>
                    );
                  })}

                  {hasHidden &&
                    hiddenPerDay.map((n, i) =>
                      n > 0 ? (
                        <div
                          key={`more-${i}`}
                          style={{ gridColumn: i + 1, gridRow: maxLanes + 1 }}
                          className="text-[10px] leading-[18px] text-slate-400 font-mono pl-2"
                        >
                          +{n} more
                        </div>
                      ) : null
                    )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Day Agenda Inspector */}
      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1320] px-4 py-3 shrink-0 max-h-48 overflow-y-auto">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-3.5 h-3.5 text-slate-400" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {selectedDate.toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
              })}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onCreateBookingOnDate(selectedDate)}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            Add booking
          </button>
        </div>

        {selectedDayBookings.length === 0 && selectedDayExternal.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No bookings on this date. Drag any item from another day onto this cell to reschedule.
          </p>
        ) : (
          <div className="space-y-1.5">
            {selectedDayBookings.map((b) => {
              const trip = tripLookup[b.tripId];
              const color = trip ? TRIP_COLOR_META[trip.color] : TRIP_COLOR_META.cobalt;
              return (
                <div
                  key={b.id}
                  onClick={() => onSelectBooking(b.id)}
                  onDoubleClick={() => onEditBooking(b)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer transition-colors ${
                    selectedBookingId === b.id
                      ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color.hex }}
                    />
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {b.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {new Date(b.startTime).toLocaleTimeString(undefined, {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditBooking(b);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })}
            {selectedDayExternal.map((ev) => (
              <div
                key={ev.id}
                onDoubleClick={() => onAddEventToTrip?.(ev)}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-dashed border-violet-400/50 bg-violet-500/5 text-xs"
              >
                <span className="text-violet-800 dark:text-violet-200 truncate">
                  Google Calendar · {ev.summary}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] tabular-nums text-violet-600 dark:text-violet-300">
                    {ev.allDay
                      ? 'All day'
                      : new Date(ev.startTime).toLocaleTimeString(undefined, {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                  </span>
                  {ev.htmlLink && (
                    <a
                      href={ev.htmlLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Open
                    </a>
                  )}
                  {onAddEventToTrip && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddEventToTrip(ev);
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Plus className="w-3 h-3" />
                      Add to trip
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
