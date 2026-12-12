export type TripColor = 'cobalt' | 'emerald' | 'violet' | 'amber' | 'rose' | 'teal';

export type BookingType = 'flight' | 'train' | 'car' | 'hotel';

export interface Trip {
  id: string;
  ownerId: string;
  title: string;
  color: TripColor;
  notes: string;
  visible: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Booking {
  id: string;
  ownerId: string;
  tripId: string;
  type: BookingType;
  title: string;
  startTime: string; // ISO-8601
  endTime: string;   // ISO-8601
  originName: string;
  originAddress: string;
  originPlaceId: string;
  originLat: number | null;
  originLng: number | null;
  destinationName: string;
  destinationAddress: string;
  destinationPlaceId: string;
  destinationLat: number | null;
  destinationLng: number | null;
  provider: string;
  confirmationCode: string;
  notes: string;
  googleEventId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExternalCalendarEvent {
  id: string;
  summary: string;
  startTime: string;
  endTime: string;
  location: string;
  description?: string;
  htmlLink?: string;
  /** All-day event (Google date-only): ends at local midnight of the day after it ends. */
  allDay?: boolean;
}

export type ConflictSeverity = 'hard' | 'warning' | 'calendar';

export interface Conflict {
  id: string;
  severity: ConflictSeverity;
  bookingAId: string;
  bookingBId: string | null;
  externalEventId: string | null;
  overlapStart: string;
  overlapEnd: string;
  overlapMinutes: number;
  title: string;
  message: string;
  canSplit: boolean;
}

export type ShortcutAction =
  | 'newBooking'
  | 'newTrip'
  | 'search'
  | 'toggleTheme'
  | 'toggleTimeline'
  | 'toggleMap'
  | 'toggleCalendar'
  | 'exportMenu'
  | 'calendarSync'
  | 'shortcutsHelp';

export type ShortcutMap = Record<ShortcutAction, string>;

export type PanelId = 'timeline' | 'map' | 'calendar';
export type WorkspaceLayout = 'columns' | 'bottomTimeline';

export interface UserPreferences {
  ownerId: string;
  theme: 'dark' | 'light';
  panelWidths: [number, number, number];
  showTimeline: boolean;
  showMap: boolean;
  showCalendar: boolean;
  /** Local-only: 'columns' = side-by-side panels, 'bottomTimeline' = timeline docked full-width at the bottom. */
  layout: WorkspaceLayout;
  /** Local-only: panels that are collapsed to a slim bar (still mounted, expandable again). */
  collapsedPanels: Record<PanelId, boolean>;
  /** Local-only: bottom timeline height as % of the workspace height. */
  bottomTimelineHeight: number;
  minTransferMinutes: number;
  shortcuts: ShortcutMap;
}

export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  idMax: 128,
  tripTitleMax: 120,
  bookingTitleMax: 140,
  isoMax: 40,
  placeNameMax: 200,
  addressMax: 300,
  placeIdMax: 200,
  providerMax: 100,
  confirmationCodeMax: 60,
  notesMax: 1000,
  googleEventIdMax: 200,
  shortcutMax: 16,
} as const;

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  newBooking: 'n',
  newTrip: 't',
  search: '/',
  toggleTheme: 'd',
  toggleTimeline: '1',
  toggleMap: '2',
  toggleCalendar: '3',
  exportMenu: 'e',
  calendarSync: 'g',
  shortcutsHelp: '?',
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  newBooking: 'New booking',
  newTrip: 'New trip track',
  search: 'Focus search',
  toggleTheme: 'Toggle dark / light mode',
  toggleTimeline: 'Toggle Timeline column',
  toggleMap: 'Toggle Map column',
  toggleCalendar: 'Toggle Calendar column',
  exportMenu: 'Open Export menu',
  calendarSync: 'Open Google Calendar sync',
  shortcutsHelp: 'Keyboard shortcuts',
};

export const DEFAULT_PREFERENCES: UserPreferences = {
  ownerId: 'local-preview',
  theme: 'dark',
  panelWidths: [38, 30, 32],
  showTimeline: true,
  showMap: true,
  showCalendar: true,
  layout: 'columns',
  collapsedPanels: { timeline: false, map: false, calendar: false },
  bottomTimelineHeight: 40,
  minTransferMinutes: 45,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

export const TRIP_COLOR_META: Record<
  TripColor,
  {
    label: string;
    hex: string;
    bgSoft: string;
    border: string;
    text: string;
    solid: string;
  }
> = {
  cobalt: {
    label: 'Cobalt',
    hex: '#3B82F6',
    bgSoft: 'bg-blue-500/15 dark:bg-blue-500/20',
    border: 'border-blue-500/40 dark:border-blue-400/40',
    text: 'text-blue-700 dark:text-blue-300',
    solid: 'bg-blue-500',
  },
  emerald: {
    label: 'Emerald',
    hex: '#10B981',
    bgSoft: 'bg-emerald-500/15 dark:bg-emerald-500/20',
    border: 'border-emerald-500/40 dark:border-emerald-400/40',
    text: 'text-emerald-700 dark:text-emerald-300',
    solid: 'bg-emerald-500',
  },
  violet: {
    label: 'Violet',
    hex: '#8B5CF6',
    bgSoft: 'bg-violet-500/15 dark:bg-violet-500/20',
    border: 'border-violet-500/40 dark:border-violet-400/40',
    text: 'text-violet-700 dark:text-violet-300',
    solid: 'bg-violet-500',
  },
  amber: {
    label: 'Amber',
    hex: '#F59E0B',
    bgSoft: 'bg-amber-500/15 dark:bg-amber-500/20',
    border: 'border-amber-500/40 dark:border-amber-400/40',
    text: 'text-amber-800 dark:text-amber-300',
    solid: 'bg-amber-500',
  },
  rose: {
    label: 'Rose',
    hex: '#F43F5E',
    bgSoft: 'bg-rose-500/15 dark:bg-rose-500/20',
    border: 'border-rose-500/40 dark:border-rose-400/40',
    text: 'text-rose-700 dark:text-rose-300',
    solid: 'bg-rose-500',
  },
  teal: {
    label: 'Teal',
    hex: '#14B8A6',
    bgSoft: 'bg-teal-500/15 dark:bg-teal-500/20',
    border: 'border-teal-500/40 dark:border-teal-400/40',
    text: 'text-teal-700 dark:text-teal-300',
    solid: 'bg-teal-500',
  },
};

export const BOOKING_TYPE_LABEL: Record<BookingType, string> = {
  flight: 'Flight',
  train: 'Train',
  car: 'Car',
  hotel: 'Hotel',
};
