import type {
  CrashInfo,
  Direction,
  FailureKind,
  GridPos,
  NearMissEvent,
  PublicLevelSpec,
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
      return travelDir;
    default:
      return null;
  }
}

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

/**
 * Returns true if the player CANNOT place/edit a track on `(r, c)`.
 * Note: Players CAN place rails over Waypoints (`★`), Signal Triggers (`●`), and Signal Gates (`╬`)!
 * Players CANNOT overwrite Depots, Stations, Barricades, Fixed Heritage Rails, or Auto-Flip Switches (`🔀`).
 */
export function isFixedCell(level: PublicLevelSpec, r: number, c: number): boolean {
  if (level.blocks.some((b) => b.r === r && b.c === c)) return true;
  if (level.trains.some((t) => (t.start.r === r && t.start.c === c) || (t.goal.r === r && t.goal.c === c))) {
    return true;
  }
  const k = posKey(r, c);
  if (level.fixedTracks && level.fixedTracks[k]) return true;
  if (level.switches && level.switches.some((sw) => sw.r === r && sw.c === c)) return true;
  return false;
}

const VALID_PLAYER_TRACKS = new Set<TrackType>(['H', 'V', 'NE', 'NW', 'SE', 'SW', 'CROSS']);

export function sanitizePlayerTracks(
  level: PublicLevelSpec,
  rawTracks: Record<string, unknown> | undefined | null
): Record<string, TrackType> {
  const clean: Record<string, TrackType> = {};
  if (!rawTracks || typeof rawTracks !== 'object') return clean;
  const entries = Object.entries(rawTracks);
  if (entries.length > level.rows * level.cols) return clean;
  for (const [k, v] of entries) {
    if (typeof v !== 'string' || !VALID_PLAYER_TRACKS.has(v as TrackType)) continue;
    const p = parsePosKey(k);
    if (!p || !inBounds(p.r, p.c, level.rows, level.cols)) continue;
    if (isFixedCell(level, p.r, p.c)) continue;
    clean[k] = v as TrackType;
  }
  return clean;
}

export function countPlayerTracks(
  level: PublicLevelSpec,
  playerTracks: Record<string, TrackType>
): number {
  let count = 0;
  for (const [k, v] of Object.entries(playerTracks)) {
    if (!v || !VALID_PLAYER_TRACKS.has(v)) continue;
    const p = parsePosKey(k);
    if (!p || !inBounds(p.r, p.c, level.rows, level.cols)) continue;
    if (isFixedCell(level, p.r, p.c)) continue;
    count++;
  }
  return count;
}

/**
 * Deterministic tick-exact railway choreography engine supporting:
 *  1. Classic Diamond Crossings (`CROSS`)
 *  2. Staggered Departures (`departTick`)
 *  3. Cargo/Signal Checkpoints (`waypoints`)
 *  4. Auto-Flip Mechanical Switches (`switches` toggling `stateA <-> stateB` after a train passes)
 *  5. Linked Signal Pad -> Signal Gate pairs (`gates` latching open when any train hits trigger)
 */
export function simulateDispatch(
  level: PublicLevelSpec,
  rawPlayerTracks: Record<string, TrackType>,
  opts: { crashesBefore?: number; hintsUsed?: number; maxTicks?: number } = {}
): SimulationResult {
  const maxTicks = opts.maxTicks ?? 52;
  const crashesBefore = Math.max(0, opts.crashesBefore ?? 0);
  const hintsUsed = Math.max(0, opts.hintsUsed ?? 0);
  const playerTracks = sanitizePlayerTracks(level, rawPlayerTracks);
  const tracksUsed = Object.keys(playerTracks).length;
  const budgetExceeded = tracksUsed > level.budget;

  const blockSet = new Set(level.blocks.map((b) => posKey(b.r, b.c)));
  const startOwner = new Map<string, TrainId>();
  const goalOwner = new Map<string, TrainId>();
  for (const t of level.trains) {
    startOwner.set(posKey(t.start.r, t.start.c), t.id);
    goalOwner.set(posKey(t.goal.r, t.goal.c), t.id);
  }

  const requiredWaypoint = new Map<TrainId, string>();
  for (const wp of level.waypoints ?? []) {
    requiredWaypoint.set(wp.trainId, posKey(wp.r, wp.c));
  }

  // Mutable live mechanical state per simulation run
  const switchMap = new Map<string, { id: string; stateA: TrackType; stateB: TrackType; active: TrackType }>();
  for (const sw of level.switches ?? []) {
    switchMap.set(posKey(sw.r, sw.c), {
      id: sw.id,
      stateA: sw.stateA,
      stateB: sw.stateB,
      active: sw.stateA,
    });
  }

  const gates = level.gates ?? [];
  const openGateIds = new Set<string>();

  const snapshotSwitches = (): Record<string, TrackType> => {
    const out: Record<string, TrackType> = {};
    for (const [k, sw] of switchMap.entries()) out[k] = sw.active;
    return out;
  };

  const getTrack = (r: number, c: number): TrackType => {
    const k = posKey(r, c);
    if (blockSet.has(k)) return 'BLOCK';
    const sw = switchMap.get(k);
    if (sw) return sw.active;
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
    docked: (t.departTick ?? 0) > 0,
    arrived: false,
    crashed: false,
    pickedWaypoint: !requiredWaypoint.has(t.id),
  }));

  const collectedWaypoints = (): TrainId[] =>
    current.filter((t) => requiredWaypoint.has(t.id) && t.pickedWaypoint).map((t) => t.id);

  const frames: SimFrame[] = [
    {
      tick: 0,
      trains: current.map((t) => ({ ...t })),
      switchStates: snapshotSwitches(),
      openGates: [],
      collectedWaypoints: collectedWaypoints(),
    },
  ];

  const visitLog = new Map<string, Array<{ id: TrainId; tick: number }>>();
  const nearMisses: NearMissEvent[] = [];
  const nearMissSeen = new Set<string>();

  const makeFail = (crash: CrashInfo, nextStates: TrainFrameState[]): SimulationResult => {
    frames.push({
      tick: crash.tick,
      trains: nextStates,
      switchStates: snapshotSwitches(),
      openGates: Array.from(openGateIds),
      collectedWaypoints: nextStates
        .filter((t) => requiredWaypoint.has(t.id) && t.pickedWaypoint)
        .map((t) => t.id),
    });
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
    const switchesEnteredThisTick = new Set<string>();

    for (let i = 0; i < current.length; i++) {
      const tr = current[i];
      const spec = level.trains[i];
      const departTick = spec.departTick ?? 0;

      if (tr.arrived) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c });
        continue;
      }

      // Still waiting for staggered departure!
      if (tick <= departTick) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, docked: tick < departTick });
        continue;
      }

      const delta = DIR_DELTA[tr.dir];
      const nr = tr.r + delta.r;
      const nc = tr.c + delta.c;

      if (!inBounds(nr, nc, level.rows, level.cols)) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: tr.r, c: tr.c, docked: false, crashed: true });
        if (!firstError) {
          firstError = {
            r: tr.r,
            c: tr.c,
            coord: coordLabel(tr.r, tr.c),
            tick,
            kind: 'DERAIL',
            reason: `${tr.id.toUpperCase()} ran off the yard edge at ${coordLabel(tr.r, tr.c)} (tick ${tick}).`,
            trains: [tr.id],
          };
        }
        continue;
      }

      const k = posKey(nr, nc);

      // Check destination stations
      const goalFor = goalOwner.get(k);
      if (goalFor) {
        if (goalFor === tr.id) {
          if (!tr.pickedWaypoint) {
            const wpKey = requiredWaypoint.get(tr.id)!;
            const wpPos = parsePosKey(wpKey)!;
            nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, docked: false, crashed: true });
            if (!firstError) {
              firstError = {
                r: nr,
                c: nc,
                coord: coordLabel(nr, nc),
                tick,
                kind: 'MISSED_WAYPOINT',
                reason: `${tr.id.toUpperCase()} reached station before visiting ★ checkpoint at ${coordLabel(wpPos.r, wpPos.c)}!`,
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
            docked: false,
            arrived: true,
          });
          continue;
        }
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, docked: false, crashed: true });
        if (!firstError) {
          firstError = {
            r: nr,
            c: nc,
            coord: coordLabel(nr, nc),
            tick,
            kind: 'WRONG_STATION',
            reason: `${tr.id.toUpperCase()} routed into ${goalFor.toUpperCase()}'s station at ${coordLabel(nr, nc)}!`,
            trains: [tr.id],
          };
        }
        continue;
      }

      // Check depots
      const startFor = startOwner.get(k);
      if (startFor && startFor !== tr.id) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, docked: false, crashed: true });
        if (!firstError) {
          firstError = {
            r: nr,
            c: nc,
            coord: coordLabel(nr, nc),
            tick,
            kind: 'WRONG_STATION',
            reason: `${tr.id.toUpperCase()} collided with ${startFor.toUpperCase()}'s depot at ${coordLabel(nr, nc)}!`,
            trains: [tr.id],
          };
        }
        continue;
      }

      const track = getTrack(nr, nc);
      const exitDir = routeThroughTrack(track, tr.dir);
      if (!exitDir) {
        nextStates.push({ ...tr, fromR: tr.r, fromC: tr.c, r: nr, c: nc, docked: false, crashed: true });
        if (!firstError) {
          const msg =
            track === 'BLOCK'
              ? `${tr.id.toUpperCase()} hit barricade at ${coordLabel(nr, nc)} (tick ${tick}).`
              : track === 'EMPTY'
                ? `${tr.id.toUpperCase()} derailed — open gap at ${coordLabel(nr, nc)} (tick ${tick}).`
                : `${tr.id.toUpperCase()} derailed — rail angle mismatch at ${coordLabel(nr, nc)} (tick ${tick}).`;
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

      const pickedWaypoint = tr.pickedWaypoint || requiredWaypoint.get(tr.id) === k;
      if (switchMap.has(k)) {
        switchesEnteredThisTick.add(k);
      }

      nextStates.push({
        ...tr,
        fromR: tr.r,
        fromC: tr.c,
        r: nr,
        c: nc,
        dir: exitDir,
        docked: false,
        pickedWaypoint,
      });
    }

    // 1. Trigger pads activate BEFORE gate checks on the same tick (simultaneous co-op unlock!)
    for (const s of nextStates) {
      for (const g of gates) {
        if (s.r === g.trigger.r && s.c === g.trigger.c) {
          openGateIds.add(g.id);
        }
      }
    }

    // 2. Same-tile simultaneous collisions (only among active rolling trains)
    const occupancy = new Map<string, TrainFrameState[]>();
    for (let i = 0; i < nextStates.length; i++) {
      const prev = current[i];
      const spec = level.trains[i];
      if (prev.arrived || tick <= (spec.departTick ?? 0)) continue;
      const s = nextStates[i];
      const k = posKey(s.r, s.c);
      const list = occupancy.get(k) ?? [];
      list.push(s);
      occupancy.set(k, list);
    }

    for (const [k, occupants] of occupancy.entries()) {
      if (occupants.length >= 2) {
        for (const o of occupants) o.crashed = true;
        const p = parsePosKey(k)!;
        const ids = occupants.map((o) => o.id);
        return makeFail(
          {
            r: p.r,
            c: p.c,
            coord: coordLabel(p.r, p.c),
            tick,
            kind: 'COLLISION',
            reason: `COLLISION at ${coordLabel(p.r, p.c)} on tick ${tick} (${ids.map((x) => x.toUpperCase()).join(' × ')})!`,
            trains: ids,
          },
          nextStates
        );
      }
    }

    // 3. Head-on edge swaps
    for (let i = 0; i < nextStates.length; i++) {
      for (let j = i + 1; j < nextStates.length; j++) {
        const prevA = current[i];
        const prevB = current[j];
        if (prevA.arrived || prevB.arrived) continue;
        if (tick <= (level.trains[i].departTick ?? 0) || tick <= (level.trains[j].departTick ?? 0)) continue;
        const a = nextStates[i];
        const b = nextStates[j];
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
              reason: `HEAD-ON collision near ${coordLabel(a.r, a.c)} on tick ${tick}!`,
              trains: [a.id, b.id],
            },
            nextStates
          );
        }
      }
    }

    // 4. Closed Signal Gate check
    for (let i = 0; i < nextStates.length; i++) {
      if (current[i].arrived || tick <= (level.trains[i].departTick ?? 0)) continue;
      const s = nextStates[i];
      if (s.crashed) continue;
      for (const g of gates) {
        if (s.r === g.gate.r && s.c === g.gate.c && !openGateIds.has(g.id)) {
          s.crashed = true;
          const trigCoord = coordLabel(g.trigger.r, g.trigger.c);
          const gateCoord = coordLabel(g.gate.r, g.gate.c);
          return makeFail(
            {
              r: s.r,
              c: s.c,
              coord: gateCoord,
              tick,
              kind: 'GATE_CLOSED',
              reason: `${s.id.toUpperCase()} hit locked Signal Gate at ${gateCoord} (tick ${tick}) — trigger pad ${trigCoord} wasn't reached in time!`,
              trains: [s.id],
            },
            nextStates
          );
        }
      }
    }

    if (firstError) {
      return makeFail(firstError, nextStates);
    }

    // 5. Toggle any Auto-Flip Switches crossed on this tick!
    for (const swKey of switchesEnteredThisTick) {
      const sw = switchMap.get(swKey);
      if (sw) {
        sw.active = sw.active === sw.stateA ? sw.stateB : sw.stateA;
      }
    }

    // 6. Near-Miss tracking (1..2 tick crossing separation)
    for (let i = 0; i < nextStates.length; i++) {
      if (current[i].arrived || tick <= (level.trains[i].departTick ?? 0)) continue;
      const s = nextStates[i];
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

    frames.push({
      tick,
      trains: nextStates.map((s) => ({ ...s })),
      switchStates: snapshotSwitches(),
      openGates: Array.from(openGateIds),
      collectedWaypoints: nextStates
        .filter((t) => requiredWaypoint.has(t.id) && t.pickedWaypoint)
        .map((t) => t.id),
    });
    current = nextStates;

    if (current.every((s) => s.arrived)) {
      if (budgetExceeded) {
        return {
          status: 'DERAIL',
          frames,
          crash: {
            r: current[0].r,
            c: current[0].c,
            coord: coordLabel(current[0].r, current[0].c),
            tick,
            kind: 'DERAIL',
            reason: `Over budget (${tracksUsed}/${level.budget} rails)! Trim ${tracksUsed - level.budget} rail(s) to dispatch legally.`,
            trains: [current[0].id],
          },
          nearMisses,
          tracksUsed,
          parTracks: level.parTracks,
          budget: level.budget,
          budgetExceeded: true,
          score: 0,
          medal: 'NONE',
        };
      }

      const extraTracks = Math.max(0, tracksUsed - level.parTracks);
      const rawScore =
        1000 -
        extraTracks * 45 -
        crashesBefore * 55 -
        hintsUsed * 90 +
        (nearMisses.length > 0 ? 40 : 0);
      const score = Math.max(150, Math.min(1000, rawScore));
      const medal =
        tracksUsed <= level.parTracks && hintsUsed === 0 && crashesBefore <= 1
          ? 'GOLD'
          : tracksUsed <= level.parTracks + 2 && hintsUsed <= 1
            ? 'SILVER'
            : 'BRONZE';

      return {
        status: 'WIN',
        frames,
        nearMisses,
        tracksUsed,
        parTracks: level.parTracks,
        budget: level.budget,
        budgetExceeded: false,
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
      reason: `${stuck.id.toUpperCase()} got trapped in an infinite loop near ${coordLabel(stuck.r, stuck.c)}!`,
      trains: [stuck.id],
    },
    current.map((s) => ({ ...s, crashed: !s.arrived }))
  );
}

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

export function expandOrthogonalStep(
  level: PublicLevelSpec,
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

function findSnapNeighborDir(
  level: PublicLevelSpec,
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

    if (allowDepot) {
      const depot = level.trains.find(
        (t) => t.start.r === nr && t.start.c === nc && t.start.dir === OPPOSITE_DIR[dir]
      );
      if (depot) return dir;
    }

    const station = level.trains.find((t) => t.goal.r === nr && t.goal.c === nc);
    if (station) return dir;

    const sw = level.switches?.find((s) => s.r === nr && s.c === nc);
    const neighborTrack = sw?.stateA ?? level.fixedTracks?.[posKey(nr, nc)] ?? tracks[posKey(nr, nc)];
    if (neighborTrack && neighborTrack !== 'EMPTY' && neighborTrack !== 'BLOCK') {
      if (routeThroughTrack(neighborTrack, dir) !== null) return dir;
    }
  }
  return null;
}

export function computeDragPatch(
  level: PublicLevelSpec,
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
      const snap = findSnapNeighborDir(level, baseTracks, cur, dNext, true);
      const otherDir = snap ?? OPPOSITE_DIR[dNext];
      patch[k] = trackForPorts(otherDir, dNext, getExisting(k));
    } else if (dPrev && !dNext) {
      const snap = findSnapNeighborDir(level, baseTracks, cur, dPrev, false);
      const otherDir = snap ?? OPPOSITE_DIR[dPrev];
      patch[k] = trackForPorts(dPrev, otherDir, getExisting(k));
    }
  }

  return patch;
}
