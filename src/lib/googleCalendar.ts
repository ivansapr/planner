import { BOOKING_TYPE_LABEL, Booking, ExternalCalendarEvent } from '../types/trip';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

interface GCalApiEvent {
  id?: string;
  summary?: string;
  location?: string;
  htmlLink?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  timeMinIso: string,
  timeMaxIso: string
): Promise<ExternalCalendarEvent[]> {
  const items: GCalApiEvent[] = [];
  let pageToken: string | undefined;
  // Follow pagination so a busy month isn't cut off (capped to keep a runaway loop bounded).
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`${CALENDAR_API_BASE}?${params.toString()}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error('AUTH_EXPIRED');
      }
      const errText = await res.text();
      throw new Error(`Calendar fetch failed (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { items?: GCalApiEvent[]; nextPageToken?: string };
    items.push(...(data.items ?? []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return items
    .filter((ev) => ev.id && ev.status !== 'cancelled' && (ev.start?.dateTime || ev.start?.date))
    .map((ev) => {
      // All-day events use dates; Google's end date is exclusive, so local midnight of
      // end.date is exactly where the event stops.
      const startIso = ev.start?.dateTime
        ? new Date(ev.start.dateTime).toISOString()
        : new Date(`${ev.start?.date}T00:00:00`).toISOString();
      const endIso = ev.end?.dateTime
        ? new Date(ev.end.dateTime).toISOString()
        : ev.end?.date
          ? new Date(`${ev.end.date}T00:00:00`).toISOString()
          : new Date(Date.parse(startIso) + 86_400_000).toISOString();
      return {
        id: ev.id!,
        summary: ev.summary || '(Untitled Calendar Event)',
        startTime: startIso,
        endTime: endIso,
        location: ev.location || '',
        htmlLink: ev.htmlLink,
        allDay: !ev.start?.dateTime,
      };
    });
}

export async function publishBookingToGoogleCalendar(
  accessToken: string,
  booking: Booking,
  tripTitle: string
): Promise<string> {
  const location =
    booking.type === 'hotel'
      ? booking.destinationAddress || booking.destinationName || booking.originName
      : [booking.originName, booking.destinationName].filter(Boolean).join(' -> ');

  const descriptionLines = [
    `Trip: ${tripTitle}`,
    `Type: ${BOOKING_TYPE_LABEL[booking.type]}`,
    booking.provider ? `Provider: ${booking.provider}` : '',
    booking.confirmationCode ? `Confirmation: ${booking.confirmationCode}` : '',
    booking.notes ? `Notes: ${booking.notes}` : '',
    'Synced from Trip Planner',
  ].filter(Boolean);

  const body = {
    summary: `[${BOOKING_TYPE_LABEL[booking.type]}] ${booking.title}`,
    location,
    description: descriptionLines.join('\n'),
    start: { dateTime: booking.startTime },
    end: { dateTime: booking.endTime },
  };

  const isUpdate = Boolean(booking.googleEventId);
  const url = isUpdate
    ? `${CALENDAR_API_BASE}/${encodeURIComponent(booking.googleEventId)}`
    : CALENDAR_API_BASE;

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('AUTH_EXPIRED');
    }
    const errText = await res.text();
    throw new Error(`Calendar publish failed (${res.status}): ${errText}`);
  }

  const created = (await res.json()) as { id: string };
  return created.id;
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  googleEventId: string
): Promise<void> {
  const res = await fetch(`${CALENDAR_API_BASE}/${encodeURIComponent(googleEventId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok && res.status !== 404 && res.status !== 410) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('AUTH_EXPIRED');
    }
    const errText = await res.text();
    throw new Error(`Calendar delete failed (${res.status}): ${errText}`);
  }
}
