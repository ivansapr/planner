import { jsPDF } from 'jspdf';
import { BOOKING_TYPE_LABEL, Booking, Conflict, Trip } from '../types/trip';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIcsUtc(iso: string): string {
  const d = new Date(iso);
  return (
    d.getUTCFullYear().toString() +
    pad2(d.getUTCMonth() + 1) +
    pad2(d.getUTCDate()) +
    'T' +
    pad2(d.getUTCHours()) +
    pad2(d.getUTCMinutes()) +
    pad2(d.getUTCSeconds()) +
    'Z'
  );
}

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function exportToICS(
  trips: Trip[],
  bookings: Booking[],
  scopeTripId?: string
): void {
  const tripLookup: Record<string, Trip> = {};
  trips.forEach((t) => {
    tripLookup[t.id] = t;
  });

  const filtered = bookings
    .filter((b) => (scopeTripId ? b.tripId === scopeTripId : tripLookup[b.tripId]?.visible))
    .slice()
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  const nowStamp = toIcsUtc(new Date().toISOString());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Trip Planner//Trip Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  filtered.forEach((b) => {
    const trip = tripLookup[b.tripId];
    const location =
      b.type === 'hotel'
        ? b.destinationAddress || b.destinationName || b.originName
        : [b.originName, b.destinationName].filter(Boolean).join(' -> ');

    const descParts = [
      trip ? `Trip: ${trip.title}` : '',
      `Type: ${BOOKING_TYPE_LABEL[b.type]}`,
      b.provider ? `Provider: ${b.provider}` : '',
      b.confirmationCode ? `Confirmation: ${b.confirmationCode}` : '',
      b.notes ? `Notes: ${b.notes}` : '',
    ].filter(Boolean);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcs(b.id)}@wayline.app`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${toIcsUtc(b.startTime)}`);
    lines.push(`DTEND:${toIcsUtc(b.endTime)}`);
    lines.push(`SUMMARY:${escapeIcs(`[${BOOKING_TYPE_LABEL[b.type]}] ${b.title}`)}`);
    if (location) lines.push(`LOCATION:${escapeIcs(location)}`);
    if (descParts.length > 0) lines.push(`DESCRIPTION:${escapeIcs(descParts.join('\n'))}`);
    if (trip) lines.push(`CATEGORIES:${escapeIcs(trip.title)}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const scopeName = scopeTripId && tripLookup[scopeTripId]
    ? tripLookup[scopeTripId].title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    : 'trip-planner-itinerary';
  a.href = url;
  a.download = `${scopeName}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatReadableDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function exportToPDF(
  trips: Trip[],
  bookings: Booking[],
  conflicts: Conflict[],
  scopeTripId?: string
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  let y = 52;

  const tripLookup: Record<string, Trip> = {};
  trips.forEach((t) => {
    tripLookup[t.id] = t;
  });

  const targetTrips = scopeTripId
    ? trips.filter((t) => t.id === scopeTripId)
    : trips.filter((t) => t.visible);

  const filtered = bookings
    .filter((b) => (scopeTripId ? b.tripId === scopeTripId : tripLookup[b.tripId]?.visible))
    .slice()
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  const checkPageBreak = (needed = 64) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 52;
    }
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  doc.text('Trip Planner Travel Itinerary', margin, y);
  y += 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Generated ${new Date().toLocaleDateString()} · ${targetTrips.length} trip(s) · ${filtered.length} booking(s)`,
    margin,
    y
  );
  y += 18;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 22;

  // Active Conflicts summary (if any)
  const relevantConflicts = conflicts.filter((c) =>
    filtered.some((b) => b.id === c.bookingAId || b.id === c.bookingBId)
  );
  if (relevantConflicts.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(185, 28, 28);
    doc.text(`Scheduling Alerts (${relevantConflicts.length})`, margin, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    relevantConflicts.forEach((c) => {
      checkPageBreak(24);
      const wrapped = doc.splitTextToSize(`• ${c.title}: ${c.message}`, pageWidth - margin * 2);
      doc.text(wrapped, margin, y);
      y += wrapped.length * 13 + 4;
    });
    y += 10;
  }

  // Chronological Bookings
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Schedule & Bookings', margin, y);
  y += 18;

  if (filtered.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(100, 116, 139);
    doc.text('No bookings in the selected scope.', margin, y);
  } else {
    filtered.forEach((b) => {
      checkPageBreak(76);
      const trip = tripLookup[b.tripId];

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(`${BOOKING_TYPE_LABEL[b.type]} · ${b.title}`, margin, y);
      y += 15;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      const timeLine = `${formatReadableDateTime(b.startTime)}  →  ${formatReadableDateTime(b.endTime)}`;
      doc.text(timeLine, margin, y);
      y += 14;

      const metaParts = [
        trip ? trip.title : '',
        b.provider,
        b.confirmationCode ? `Ref: ${b.confirmationCode}` : '',
      ].filter(Boolean);
      if (metaParts.length > 0) {
        doc.text(metaParts.join('  ·  '), margin, y);
        y += 14;
      }

      const routeText =
        b.type === 'hotel'
          ? b.destinationAddress || b.destinationName || b.originName
          : [b.originName, b.destinationName].filter(Boolean).join(' → ');
      if (routeText) {
        const locLines = doc.splitTextToSize(`Location: ${routeText}`, pageWidth - margin * 2);
        doc.text(locLines, margin, y);
        y += locLines.length * 13;
      }

      if (b.notes) {
        const noteLines = doc.splitTextToSize(`Notes: ${b.notes}`, pageWidth - margin * 2);
        doc.setTextColor(100, 116, 139);
        doc.text(noteLines, margin, y);
        y += noteLines.length * 13;
      }

      y += 6;
      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y, pageWidth - margin, y);
      y += 14;
    });
  }

  const scopeName = scopeTripId && tripLookup[scopeTripId]
    ? tripLookup[scopeTripId].title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    : 'trip-planner-itinerary';
  doc.save(`${scopeName}.pdf`);
}
