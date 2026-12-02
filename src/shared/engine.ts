import type {
  CrashInfo,
  Direction,
  GridPos,
  LevelSpec,
  NearMissEvent,
  SimFrame,
  SimulationResult,
  TrackType,
  TrainFrameState,
  TrainId,
} from './types.ts';

export const GRID_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export const DIR_DELTA: Record<Direction, GridPos> = {
  N: { r: -1, c: 0 },
  E: { r: 0, c: 1 },
  S: { r: 1, c: 0 },
  W: { r: 0, c: -1 },
};

export const OPPOSITE_DIR: Record<Direction, Direction> = {
  N: 'S',
  E: 'W',
  S: 'N',
  W: 'E',
};

export function posKey(r: number, c: number): string {
  return `${r},${c}`;
}

export function parsePosKey(key: string): GridPos | null {
  const parts = key.split(',');
  if (parts.length !== 2) return null;
  const r = Number(parts[0]);
  const c = Number(parts[1]);
  if (!Number.isInteger(r) || !Number.isInteger(c)) return null;
  return { r, c };
}

export function coordLabel(r: number, c: number): string {
  const colChar = GRID_COLS[c] ?? '?';
  return `${colChar}${r + 1}`;
}

export function inBounds(r: number, c: number, rows: number, cols: number): boolean {
  return r >= 0 && r < rows && c >= 0 && c < cols;
}

/**
 * Given a track tile and the side from which a train ENTERS that tile
 * (which is OPPOSITE of the train's travel direction), returns the side
 * through which the train EXITS (its new travel direction), or null if it derails.
 */
export function routeThroughTrack(track: TrackType, travelDir: Direction): Direction | null {
  const enterFrom = OPPOSITE_DIR[travelDir];
  switch (track) {
    case 'H':
      if (enterFrom === 'W') return 'E';
      if (enterFrom === 'E') return 'W';
      return null;
    case 'V':
      if (enterFrom === 'N') return 'S';
      if (enterFrom === 'S') return 'N';
      return null;
    case 'NE':
      if (enterFrom === 'N') return 'E';
      if (enterFrom === 'E') return 'N';
      return null;
    case 'NW':
      if (enterFrom === 'N') return 'W';
      if (enterFrom === 'W') return 'N';
      return null;
    case 'SE':
      if (enterFrom === 'S') return 'E';
      if (enterFrom === 'E') return 'S';
      return null;
    case 'SW':
      if (enterFrom === 'S') return 'W';
      if (enterFrom === 'W') return 'S';
      return null;
    case 'CROSS':
      // Diamond crossing: trains always go straight through!
      return travelDir;
    default:
      return null;
  }
}

/**
 * Given two distinct port directions on a tile (e.g. 'W' and 'N'),
 * returns the exact TrackType connecting them (or merges into 'CROSS' when overlapping perpendiculars).
 */
export function trackForPorts(a: Direction, b: Direction, existing?: TrackType): TrackType {
  const pair = [a, b].sort().join('');
  let next: TrackType = 'H';
  switch (pair) {
    case 'EW':
      next = 'H';
      break;
    case 'NS':
      next = 'V';
      break;
    case 'EN':
      next = 'NE';
      break;
    case 'NW':
      next = 'NW';
      break;
    case 'ES':
      next = 'SE';
      break;
    case 'SW':
      next = 'SW';
      break;
    default:
      next = 'H';
  }
  if (
    (existing === 'H' && next === 'V') ||
    (existing === 'V' && next === 'H') ||
    existing === 'CROSS'
  ) {
    return 'CROSS';
  }
  return next;
}

export function directionBetween(from: GridPos, to: GridPos): Direction | null {
  const dr = to.r - from.r;
  const dc = to.c - from.c;
  if (dr === -1 && dc === 0) return 'N';
  if (dr === 1 && dc === 0) return 'S';
  if (dr === 0 && dc === 1) return 'E';
  if (dr === 0 && dc === -1) return 'W';
  return null;
}

export const CYCLE_ORDER: TrackType[] = ['H', 'V', 'SE', 'SW', 'NW', 'NE', 'CROSS'];

export function nextTrackRotation(current: TrackType): TrackType {
  const idx = CYCLE_ORDER.indexOf(current);
  if (idx === -1) return 'H';
  return CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
}

export function isFixedCell(level: LevelSpec, r: number, c: number): boolean {
  if (level.blocks.some((b) => b.r === r && b.c === c)) return true;
  if (level.trains.some((t) => (t.start.r === r && t.start.c === c) || (t.goal.r === r && t.goal.c === c))) {
    return true;
  }
  if (level.fixedTracks && level.fixedTracks[posKey(r, c)]) return true;
  return false;
}

export function countPlayerTracks(level: LevelSpec, playerTracks: Record<string, TrackType>): number {
  let count = 0;
  for (const [k, v] of Object.entries(playerTracks)) {
    if (!v || v === 'EMPTY' || v === 'BLOCK') continue;
    const p = parsePosKey(k);
    if (!p || !inBounds(p.r, p.c, level.rows, level.cols)) continue;
    if (isFixedCell(level, p.r, p.c)) continue;
    count++;
  }
  return count;
}

/**
 * Deterministic tick-exact railway simulation engine.
 * Detects:
 *  - Same-tile simultaneous collisions ('COLLISION')
 *  - Head-on edge swaps ('HEAD_ON')
 *  - Missing/mismatched track derailments ('DERAIL')
 *  - Entering wrong-color stations/launchpads ('WRONG_STATION')
 *  - Infinite loops ('TIMEOUT_LOOP')
 *  - Exact 1-tick crossing near-misses ('nearMisses')
 */
export function simulateDispatch(
  level: LevelSpec,
  playerTracks: Record<string, TrackType>,
  opts: { crashesBefore?: number; hintsUsed?: number; maxTicks?: number } = {}
): SimulationResult {
  const maxTicks = opts.maxTicks ?? 48;
  const crashesBefore = Math.max(0, opts.crashesBefore ?? 0);
  const hintsUsed = Math.max(0, opts.hintsUsed ?? 0);
  const tracksUsed = countPlayerTracks(level, playerTracks);
  const budgetExceeded = tracksUsed > level.budget;

  const blockSet = new Set(level.blocks.map((b) => posKey(b.r, b.c)));
  const startOwner = new Map<string, TrainId>();
  const goalOwner = new Map<string, TrainId>();
  for (const t of level.trains) {
    startOwner.set(posKey(t.start.r, t.start.c), t.id);
    goalOwner.set(posKey(t.goal.r, t.goal.c), t.id);
  }

  const getTrack = (r: number, c: number): TrackType => {
    const k = posKey(r, c);
    if (blockSet.has(k)) return 'BLOCK';
    if (level.fixedTracks && level.fixedTracks[k]) return level.fixedTracks[k];
    return playerTracks[k] ?? 'EMPTY';
  };

  let current: TrainFrameState[] = level.trains.map((t) => ({
    id: t.id,
    color: t.color,
    r: t.start.r,
    c: t.start.c,
    fromR: t.start.r,
    fromC: t.start.c,
    dir: t.start.dir,
    arrived: false,
    crashed: false,
  }));

  const frames: SimFrame[] = [{ tick: 0, trains: current.map((t) => ({ ...t })) }];
  const visitLog = new Map<string, Array<{ id: TrainId; tick: number }>>();
  const nearMisses: NearMissEvent[] = [];
  const nearMissSeen = new Set<string>();

  for (const t of current) {
    visitLog.set(posKey(t.r, t.c), [{ id: t.id, tick: 0 }]);
  }

  const makeFail = (crash: CrashInfo, nextStates: TrainFrameState[]): SimulationResult => {
    frames.push({ tick: crash.tick, trains: nextStates });
    return {
      status: crash.kind,
      frames,
      crash,
      nearMisses,
      tracksUsed,
      parTracks: level.parTracks,
      budget: level.budget,
      budgetExceeded,
      score: 0,
      medal: 'NONE',
    };
  };

  for (let tick = 1; tick <= maxTicks; tick++) {
    const nextStates: TrainFrameState[] = [];
    let firstError: CrashInfo | null = null;

    for (let i = 0; i < current.length; i++) {
      const tr = current[i];
      if (tr.arrived) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c });
        continue;
      }

      const delta = DIR_DELTA[tr.dir];
      const nr = tr.r + delta.r;
      const nc = tr.c + delta.c;

      if (!inBounds(nr, nc, level.rows, level.cols)) {
        const crashedState: TrainFrameState = {
          ...tr,
          fromR: tr.r,
          fromC: tr.c,
          r: tr.r,
          c: tr.c,
          crashed: true,
        };
        nextStates.push(crashedState);
        if (!firstError) {
          firstError = {
            r: tr.r,
            c: tr.c,
            coord: coordLabel(tr.r, tr.c),
            tick,
            kind: 'DERAIL',
            reason: `${tr.id.toUpperCase()} train ran off the yard past ${coordLabel(tr.r, tr.c)} on tick ${tick}.`,
            trains: [tr.id],
          };
        }
        continue;
      }

      const k = posKey(nr, nc);
      const goalFor = goalOwner.get(k);
      if (goalFor) {
        if (goalFor === tr.id) {
          nextStates.push({
            ...tr,
            fromR: tr.r,
            fromC: tr.c,
            r: nr,
            c: nc,
            arrived: true,
          });
          continue;
        }
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, crashed: true });
        if (!firstError) {
          firstError = {
            r: nr,
            c: nc,
            coord: coordLabel(nr, nc),
            tick,
            kind: 'WRONG_STATION',
            reason: `${tr.id.toUpperCase()} train entered ${goalFor.toUpperCase()}'s station at ${coordLabel(nr, nc)}!`,
            trains: [tr.id],
          };
        }
        continue;
      }

      const startFor = startOwner.get(k);
      if (startFor && startFor !== tr.id) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, crashed: true });
        if (!firstError) {
          firstError = {
            r: nr,
            c: nc,
            coord: coordLabel(nr, nc),
            tick,
            kind: 'WRONG_STATION',
            reason: `${tr.id.toUpperCase()} train crashed into ${startFor.toUpperCase()}'s depot at ${coordLabel(nr, nc)}!`,
            trains: [tr.id],
          };
        }
        continue;
      }

      const track = getTrack(nr, nc);
      const exitDir = routeThroughTrack(track, tr.dir);
      if (!exitDir) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, crashed: true });
        if (!firstError) {
          const msg =
            track === 'BLOCK'
              ? `${tr.id.toUpperCase()} train hit a closed barricade at ${coordLabel(nr, nc)} (tick ${tick}).`
              : track === 'EMPTY'
                ? `${tr.id.toUpperCase()} train derailed — missing rail at ${coordLabel(nr, nc)} (tick ${tick}).`
                : `${tr.id.toUpperCase()} train derailed — misaligned rail at ${coordLabel(nr, nc)} (tick ${tick}).`;
          firstError = {
            r: nr,
            c: nc,
            coord: coordLabel(nr, nc),
            tick,
            kind: 'DERAIL',
            reason: msg,
            trains: [tr.id],
          };
        }
        continue;
      }

      nextStates.push({
        ...tr,
        fromR: tr.r,
        fromC: tr.c,
        r: nr,
        c: nc,
        dir: exitDir,
      });
    }

    // Check same-tile simultaneous collisions BEFORE derail reporting when trains actually collide
    const occupancy = new Map<string, TrainFrameState[]>();
    for (const s of nextStates) {
      const k = posKey(s.r, s.c);
      const list = occupancy.get(k) ?? [];
      list.push(s);
      occupancy.set(k, list);
    }

    for (const [k, occupants] of occupancy.entries()) {
      const activeOccupants = occupants.filter((o) => {
        const prev = current.find((p) => p.id === o.id);
        return prev && !prev.arrived;
      });
      if (activeOccupants.length >= 2) {
        for (const o of activeOccupants) o.crashed = true;
        const p = parsePosKey(k)!;
        const ids = activeOccupants.map((o) => o.id);
        return makeFail(
          {
            r: p.r,
            c: p.c,
            coord: coordLabel(p.r, p.c),
            tick,
            kind: 'COLLISION',
            reason: `CRASH at ${coordLabel(p.r, p.c)} on tick ${tick}! Add a 1–2 tile detour to stagger timing.`,
            trains: ids,
          },
          nextStates
        );
      }
    }

    // Check head-on edge swaps (A: P->Q while B: Q->P on the same tick)
    for (let i = 0; i < nextStates.length; i++) {
      for (let j = i + 1; j < nextStates.length; j++) {
        const a = nextStates[i];
        const b = nextStates[j];
        const prevA = current[i];
        const prevB = current[j];
        if (prevA.arrived || prevB.arrived) continue;
        if (a.r === prevB.r && a.c === prevB.c && b.r === prevA.r && b.c === prevA.c) {
          a.crashed = true;
          b.crashed = true;
          return makeFail(
            {
              r: a.r,
              c: a.c,
              coord: coordLabel(a.r, a.c),
              tick,
              kind: 'HEAD_ON',
              reason: `HEAD-ON collision between ${a.id.toUpperCase()} & ${b.id.toUpperCase()} near ${coordLabel(a.r, a.c)} on tick ${tick}!`,
              trains: [a.id, b.id],
            },
            nextStates
          );
        }
      }
    }

    if (firstError) {
      return makeFail(firstError, nextStates);
    }

    // Record visit log & detect thrilling 1-tick near-misses!
    for (const s of nextStates) {
      const prev = current.find((p) => p.id === s.id);
      if (prev && prev.arrived) continue;
      const k = posKey(s.r, s.c);
      const prior = visitLog.get(k) ?? [];
      for (const v of prior) {
        if (v.id !== s.id && tick - v.tick >= 1 && tick - v.tick <= 2) {
          const nmKey = `${k}:${v.id}:${s.id}:${tick}`;
          if (!nearMissSeen.has(nmKey)) {
            nearMissSeen.add(nmKey);
            nearMisses.push({
              r: s.r,
              c: s.c,
              coord: coordLabel(s.r, s.c),
              tick,
              trains: [v.id, s.id],
            });
          }
        }
      }
      prior.push({ id: s.id, tick });
      visitLog.set(k, prior);
    }

    frames.push({ tick, trains: nextStates.map((s) => ({ ...s })) });
    current = nextStates;

    if (current.every((s) => s.arrived)) {
      const extraTracks = Math.max(0, tracksUsed - level.parTracks);
      const rawScore =
        1000 -
        extraTracks * 45 -
        crashesBefore * 55 -
        hintsUsed * 80 +
        (nearMisses.length > 0 ? 40 : 0);
      const score = Math.max(150, Math.min(1000, rawScore));
      const medal =
        !budgetExceeded && tracksUsed <= level.parTracks && hintsUsed === 0
          ? 'GOLD'
          : !budgetExceeded && tracksUsed <= level.parTracks + 2
            ? 'SILVER'
            : 'BRONZE';

      return {
        status: 'WIN',
        frames,
        nearMisses,
        tracksUsed,
        parTracks: level.parTracks,
        budget: level.budget,
        budgetExceeded,
        score,
        medal,
      };
    }
  }

  const stuck = current.find((s) => !s.arrived) ?? current[0];
  return makeFail(
    {
      r: stuck.r,
      c: stuck.c,
      coord: coordLabel(stuck.r, stuck.c),
      tick: maxTicks,
      kind: 'TIMEOUT_LOOP',
      reason: `Train ${stuck.id.toUpperCase()} got trapped in a loop near ${coordLabel(stuck.r, stuck.c)}!`,
      trains: [stuck.id],
    },
    current.map((s) => ({ ...s, crashed: !s.arrived }))
  );
}

/**
 * Helper: convert an ordered cell path (including start & goal) into a TrackType map.
 */
export function buildTracksFromPaths(
  paths: GridPos[][],
  existing: Record<string, TrackType> = {}
): Record<string, TrackType> {
  const map: Record<string, TrackType> = { ...existing };
  for (const path of paths) {
    for (let i = 1; i < path.length - 1; i++) {
      const prev = path[i - 1];
      const cur = path[i];
      const next = path[i + 1];
      const d1 = directionBetween(cur, prev);
      const d2 = directionBetween(cur, next);
      if (!d1 || !d2 || d1 === d2) continue;
      const k = posKey(cur.r, cur.c);
      map[k] = trackForPorts(d1, d2, map[k]);
    }
  }
  return map;
}

/**
 * Bridges fast mouse/touch pointer jumps (diagonal corners or skipped cells) into
 * clean orthogonal steps while avoiding blocked tiles when possible.
 */
export function expandOrthogonalStep(
  level: LevelSpec,
  from: GridPos,
  to: GridPos
): GridPos[] {
  const steps: GridPos[] = [];
  let cur = { ...from };
  const isBlocked = (r: number, c: number) => level.blocks.some((b) => b.r === r && b.c === c);

  let guard = 0;
  while ((cur.r !== to.r || cur.c !== to.c) && guard < 12) {
    guard++;
    const dr = to.r - cur.r;
    const dc = to.c - cur.c;
    const candR: GridPos | null = dr !== 0 ? { r: cur.r + Math.sign(dr), c: cur.c } : null;
    const candC: GridPos | null = dc !== 0 ? { r: cur.r, c: cur.c + Math.sign(dc) } : null;

    let pick: GridPos | null = null;
    if (candR && candC) {
      // Diagonal jump: prefer the non-blocked intermediate cell
      if (!isBlocked(candR.r, candR.c) && isBlocked(candC.r, candC.c)) pick = candR;
      else if (!isBlocked(candC.r, candC.c) && isBlocked(candR.r, candR.c)) pick = candC;
      else pick = Math.abs(dc) >= Math.abs(dr) ? candC : candR;
    } else {
      pick = candR ?? candC;
    }

    if (!pick) break;
    steps.push(pick);
    cur = pick;
  }
  return steps;
}

/**
 * Finds an adjacent port on an already-placed track or fixed depot/station that points into `cell`,
 * so dragging starting from an empty tile seamlessly snaps to the track/depot right next to it!
 */
function findSnapNeighborDir(
  level: LevelSpec,
  tracks: Record<string, TrackType>,
  cell: GridPos,
  excludeDir: Direction,
  allowDepot: boolean
): Direction | null {
  const dirs: Direction[] = ['N', 'E', 'S', 'W'];
  for (const dir of dirs) {
    if (dir === excludeDir) continue;
    const nr = cell.r + DIR_DELTA[dir].r;
    const nc = cell.c + DIR_DELTA[dir].c;
    if (!inBounds(nr, nc, level.rows, level.cols)) continue;

    // Snap to a train launchpad pointing directly into this cell (start of drag only)
    if (allowDepot) {
      const depot = level.trains.find(
        (t) => t.start.r === nr && t.start.c === nc && t.start.dir === OPPOSITE_DIR[dir]
      );
      if (depot) return dir;
    }

    // Snap to a destination station right next to this cell
    const station = level.trains.find((t) => t.goal.r === nr && t.goal.c === nc);
    if (station) return dir;

    // Snap to an existing track tile that has an open port facing this cell
    const neighborTrack = level.fixedTracks?.[posKey(nr, nc)] ?? tracks[posKey(nr, nc)];
    if (neighborTrack && neighborTrack !== 'EMPTY' && neighborTrack !== 'BLOCK') {
      if (routeThroughTrack(neighborTrack, dir) !== null) return dir;
    }
  }
  return null;
}

/**
 * Computes the updated TrackType patch for an entire drag stroke, including:
 *  - Painting the START cell path[0] (snapping to adjacent depots/tracks if empty!)
 *  - Painting every interior bend/straight and auto-merging perpendiculars into CROSS
 *  - Painting the END cell path[last] (snapping to adjacent stations/tracks!)
 */
export function computeDragPatch(
  level: LevelSpec,
  baseTracks: Record<string, TrackType>,
  path: GridPos[]
): Record<string, TrackType> {
  if (path.length < 2) return {};
  const patch: Record<string, TrackType> = {};

  const getExisting = (k: string): TrackType | undefined => patch[k] ?? baseTracks[k];

  for (let i = 0; i < path.length; i++) {
    const cur = path[i];
    if (isFixedCell(level, cur.r, cur.c)) continue;
    const k = posKey(cur.r, cur.c);
    const prev = i > 0 ? path[i - 1] : null;
    const next = i < path.length - 1 ? path[i + 1] : null;

    const dPrev = prev ? directionBetween(cur, prev) : null;
    const dNext = next ? directionBetween(cur, next) : null;

    if (dPrev && dNext && dPrev !== dNext) {
      patch[k] = trackForPorts(dPrev, dNext, getExisting(k));
    } else if (!dPrev && dNext) {
      // START cell of the drag! Snap to adjacent depot/track if present, else straight along drag direction
      const snap = findSnapNeighborDir(level, baseTracks, cur, dNext, true);
      const otherDir = snap ?? OPPOSITE_DIR[dNext];
      patch[k] = trackForPorts(otherDir, dNext, getExisting(k));
    } else if (dPrev && !dNext) {
      // END cell of the drag! Snap to adjacent station/track if present, else straight along entry
      const snap = findSnapNeighborDir(level, baseTracks, cur, dPrev, false);
      const otherDir = snap ?? OPPOSITE_DIR[dPrev];
      patch[k] = trackForPorts(dPrev, otherDir, getExisting(k));
    }
  }

  return patch;
}
