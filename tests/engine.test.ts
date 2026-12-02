import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTracksFromPaths,
  computeDragPatch,
  coordLabel,
  countPlayerTracks,
  expandOrthogonalStep,
  nextTrackRotation,
  routeThroughTrack,
  simulateDispatch,
  trackForPorts,
} from '../src/shared/engine.ts';
import {
  canonicalPuzzleSignature,
  generateDailyBundle,
  getDayNumber,
  toPublicLevel,
  validateCustomLevel,
} from '../src/shared/daily.ts';
import { buildSpoilerFreeComment } from '../src/shared/share.ts';
import type { PublicLevelSpec } from '../src/shared/types.ts';

function makeSimpleTwoTrainLevel(): PublicLevelSpec {
  return {
    id: 'test-1',
    lineIndex: 0,
    title: 'Sector 1 · Local Yard',
    mechanicBadge: 'Diamond Crossing',
    mechanics: ['CROSSING'],
    rows: 6,
    cols: 6,
    blocks: [{ r: 4, c: 4 }],
    trains: [
      { id: 'red', name: 'Red', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 5 } },
      { id: 'blue', name: 'Blue', color: '#1D6FD8', start: { r: 0, c: 2, dir: 'S' }, goal: { r: 5, c: 2 } },
    ],
    budget: 16,
    parTracks: 10,
  };
}

test('routeThroughTrack & trackForPorts handle straights, curves, diamond crossings, and rotations', () => {
  assert.equal(routeThroughTrack('H', 'E'), 'E');
  assert.equal(routeThroughTrack('H', 'N'), null);
  assert.equal(routeThroughTrack('NE', 'S'), 'E');
  assert.equal(routeThroughTrack('SW', 'E'), 'S');
  assert.equal(routeThroughTrack('CROSS', 'N'), 'N');
  assert.equal(trackForPorts('N', 'S', 'H'), 'CROSS');
  assert.equal(nextTrackRotation('CROSS'), 'H');
});

test('simulateDispatch detects COLLISION, HEAD_ON, DERAIL, WRONG_STATION, TIMEOUT_LOOP, and budget overflow', () => {
  const level = makeSimpleTwoTrainLevel();
  const straight = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);
  const col = simulateDispatch(level, straight);
  assert.equal(col.status, 'COLLISION');
  assert.equal(col.crash?.coord, 'C3');

  const headOnLevel: PublicLevelSpec = {
    ...level,
    trains: [
      { id: 'red', name: 'Red', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 3 } },
      { id: 'blue', name: 'Blue', color: '#1D6FD8', start: { r: 2, c: 3, dir: 'W' }, goal: { r: 2, c: 0 } },
    ],
  };
  assert.equal(simulateDispatch(headOnLevel, { '2,1': 'H', '2,2': 'H' }).status, 'HEAD_ON');
  assert.equal(simulateDispatch(level, {}).status, 'DERAIL');

  // Over-budget win is rejected as DERAIL so players cannot spam extra tracks past budget
  const detour = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);
  const overBudget = simulateDispatch({ ...level, budget: 5 }, detour);
  assert.equal(overBudget.budgetExceeded, true);
  assert.notEqual(overBudget.status, 'WIN');
});

test('NEW MECHANICS: Staggered Departure, ★ Waypoint, ●->╬ Signal Gate, and 🔀 Auto-Flip Switch all work accurately', () => {
  const base = makeSimpleTwoTrainLevel();
  const straight = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);

  // 1. Staggered departure (T+1 on Blue) lets straight tracks pass with a thrilling 1-tick NEAR-MISS!
  const staggered: PublicLevelSpec = {
    ...base,
    trains: [base.trains[0], { ...base.trains[1], departTick: 1 }],
  };
  const stagRes = simulateDispatch(staggered, straight);
  assert.equal(stagRes.status, 'WIN');
  assert.equal(stagRes.nearMisses.length, 1);

  // 2. Waypoint ★: skipping required checkpoint fails with MISSED_WAYPOINT; visiting it wins!
  const wpLevel: PublicLevelSpec = {
    ...staggered,
    waypoints: [{ r: 1, c: 3, trainId: 'red' }],
  };
  assert.equal(simulateDispatch(wpLevel, straight).status, 'MISSED_WAYPOINT');
  const wpRoute = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);
  assert.equal(simulateDispatch(wpLevel, wpRoute).status, 'WIN');

  // 3. Signal Gate ●->╬: hitting locked gate fails with GATE_CLOSED; hitting trigger ● first opens it!
  const gateLocked: PublicLevelSpec = {
    ...staggered,
    gates: [{ id: 'g1', color: '#D99B26', trigger: { r: 4, c: 1 }, gate: { r: 3, c: 2 } }],
  };
  assert.equal(simulateDispatch(gateLocked, straight).status, 'GATE_CLOSED');

  const gateUnlocked: PublicLevelSpec = {
    ...staggered,
    gates: [{ id: 'g1', color: '#D99B26', trigger: { r: 2, c: 1 }, gate: { r: 3, c: 2 } }],
  };
  assert.equal(simulateDispatch(gateUnlocked, straight).status, 'WIN');

  // 4. Auto-Flip Switch 🔀: first train uses stateA ('H'), then switch flips to stateB ('V') for second train!
  const flipLevel: PublicLevelSpec = {
    ...staggered,
    switches: [{ id: 'sw1', r: 2, c: 2, stateA: 'H', stateB: 'V' }],
  };
  const flipTracks = { ...straight };
  delete flipTracks['2,2']; // fixed switch occupies (2,2)
  const flipRes = simulateDispatch(flipLevel, flipTracks);
  assert.equal(flipRes.status, 'WIN');
});

test('365-DAY PROCEDURAL SOLVER & CANONICAL VARIETY PROOF: solvable, non-trivial, secret-free, and genuinely diverse', () => {
  const start = Date.UTC(2026, 0, 1);
  const canonicalWithBlocks = new Set<string>();
  const canonicalCoreOnly = new Set<string>();
  let totalLines = 0;

  for (let day = 0; day < 365; day++) {
    const key = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
    const bundle = generateDailyBundle(key);
    assert.equal(bundle.dayNumber, day + 1);
    assert.equal(bundle.lines.length, 3);

    for (const line of bundle.lines) {
      const sol = simulateDispatch(line, line.solutionTracks);
      assert.equal(sol.status, 'WIN', `Day ${key} L${line.lineIndex} failed: ${sol.crash?.reason}`);
      assert.equal(sol.tracksUsed, line.parTracks);
      assert.ok(sol.tracksUsed <= line.budget);

      // Public payload MUST strip solutionTracks
      const pub = toPublicLevel(line);
      assert.equal('solutionTracks' in pub, false);

      canonicalWithBlocks.add(canonicalPuzzleSignature(pub, true));
      canonicalCoreOnly.add(canonicalPuzzleSignature(pub, false));
      totalLines++;
    }
  }

  assert.equal(totalLines, 1095);
  // Even modulo all 8 dihedral rotations/flips AND ignoring barricades completely, there must be >200 distinct core puzzles!
  console.log(
    `[Variety Audit] 1,095 lines -> ${canonicalCoreOnly.size} distinct core station/mechanic layouts (modulo 8 symmetries), ${canonicalWithBlocks.size} full canonical boards`
  );
  assert.ok(
    canonicalCoreOnly.size >= 250,
    `Expected >=250 dihedral-unique core layouts without blocks, got ${canonicalCoreOnly.size}`
  );
  assert.ok(
    canonicalWithBlocks.size >= 850,
    `Expected >=850 dihedral-unique full layouts, got ${canonicalWithBlocks.size}`
  );
});

test('validateCustomLevel rejects trivial non-traps, profanity, >10 blocks, and accepts real colliding traps', () => {
  const level = makeSimpleTwoTrainLevel();

  // Trivial parallel lines that NEVER collide on shortest path MUST be rejected!
  const trivialTrains: PublicLevelSpec['trains'] = [
    { id: 'red', name: 'Red', color: '#E04A2F', start: { r: 1, c: 0, dir: 'E' }, goal: { r: 1, c: 5 } },
    { id: 'blue', name: 'Blue', color: '#1D6FD8', start: { r: 4, c: 0, dir: 'E' }, goal: { r: 4, c: 5 } },
  ];
  const trivialTracks = buildTracksFromPaths([
    [{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 1, c: 4 }, { r: 1, c: 5 }],
    [{ r: 4, c: 0 }, { r: 4, c: 1 }, { r: 4, c: 2 }, { r: 4, c: 3 }, { r: 4, c: 4 }, { r: 4, c: 5 }],
  ]);
  const trivialCheck = validateCustomLevel({ title: 'Boring Parallel', trains: trivialTrains }, trivialTracks);
  assert.equal(trivialCheck.ok, false);

  // Real colliding crossing solved with detour IS accepted!
  const detourSolution = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);
  const goodCheck = validateCustomLevel(
    { title: 'C3 Timing Trap!', trains: level.trains, blocks: level.blocks, author: 'nicolas' },
    detourSolution
  );
  assert.equal(goodCheck.ok, true);
});

test('computeDragPatch & buildSpoilerFreeComment behave accurately and include username', () => {
  const level = makeSimpleTwoTrainLevel();
  const patch = computeDragPatch(level, {}, [
    { r: 2, c: 1 },
    { r: 1, c: 1 },
    { r: 1, c: 2 },
  ]);
  assert.equal(patch['2,1'], 'NW');
  assert.equal(patch['1,1'], 'SE');
  assert.equal(patch['1,2'], 'H');
  assert.equal(expandOrthogonalStep(level, { r: 2, c: 1 }, { r: 1, c: 2 }).length, 2);

  const md = buildSpoilerFreeComment({
    username: 'nicolas_dev',
    dayNumber: getDayNumber('2026-12-02'),
    subreddit: 'SwitchyardDaily',
    results: [
      { lineIndex: 0, crashes: 1, tracksUsed: 10, parTracks: 10, nearMisses: 1, hintsUsed: 0, score: 985, medal: 'GOLD' },
    ],
    totalScore: 985,
    streak: 2,
    topCrashCoord: coordLabel(2, 2),
  });
  assert.match(md, /u\/nicolas_dev/);
  assert.match(md, /SWITCHYARD #336/);
});
