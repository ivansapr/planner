import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Download,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteGoogleCalendarEvent,
  fetchGoogleCalendarEvents,
  needsReconnect,
  publishBookingToGoogleCalendar,
} from '../lib/googleCalendar';
import { clearCalendarAccessToken, getCalendarAccessToken } from '../lib/firebase';
import { Booking, ExternalCalendarEvent, Trip } from '../types/trip';
import { GoogleSignInButton } from './GoogleSignInButton';

interface CalendarSyncModalProps {
  isSignedIn: boolean;
  hasCalendarToken: boolean;
  trips: Trip[];
  bookings: Booking[];
  externalEvents: ExternalCalendarEvent[];
  onSignIn: () => Promise<void>;
  onExternalEventsLoaded: (events: ExternalCalendarEvent[]) => void;
  onBookingLinkedEvent: (bookingId: string, googleEventId: string) => Promise<void>;
  onClose: () => void;
}

type PendingMutation =
  | { kind: 'publish'; items: Booking[] }
  | { kind: 'unlink-delete'; booking: Booking };

export const CalendarSyncModal: React.FC<CalendarSyncModalProps> = ({
  isSignedIn,
  hasCalendarToken,
  trips,
  bookings,
  externalEvents,
  onSignIn,
  onExternalEventsLoaded,
  onBookingLinkedEvent,
  onClose,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    bookings.map((b) => b.id)
  );
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingMutation, setPendingMutation] = useState<PendingMutation | null>(null);

  const tripLookup = useMemo(() => {
    const map: Record<string, Trip> = {};
    trips.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [trips]);

  const tokenReady = isSignedIn && hasCalendarToken && Boolean(getCalendarAccessToken());

  const handleImportEvents = async () => {
    const token = getCalendarAccessToken();
    if (!token) {
      setErrorMsg('Please sign in with Google to grant Calendar access for this session.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const now = new Date();
      const timeMin = new Date(now.getTime() - 7 * 86_400_000).toISOString();
      const timeMax = new Date(now.getTime() + 60 * 86_400_000).toISOString();
      const events = await fetchGoogleCalendarEvents(token, timeMin, timeMax);
      onExternalEventsLoaded(events);
      setStatusMsg(
        `Imported ${events.length} upcoming Google Calendar event${events.length === 1 ? '' : 's'} onto your conflict overlay track.`
      );
    } catch (err) {
      if (needsReconnect(err)) {
        clearCalendarAccessToken();
        setErrorMsg(
          err instanceof Error && err.message !== 'AUTH_EXPIRED'
            ? err.message
            : 'Your Google Calendar session expired. Please reconnect with Google below.'
        );
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch Google Calendar events.');
      }
    } finally {
      setBusy(false);
    }
  };

  const requestPublishConfirmation = () => {
    const chosen = bookings.filter((b) => selectedIds.includes(b.id));
    if (chosen.length === 0) {
      setErrorMsg('Select at least one booking to publish.');
      return;
    }
    setErrorMsg(null);
    setPendingMutation({ kind: 'publish', items: chosen });
  };

  const executeConfirmedMutation = async () => {
    if (!pendingMutation) return;
    const token = getCalendarAccessToken();
    if (!token) {
      setPendingMutation(null);
      setErrorMsg('Please reconnect Google Calendar before syncing changes.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      if (pendingMutation.kind === 'publish') {
        let createdCount = 0;
        let updatedCount = 0;
        for (const booking of pendingMutation.items) {
          const wasLinked = Boolean(booking.googleEventId);
          const tripTitle = tripLookup[booking.tripId]?.title || 'Trip';
          const eventId = await publishBookingToGoogleCalendar(token, booking, tripTitle);
          await onBookingLinkedEvent(booking.id, eventId);
          if (wasLinked) updatedCount += 1;
          else createdCount += 1;
        }
        setStatusMsg(
          `Synced to Google Calendar: ${createdCount} created, ${updatedCount} updated.`
        );
      } else if (pendingMutation.kind === 'unlink-delete') {
        const b = pendingMutation.booking;
        if (b.googleEventId) {
          await deleteGoogleCalendarEvent(token, b.googleEventId);
          await onBookingLinkedEvent(b.id, '');
          setStatusMsg(`Removed "${b.title}" from Google Calendar.`);
        }
      }
      setPendingMutation(null);
    } catch (err) {
      setPendingMutation(null);
      if (needsReconnect(err)) {
        clearCalendarAccessToken();
        setErrorMsg(
          err instanceof Error && err.message !== 'AUTH_EXPIRED'
            ? err.message
            : 'Google Calendar session expired. Please reconnect with Google.'
        );
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Calendar update failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Google Calendar Sync
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {!tokenReady ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-4 space-y-3">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Connect your Google Calendar
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Sign in with Google to import upcoming events for conflict detection and publish your planned trips directly to your primary calendar. Access tokens stay in memory only for your active session.
              </p>
              <GoogleSignInButton
                label={isSignedIn ? 'Reconnect Google Calendar' : 'Sign in with Google'}
                onClick={() => void onSignIn()}
              />
            </div>
          ) : (
            <>
              {/* Import section */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17] p-4 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Import events for conflict checks
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {externalEvents.length > 0
                      ? `${externalEvents.length} calendar events currently overlaid on your Timeline and Calendar.`
                      : 'Pull events from the next 60 days onto a dedicated overlay track.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleImportEvents()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Pull events
                </button>
              </div>

              {/* Publish section */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Publish bookings to Google Calendar
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {selectedIds.length} / {bookings.length} selected
                  </span>
                </div>

                {bookings.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Add bookings to your workspace before publishing to Google Calendar.
                  </p>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                    {bookings.map((b) => {
                      const checked = selectedIds.includes(b.id);
                      const linked = Boolean(b.googleEventId);
                      return (
                        <div
                          key={b.id}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelection(b.id)}
                              className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {b.title}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {tripLookup[b.tripId]?.title} ·{' '}
                                {linked ? 'Linked (will update)' : 'Not yet in Google Calendar'}
                              </div>
                            </div>
                          </label>
                          {linked && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setPendingMutation({ kind: 'unlink-delete', booking: b })
                              }
                              title="Remove from Google Calendar"
                              className="p-1.5 rounded text-slate-400 hover:text-red-500 transition-colors shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={busy || selectedIds.length === 0}
                    onClick={requestPublishConfirmation}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 disabled:opacity-50 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Publish selected ({selectedIds.length})
                  </button>
                </div>
              </div>
            </>
          )}

          {statusMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Mandatory Explicit Confirmation Dialog Before Any Calendar Mutation */}
          {pendingMutation && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    {pendingMutation.kind === 'publish'
                      ? `Confirm publishing ${pendingMutation.items.length} event${pendingMutation.items.length === 1 ? '' : 's'} to Google Calendar?`
                      : `Confirm deleting "${pendingMutation.booking.title}" from Google Calendar?`}
                  </p>
                  {pendingMutation.kind === 'publish' ? (
                    <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-300 max-h-28 overflow-y-auto">
                      {pendingMutation.items.map((item) => (
                        <li key={item.id}>
                          {item.googleEventId ? 'Update' : 'Create'}: {item.title}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-amber-800 dark:text-amber-300">
                      This permanently removes the linked event from your Google Calendar while keeping the booking inside Trip Planner.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingMutation(null)}
                  className="px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void executeConfirmedMutation()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-500 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
