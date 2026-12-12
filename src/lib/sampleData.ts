import { Booking, Trip } from '../types/trip';

/**
 * Generates a realistic overlapping weekend scenario anchored to the upcoming Friday
 * so the user can immediately explore stacked visual tracks, smart conflict alerts,
 * and one-click Shift / Split actions.
 *
 * Location coordinates intentionally start as null and are resolved live via the
 * Google Maps Platform Places API (New) when the map initializes.
 */
export function createSampleWorkspace(ownerId = 'local-preview'): {
  trips: Trip[];
  bookings: Booking[];
  anchorDate: Date;
} {
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  // Find upcoming Friday (or today if Friday/Saturday)
  const day = base.getDay();
  const daysToFriday = day <= 5 ? 5 - day : 6;
  const friday = new Date(base);
  friday.setDate(base.getDate() + daysToFriday);

  const isoAt = (dayOffset: number, hour: number, minute = 0) => {
    const d = new Date(friday);
    d.setDate(friday.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  const tripFriendsId = 'trip-friends-weekend';
  const tripAlpineId = 'trip-alpine-getaway';

  const trips: Trip[] = [
    {
      id: tripFriendsId,
      ownerId,
      title: 'Weekend with Friends — Munich',
      color: 'cobalt',
      notes: 'Friday dinner in Glockenbach and Saturday lake drive with Alex & Maya.',
      visible: true,
    },
    {
      id: tripAlpineId,
      ownerId,
      title: 'Alpine Rail Getaway — Zurich',
      color: 'emerald',
      notes: 'Extended mountain rail trip overlapping Sunday morning — test Shift or Split.',
      visible: true,
    },
  ];

  const bookings: Booking[] = [
    {
      id: 'bk-munich-train',
      ownerId,
      tripId: tripFriendsId,
      type: 'train',
      title: 'ICE 517 to Munich Hbf',
      startTime: isoAt(0, 15, 30),
      endTime: isoAt(0, 18, 45),
      originName: 'Frankfurt Hauptbahnhof',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'München Hauptbahnhof',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'Deutsche Bahn',
      confirmationCode: 'DB-84K2Q',
      notes: 'Coach 7, Window Seat 42 (Quiet Zone)',
      googleEventId: '',
    },
    {
      id: 'bk-munich-hotel',
      ownerId,
      tripId: tripFriendsId,
      type: 'hotel',
      title: 'The Flushing Meadows Hotel',
      startTime: isoAt(0, 19, 15),
      endTime: isoAt(2, 12, 0),
      originName: 'The Flushing Meadows Hotel, Munich',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'The Flushing Meadows Hotel, Munich',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'Direct Booking',
      confirmationCode: 'FM-9031',
      notes: 'Late checkout requested for Sunday noon.',
      googleEventId: '',
    },
    {
      id: 'bk-lake-drive',
      ownerId,
      tripId: tripFriendsId,
      type: 'car',
      title: 'Rental Drive to Lake Tegernsee',
      startTime: isoAt(1, 10, 0),
      endTime: isoAt(1, 17, 30),
      originName: 'München Hauptbahnhof',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'Tegernsee, Germany',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'Sixt',
      confirmationCode: 'SX-44120',
      notes: 'Pickup at Starnberger Flügelbahnhof garage.',
      googleEventId: '',
    },
    {
      id: 'bk-zurich-rail',
      ownerId,
      tripId: tripAlpineId,
      type: 'train',
      title: 'EC 196 Express to Zurich HB',
      startTime: isoAt(2, 9, 30),
      endTime: isoAt(2, 13, 0),
      originName: 'München Hauptbahnhof',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'Zürich HB',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'SBB / DB',
      confirmationCode: 'SBB-771P',
      notes: 'Overlaps Sunday hotel checkout & brunch in Munich.',
      googleEventId: '',
    },
    {
      id: 'bk-zurich-hotel',
      ownerId,
      tripId: tripAlpineId,
      type: 'hotel',
      title: 'B2 Boutique Hotel Zurich',
      startTime: isoAt(2, 14, 0),
      endTime: isoAt(4, 11, 0),
      originName: 'B2 Boutique Hotel, Zurich',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'B2 Boutique Hotel, Zurich',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'B2 Hotels',
      confirmationCode: 'B2-5582',
      notes: 'Includes thermal bath access.',
      googleEventId: '',
    },
    {
      id: 'bk-return-flight',
      ownerId,
      tripId: tripAlpineId,
      type: 'flight',
      title: 'LX 1072 Zurich to Frankfurt',
      startTime: isoAt(4, 14, 15),
      endTime: isoAt(4, 15, 25),
      originName: 'Zurich Airport',
      originAddress: '',
      originPlaceId: '',
      originLat: null,
      originLng: null,
      destinationName: 'Frankfurt Airport',
      destinationAddress: '',
      destinationPlaceId: '',
      destinationLat: null,
      destinationLng: null,
      provider: 'SWISS',
      confirmationCode: 'LX-9B42W',
      notes: 'Carry-on only, Terminal 1.',
      googleEventId: '',
    },
  ];

  return { trips, bookings, anchorDate: friday };
}
