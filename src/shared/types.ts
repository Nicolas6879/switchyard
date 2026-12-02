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
}

export interface LevelSpec {
  id: string;
  lineIndex: number; // 0 = Local, 1 = Express, 2 = Grand Central
  title: string;
  subtitle: string;
  rows: number;
  cols: number;
  blocks: GridPos[];
  fixedTracks?: Record<string, TrackType>;
  trains: TrainSpec[];
  budget: number;
  parTracks: number;
  trapHintCoord: string;
  solutionTracks: Record<string, TrackType>;
  obviousTrapTracks: Record<string, TrackType>;
  author?: string;
}

export interface DailyBundle {
  dateKey: string; // YYYY-MM-DD UTC
  dayNumber: number;
  lines: [LevelSpec, LevelSpec, LevelSpec];
}

export interface TrainFrameState {
  id: TrainId;
  color: string;
  r: number;
  c: number;
  fromR: number;
  fromC: number;
  dir: Direction;
  arrived: boolean;
  crashed: boolean;
}

export interface SimFrame {
  tick: number;
  trains: TrainFrameState[];
}

export interface CrashInfo {
  r: number;
  c: number;
  coord: string;
  tick: number;
  kind: 'COLLISION' | 'HEAD_ON' | 'DERAIL' | 'WRONG_STATION' | 'TIMEOUT_LOOP';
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
  status: 'WIN' | 'COLLISION' | 'HEAD_ON' | 'DERAIL' | 'WRONG_STATION' | 'TIMEOUT_LOOP';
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
}

export interface LeaderboardEntry {
  username: string;
  score: number;
  crashes: number;
  rank: number;
}

export interface CrashHeatmapData {
  totalCrashes: number;
  topCoord: string | null;
  topSharePct: number;
  tiles: Record<string, number>;
}

export interface InitPayload {
  dateKey: string;
  dayNumber: number;
  subreddit: string;
  postId: string;
  username: string;
  snoovatarUrl?: string;
  streak: number;
  bestStreak: number;
  totalWins: number;
  alreadyCompletedToday: boolean;
  todayBestScore: number;
  customLevel?: LevelSpec | null;
  leaderboard: LeaderboardEntry[];
  heatmap: CrashHeatmapData;
  totalPlayersToday: number;
  crashRatePct: number;
}
