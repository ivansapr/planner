import React, { useState } from 'react';
import { Calendar, Download, FileText, X } from 'lucide-react';
import { exportToICS, exportToPDF } from '../lib/exportUtils';
import { Booking, Conflict, Trip } from '../types/trip';

interface ExportModalProps {
  trips: Trip[];
  bookings: Booking[];
  conflicts: Conflict[];
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  trips,
  bookings,
  conflicts,
  onClose,
}) => {
  const [scopeTripId, setScopeTripId] = useState<string>('all');

  const selectedScope = scopeTripId === 'all' ? undefined : scopeTripId;
  const scopedCount = bookings.filter((b) =>
    selectedScope ? b.tripId === selectedScope : trips.find((t) => t.id === b.tripId)?.visible
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-slate-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Export itinerary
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

        <div className="p-5 space-y-4">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Export scope
            </label>
            <select
              value={scopeTripId}
              onChange={(e) => setScopeTripId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              <option value="all">All visible trips</option>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums pt-0.5">
              {scopedCount} booking{scopedCount === 1 ? '' : 's'} included · works 100% offline
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={scopedCount === 0}
              onClick={() => {
                exportToPDF(trips, bookings, conflicts, selectedScope);
                onClose();
              }}
              className="flex flex-col items-start gap-2 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17] hover:border-blue-500/60 transition-colors text-left disabled:opacity-50"
            >
              <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  PDF Itinerary
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Formatted printable document with times, refs, and alerts.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={scopedCount === 0}
              onClick={() => {
                exportToICS(trips, bookings, selectedScope);
                onClose();
              }}
              className="flex flex-col items-start gap-2 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17] hover:border-emerald-500/60 transition-colors text-left disabled:opacity-50"
            >
              <Calendar className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  ICS Calendar (.ics)
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Import into Apple Calendar, Outlook, or Google Calendar.
                </p>
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
