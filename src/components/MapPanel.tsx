import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Building2,
  Car,
  Compass,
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
}

interface ResolvedPlace {
  placeId: string;
  address: string;
  lat: number;
  lng: number;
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

/**
 * Renders Routes API polylines for car/train legs and geodesic arcs for flights.
 * Strictly follows gmp-framework-react rules: imperative polylines stored in useRef,
 * primitive request keys, shared inFlightRef, never auto-retrying failed calls.
 */
const TripRoutesLayer: React.FC<{
  legs: Array<{
    booking: Booking;
    colorHex: string;
    isEmphasized: boolean;
  }>;
}> = ({ legs }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const mapsLib = useMapsLibrary('maps');

  const polylinesRef = useRef<Record<string, google.maps.Polyline[]>>({});
  const computedKeysRef = useRef<Record<string, string>>({});
  const inFlightKeysRef = useRef<Record<string, boolean>>({});

  // Primitive signature for legs so effect doesn't thrash on reference changes
  const legsKey = legs
    .map(
      (l) =>
        `${l.booking.id}:${l.booking.type}:${l.booking.originLat},${l.booking.originLng}->${l.booking.destinationLat},${l.booking.destinationLng}:${l.colorHex}:${l.isEmphasized ? 1 : 0}`
    )
    .join('|');

  useEffect(() => {
    if (!map || !mapsLib) return;

    const activeIds = new Set(legs.map((l) => l.booking.id));
    // Clean up polylines for removed/hidden bookings
    Object.keys(polylinesRef.current).forEach((id) => {
      if (!activeIds.has(id)) {
        polylinesRef.current[id].forEach((p) => p.setMap(null));
        delete polylinesRef.current[id];
        delete computedKeysRef.current[id];
      }
    });

    const drawDirectPolyline = (
      id: string,
      origin: google.maps.LatLngLiteral,
      dest: google.maps.LatLngLiteral,
      colorHex: string,
      isFlight: boolean,
      isEmphasized: boolean
    ) => {
      polylinesRef.current[id]?.forEach((p) => p.setMap(null));
      const poly = new mapsLib.Polyline({
        path: [origin, dest],
        geodesic: true,
        strokeColor: colorHex,
        strokeOpacity: isFlight ? 0 : isEmphasized ? 0.95 : 0.7,
        strokeWeight: isEmphasized ? 4 : 2.5,
        icons: isFlight
          ? [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: isEmphasized ? 1 : 0.75,
                  strokeColor: colorHex,
                  scale: isEmphasized ? 3.2 : 2.4,
                },
                offset: '0',
                repeat: '12px',
              },
            ]
          : undefined,
        map,
      });
      polylinesRef.current[id] = [poly];
    };

    legs.forEach(({ booking, colorHex, isEmphasized }) => {
      if (
        booking.type === 'hotel' ||
        booking.originLat == null ||
        booking.originLng == null ||
        booking.destinationLat == null ||
        booking.destinationLng == null
      ) {
        return;
      }

      const origin = { lat: booking.originLat, lng: booking.originLng };
      const dest = { lat: booking.destinationLat, lng: booking.destinationLng };
      const routeSig = `${booking.type}:${origin.lat},${origin.lng}->${dest.lat},${dest.lng}`;

      // If already computed for this exact pair, just update visual weight/color
      if (computedKeysRef.current[booking.id] === routeSig && polylinesRef.current[booking.id]) {
        polylinesRef.current[booking.id].forEach((p) => {
          if (booking.type === 'flight') {
            p.setOptions({
              icons: [
                {
                  icon: {
                    path: 'M 0,-1 0,1',
                    strokeOpacity: isEmphasized ? 1 : 0.75,
                    strokeColor: colorHex,
                    scale: isEmphasized ? 3.2 : 2.4,
                  },
                  offset: '0',
                  repeat: '12px',
                },
              ],
            });
          } else {
            p.setOptions({
              strokeColor: colorHex,
              strokeWeight: isEmphasized ? 5 : 3,
              strokeOpacity: isEmphasized ? 0.95 : 0.7,
            });
          }
          if (p.getMap() !== map) p.setMap(map);
        });
        return;
      }

      if (booking.type === 'flight') {
        computedKeysRef.current[booking.id] = routeSig;
        drawDirectPolyline(booking.id, origin, dest, colorHex, true, isEmphasized);
        return;
      }

      if (!routesLib || inFlightKeysRef.current[routeSig]) return;
      inFlightKeysRef.current[routeSig] = true;

      const travelMode: google.maps.TravelModeString =
        booking.type === 'train' ? 'TRANSIT' : 'DRIVING';

      routesLib.Route.computeRoutes({
        origin,
        destination: dest,
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis'],
      })
        .then(({ routes }) => {
          delete inFlightKeysRef.current[routeSig];
          computedKeysRef.current[booking.id] = routeSig;
          if (!routes || routes.length === 0) {
            drawDirectPolyline(booking.id, origin, dest, colorHex, false, isEmphasized);
            return;
          }
          polylinesRef.current[booking.id]?.forEach((p) => p.setMap(null));
          const created = routes[0].createPolylines();
          created.forEach((p: google.maps.Polyline) => {
            p.setOptions({
              strokeColor: colorHex,
              strokeWeight: isEmphasized ? 5 : 3,
              strokeOpacity: isEmphasized ? 0.95 : 0.72,
            });
            p.setMap(map);
          });
          polylinesRef.current[booking.id] = created;
        })
        .catch((err: unknown) => {
          delete inFlightKeysRef.current[routeSig];
          computedKeysRef.current[booking.id] = routeSig;
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          // Graceful fallback line so the itinerary leg remains clearly visible
          drawDirectPolyline(booking.id, origin, dest, colorHex, false, isEmphasized);
        });
    });
  }, [map, mapsLib, routesLib, legsKey]);

  useEffect(() => {
    return () => {
      Object.values(polylinesRef.current).forEach((arr) =>
        arr.forEach((p) => p.setMap(null))
      );
      polylinesRef.current = {};
    };
  }, []);

  return null;
};

/**
 * Resolves bookings that have text place names (e.g. from sample trips or offline entry)
 * into real Google Places coordinates using Places API (New) `Place.searchByText`.
 */
const PlaceHydrator: React.FC<{
  bookings: Booking[];
  onHydrate: (bookingId: string, patch: Partial<Booking>) => void;
}> = ({ bookings, onHydrate }) => {
  const placesLib = useMapsLibrary('places');
  const cacheRef = useRef<Record<string, ResolvedPlace | null>>({});
  const inFlightRef = useRef<Record<string, boolean>>({});
  const onHydrateRef = useRef(onHydrate);
  onHydrateRef.current = onHydrate;

  const unresolvedKey = bookings
    .filter(
      (b) =>
        (b.originName && (b.originLat == null || b.originLng == null)) ||
        (b.destinationName && (b.destinationLat == null || b.destinationLng == null))
    )
    .map((b) => `${b.id}:${b.originName}|${b.destinationName}`)
    .join(';');

  useEffect(() => {
    if (!placesLib || !unresolvedKey) return;

    let cancelled = false;

    const resolveName = async (queryText: string): Promise<ResolvedPlace | null> => {
      const key = queryText.trim().toLowerCase();
      if (!key) return null;
      if (key in cacheRef.current) return cacheRef.current[key];
      if (inFlightRef.current[key]) return null;

      inFlightRef.current[key] = true;
      try {
        const { places } = await placesLib.Place.searchByText({
          textQuery: queryText,
          fields: ['id', 'displayName', 'formattedAddress', 'location'],
          maxResultCount: 1,
        });
        const match = places?.[0];
        if (match?.location) {
          const resolved: ResolvedPlace = {
            placeId: match.id || '',
            address: match.formattedAddress || queryText,
            lat: match.location.lat(),
            lng: match.location.lng(),
          };
          cacheRef.current[key] = resolved;
          return resolved;
        }
        cacheRef.current[key] = null;
        return null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        cacheRef.current[key] = null;
        return null;
      } finally {
        delete inFlightRef.current[key];
      }
    };

    const run = async () => {
      for (const b of bookings) {
        if (cancelled) return;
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
          const sameAsOrigin =
            b.destinationName.trim().toLowerCase() === b.originName.trim().toLowerCase();
          const res = sameAsOrigin
            ? cacheRef.current[b.originName.trim().toLowerCase()] ?? (await resolveName(b.destinationName))
            : await resolveName(b.destinationName);
          if (res) {
            patch.destinationPlaceId = res.placeId;
            patch.destinationAddress = res.address;
            patch.destinationLat = res.lat;
            patch.destinationLng = res.lng;
          }
        }
        if (!cancelled && Object.keys(patch).length > 0) {
          onHydrateRef.current(b.id, patch);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [placesLib, unresolvedKey]);

  return null;
};

const CameraAutoFitter: React.FC<{
  pointsKey: string;
  points: Array<{ lat: number; lng: number }>;
  selectedPoint: { lat: number; lng: number } | null;
  fitTrigger: number;
}> = ({ pointsKey, points, selectedPoint, fitTrigger }) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const hasFittedRef = useRef<string>('');

  useEffect(() => {
    if (!map || !coreLib || points.length === 0) return;
    const key = `${pointsKey}::${fitTrigger}`;
    if (hasFittedRef.current === key) return;
    hasFittedRef.current = key;

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(11);
      return;
    }

    const bounds = new coreLib.LatLngBounds();
    points.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, coreLib, pointsKey, fitTrigger]);

  const selectedKey = selectedPoint ? `${selectedPoint.lat},${selectedPoint.lng}` : '';
  useEffect(() => {
    if (!map || !selectedPoint) return;
    map.panTo(selectedPoint);
  }, [map, selectedKey]);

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
}) => {
  const [fitTrigger, setFitTrigger] = useState(0);
  const [activeInfoId, setActiveInfoId] = useState<string | null>(null);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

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
        ) : !apiKey ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2">
            <Compass className="w-7 h-7 text-slate-400" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Google Maps API key not configured
            </p>
          </div>
        ) : (
          <GoogleMap
            className="w-full h-full"
            defaultCenter={{ lat: 47.8, lng: 9.8 }}
            defaultZoom={6}
            mapId="DEMO_MAP_ID"
            colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            onClick={() => setActiveInfoId(null)}
          >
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
                <AdvancedMarker
                  key={m.id}
                  position={m.position}
                  zIndex={isActive ? 50 : m.isConflict ? 30 : 10}
                  onClick={() => {
                    onSelectBooking(m.booking.id);
                    setActiveInfoId(m.id);
                  }}
                >
                  <div
                    onMouseEnter={() => onHoverBooking(m.booking.id)}
                    onMouseLeave={() => onHoverBooking(null)}
                    style={{ backgroundColor: m.colorHex }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center shadow-md border-2 transition-transform ${
                      m.isConflict
                        ? 'border-red-500 ring-2 ring-red-500/40'
                        : 'border-white dark:border-slate-900'
                    } ${isActive ? 'scale-125' : 'hover:scale-110'}`}
                    title={`${m.booking.title} — ${m.label}`}
                  >
                    <BookingGlyph type={m.booking.type} />
                  </div>
                </AdvancedMarker>
              );
            })}

            {activeInfoMarker && (
              <InfoWindow
                position={activeInfoMarker.position}
                onCloseClick={() => setActiveInfoId(null)}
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
              </InfoWindow>
            )}
          </GoogleMap>
        )}

        {/* Quiet Trip Legend Strip at Bottom of Map */}
        {trips.some((t) => t.visible) && (
          <div className="absolute bottom-3 left-3 right-3 pointer-events-none flex flex-wrap gap-2">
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
