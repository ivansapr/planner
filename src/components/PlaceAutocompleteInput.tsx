import React, { useState } from 'react';
import { MapPin, Loader2, X } from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';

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
  const placesLib = useMapsLibrary('places');
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState(value.name);
  const [fetchingDetails, setFetchingDetails] = useState(false);

  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    query,
    focused
  );

  // Keep local input synced if parent resets form
  React.useEffect(() => {
    setQuery(value.name);
  }, [value.name]);

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const pred = suggestion.placePrediction;
    const place = pred.toPlace();
    setFetchingDetails(true);
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      const loc = place.location;
      const lat = loc ? loc.lat() : null;
      const lng = loc ? loc.lng() : null;
      const name = place.displayName || pred.text.text;
      const address = place.formattedAddress || pred.text.text;
      onChange({
        name,
        address,
        placeId: place.id || pred.placeId || '',
        lat,
        lng,
      });
      setQuery(name);
      resetSession();
      setFocused(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      onChange({
        name: pred.text.text,
        address: pred.text.text,
        placeId: pred.placeId || '',
        lat: null,
        lng: null,
      });
      setQuery(pred.text.text);
      setFocused(false);
    } finally {
      setFetchingDetails(false);
    }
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
        {(isLoading || fetchingDetails) ? (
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
              {suggestions.map((s) => {
                const pred = s.placePrediction;
                if (!pred) return null;
                return (
                  <li key={pred.placeId || pred.text.text}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleSelectSuggestion(s)}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-start gap-2"
                    >
                      <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                      <span className="text-slate-800 dark:text-slate-200 leading-snug">
                        {pred.text.text}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
