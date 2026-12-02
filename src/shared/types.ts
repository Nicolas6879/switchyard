export type Direction = 'N' | 'E' | 'S' | 'W';

export type TrackType =
  | 'EMPTY'
  | 'BLOCK'
  | 'H'
  | 'V'
  | 'NE'
  | 'NW'
  | 'SE'
  | 'SW'
  | 'CROSS';

export type TrainId = 'red' | 'blue' | 'gold';

export interface GridPos {
  r: number;
  c: number;
}

export interface TrainSpec {
  id: TrainId;
  name: string;
  color: string;
  start: GridPos & { dir: Direction };
  goal: GridPos;
  /** Tick on which the train leaves its depot (default 0 = leaves on tick 1). */
  departTick?: number;
}

export interface WaypointSpec {
  r: number;
  c: number;
  trainId: TrainId;
}

export interface FlipSwitchSpec {
  id: string;
  r: number;
  c: number;
  stateA: TrackType;
  stateB: TrackType;
}

export interface GatePairSpec {
  id: string;
  color: string;
  trigger: GridPos;
  gate: GridPos;
}

export type MechanicTag =
  | 'CROSSING'
  | 'WAYPOINT'
  | 'FLIP_SWITCH'
  | 'SIGNAL_GATE'
  | 'STAGGERED'
  | 'FIXED_RAIL';

/**
 * Public level payload sent to the browser.
 * NEVER contains solutionTracks or obviousTrapTracks (zero client-side spoilers/cheats).
 */
export interface PublicLevelSpec {
  id: string;
  lineIndex: number;
  title: string;
  mechanicBadge: string;
  mechanics: MechanicTag[];
  rows: number;
  cols: number;
  blocks: GridPos[];
  fixedTracks?: Record<string, TrackType>;
  waypoints?: WaypointSpec[];
  switches?: FlipSwitchSpec[];
  gates?: GatePairSpec[];
  trains: TrainSpec[];
  budget: number;
  parTracks: number;
  author?: string;
}

/**
 * Full server-side level definition including solver-verified solution witness.
 */
export interface ServerLevelSpec extends PublicLevelSpec {
  solutionTracks: Record<string, TrackType>;
}

export interface ServerDailyBundle {
  dateKey: string;
  dayNumber: number;
  lines: [ServerLevelSpec, ServerLevelSpec, ServerLevelSpec];
}

export interface TrainFrameState {
  id: TrainId;
  color: string;
  r: number;
  c: number;
  fromR: number;
  fromC: number;
  dir: Direction;
  docked: boolean;
  arrived: boolean;
  crashed: boolean;
  pickedWaypoint: boolean;
}

export interface SimFrame {
  tick: number;
  trains: TrainFrameState[];
  switchStates: Record<string, TrackType>;
  openGates: string[];
  collectedWaypoints: TrainId[];
}

export type FailureKind =
  | 'COLLISION'
  | 'HEAD_ON'
  | 'GATE_CLOSED'
  | 'MISSED_WAYPOINT'
  | 'DERAIL'
  | 'WRONG_STATION'
  | 'TIMEOUT_LOOP';

export interface CrashInfo {
  r: number;
  c: number;
  coord: string;
  tick: number;
  kind: FailureKind;
  reason: string;
  trains: TrainId[];
}

export interface NearMissEvent {
  r: number;
  c: number;
  coord: string;
  tick: number;
  trains: [TrainId, TrainId];
}

export interface SimulationResult {
  status: 'WIN' | FailureKind;
  frames: SimFrame[];
  crash?: CrashInfo;
  nearMisses: NearMissEvent[];
  tracksUsed: number;
  parTracks: number;
  budget: number;
  budgetExceeded: boolean;
  score: number;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | 'NONE';
}

export interface LineResultRecord {
  lineIndex: number;
  crashes: number;
  tracksUsed: number;
  parTracks: number;
  nearMisses: number;
  hintsUsed: number;
  score: number;
  medal: 'GOLD' | 'SILVER' | 'BRONZE';
  solvedTracks?: Record<string, TrackType>;
}

export interface PlayerProgressState {
  crashesByLine: Record<number, number>;
  hintsByLine: Record<number, Record<string, TrackType>>;
  solvedByLine: Record<number, LineResultRecord>;
}

export interface LeaderboardEntry {
  username: string;
  score: number;
  crashes: number;
  rank: number;
}

export interface CrashHeatmapData {
  totalCollisions: number;
  topCoord: string | null;
  topSharePct: number;
  tiles: Record<string, number>;
}

export interface InitPayload {
  dateKey: string;
  dayNumber: number;
  subreddit: string;
  postId: string;
  isAuthenticated: boolean;
  username: string | null;
  snoovatarUrl?: string;
  streak: number;
  bestStreak: number;
  totalWins: number;
  alreadyCompletedToday: boolean;
  todayBestScore: number;
  lines: PublicLevelSpec[];
  isCustomPost: boolean;
  progress: PlayerProgressState;
  leaderboard: LeaderboardEntry[];
  heatmap: CrashHeatmapData;
  totalPlayersToday: number;
  collisionUsersCount: number;
}
