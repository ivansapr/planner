import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { TRIP_COLOR_META, Trip, TripColor } from '../types/trip';

interface TripModalProps {
  initialTrip: Trip | null;
  onSave: (data: Omit<Trip, 'id' | 'ownerId'>, existingId?: string) => Promise<void>;
  onDelete?: (tripId: string) => Promise<void>;
  onClose: () => void;
}

const COLOR_KEYS: TripColor[] = ['cobalt', 'emerald', 'violet', 'amber', 'rose', 'teal'];

export const TripModal: React.FC<TripModalProps> = ({
  initialTrip,
  onSave,
  onDelete,
  onClose,
}) => {
  const [title, setTitle] = useState(initialTrip?.title || '');
  const [color, setColor] = useState<TripColor>(initialTrip?.color || 'violet');
  const [notes, setNotes] = useState(initialTrip?.notes || '');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await onSave(
        {
          title: title.trim(),
          color,
          notes: notes.trim(),
          visible: initialTrip ? initialTrip.visible : true,
        },
        initialTrip?.id
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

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
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {initialTrip ? 'Edit trip track' : 'New trip track'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Trip name
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Lisbon Long Weekend"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Track accent color
            </label>
            <div className="grid grid-cols-6 gap-2">
              {COLOR_KEYS.map((key) => {
                const meta = TRIP_COLOR_META[key];
                const selected = color === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setColor(key)}
                    className={`flex flex-col items-center gap-1 py-2 rounded-lg border text-[11px] transition-colors ${
                      selected
                        ? 'border-slate-900 dark:border-white bg-slate-50 dark:bg-slate-800 font-medium text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full"
                      style={{ backgroundColor: meta.hex }}
                    />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Notes
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional trip overview or companions"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            {initialTrip && onDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onDelete(initialTrip.id).then(onClose)}
                    className="px-2.5 py-1.5 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-500"
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-xs text-slate-500 hover:underline"
                  >
                    Keep
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete trip
                </button>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 disabled:opacity-50"
              >
                {saving ? 'Saving...' : initialTrip ? 'Save trip' : 'Create trip'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
