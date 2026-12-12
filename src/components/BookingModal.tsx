import React, { useState } from 'react';
import { Building2, Car, Plane, TrainFront, Trash2, X } from 'lucide-react';
import { BOOKING_TYPE_LABEL, Booking, BookingType, Trip } from '../types/trip';
import { PlaceAutocompleteInput, SelectedPlaceValue } from './PlaceAutocompleteInput';

interface BookingModalProps {
  trips: Trip[];
  initialBooking: Booking | null;
  defaultTripId?: string;
  defaultStartIso?: string;
  /** Prefilled fields for a new booking (e.g. converted from a Google Calendar event). */
  prefill?: Omit<Booking, 'id' | 'ownerId'>;
  onSave: (data: Omit<Booking, 'id' | 'ownerId'>, existingId?: string) => Promise<void>;
  onDelete?: (bookingId: string) => Promise<void>;
  onCreateNewTripQuick: () => void;
  onClose: () => void;
}

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const BookingModal: React.FC<BookingModalProps> = ({
  trips,
  initialBooking,
  defaultTripId,
  defaultStartIso,
  prefill,
  onSave,
  onDelete,
  onCreateNewTripQuick,
  onClose,
}) => {
  // A new booking can start from prefilled values; saving still creates a new one.
  const seed: Partial<Booking> | null = initialBooking ?? prefill ?? null;
  const fallbackStart = defaultStartIso
    ? new Date(defaultStartIso)
    : new Date(Date.now() + 3_600_000);
  const fallbackEnd = new Date(fallbackStart.getTime() + 2 * 3_600_000);

  const [tripId, setTripId] = useState(
    seed?.tripId || defaultTripId || trips[0]?.id || ''
  );
  const [type, setType] = useState<BookingType>(seed?.type || 'train');
  const [title, setTitle] = useState(seed?.title || '');
  const [startLocal, setStartLocal] = useState(
    toLocalInputValue(seed?.startTime || fallbackStart.toISOString())
  );
  const [endLocal, setEndLocal] = useState(
    toLocalInputValue(seed?.endTime || fallbackEnd.toISOString())
  );
  const [origin, setOrigin] = useState<SelectedPlaceValue>({
    name: seed?.originName || '',
    address: seed?.originAddress || '',
    placeId: seed?.originPlaceId || '',
    lat: seed?.originLat ?? null,
    lng: seed?.originLng ?? null,
  });
  const [destination, setDestination] = useState<SelectedPlaceValue>({
    name: seed?.destinationName || '',
    address: seed?.destinationAddress || '',
    placeId: seed?.destinationPlaceId || '',
    lat: seed?.destinationLat ?? null,
    lng: seed?.destinationLng ?? null,
  });
  const [provider, setProvider] = useState(seed?.provider || '');
  const [confirmationCode, setConfirmationCode] = useState(
    seed?.confirmationCode || ''
  );
  const [notes, setNotes] = useState(seed?.notes || '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isHotel = type === 'hotel';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!tripId) {
      setError('Select or create a trip track first.');
      return;
    }
    if (!title.trim()) {
      setError('Enter a booking title.');
      return;
    }
    const startMs = Date.parse(startLocal);
    const endMs = Date.parse(endLocal);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      setError('End time must be after start time.');
      return;
    }

    setSaving(true);
    try {
      const effectiveOrigin = isHotel ? destination : origin;
      await onSave(
        {
          tripId,
          type,
          title: title.trim(),
          startTime: new Date(startMs).toISOString(),
          endTime: new Date(endMs).toISOString(),
          originName: effectiveOrigin.name,
          originAddress: effectiveOrigin.address,
          originPlaceId: effectiveOrigin.placeId,
          originLat: effectiveOrigin.lat,
          originLng: effectiveOrigin.lng,
          destinationName: destination.name,
          destinationAddress: destination.address,
          destinationPlaceId: destination.placeId,
          destinationLat: destination.lat,
          destinationLng: destination.lng,
          provider: provider.trim(),
          confirmationCode: confirmationCode.trim(),
          notes: notes.trim(),
          googleEventId: initialBooking?.googleEventId || prefill?.googleEventId || '',
        },
        initialBooking?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save booking.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialBooking || !onDelete) return;
    setSaving(true);
    try {
      await onDelete(initialBooking.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete booking.');
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {initialBooking ? 'Edit booking' : prefill ? 'Add calendar event to a trip' : 'New booking'}
            </h2>
            {!initialBooking && prefill && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Filled in from your Google Calendar event. Check the type, places and trip, then save.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Booking Type Selector */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Booking type
            </label>
            <div className="grid grid-cols-4 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              {(['flight', 'train', 'car', 'hotel'] as BookingType[]).map((bt) => {
                const Icon =
                  bt === 'flight'
                    ? Plane
                    : bt === 'train'
                      ? TrainFront
                      : bt === 'car'
                        ? Car
                        : Building2;
                const active = type === bt;
                return (
                  <button
                    key={bt}
                    type="button"
                    onClick={() => setType(bt)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {BOOKING_TYPE_LABEL[bt]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Trip Track */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Trip track
              </label>
              <button
                type="button"
                onClick={onCreateNewTripQuick}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                + New trip
              </button>
            </div>
            <select
              value={tripId}
              onChange={(e) => setTripId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          {/* Title */}
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Title
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                isHotel
                  ? 'e.g. Boutique Hotel Zurich'
                  : type === 'flight'
                    ? 'e.g. LH 1190 Munich to Zurich'
                    : type === 'train'
                      ? 'e.g. ICE 517 Express'
                      : 'e.g. Sixt Rental Drive'
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          {/* Start & End */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                {isHotel ? 'Check-in' : 'Departure'}
              </label>
              <input
                type="datetime-local"
                required
                value={startLocal}
                onChange={(e) => setStartLocal(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                {isHotel ? 'Check-out' : 'Arrival'}
              </label>
              <input
                type="datetime-local"
                required
                value={endLocal}
                onChange={(e) => setEndLocal(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          </div>

          {/* Locations (OpenStreetMap search via Photon) */}
          {!isHotel && (
            <PlaceAutocompleteInput
              label="Origin"
              placeholder="Search departure station, airport, or city"
              value={origin}
              onChange={setOrigin}
            />
          )}
          <PlaceAutocompleteInput
            label={isHotel ? 'Hotel / stay address' : 'Destination'}
            placeholder={
              isHotel
                ? 'Search hotel or accommodation address'
                : 'Search arrival station, airport, or city'
            }
            value={destination}
            onChange={setDestination}
          />

          {/* Provider & Confirmation */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Provider
              </label>
              <input
                type="text"
                maxLength={100}
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="Airline / Rail / Hotel"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Confirmation ref
              </label>
              <input
                type="text"
                maxLength={60}
                value={confirmationCode}
                onChange={(e) => setConfirmationCode(e.target.value)}
                placeholder="PNR / Booking #"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Notes
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Seat number, gate, check-in code, or transfer notes"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            {initialBooking && onDelete ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 disabled:opacity-50 transition-colors"
              >
                {saving ? 'Saving...' : initialBooking ? 'Save changes' : 'Add booking'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
