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
  headerAction,
}) => {
  const [calMode, setCalMode] = useState<'month' | 'week'>('month');
  const [viewAnchor, setViewAnchor] = useState<Date>(() => startOfDay(selectedDate));
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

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

    return Array.from({ length: 35 }, (_, i) => {
      const cell = new Date(gridStart);
      cell.setDate(gridStart.getDate() + i);
      return cell;
    });
  }, [calMode, viewAnchor]);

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

      {/* Calendar Grid */}
      <div
        className={`flex-1 grid grid-cols-7 overflow-y-auto ${
          calMode === 'month' ? 'auto-rows-[minmax(74px,1fr)]' : 'grid-rows-1'
        }`}
      >
        {gridDays.map((day) => {
          const key = dateKey(day);
          const inCurrentMonth = day.getMonth() === viewAnchor.getMonth();
          const isSelected = isSameDay(day, selectedDate);
          const isToday = isSameDay(day, new Date());
          const dayBookings = visibleBookings.filter((b) =>
            overlapsDay(b.startTime, b.endTime, day)
          );
          const dayExternal = externalEvents.filter((ev) =>
            overlapsDay(ev.startTime, ev.endTime, day)
          );
          const dayConflicts = conflicts.filter((c) =>
            overlapsDay(c.overlapStart, c.overlapEnd, day)
          );
          const isDragOver = dragOverKey === key;

          return (
            <div
              key={key}
              onClick={() => onSelectDate(day)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverKey !== key) setDragOverKey(key);
              }}
              onDragLeave={() => {
                if (dragOverKey === key) setDragOverKey(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverKey(null);
                const bookingId = e.dataTransfer.getData('text/plain');
                if (bookingId) {
                  onDropBookingOnDate(bookingId, day);
                  onSelectDate(day);
                }
              }}
              className={`min-h-[74px] p-1.5 border-b border-r border-slate-100 dark:border-slate-800/70 flex flex-col gap-1 cursor-pointer transition-colors ${
                isDragOver
                  ? 'bg-blue-500/15 dark:bg-blue-500/20'
                  : isSelected
                    ? 'bg-blue-50/70 dark:bg-blue-950/25'
                    : !inCurrentMonth && calMode === 'month'
                      ? 'bg-slate-50/60 dark:bg-[#0B0F17]/50 text-slate-400'
                      : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/30'
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`font-mono text-[11px] tabular-nums leading-none px-1 py-0.5 rounded ${
                    isToday
                      ? 'bg-blue-600 text-white font-semibold'
                      : isSelected
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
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

              <div className="space-y-0.5 overflow-hidden">
                {dayBookings.slice(0, calMode === 'week' ? 8 : 3).map((b) => {
                  const trip = tripLookup[b.tripId];
                  const color = trip ? TRIP_COLOR_META[trip.color] : TRIP_COLOR_META.cobalt;
                  const isEmphasized =
                    selectedBookingId === b.id || hoveredBookingId === b.id;
                  const hasConflict = conflictBookingSet.has(b.id);
                  return (
                    <div
                      key={b.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', b.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectBooking(b.id);
                        onSelectDate(day);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onEditBooking(b);
                      }}
                      onMouseEnter={() => onHoverBooking(b.id)}
                      onMouseLeave={() => onHoverBooking(null)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 truncate cursor-grab active:cursor-grabbing border ${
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

                {dayBookings.length > (calMode === 'week' ? 8 : 3) && (
                  <div className="text-[10px] text-slate-400 font-mono pl-1">
                    +{dayBookings.length - (calMode === 'week' ? 8 : 3)} more
                  </div>
                )}

                {dayExternal.slice(0, 1).map((ev) => (
                  <div
                    key={ev.id}
                    className="px-1.5 py-0.5 rounded text-[10px] text-violet-700 dark:text-violet-300 bg-violet-500/10 border border-dashed border-violet-400/50 truncate"
                    title={ev.summary}
                  >
                    {ev.summary}
                  </div>
                ))}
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
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-dashed border-violet-400/50 bg-violet-500/5 text-xs"
              >
                <span className="text-violet-800 dark:text-violet-200 truncate">
                  Google Calendar · {ev.summary}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-violet-600 dark:text-violet-300 shrink-0">
                  {new Date(ev.startTime).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
