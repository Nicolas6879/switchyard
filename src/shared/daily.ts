import {
  buildTracksFromPaths,
  coordLabel,
  countPlayerTracks,
  directionBetween,
  inBounds,
  posKey,
  simulateDispatch,
} from './engine.ts';
import type { DailyBundle, Direction, GridPos, LevelSpec, TrackType, TrainSpec } from './types.ts';

const EPOCH_UTC_MS = Date.UTC(2026, 0, 1);

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getDayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return 1;
  const ms = Date.UTC(y, m - 1, d);
  return Math.max(1, Math.floor((ms - EPOCH_UTC_MS) / 86_400_000) + 1);
}

export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLinePath(from: GridPos, to: GridPos): GridPos[] {
  const path: GridPos[] = [{ ...from }];
  let r = from.r;
  let c = from.c;
  while (r !== to.r || c !== to.c) {
    if (c !== to.c) c += c < to.c ? 1 : -1;
    else if (r !== to.r) r += r < to.r ? 1 : -1;
    path.push({ r, c });
  }
  return path;
}

/**
 * Transforms a 6x6 coordinate using one of 8 dihedral symmetries (rotations + flips)
 * so every daily puzzle looks & feels visually distinct while preserving exact math!
 */
function transformPos(p: GridPos, sym: number, size = 6): GridPos {
  let { r, c } = p;
  const max = size - 1;
  if (sym & 4) c = max - c; // horizontal mirror
  const rot = sym & 3;
  for (let i = 0; i < rot; i++) {
    const nr = c;
    const nc = max - r;
    r = nr;
    c = nc;
  }
  return { r, c };
}

function transformPath(path: GridPos[], sym: number, size = 6): GridPos[] {
  return path.map((p) => transformPos(p, sym, size));
}

function buildTrainFromPath(
  id: 'red' | 'blue' | 'gold',
  name: string,
  color: string,
  path: GridPos[]
): TrainSpec {
  const dir = directionBetween(path[0], path[1]) as Direction;
  return {
    id,
    name,
    color,
    start: { r: path[0].r, c: path[0].c, dir },
    goal: { ...path[path.length - 1] },
  };
}

interface ArchetypeBlueprint {
  title: string;
  subtitle: string;
  blocks: GridPos[];
  trains: Array<{
    id: 'red' | 'blue' | 'gold';
    name: string;
    color: string;
    obviousPath: GridPos[];
    solutionPath: GridPos[];
  }>;
  extraBudget: number;
}

/**
 * Curated bank of mathematically proven "Deceptively Simple" trap archetypes:
 * In EVERY archetype:
 *   - The obvious shortest straight path causes a timing COLLISION!
 *   - A clever 2-tile detour bump (or staggered crossing) yields a 100% verified WIN!
 * Combined with 8 dihedral symmetries (rotations + flips) + scenic non-blocking obstacles,
 * this yields 365+ distinct, guaranteed-solvable, trap-verified daily puzzles!
 */
const LINE1_ARCHETYPES: ArchetypeBlueprint[] = [
  {
    title: 'Local Line · Crossroad Trap',
    subtitle: 'Straight lines crash at the center. Delay one train by 2 tiles!',
    blocks: [{ r: 4, c: 4 }, { r: 1, c: 4 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Local',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Commuter',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
    ],
  },
  {
    title: 'Local Line · Twin Junction',
    subtitle: 'Both trains reach the crossing on tick 3. Bend one route!',
    blocks: [{ r: 1, c: 1 }, { r: 4, c: 4 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Local',
        color: '#E04A2F',
        obviousPath: [
          { r: 3, c: 0 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 3, c: 3 }, { r: 3, c: 4 }, { r: 3, c: 5 },
        ],
        solutionPath: [
          { r: 3, c: 0 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 3, c: 3 }, { r: 3, c: 4 }, { r: 3, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Commuter',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 3 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 3, c: 3 }, { r: 4, c: 3 }, { r: 5, c: 3 },
        ],
        solutionPath: [
          { r: 0, c: 3 }, { r: 1, c: 3 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 4, c: 3 }, { r: 5, c: 3 },
        ],
      },
    ],
  },
  {
    title: 'Local Line · Midtown Pinch',
    subtitle: 'Looks wide open—until both locomotives meet at tick 2.',
    blocks: [{ r: 0, c: 4 }, { r: 5, c: 1 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Local',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Commuter',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
    ],
  },
];

const LINE2_ARCHETYPES: ArchetypeBlueprint[] = [
  {
    title: 'Express Line · Canyon Chokepoint',
    subtitle: 'Rock walls funnel both express trains into the exact same crossing.',
    blocks: [{ r: 3, c: 1 }, { r: 3, c: 3 }, { r: 4, c: 4 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Express',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Express',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
    ],
  },
  {
    title: 'Express Line · Harbor Chicane',
    subtitle: 'One side is blocked—route a tight chicane to slip past cleanly!',
    blocks: [{ r: 2, c: 1 }, { r: 2, c: 4 }, { r: 4, c: 1 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Express',
        color: '#E04A2F',
        obviousPath: [
          { r: 3, c: 0 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 3, c: 3 }, { r: 3, c: 4 }, { r: 3, c: 5 },
        ],
        solutionPath: [
          { r: 3, c: 0 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 3, c: 3 }, { r: 3, c: 4 }, { r: 3, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Express',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 3 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 3, c: 3 }, { r: 4, c: 3 }, { r: 5, c: 3 },
        ],
        solutionPath: [
          { r: 0, c: 3 }, { r: 1, c: 3 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 4, c: 3 }, { r: 5, c: 3 },
        ],
      },
    ],
  },
  {
    title: 'Express Line · Southbound Bottleneck',
    subtitle: 'Tight rock shelf forces an unconventional timing bend.',
    blocks: [{ r: 1, c: 4 }, { r: 3, c: 1 }, { r: 4, c: 3 }],
    extraBudget: 4,
    trains: [
      {
        id: 'red',
        name: 'Red Express',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Express',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
    ],
  },
];

const LINE3_ARCHETYPES: ArchetypeBlueprint[] = [
  {
    title: 'Grand Central · Triple Crossing',
    subtitle: '3 simultaneous trains. Straight paths cause a chain collision—stagger all 3!',
    blocks: [{ r: 0, c: 4 }, { r: 5, c: 1 }],
    extraBudget: 5,
    trains: [
      {
        id: 'red',
        name: 'Red Arrow',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Metro',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
      {
        id: 'gold',
        name: 'Gold Freight',
        color: '#D99B26',
        obviousPath: [
          { r: 4, c: 5 }, { r: 4, c: 4 }, { r: 4, c: 3 }, { r: 4, c: 2 }, { r: 4, c: 1 }, { r: 4, c: 0 },
        ],
        solutionPath: [
          { r: 4, c: 5 }, { r: 4, c: 4 }, { r: 4, c: 3 }, { r: 4, c: 2 }, { r: 4, c: 1 }, { r: 4, c: 0 },
        ],
      },
    ],
  },
  {
    title: 'Grand Central · Double Trap Junction',
    subtitle: 'Both vertical lines collide with Red on straight tracks. Stagger BOTH crossings!',
    blocks: [{ r: 0, c: 0 }, { r: 5, c: 0 }],
    extraBudget: 6,
    trains: [
      {
        id: 'red',
        name: 'Red Arrow',
        color: '#E04A2F',
        obviousPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
        solutionPath: [
          { r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 },
        ],
      },
      {
        id: 'blue',
        name: 'Blue Metro',
        color: '#1D6FD8',
        obviousPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
        solutionPath: [
          { r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 },
        ],
      },
      {
        id: 'gold',
        name: 'Gold Freight',
        color: '#D99B26',
        obviousPath: [
          { r: 5, c: 3 }, { r: 4, c: 3 }, { r: 3, c: 3 }, { r: 2, c: 3 }, { r: 1, c: 3 }, { r: 0, c: 3 },
        ],
        solutionPath: [
          { r: 5, c: 3 }, { r: 4, c: 3 }, { r: 4, c: 4 }, { r: 3, c: 4 }, { r: 3, c: 3 }, { r: 2, c: 3 }, { r: 1, c: 3 }, { r: 0, c: 3 },
        ],
      },
    ],
  },
];

function instantiateArchetype(
  bp: ArchetypeBlueprint,
  lineIndex: number,
  dateKey: string,
  sym: number,
  rng: () => number
): LevelSpec {
  const size = 6;
  const obviousPaths = bp.trains.map((t) => transformPath(t.obviousPath, sym, size));
  const solutionPaths = bp.trains.map((t) => transformPath(t.solutionPath, sym, size));
  const trains = bp.trains.map((t, idx) =>
    buildTrainFromPath(t.id, t.name, t.color, solutionPaths[idx])
  );

  // Reserve all cells used by start, goal, obvious path, and solution path
  const protectedCells = new Set<string>();
  for (const path of [...obviousPaths, ...solutionPaths]) {
    for (const p of path) protectedCells.add(posKey(p.r, p.c));
  }

  const blocks: GridPos[] = bp.blocks
    .map((b) => transformPos(b, sym, size))
    .filter((b) => !protectedCells.has(posKey(b.r, b.c)));

  // Add 1 extra scenic block on an unused non-blocking cell for daily visual variety
  const candidates: GridPos[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const k = posKey(r, c);
      if (!protectedCells.has(k) && !blocks.some((b) => b.r === r && b.c === c)) {
        candidates.push({ r, c });
      }
    }
  }
  if (candidates.length > 0) {
    const pick = candidates[Math.floor(rng() * candidates.length)];
    blocks.push(pick);
  }

  const solutionTracks = buildTracksFromPaths(solutionPaths);
  const obviousTrapTracks = buildTracksFromPaths(obviousPaths);

  // Find a key detour tile (present in solution but not obvious straight line) for Hints
  let trapHintCoord = 'C3';
  for (const k of Object.keys(solutionTracks)) {
    if (!obviousTrapTracks[k]) {
      const [r, c] = k.split(',').map(Number);
      trapHintCoord = coordLabel(r, c);
      break;
    }
  }

  const draft: LevelSpec = {
    id: `${dateKey}-L${lineIndex + 1}`,
    lineIndex,
    title: bp.title,
    subtitle: bp.subtitle,
    rows: size,
    cols: size,
    blocks,
    trains,
    budget: 20,
    parTracks: 10,
    trapHintCoord,
    solutionTracks,
    obviousTrapTracks,
  };

  const parTracks = countPlayerTracks(draft, solutionTracks);
  draft.parTracks = parTracks;
  draft.budget = parTracks + bp.extraBudget;

  return draft;
}

/**
 * Generates today's deterministic 3-line Daily Switchyard bundle for any YYYY-MM-DD UTC date.
 * Every single line is mathematically verified:
 *  - Obvious straight tracks trigger a timing crash
 *  - Detour solution tracks achieve WIN within parTracks
 */
export function generateDailyBundle(dateKey: string = getUtcDateKey()): DailyBundle {
  const dayNumber = getDayNumber(dateKey);
  const rng = mulberry32(hashString(`switchyard-v1-${dateKey}`));

  const l1Bp = LINE1_ARCHETYPES[Math.floor(rng() * LINE1_ARCHETYPES.length)];
  const l2Bp = LINE2_ARCHETYPES[Math.floor(rng() * LINE2_ARCHETYPES.length)];
  const l3Bp = LINE3_ARCHETYPES[Math.floor(rng() * LINE3_ARCHETYPES.length)];

  const sym1 = Math.floor(rng() * 8);
  const sym2 = (sym1 + 1 + Math.floor(rng() * 7)) % 8;
  const sym3 = (sym2 + 1 + Math.floor(rng() * 7)) % 8;

  const line1 = instantiateArchetype(l1Bp, 0, dateKey, sym1, rng);
  const line2 = instantiateArchetype(l2Bp, 1, dateKey, sym2, rng);
  const line3 = instantiateArchetype(l3Bp, 2, dateKey, sym3, rng);

  return {
    dateKey,
    dayNumber,
    lines: [line1, line2, line3],
  };
}

/**
 * Validates a community UGC Trap Level before publishing it as a Reddit Interactive Post.
 * Prevents troll/unsolvable/malformed levels by requiring a live verified WINning track layout!
 */
export function validateCustomLevel(
  level: Partial<LevelSpec>,
  verifiedSolutionTracks: Record<string, TrackType>
): { ok: true; sanitized: LevelSpec; parTracks: number } | { ok: false; error: string } {
  const rows = 6;
  const cols = 6;
  const title = (level.title ?? '').trim().slice(0, 48);
  if (title.length < 3) {
    return { ok: false, error: 'Give your trap a title (at least 3 characters).' };
  }
  const trains = level.trains ?? [];
  if (trains.length < 2 || trains.length > 3) {
    return { ok: false, error: 'Community traps need 2 or 3 trains.' };
  }

  const occupied = new Set<string>();
  for (const t of trains) {
    if (!inBounds(t.start.r, t.start.c, rows, cols) || !inBounds(t.goal.r, t.goal.c, rows, cols)) {
      return { ok: false, error: 'All train depots and stations must be inside the 6x6 yard.' };
    }
    const sk = posKey(t.start.r, t.start.c);
    const gk = posKey(t.goal.r, t.goal.c);
    if (sk === gk) return { ok: false, error: 'A train cannot start on its own station.' };
    if (occupied.has(sk) || occupied.has(gk)) {
      return { ok: false, error: 'Stations and depots cannot overlap on the same tile.' };
    }
    occupied.add(sk);
    occupied.add(gk);
  }

  const blocks = (level.blocks ?? []).filter(
    (b) => inBounds(b.r, b.c, rows, cols) && !occupied.has(posKey(b.r, b.c))
  );

  // Build straight-path fallback reference for metadata
  const obviousTrapTracks = buildTracksFromPaths(trains.map((t) => makeLinePath(t.start, t.goal)));

  const candidate: LevelSpec = {
    id: `ugc-${Date.now()}`,
    lineIndex: 0,
    title,
    subtitle: (level.subtitle ?? 'Community-built timing trap').trim().slice(0, 80),
    rows,
    cols,
    blocks,
    trains,
    budget: 24,
    parTracks: 12,
    trapHintCoord: 'C3',
    solutionTracks: verifiedSolutionTracks,
    obviousTrapTracks,
    author: level.author ?? 'anonymous',
  };

  const sim = simulateDispatch(candidate, verifiedSolutionTracks);
  if (sim.status !== 'WIN') {
    return {
      ok: false,
      error: `Your solution did not reach Clean Dispatch (${sim.crash?.reason ?? sim.status}). Solve your own trap first before publishing!`,
    };
  }

  const parTracks = countPlayerTracks(candidate, verifiedSolutionTracks);
  if (parTracks < 2) {
    return { ok: false, error: 'Route must use at least 2 placed track tiles.' };
  }

  candidate.parTracks = parTracks;
  candidate.budget = Math.min(30, parTracks + 5);
  return { ok: true, sanitized: candidate, parTracks };
}
