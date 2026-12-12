import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  AlertTriangle,
  Building2,
  Car,
  Loader2,
  Maximize2,
  Plane,
  TrainFront,
  WifiOff,
} from 'lucide-react';
import {
  BOOKING_TYPE_LABEL,
  Booking,
  BookingType,
  Conflict,
  TRIP_COLOR_META,
  Trip,
} from '../types/trip';
import { OSM_ATTRIBUTION, OSM_TILE_URL, PlaceResult, fetchDrivingRoute, fetchRailRoute, flightArcPath, searchPlaces } from '../lib/osm';

interface MapPanelProps {
  trips: Trip[];
  bookings: Booking[];
  conflicts: Conflict[];
  theme: 'dark' | 'light';
  isOnline: boolean;
  selectedBookingId: string | null;
  hoveredBookingId: string | null;
  onSelectBooking: (id: string | null) => void;
  onHoverBooking: (id: string | null) => void;
  onEditBooking: (booking: Booking) => void;
  onHydrateBookingPlaces: (
    bookingId: string,
    patch: Partial<Booking>
  ) => void;
  /** Extra control rendered at the right end of the panel header (e.g. collapse button). */
  headerAction?: React.ReactNode;
}

function BookingGlyph({ type }: { type: BookingType }) {
  switch (type) {
    case 'flight':
      return <Plane className="w-3.5 h-3.5 text-white" />;
    case 'train':
      return <TrainFront className="w-3.5 h-3.5 text-white" />;
    case 'car':
      return <Car className="w-3.5 h-3.5 text-white" />;
    case 'hotel':
      return <Building2 className="w-3.5 h-3.5 text-white" />;
  }
}

const TRAVEL_GLYPH_CACHE: Partial<Record<BookingType, string>> = {};
function glyphSvg(type: BookingType): string {
  if (!TRAVEL_GLYPH_CACHE[type]) {
    TRAVEL_GLYPH_CACHE[type] = renderToStaticMarkup(<BookingGlyph type={type} />);
  }
  return TRAVEL_GLYPH_CACHE[type]!;
}

function markerIcon(
  type: BookingType,
  colorHex: string,
  isConflict: boolean,
  isActive: boolean,
  title: string
): L.DivIcon {
  const size = isActive ? 34 : 28;
  const border = isConflict
    ? 'border-color:#ef4444;box-shadow:0 0 0 3px rgba(239,68,68,0.4),0 2px 6px rgba(0,0,0,0.35);'
    : 'border-color:#ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);';
  const safeTitle = title.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return L.divIcon({
    className: 'trip-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    html: `<div title="${safeTitle}" style="width:${size}px;height:${size}px;background:${colorHex};border-width:2px;border-style:solid;${border}" class="rounded-full flex items-center justify-center transition-transform">${glyphSvg(type)}</div>`,
  });
}

type LatLngPoint = { lat: number; lng: number };

/**
 * Draws car legs along OSRM driving routes, train legs along OSM rail tracks
 * (BRouter `rail` profile) and flights as dashed curved arcs. Each route is fetched
 * once per origin/destination pair, one request at a time, and never auto-retried;
 * if routing fails the leg falls back to a straight line.
 */
const TripRoutesLayer: React.FC<{
  legs: Array<{
    booking: Booking;
    colorHex: string;
    isEmphasized: boolean;
  }>;
}> = ({ legs }) => {
  const [roadPaths, setRoadPaths] = useState<Record<string, LatLngPoint[] | null>>({});
  const inFlightRef = useRef<Record<string, boolean>>({});

  const routeSig = (b: Booking) =>
    `${b.originLat},${b.originLng}->${b.destinationLat},${b.destinationLng}`;

  const groundKey = legs
    .filter((l) => l.booking.type === 'car' || l.booking.type === 'train')
    .map((l) => `${l.booking.type}:${routeSig(l.booking)}`)
    .join('|');

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      for (const { booking } of legs) {
        if (cancelled) return;
        if (booking.type !== 'car' && booking.type !== 'train') continue;
        const sig = `${booking.type}:${routeSig(booking)}`;
        if (sig in roadPaths || inFlightRef.current[sig]) continue;
        inFlightRef.current[sig] = true;
        let path: LatLngPoint[] | null = null;
        try {
          const from = { lat: booking.originLat!, lng: booking.originLng! };
          const to = { lat: booking.destinationLat!, lng: booking.destinationLng! };
          path =
            booking.type === 'train'
              ? await fetchRailRoute(from, to)
              : await fetchDrivingRoute(from, to);
        } catch {
          path = null; // fall back to a straight line
        }
        delete inFlightRef.current[sig];
        setRoadPaths((prev) => ({ ...prev, [sig]: path }));
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groundKey]);

  return (
    <>
      {legs.map(({ booking, colorHex, isEmphasized }) => {
        const origin = { lat: booking.originLat!, lng: booking.originLng! };
        const dest = { lat: booking.destinationLat!, lng: booking.destinationLng! };
        if (booking.type === 'flight') {
          return (
            <Polyline
              key={`${booking.id}-${isEmphasized ? 1 : 0}`}
              positions={flightArcPath(origin, dest)}
              pathOptions={{
                color: colorHex,
                weight: isEmphasized ? 3.5 : 2.5,
                opacity: isEmphasized ? 1 : 0.75,
                dashArray: '6 8',
                lineCap: 'round',
              }}
            />
          );
        }
        const road = roadPaths[`${booking.type}:${routeSig(booking)}`] ?? null;
        return (
          <Polyline
            key={`${booking.id}-${isEmphasized ? 1 : 0}-${road ? 'road' : 'direct'}`}
            positions={road ?? [origin, dest]}
            pathOptions={{
              color: colorHex,
              weight: isEmphasized ? 5 : 3,
              opacity: isEmphasized ? 0.95 : 0.72,
            }}
          />
        );
      })}
    </>
  );
};

/**
 * Resolves bookings that have text place names (e.g. from sample trips or offline entry)
 * into OSM coordinates with a one-result place search. Requests run one at a time with
 * a short pause between them to stay polite to the free public search server.
 */
const PlaceHydrator: React.FC<{
  bookings: Booking[];
  onHydrate: (bookingId: string, patch: Partial<Booking>) => void;
}> = ({ bookings, onHydrate }) => {
  const cacheRef = useRef<Record<string, PlaceResult | null>>({});
  const onHydrateRef = useRef(onHydrate);
  onHydrateRef.current = onHydrate;
  const bookingsRef = useRef(bookings);
  bookingsRef.current = bookings;

  const unresolvedKey = bookings
    .filter(
      (b) =>
        (b.originName && (b.originLat == null || b.originLng == null)) ||
        (b.destinationName && (b.destinationLat == null || b.destinationLng == null))
    )
    .map((b) => `${b.id}:${b.originName}|${b.destinationName}`)
    .join(';');

  // A single sequential worker: new unresolved bookings queue another pass instead
  // of starting a parallel one, so the search server never sees bursts.
  const runningRef = useRef(false);
  const rerunRef = useRef(false);
  const unmountedRef = useRef(false);
  useEffect(() => () => {
    unmountedRef.current = true;
  }, []);

  useEffect(() => {
    if (!unresolvedKey) return;

    const resolveName = async (queryText: string): Promise<PlaceResult | null> => {
      const key = queryText.trim().toLowerCase();
      if (!key) return null;
      if (key in cacheRef.current) return cacheRef.current[key];
      try {
        const [match] = await searchPlaces(queryText, { limit: 1 });
        cacheRef.current[key] = match ?? null;
      } catch {
        cacheRef.current[key] = null;
      }
      await new Promise((r) => window.setTimeout(r, 1000));
      return cacheRef.current[key];
    };

    const run = async () => {
      if (runningRef.current) {
        rerunRef.current = true;
        return;
      }
      runningRef.current = true;
      try {
        do {
          rerunRef.current = false;
          for (const b of bookingsRef.current) {
            if (unmountedRef.current) return;
            const needsOrigin = Boolean(b.originName && (b.originLat == null || b.originLng == null));
            const needsDest = Boolean(
              b.destinationName && (b.destinationLat == null || b.destinationLng == null)
            );
            if (!needsOrigin && !needsDest) continue;

            const patch: Partial<Booking> = {};
            if (needsOrigin) {
              const res = await resolveName(b.originName);
              if (res) {
                patch.originPlaceId = res.placeId;
                patch.originAddress = res.address;
                patch.originLat = res.lat;
                patch.originLng = res.lng;
              }
            }
            if (needsDest) {
              const res = await resolveName(b.destinationName);
              if (res) {
                patch.destinationPlaceId = res.placeId;
                patch.destinationAddress = res.address;
                patch.destinationLat = res.lat;
                patch.destinationLng = res.lng;
              }
            }
            if (!unmountedRef.current && Object.keys(patch).length > 0) {
              onHydrateRef.current(b.id, patch);
            }
          }
        } while (rerunRef.current && !unmountedRef.current);
      } finally {
        runningRef.current = false;
      }
    };

    void run();
  }, [unresolvedKey]);

  return null;
};

const CameraAutoFitter: React.FC<{
  pointsKey: string;
  points: Array<{ lat: number; lng: number }>;
  selectedPoint: { lat: number; lng: number } | null;
  fitTrigger: number;
}> = ({ pointsKey, points, selectedPoint, fitTrigger }) => {
  const map = useMap();
  const hasFittedRef = useRef<string>('');

  useEffect(() => {
    if (points.length === 0) return;
    const key = `${pointsKey}::${fitTrigger}`;
    if (hasFittedRef.current === key) return;
    hasFittedRef.current = key;

    if (points.length === 1) {
      map.setView(points[0], 11);
      return;
    }

    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [48, 48] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, pointsKey, fitTrigger]);

  const selectedKey = selectedPoint ? `${selectedPoint.lat},${selectedPoint.lng}` : '';
  useEffect(() => {
    if (!selectedPoint) return;
    map.panTo(selectedPoint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, selectedKey]);

  return null;
};

/** Keeps Leaflet's size in sync when the resizable panels change width. */
const MapResizeWatcher: React.FC = () => {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(el);
    return () => observer.disconnect();
  }, [map]);
  return null;
};

const MapClickCloser: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  useMapEvents({ click: onClick });
  return null;
};

export const MapPanel: React.FC<MapPanelProps> = ({
  trips,
  bookings,
  conflicts,
  theme,
  isOnline,
  selectedBookingId,
  hoveredBookingId,
  onSelectBooking,
  onHoverBooking,
  onEditBooking,
  onHydrateBookingPlaces,
  headerAction,
}) => {
  const [fitTrigger, setFitTrigger] = useState(0);
  const [activeInfoId, setActiveInfoId] = useState<string | null>(null);

  const tripLookup = useMemo(() => {
    const map: Record<string, Trip> = {};
    trips.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [trips]);

  const conflictIds = useMemo(() => {
    const set = new Set<string>();
    conflicts.forEach((c) => {
      set.add(c.bookingAId);
      if (c.bookingBId) set.add(c.bookingBId);
    });
    return set;
  }, [conflicts]);

  const visibleBookings = useMemo(
    () => bookings.filter((b) => tripLookup[b.tripId]?.visible),
    [bookings, tripLookup]
  );

  const markerItems = useMemo(() => {
    const items: Array<{
      id: string;
      booking: Booking;
      position: { lat: number; lng: number };
      label: string;
      colorHex: string;
      isConflict: boolean;
    }> = [];

    visibleBookings.forEach((b) => {
      const trip = tripLookup[b.tripId];
      const colorHex = trip ? TRIP_COLOR_META[trip.color].hex : '#3B82F6';
      const isConflict = conflictIds.has(b.id);

      if (b.type === 'hotel') {
        const lat = b.destinationLat ?? b.originLat;
        const lng = b.destinationLng ?? b.originLng;
        if (lat != null && lng != null) {
          items.push({
            id: `${b.id}-stay`,
            booking: b,
            position: { lat, lng },
            label: b.destinationName || b.originName || b.title,
            colorHex,
            isConflict,
          });
        }
      } else {
        if (b.originLat != null && b.originLng != null) {
          items.push({
            id: `${b.id}-orig`,
            booking: b,
            position: { lat: b.originLat, lng: b.originLng },
            label: b.originName || 'Origin',
            colorHex,
            isConflict,
          });
        }
        if (b.destinationLat != null && b.destinationLng != null) {
          items.push({
            id: `${b.id}-dest`,
            booking: b,
            position: { lat: b.destinationLat, lng: b.destinationLng },
            label: b.destinationName || 'Destination',
            colorHex,
            isConflict,
          });
        }
      }
    });
    return items;
  }, [visibleBookings, tripLookup, conflictIds]);

  const routeLegs = useMemo(
    () =>
      visibleBookings
        .filter(
          (b) =>
            b.type !== 'hotel' &&
            b.originLat != null &&
            b.originLng != null &&
            b.destinationLat != null &&
            b.destinationLng != null
        )
        .map((b) => ({
          booking: b,
          colorHex: tripLookup[b.tripId]
            ? TRIP_COLOR_META[tripLookup[b.tripId].color].hex
            : '#3B82F6',
          isEmphasized: b.id === selectedBookingId || b.id === hoveredBookingId,
        })),
    [visibleBookings, tripLookup, selectedBookingId, hoveredBookingId]
  );

  const allPoints = useMemo(() => markerItems.map((m) => m.position), [markerItems]);
  const pointsKey = useMemo(
    () => allPoints.map((p) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join('|'),
    [allPoints]
  );

  const selectedPoint = useMemo(() => {
    if (!selectedBookingId) return null;
    const match = markerItems.find((m) => m.booking.id === selectedBookingId);
    return match ? match.position : null;
  }, [selectedBookingId, markerItems]);

  const activeInfoMarker = useMemo(
    () => markerItems.find((m) => m.id === activeInfoId) ?? null,
    [markerItems, activeInfoId]
  );

  const unresolvedCount = useMemo(
    () =>
      visibleBookings.filter(
        (b) =>
          (b.originName && b.originLat == null) ||
          (b.destinationName && b.destinationLat == null)
      ).length,
    [visibleBookings]
  );

  const handleFitAll = useCallback(() => {
    setFitTrigger((n) => n + 1);
  }, []);

  return (
    <section className="flex flex-col h-full min-w-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Map
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {markerItems.length} stops · {routeLegs.length} legs
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {unresolvedCount > 0 && isOnline && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Loader2 className="w-3 h-3 animate-spin" />
              Locating
            </span>
          )}
          <button
            type="button"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3" />
            Fit routes
          </button>
          {headerAction}
        </div>
      </div>

      {/* Map Viewport (explicit flex-1 + h-full prevents CF2 height collapse) */}
      <div className="flex-1 relative min-h-[260px] bg-slate-100 dark:bg-[#0B0F17]">
        {!isOnline ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2">
            <WifiOff className="w-7 h-7 text-slate-400" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Map tiles paused offline
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              Your timeline, calendar, bookings, and PDF/ICS exports continue working offline. The live map resumes automatically when reconnected.
            </p>
          </div>
        ) : (
          <MapContainer
            className={`w-full h-full z-0 ${theme === 'dark' ? 'map-dark' : ''}`}
            center={[47.8, 9.8]}
            zoom={6}
            worldCopyJump
            attributionControl
          >
            <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} />
            <MapResizeWatcher />
            <MapClickCloser onClick={() => setActiveInfoId(null)} />
            <PlaceHydrator bookings={bookings} onHydrate={onHydrateBookingPlaces} />
            <TripRoutesLayer legs={routeLegs} />
            <CameraAutoFitter
              pointsKey={pointsKey}
              points={allPoints}
              selectedPoint={selectedPoint}
              fitTrigger={fitTrigger}
            />

            {markerItems.map((m) => {
              const isActive =
                selectedBookingId === m.booking.id || hoveredBookingId === m.booking.id;
              return (
                <Marker
                  key={m.id}
                  position={m.position}
                  zIndexOffset={isActive ? 5000 : m.isConflict ? 3000 : 1000}
                  icon={markerIcon(
                    m.booking.type,
                    m.colorHex,
                    m.isConflict,
                    isActive,
                    `${m.booking.title} — ${m.label}`
                  )}
                  eventHandlers={{
                    click: () => {
                      onSelectBooking(m.booking.id);
                      setActiveInfoId(m.id);
                    },
                    mouseover: () => onHoverBooking(m.booking.id),
                    mouseout: () => onHoverBooking(null),
                  }}
                />
              );
            })}

            {activeInfoMarker && (
              <Popup
                key={activeInfoMarker.id}
                position={activeInfoMarker.position}
                offset={[0, -12]}
                eventHandlers={{ remove: () => setActiveInfoId(null) }}
              >
                <div className="p-1 max-w-[220px] text-slate-900 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      {BOOKING_TYPE_LABEL[activeInfoMarker.booking.type]}
                    </span>
                    {activeInfoMarker.isConflict && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600">
                        <AlertTriangle className="w-3 h-3" />
                        Conflict
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold leading-snug">
                    {activeInfoMarker.booking.title}
                  </div>
                  <div className="text-[11px] text-slate-600 leading-snug">
                    {activeInfoMarker.label}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {new Date(activeInfoMarker.booking.startTime).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveInfoId(null);
                      onEditBooking(activeInfoMarker.booking);
                    }}
                    className="mt-1 w-full rounded bg-slate-900 text-white py-1 text-[11px] font-medium hover:bg-slate-800"
                  >
                    Edit booking
                  </button>
                </div>
              </Popup>
            )}
          </MapContainer>
        )}

        {/* Quiet Trip Legend Strip at Bottom of Map */}
        {trips.some((t) => t.visible) && (
          <div className="absolute bottom-7 left-3 right-3 pointer-events-none flex flex-wrap gap-2 z-[500]">
            <div className="pointer-events-auto inline-flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-white/90 dark:bg-[#0B0F17]/90 backdrop-blur-xs border border-slate-200 dark:border-slate-800 text-[11px]">
              {trips
                .filter((t) => t.visible)
                .map((t) => (
                  <span key={t.id} className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: TRIP_COLOR_META[t.color].hex }}
                    />
                    <span className="truncate max-w-[140px]">{t.title}</span>
                  </span>
                ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
