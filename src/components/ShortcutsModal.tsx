import React, { useEffect, useState } from 'react';
import { Keyboard, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_LABELS,
  ShortcutAction,
  ShortcutMap,
} from '../types/trip';

interface ShortcutsModalProps {
  shortcuts: ShortcutMap;
  minTransferMinutes: number;
  onUpdateShortcuts: (next: ShortcutMap) => void;
  onUpdateMinTransfer: (minutes: number) => void;
  onClose: () => void;
}

const ACTIONS = Object.keys(SHORTCUT_LABELS) as ShortcutAction[];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  shortcuts,
  minTransferMinutes,
  onUpdateShortcuts,
  onUpdateMinTransfer,
  onClose,
}) => {
  const [capturingAction, setCapturingAction] = useState<ShortcutAction | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingAction) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setCapturingAction(null);
        setConflictMsg(null);
        return;
      }

      if (['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) {
        return;
      }

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const existingAction = ACTIONS.find(
        (act) => act !== capturingAction && shortcuts[act].toLowerCase() === key.toLowerCase()
      );
      if (existingAction) {
        setConflictMsg(`"${key}" is already assigned to ${SHORTCUT_LABELS[existingAction]}.`);
        return;
      }

      onUpdateShortcuts({
        ...shortcuts,
        [capturingAction]: key,
      });
      setCapturingAction(null);
      setConflictMsg(null);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [capturingAction, shortcuts, onUpdateShortcuts]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-slate-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Shortcuts & Alerts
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
          {/* Conflict Transfer Buffer */}
          <div className="space-y-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Minimum transfer buffer
              </label>
              <span className="font-mono text-xs tabular-nums text-blue-600 dark:text-blue-400">
                {minTransferMinutes} min
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Alert when two consecutive flights, trains, or drives are closer than this threshold.
            </p>
            <div className="flex items-center gap-1.5 pt-1">
              {[15, 30, 45, 60, 90].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => onUpdateMinTransfer(mins)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono tabular-nums border transition-colors ${
                    minTransferMinutes === mins
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>

          {/* Shortcut Customizer */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Customizable keyboard shortcuts
              </span>
              <button
                type="button"
                onClick={() => {
                  onUpdateShortcuts({ ...DEFAULT_SHORTCUTS });
                  setCapturingAction(null);
                  setConflictMsg(null);
                }}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <RotateCcw className="w-3 h-3" />
                Reset defaults
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any key cap below, then press a new key to rebind it.
            </p>

            {conflictMsg && (
              <div className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
                {conflictMsg}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {ACTIONS.map((action) => {
                const isCapturing = capturingAction === action;
                return (
                  <div
                    key={action}
                    className="flex items-center justify-between px-3 py-2 text-xs bg-white dark:bg-[#0B0F17]"
                  >
                    <span className="text-slate-700 dark:text-slate-200">
                      {SHORTCUT_LABELS[action]}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCapturingAction(isCapturing ? null : action);
                        setConflictMsg(null);
                      }}
                      className={`min-w-[44px] px-2.5 py-1 rounded-md font-mono text-xs border transition-colors ${
                        isCapturing
                          ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {isCapturing ? 'Press key...' : shortcuts[action].toUpperCase()}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
