// The HTML graphics module: what a graphic (template) is made of. The same shapes travel to the server (stored as JSON)
// and to the output page. The renderer reads them defensively: a missing value always has a default.

export type ElementType = 'rect' | 'text' | 'image' | 'group' | 'list' | 'ticker' | 'clock' | 'video';
export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'back' | 'expo' | 'spring';
export type Dir = 'left' | 'right' | 'up' | 'down';

/** One animation of an element: how it comes in, or how it goes out. */
export interface Anim {
  preset: AnimPreset;
  /** ms after the start of the In (or the Out) */
  delay: number;
  dur: number;
  ease: Ease;
  dir?: Dir;
  /** px for slides, % for scale/wipe softness */
  dist?: number;
  /** for lists and letter-by-letter text: ms between rows / letters */
  stagger?: number;
}
export type AnimPreset = 'none' | 'fade' | 'slide' | 'slideFade' | 'wipe' | 'scale' | 'pop' | 'blur' | 'flip' | 'letters' | 'grow';
export type LoopPreset = 'none' | 'pulse' | 'shine' | 'float' | 'spin' | 'blink';
export type ChangePreset = 'none' | 'crossfade' | 'slideUp' | 'slideDown' | 'flip' | 'blur' | 'count';

export interface Fill {
  kind: 'none' | 'solid' | 'linear' | 'radial';
  color: string;
  color2: string;
  angle: number;
}
export interface Shadow { on: boolean; x: number; y: number; blur: number; color: string }

export interface GfxElement {
  id: string;
  name: string;
  type: ElementType;
  x: number; y: number; w: number; h: number;
  rotation: number;
  opacity: number;
  hidden?: boolean;
  locked?: boolean;
  /** shown only when this resolves to something (e.g. "{{photo}}"); "!{{x}}" for the opposite */
  showIf?: string;
  fill: Fill;
  radius: number;
  border: { width: number; color: string };
  shadow: Shadow;
  blend?: string;
  /** hides what sticks out of the box (for slides inside a bar) */
  clip?: boolean;
  skew?: number;

  // text, ticker and clock
  text?: string;
  font?: string;
  size?: number;
  weight?: number;
  italic?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  spacing?: number;
  lineHeight?: number;
  upper?: boolean;
  /** shrink: the font gets smaller until the text fits the box */
  fit?: 'none' | 'shrink';
  padX?: number;

  // image and video
  src?: string;
  objectFit?: 'contain' | 'cover' | 'fill';
  loopVideo?: boolean;

  // list: the children are drawn once per row of the source
  source?: string;
  max?: number;
  gap?: number;
  vertical?: boolean;
  rowSize?: number;

  // ticker
  speed?: number;
  separator?: string;
  tickerMode?: 'crawl' | 'flip';
  flipSeconds?: number;

  // clock
  clock?: 'time' | 'countdown' | 'race' | 'stopwatch';
  clockFormat?: string;
  timezone?: string;
  /** countdown: to this time (HH:MM, HH:MM:SS or an ISO date) or these many seconds after the take ("+300") */
  target?: string;

  children?: GfxElement[];

  in: Anim;
  out: Anim;
  loop: { preset: LoopPreset; dur: number; delay: number };
  change: { preset: ChangePreset; dur: number };
}

export type FieldType = 'text' | 'longtext' | 'number' | 'image' | 'color' | 'toggle' | 'select' | 'team' | 'group' | 'list';
export interface GfxField {
  key: string;
  label: string;
  type: FieldType;
  default: string;
  options?: string[];
  hint?: string;
  /** the default in other languages: { esp: 'Resultados' } */
  i18n?: Record<string, string>;
}

/** A row (or rows) of the dashboard's data, found by a field: e.g. the team whose Code is {{team}}. */
export interface GfxSource {
  key: string;
  kind: 'sheet' | 'url' | 'title';
  sheet?: string;
  /** "Code" = "{{team}}"; empty column = every row */
  column?: string;
  value?: string;
  /** one row (an object) or all the rows that match (a list) */
  many?: boolean;
  sortBy?: string;
  limit?: number;
  /** which of the rows found, from 1 */
  row?: number;
  url?: string;
  /** a dot path in the JSON of the url */
  path?: string;
}

export interface GfxTemplate {
  id: string;
  name: string;
  category: string;
  width: number;
  height: number;
  /** default layer it goes on: a new graphic on the same layer takes the earlier one out */
  layer: number;
  /** seconds on air before it goes out by itself; 0 = until taken out */
  duration: number;
  /** out first, then in (sequential) or both at once (overlap) when replacing a graphic on the same layer */
  replace: 'sequential' | 'overlap';
  fields: GfxField[];
  sources: GfxSource[];
  elements: GfxElement[];
  /** ms: computed from the animations when saved */
  timing?: { in: number; out: number };
  updatedAt?: string;
  notes?: string;
}

/** What a graphic is drawn with: the values typed in, and the rows found for its sources. */
export interface GfxData {
  [key: string]: unknown;
}

// ---------- live ----------
/** language → field → value: only what differs from the main values */
export type LangValues = Record<string, Record<string, string>>;
/** a whole layer moved, sized or faded by its settings */
export interface LayerLook { x: number; y: number; scale: number; opacity: number; replace?: 'sequential' | 'overlap' }
export interface OnAir {
  token: string;
  rev: number;
  layer: number;
  itemId: string | null;
  playlistId: string | null;
  name: string;
  template: GfxTemplate;
  values: Record<string, string>;
  data: GfxData;
  /** on the operator's pages only: an output gets the values of its own language */
  lang?: LangValues;
  outputs?: string[] | null;
  ownOnly?: boolean;
  state: 'in' | 'out';
  /** server time (ms) of the take and of the out */
  at: number;
  outAt?: number;
  /** server time when it goes out by itself */
  autoOutAt?: number;
}
export interface ChannelView { channel: string; now: number; layers: OnAir[]; look?: Record<string, LayerLook>; width: number; height: number; off?: boolean }

export interface PlaylistItem {
  id: string;
  templateId: string;
  name: string;
  values: Record<string, string>;
  lang?: LangValues;
  /** only on these outputs; null = every output */
  outputs?: string[] | null;
  /** a language without a text of its own does not show it */
  ownOnly?: boolean;
  /** on air in one step with the item before it */
  together?: boolean;
  /** layer of its own; null = the template's */
  layer: number | null;
  /** seconds; null = the template's */
  duration: number | null;
  hotkey?: string;
  color?: string;
}
export interface Playlist {
  id: string;
  name: string;
  items: PlaylistItem[];
  /** auto: after an item's time the next one comes in by itself */
  mode: 'manual' | 'auto';
  loop: boolean;
  sort?: number;
}
export interface LayerDef {
  id: number; name: string;
  outputs?: string[] | null; keep?: boolean; takesOut?: number[]; duration?: number; replace?: 'sequential' | 'overlap';
  x?: number; y?: number; scale?: number; opacity?: number;
}
export interface ChannelDef { id: string; name: string; width: number; height: number; lang?: string; vmix?: string; off?: boolean }
