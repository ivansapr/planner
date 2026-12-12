import { Booking, Conflict, ExternalCalendarEvent, Trip } from '../types/trip';

const MS_PER_MINUTE = 60_000;

function toMs(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

export function formatDurationMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

/**
 * Pure reactive conflict analyzer across all visible trips and imported Google Calendar events.
 * Detects:
 *  - hard: Overlapping transport legs, or overlapping bookings across distinct trips, or overlapping hotels
 *  - warning: Tight transfers (< minTransferMinutes) between consecutive transport legs
 *  - calendar: Overlap between a planned booking and an imported Google Calendar event
 */
export function detectConflicts(
  bookings: Booking[],
  trips: Trip[],
  externalEvents: ExternalCalendarEvent[],
  minTransferMinutes = 45
): Conflict[] {
  const visibleTripIds = new Set(trips.filter((t) => t.visible).map((t) => t.id));
  const active = bookings
    .filter((b) => visibleTripIds.has(b.tripId))
    .slice()
    .sort((a, b) => toMs(a.startTime) - toMs(b.startTime));

  const conflicts: Conflict[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < active.length; i++) {
    const a = active[i];
    const aStart = toMs(a.startTime);
    const aEnd = toMs(a.endTime);
    if (aEnd <= aStart) continue;

    for (let j = i + 1; j < active.length; j++) {
      const b = active[j];
      const bStart = toMs(b.startTime);
      const bEnd = toMs(b.endTime);
      if (bEnd <= bStart) continue;

      const pairKey = [a.id, b.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;

      const overlapStart = Math.max(aStart, bStart);
      const overlapEnd = Math.min(aEnd, bEnd);

      if (overlapEnd > overlapStart) {
        // Same-trip hotel + daytime car/train outing is normal, only flag if cross-trip OR both transport OR both hotel
        const crossTrip = a.tripId !== b.tripId;
        const bothTransport = a.type !== 'hotel' && b.type !== 'hotel';
        const bothHotel = a.type === 'hotel' && b.type === 'hotel';

        if (crossTrip || bothTransport || bothHotel) {
          seenPairs.add(pairKey);
          const overlapMinutes = Math.round((overlapEnd - overlapStart) / MS_PER_MINUTE);
          const aSpan = aEnd - aStart;
          const bSpan = bEnd - bStart;
          const canSplit =
            (a.type === 'hotel' && aSpan > overlapEnd - overlapStart + 60 * MS_PER_MINUTE) ||
            (b.type === 'hotel' && bSpan > overlapEnd - overlapStart + 60 * MS_PER_MINUTE) ||
            aSpan > (overlapEnd - overlapStart) * 1.4;

          conflicts.push({
            id: `conflict-${pairKey}`,
            severity: 'hard',
            bookingAId: a.id,
            bookingBId: b.id,
            externalEventId: null,
            overlapStart: new Date(overlapStart).toISOString(),
            overlapEnd: new Date(overlapEnd).toISOString(),
            overlapMinutes,
            title: crossTrip ? 'Overlapping Trips' : bothHotel ? 'Double-Booked Stay' : 'Transport Collision',
            message: `${a.title} overlaps ${b.title} by ${formatDurationMinutes(overlapMinutes)}.`,
            canSplit,
          });
        }
      } else {
        // Check tight transfer gap between two transport legs
        const gapMinutes = Math.round((bStart - aEnd) / MS_PER_MINUTE);
        const bothTransport = a.type !== 'hotel' && b.type !== 'hotel';
        if (bothTransport && gapMinutes >= 0 && gapMinutes < minTransferMinutes) {
          seenPairs.add(pairKey);
          conflicts.push({
            id: `transfer-${pairKey}`,
            severity: 'warning',
            bookingAId: a.id,
            bookingBId: b.id,
            externalEventId: null,
            overlapStart: new Date(aEnd).toISOString(),
            overlapEnd: new Date(bStart).toISOString(),
            overlapMinutes: gapMinutes,
            title: 'Tight Transfer',
            message: `Only ${formatDurationMinutes(gapMinutes)} between ${a.title} and ${b.title} (min ${minTransferMinutes}m).`,
            canSplit: false,
          });
        }
      }
    }

    // Check against imported Google Calendar events
    for (const ev of externalEvents) {
      // All-day entries (birthdays, holidays, "out of office" markers) aren't time clashes.
      if (ev.allDay) continue;
      const eStart = toMs(ev.startTime);
      const eEnd = toMs(ev.endTime);
      if (eEnd <= eStart) continue;
      const overlapStart = Math.max(aStart, eStart);
      const overlapEnd = Math.min(aEnd, eEnd);
      if (overlapEnd > overlapStart) {
        const overlapMinutes = Math.round((overlapEnd - overlapStart) / MS_PER_MINUTE);
        conflicts.push({
          id: `gcal-${a.id}-${ev.id}`,
          severity: 'calendar',
          bookingAId: a.id,
          bookingBId: null,
          externalEventId: ev.id,
          overlapStart: new Date(overlapStart).toISOString(),
          overlapEnd: new Date(overlapEnd).toISOString(),
          overlapMinutes,
          title: 'Google Calendar Clash',
          message: `${a.title} overlaps "${ev.summary}" by ${formatDurationMinutes(overlapMinutes)}.`,
          canSplit: a.type === 'hotel' && aEnd - aStart > (overlapEnd - overlapStart) + 60 * MS_PER_MINUTE,
        });
      }
    }
  }

  return conflicts.sort((x, y) => toMs(x.overlapStart) - toMs(y.overlapStart));
}

/**
 * Computes a clean shifted time range for `targetBooking` to clear the given conflict
 * plus a comfortable transfer buffer, keeping exact booking duration intact.
 */
export function computeShiftBooking(
  targetBooking: Booking,
  blockerEndIso: string,
  bufferMinutes = 45
): { startTime: string; endTime: string } {
  const duration = Math.max(30 * MS_PER_MINUTE, toMs(targetBooking.endTime) - toMs(targetBooking.startTime));
  const rawStart = toMs(blockerEndIso) + bufferMinutes * MS_PER_MINUTE;
  // Snap forward to next 15-minute increment
  const snapMs = 15 * MS_PER_MINUTE;
  const snappedStart = Math.ceil(rawStart / snapMs) * snapMs;
  return {
    startTime: new Date(snappedStart).toISOString(),
    endTime: new Date(snappedStart + duration).toISOString(),
  };
}

/**
 * Computes a delta shift in milliseconds for moving an entire trip forward past a collision.
 */
export function computeTripShiftDeltaMs(
  conflictBookingStartIso: string,
  blockerEndIso: string,
  bufferMinutes = 45
): number {
  const snapMs = 15 * MS_PER_MINUTE;
  const targetStart =
    Math.ceil((toMs(blockerEndIso) + bufferMinutes * MS_PER_MINUTE) / snapMs) * snapMs;
  return Math.max(snapMs, targetStart - toMs(conflictBookingStartIso));
}

export interface SplitResult {
  updatedPrimary: { startTime: string; endTime: string };
  secondSegment: Omit<Booking, 'id'> | null;
}

/**
 * Splits or trims a spanning booking around an overlapping interval.
 * - If the overlap sits strictly inside the booking, carves it into two clean segments (Part 1 & Part 2).
 * - If the overlap clips the end (like a Sunday hotel checkout colliding with an early train),
 *   trims the end time cleanly to just before the overlap starts.
 * - If the overlap clips the start, trims the start time cleanly to right after the overlap ends.
 */
export function computeSplitBooking(
  spanningBooking: Booking,
  overlapStartIso: string,
  overlapEndIso: string,
  bufferMinutes = 15
): SplitResult {
  const start = toMs(spanningBooking.startTime);
  const end = toMs(spanningBooking.endTime);
  const ovStart = toMs(overlapStartIso);
  const ovEnd = toMs(overlapEndIso);
  const buf = bufferMinutes * MS_PER_MINUTE;
  const minPiece = 30 * MS_PER_MINUTE;

  const hasBefore = ovStart - buf - start >= minPiece;
  const hasAfter = end - (ovEnd + buf) >= minPiece;

  if (hasBefore && hasAfter) {
    return {
      updatedPrimary: {
        startTime: new Date(start).toISOString(),
        endTime: new Date(ovStart - buf).toISOString(),
      },
      secondSegment: {
        ...spanningBooking,
        title: `${spanningBooking.title} (Part 2)`,
        startTime: new Date(ovEnd + buf).toISOString(),
        endTime: new Date(end).toISOString(),
        googleEventId: '',
      },
    };
  }

  if (hasBefore) {
    return {
      updatedPrimary: {
        startTime: new Date(start).toISOString(),
        endTime: new Date(ovStart - buf).toISOString(),
      },
      secondSegment: null,
    };
  }

  if (hasAfter) {
    return {
      updatedPrimary: {
        startTime: new Date(ovEnd + buf).toISOString(),
        endTime: new Date(end).toISOString(),
      },
      secondSegment: null,
    };
  }

  // Fallback: shift right after overlap
  const shifted = computeShiftBooking(spanningBooking, overlapEndIso, bufferMinutes);
  return { updatedPrimary: shifted, secondSegment: null };
}
