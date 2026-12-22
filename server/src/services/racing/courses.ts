// Course templates: turn "windward-leeward, 3 laps, gate" into the ordered list of course points.
// Pure functions so the admin can offer templates and tests can check the sequences.

export type Rounding = 'port' | 'starboard' | null;
export type PointKind = 'start_line' | 'mark' | 'gate' | 'finish_line';

export interface PointRow {
  kind: PointKind;
  label: string;
  short_name: string;
  mark_a_id: number;
  mark_b_id: number | null;
  rounding: Rounding;
}

export interface RoleDef {
  key: string;
  label: string;
  pair?: boolean; // needs two elements (a line or a gate)
}

export interface TemplateDef {
  id: string;
  label: string;
  description: string;
  roles: RoleDef[];
  options: { laps: boolean; finishAfterGate: boolean };
}

const START: RoleDef = { key: 'start', label: 'Start line (pin and committee boat)', pair: true };
const FINISH: RoleDef = { key: 'finish', label: 'Finish line (can be the start line)', pair: true };
const GATE: RoleDef = { key: 'gate', label: 'Leeward gate (left and right buoy)', pair: true };

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'windward_leeward',
    label: 'Windward-leeward with gate',
    description: 'Start, windward mark, leeward gate, repeated for every lap, finish. The most common course for fleet racing.',
    roles: [START, { key: 'm1', label: 'Windward mark (M1)' }, GATE, FINISH],
    options: { laps: true, finishAfterGate: true },
  },
  {
    id: 'windward_leeward_single',
    label: 'Windward-leeward with one leeward mark',
    description: 'Like the gate course but boats round a single leeward mark.',
    roles: [START, { key: 'm1', label: 'Windward mark (M1)' }, { key: 'leeward', label: 'Leeward mark' }, FINISH],
    options: { laps: true, finishAfterGate: true },
  },
  {
    id: 'trapezoid',
    label: 'Olympic trapezoid',
    description: 'Outer loop once (M1, M2, M3, gate), then windward-leeward laps. Reaches in the first loop.',
    roles: [START, { key: 'm1', label: 'Windward mark (M1)' }, { key: 'm2', label: 'Wing mark 1 (M2)' }, { key: 'm3', label: 'Wing mark 2 (M3)' }, GATE, FINISH],
    options: { laps: true, finishAfterGate: true },
  },
  {
    id: 'triangle',
    label: 'Triangle',
    description: 'Start, M1, M2, M3 repeated for every lap, finish. Mostly reaching legs.',
    roles: [START, { key: 'm1', label: 'Mark 1' }, { key: 'm2', label: 'Mark 2' }, { key: 'm3', label: 'Mark 3' }, FINISH],
    options: { laps: true, finishAfterGate: false },
  },
];

export interface BuildInput {
  template: string;
  laps: number;
  finishAfterGate?: boolean;
  rounding?: Rounding; // side on which marks are left; null = either side
  elements: Record<string, number | [number, number]>; // role key -> element id (or [a, b] for lines and gates)
}

const pair = (v: number | [number, number] | undefined, what: string): [number, number] => {
  if (!Array.isArray(v) || !v[0] || !v[1]) throw new Error(`${what}: choose two elements`);
  return [v[0], v[1]];
};
const single = (v: number | [number, number] | undefined, what: string): number => {
  if (typeof v !== 'number' || !v) throw new Error(`${what}: choose an element`);
  return v;
};

/** Ordered course points for a template. */
export function buildCourse(input: BuildInput): PointRow[] {
  const def = TEMPLATES.find((t) => t.id === input.template);
  if (!def) throw new Error('Unknown template');
  const laps = Math.max(1, Math.min(20, Math.floor(input.laps || 1)));
  const rounding = input.rounding ?? null;
  const rows: PointRow[] = [];
  const seen = new Map<string, number>();
  const name = (base: string) => {
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  };
  const mark = (key: string, label: string, short: string) => {
    rows.push({ kind: 'mark', label: name(label), short_name: short, mark_a_id: single(input.elements[key], label), mark_b_id: null, rounding });
  };
  const gate = (label = 'Gate', short = 'G') => {
    const [a, b] = pair(input.elements.gate, 'Leeward gate');
    rows.push({ kind: 'gate', label: name(label), short_name: short, mark_a_id: a, mark_b_id: b, rounding: null });
  };
  const line = (kind: 'start_line' | 'finish_line', key: string, label: string, short: string) => {
    const [a, b] = pair(input.elements[key], label);
    rows.push({ kind, label, short_name: short, mark_a_id: a, mark_b_id: b, rounding: null });
  };
  const needGateAfterLast = input.finishAfterGate === true && def.options.finishAfterGate;

  line('start_line', 'start', 'Start', 'S');
  switch (def.id) {
    case 'windward_leeward':
    case 'windward_leeward_single': {
      const lee = def.id === 'windward_leeward' ? () => gate() : () => mark('leeward', 'Leeward mark', 'L');
      for (let lap = 1; lap <= laps; lap++) {
        mark('m1', 'Mark 1', 'M1');
        if (lap < laps || needGateAfterLast) lee();
      }
      break;
    }
    case 'trapezoid': {
      mark('m1', 'Mark 1', 'M1');
      mark('m2', 'Mark 2', 'M2');
      mark('m3', 'Mark 3', 'M3');
      gate();
      for (let lap = 2; lap <= laps; lap++) {
        mark('m1', 'Mark 1', 'M1');
        if (lap < laps || needGateAfterLast) gate();
      }
      if (laps === 1 && !needGateAfterLast) rows.pop(); // a single outer loop may finish straight from M3
      break;
    }
    case 'triangle': {
      for (let lap = 1; lap <= laps; lap++) {
        mark('m1', 'Mark 1', 'M1');
        mark('m2', 'Mark 2', 'M2');
        mark('m3', 'Mark 3', 'M3');
      }
      break;
    }
  }
  line('finish_line', 'finish', 'Finish', 'F');
  return rows;
}
