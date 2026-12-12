import { BOOKING_TYPE_LABEL, Booking, ExternalCalendarEvent } from '../types/trip';

export type CalendarErrorCode = 'AUTH_EXPIRED' | 'SCOPE_MISSING' | 'API_DISABLED' | 'OTHER';

/**
 * A failed Calendar API call. AUTH_EXPIRED keeps `message === 'AUTH_EXPIRED'` for older
 * callers; the other codes carry a message that can be shown to the user as is.
 */
export class CalendarApiError extends Error {
  constructor(
    public code: CalendarErrorCode,
    message: string,
    public status: number
  ) {
    super(message);
    this.name = 'CalendarApiError';
  }
}

/** True when the stored token is useless and the user must go through Google sign-in again. */
export function needsReconnect(err: unknown): boolean {
  return err instanceof CalendarApiError && (err.code === 'AUTH_EXPIRED' || err.code === 'SCOPE_MISSING');
}

async function toCalendarError(res: Response, action: string): Promise<CalendarApiError> {
  const text = await res.text().catch(() => '');
  let reason = '';
  let apiMessage = '';
  let activationUrl = '';
  try {
    const body = JSON.parse(text) as {
      error?: {
        message?: string;
        errors?: { reason?: string }[];
        details?: { reason?: string; metadata?: { activationUrl?: string } }[];
      };
    };
    apiMessage = body.error?.message ?? '';
    reason =
      body.error?.details?.find((d) => d.reason)?.reason ??
      body.error?.errors?.find((e) => e.reason)?.reason ??
      '';
    activationUrl = body.error?.details?.find((d) => d.metadata?.activationUrl)?.metadata?.activationUrl ?? '';
  } catch {
    /* not JSON */
  }
  console.error(`Google Calendar ${action} failed`, res.status, text);

  if (res.status === 401) {
    return new CalendarApiError('AUTH_EXPIRED', 'AUTH_EXPIRED', res.status);
  }
  if (res.status === 403) {
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason) || /has not been used|is disabled/i.test(apiMessage)) {
      return new CalendarApiError(
        'API_DISABLED',
        `The Google Calendar API is turned off for this app's Google Cloud project. Enable it in ${
          activationUrl || 'Google Cloud Console'
        }, wait a minute, then reload.`,
        res.status
      );
    }
    if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(reason) || /insufficient/i.test(apiMessage)) {
      return new CalendarApiError(
        'SCOPE_MISSING',
        'Google didn\'t grant calendar access. Connect again and tick the Google Calendar box on the consent screen.',
        res.status
      );
    }
    return new CalendarApiError(
      'OTHER',
      `Google Calendar refused the request (403${reason ? `, ${reason}` : ''}): ${apiMessage || 'no details'}`,
      res.status
    );
  }
  return new CalendarApiError(
    'OTHER',
    `Calendar ${action} failed (${res.status}): ${apiMessage || text.slice(0, 200)}`,
    res.status
  );
}

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

interface GCalApiEvent {
  id?: string;
  summary?: string;
  location?: string;
  description?: string;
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
      throw await toCalendarError(res, 'fetch');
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
        // Descriptions can be long HTML from confirmation emails; keep plain text, capped.
        description: (ev.description || '')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .slice(0, 2000),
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
    throw await toCalendarError(res, 'publish');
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
    throw await toCalendarError(res, 'delete');
  }
}
