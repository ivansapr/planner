import React from 'react';
import { ChevronsDown, ChevronsLeft, ChevronsRight, ChevronsUp } from 'lucide-react';

export type CollapseDirection = 'left' | 'right' | 'down';

const COLLAPSE_ICON: Record<CollapseDirection, React.FC<{ className?: string }>> = {
  left: ChevronsLeft,
  right: ChevronsRight,
  down: ChevronsDown,
};

/** Small header button that collapses a panel (it stays mounted and can be expanded again). */
export const PanelCollapseButton: React.FC<{
  label: string;
  direction: CollapseDirection;
  disabled?: boolean;
  onClick: () => void;
}> = ({ label, direction, disabled, onClick }) => {
  const Icon = COLLAPSE_ICON[direction];
  const title = disabled ? 'At least one panel has to stay open' : `Hide ${label}`;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Hide ${label} panel`}
      title={title}
      className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40 disabled:pointer-events-none"
    >
      <Icon className="w-3.5 h-3.5" />
    </button>
  );
};

/**
 * The slim bar a collapsed panel shrinks to. `vertical` is a narrow strip with rotated text
 * (used beside other columns on wide screens); `horizontal` is a short full-width bar.
 */
export const CollapsedPanelBar: React.FC<{
  label: string;
  summary?: string;
  orientation: 'vertical' | 'horizontal';
  onExpand: () => void;
}> = ({ label, summary, orientation, onExpand }) => {
  if (orientation === 'horizontal') {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={`Show ${label} panel`}
        title={`Show ${label}`}
        className="h-9 w-full shrink-0 px-4 flex items-center gap-2 bg-white dark:bg-[#111827] border-y border-slate-200 dark:border-slate-800 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group"
      >
        <ChevronsUp className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400" />
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{label}</span>
        {summary && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{summary}</span>
        )}
        <span className="ml-auto text-[11px] text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400">
          Show
        </span>
      </button>
    );
  }

  // Vertical strip on lg+ screens; falls back to a horizontal bar when columns stack on small screens.
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={`Show ${label} panel`}
      title={`Show ${label}`}
      className="h-9 w-full lg:h-full lg:w-10 shrink-0 flex lg:flex-col items-center gap-2 px-4 lg:px-0 lg:py-3 bg-white dark:bg-[#111827] border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group"
    >
      <ChevronsRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap lg:[writing-mode:vertical-rl]">
        {label}
      </span>
      {summary && (
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap truncate lg:[writing-mode:vertical-rl]">
          {summary}
        </span>
      )}
    </button>
  );
};
