import React, { useState } from 'react';
import { MapPin, Loader2, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import type { PlaceResult } from '../lib/osm';

export interface SelectedPlaceValue {
  name: string;
  address: string;
  placeId: string;
  lat: number | null;
  lng: number | null;
}

interface Props {
  label: string;
  placeholder: string;
  value: SelectedPlaceValue;
  onChange: (next: SelectedPlaceValue) => void;
}

export const PlaceAutocompleteInput: React.FC<Props> = ({
  label,
  placeholder,
  value,
  onChange,
}) => {
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState(value.name);

  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    query,
    focused
  );

  // Keep local input synced if parent resets form
  React.useEffect(() => {
    setQuery(value.name);
  }, [value.name]);

  const handleSelectSuggestion = (place: PlaceResult) => {
    onChange({
      name: place.name,
      address: place.address,
      placeId: place.placeId,
      lat: place.lat,
      lng: place.lng,
    });
    setQuery(place.name);
    resetSession();
    setFocused(false);
  };

  return (
    <div className="relative space-y-1">
      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
        {label}
      </label>
      <div className="relative flex items-center">
        <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 180)}
          onChange={(e) => {
            const v = e.target.value;
            setQuery(v);
            onChange({
              name: v,
              address: '',
              placeId: '',
              lat: null,
              lng: null,
            });
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] pl-8 pr-8 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
        />
        {isLoading ? (
          <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-3" />
        ) : query ? (
          <button
            type="button"
            aria-label="Clear location"
            onClick={() => {
              setQuery('');
              resetSession();
              onChange({ name: '', address: '', placeId: '', lat: null, lng: null });
            }}
            className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {value.address && value.lat !== null && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          {value.address}
        </p>
      )}

      {focused && (suggestions.length > 0 || error) && (
        <div className="absolute z-40 mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-lg overflow-hidden">
          {error ? (
            <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
              <span>Location search unavailable offline or limited.</span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={retry}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline shrink-0"
              >
                Retry
              </button>
            </div>
          ) : (
            <ul className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {suggestions.map((s) => (
                <li key={s.placeId || `${s.lat},${s.lng}`}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectSuggestion(s)}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-start gap-2"
                  >
                    <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                    <span className="leading-snug min-w-0">
                      <span className="block text-slate-800 dark:text-slate-200 font-medium truncate">
                        {s.name}
                      </span>
                      <span className="block text-slate-500 dark:text-slate-400 truncate">
                        {s.address}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
