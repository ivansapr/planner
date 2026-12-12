import { Booking, BookingType, ExternalCalendarEvent, Trip } from '../types/trip';

/**
 * Best-effort conversion of a Google Calendar event (often auto-added from a flight or
 * train confirmation email) into booking fields. Everything here is a suggestion that
 * the user reviews in the booking form before saving.
 */

export type BookingPrefill = Omit<Booking, 'id' | 'ownerId'>;

const AIRLINES: Record<string, string> = {
  AA: 'American Airlines',
  AF: 'Air France',
  AY: 'Finnair',
  AZ: 'ITA Airways',
  BA: 'British Airways',
  DL: 'Delta',
  DY: 'Norwegian',
  EI: 'Aer Lingus',
  EK: 'Emirates',
  EW: 'Eurowings',
  FR: 'Ryanair',
  IB: 'Iberia',
  KL: 'KLM',
  LH: 'Lufthansa',
  LO: 'LOT',
  LX: 'Swiss',
  OS: 'Austrian',
  QR: 'Qatar Airways',
  SK: 'SAS',
  SN: 'Brussels Airlines',
  TK: 'Turkish Airlines',
  TP: 'TAP Air Portugal',
  U2: 'easyJet',
  UA: 'United',
  UX: 'Air Europa',
  V7: 'Volotea',
  VY: 'Vueling',
  W6: 'Wizz Air',
};

const TRAIN_OPERATORS: [RegExp, string][] = [
  [/\brenfe\b|\bave\b|\balvia\b|\bavlo\b/i, 'Renfe'],
  [/\biryo\b/i, 'Iryo'],
  [/\bouigo\b/i, 'Ouigo'],
  [/\bsncf\b|\btgv\b|\binoui\b/i, 'SNCF'],
  [/\beurostar\b/i, 'Eurostar'],
  [/\bdeutsche bahn\b|\bdb\b|\bice\s?\d/i, 'Deutsche Bahn'],
  [/\btrenitalia\b|\bfrecciarossa\b/i, 'Trenitalia'],
  [/\bitalo\b/i, 'Italo'],
  [/\b(ö|o)bb\b|\bnightjet\b|\brailjet\b/i, 'ÖBB'],
  [/\bsbb\b/i, 'SBB'],
  [/\bns international\b|\bns\b/i, 'NS'],
  [/\bamtrak\b/i, 'Amtrak'],
];

const CAR_WORDS = /\b(rental car|car rental|car hire|hertz|sixt|europcar|avis|enterprise rent|budget car|goldcar)\b/i;
const HOTEL_WORDS = /\b(hotel|hostel|airbnb|apartment|check[- ]?in|stay at|accommodation|booking\.com|guesthouse|resort|b&b)\b/i;
const TRAIN_WORDS = /\b(train|rail|railway|bahn|renfe|ave|alvia|avlo|iryo|ouigo|tgv|inoui|ice|eurostar|trenitalia|frecciarossa|italo|nightjet|railjet|sbb|(ö|o)bb|amtrak|station|hbf)\b|🚆|🚄|🚅/i;
const FLIGHT_WORDS = /\b(flight|fly|airport|terminal|boarding|gate)\b|✈/i;

/** IATA-style flight number such as "VY 1234", "U2 8123" or "FR123". */
const FLIGHT_NUMBER = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/;

function clean(s: string | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, '').trim();
}

/** "MAD" alone geocodes badly; "MAD airport" finds the airport. */
function placeName(raw: string, type: BookingType): string {
  const name = clean(raw.replace(/\([^)]*\)/g, ''));
  if (type === 'flight') {
    if (/^[A-Z]{3}$/.test(name)) return `${name} airport`;
    // "Madrid MAD" (Google's flight cards) -> "Madrid airport"
    const m = name.match(/^(.+?)\s+([A-Z]{3})$/);
    if (m && !/airport/i.test(m[1])) return `${m[1]} airport`;
  }
  return name;
}

export function detectBookingType(text: string): BookingType {
  if (CAR_WORDS.test(text)) return 'car';
  if (FLIGHT_WORDS.test(text)) return 'flight';
  if (TRAIN_WORDS.test(text)) return 'train';
  if (HOTEL_WORDS.test(text)) return 'hotel';
  if (FLIGHT_NUMBER.test(text)) return 'flight';
  return 'train';
}

/** Pulls "from A to B", "A to B", "A → B", "MAD-BCN" or "to B" out of an event title. */
export function parseRoute(summary: string): { origin: string; destination: string } {
  // Drop a leading "Flight"/"Train"/emoji and trailing "(VY 1234)"-style groups.
  const s = summary
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^(flight|train|trip|journey|bus|ferry)\b[:\s]*/i, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .trim();

  let m = s.match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i);
  if (m) return { origin: clean(m[1]), destination: clean(m[2]) };

  m = s.match(/^([A-Z]{3})\s*[-–—→>/]+\s*([A-Z]{3})\b/);
  if (m) return { origin: m[1], destination: m[2] };

  m = s.match(/^(.+?)\s*(?:→|->|⇒|–|—)\s*(.+)$/);
  if (m) return { origin: clean(m[1]), destination: clean(m[2]) };

  m = s.match(/^to\s+(.+)$/i);
  if (m) return { origin: '', destination: clean(m[1]) };

  m = s.match(/^(.+?)\s+to\s+(.+)$/i);
  if (m) return { origin: clean(m[1]), destination: clean(m[2]) };

  return { origin: '', destination: '' };
}

export function parseConfirmationCode(text: string): string {
  const m = text.match(
    /\b(?:confirmation|booking|reservation|record locator|pnr|localizador|buchungscode|ref(?:erence)?)\s*(?:code|number|no\.?|nr\.?|#)?\s*[:#]?\s*([A-Z0-9]{5,10})\b/i
  );
  return m ? m[1].toUpperCase() : '';
}

/** Trip whose dates contain or sit closest to the event, so the right track is preselected. */
export function suggestTripId(event: ExternalCalendarEvent, trips: Trip[], bookings: Booking[]): string {
  const evStart = Date.parse(event.startTime);
  const evEnd = Date.parse(event.endTime);
  let best = '';
  let bestGap = Infinity;
  for (const trip of trips) {
    const own = bookings.filter((b) => b.tripId === trip.id);
    if (own.length === 0) continue;
    const start = Math.min(...own.map((b) => Date.parse(b.startTime)));
    const end = Math.max(...own.map((b) => Date.parse(b.endTime)));
    const gap = evEnd < start ? start - evEnd : evStart > end ? evStart - end : 0;
    if (gap < bestGap) {
      bestGap = gap;
      best = trip.id;
    }
  }
  // Only suggest a trip within three days of the event; otherwise let the user choose.
  return bestGap <= 3 * 86_400_000 ? best : trips[0]?.id ?? '';
}

export function eventToBookingPrefill(
  event: ExternalCalendarEvent,
  tripId: string
): BookingPrefill {
  const summary = event.summary || '';
  const description = event.description || '';
  const location = event.location || '';
  const haystack = `${summary}\n${location}\n${description}`;

  const type = detectBookingType(haystack);
  let { origin, destination } = type === 'hotel' || type === 'car' ? { origin: '', destination: '' } : parseRoute(summary);

  if (type === 'hotel' || type === 'car') {
    destination = location || clean(summary.replace(HOTEL_WORDS, ''));
  } else if (!origin && location) {
    // Google's auto-added flights put the departure airport in the location field.
    origin = location;
  } else if (!destination && location) {
    destination = location;
  }

  let provider = '';
  const flightNo = summary.match(FLIGHT_NUMBER) || description.match(FLIGHT_NUMBER);
  if (type === 'flight' && flightNo) provider = AIRLINES[flightNo[1]] ?? '';
  if (type === 'train') provider = TRAIN_OPERATORS.find(([re]) => re.test(haystack))?.[1] ?? '';

  const notes = [description.trim(), event.htmlLink ? `Google Calendar: ${event.htmlLink}` : '']
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 1000);

  return {
    tripId,
    type,
    title: summary.slice(0, 140) || 'Imported event',
    startTime: event.startTime,
    endTime: event.endTime,
    originName: type === 'hotel' ? '' : placeName(origin, type),
    originAddress: '',
    originPlaceId: '',
    originLat: null,
    originLng: null,
    destinationName: placeName(destination, type),
    destinationAddress: type === 'hotel' ? location : '',
    destinationPlaceId: '',
    destinationLat: null,
    destinationLng: null,
    provider,
    confirmationCode: parseConfirmationCode(haystack),
    notes,
    // Linking the booking to its source event hides the duplicate from the calendar
    // overlay (and keeps it out of conflict checks against itself).
    googleEventId: event.id,
  };
}
