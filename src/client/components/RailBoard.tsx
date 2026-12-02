import React, { useRef } from 'react';
import {
  computeDragPatch,
  coordLabel,
  expandOrthogonalStep,
  GRID_COLS,
  isFixedCell,
  posKey,
} from '../../shared/engine.ts';
import type {
  CrashHeatmapData,
  CrashInfo,
  Direction,
  GridPos,
  LevelSpec,
  NearMissEvent,
  TrackType,
  TrainFrameState,
} from '../../shared/types.ts';

export type PaletteTool = 'AUTO' | 'ERASE' | TrackType;

interface RailBoardProps {
  level: LevelSpec;
  tracks: Record<string, TrackType>;
  tool: PaletteTool;
  isPlaying: boolean;
  animTrains: Array<TrainFrameState & { x: number; y: number }>;
  crash?: CrashInfo;
  activeNearMiss?: NearMissEvent | null;
  showHeatmap: boolean;
  heatmap?: CrashHeatmapData;
  hintKey?: string | null;
  shake: boolean;
  onCellClick: (r: number, c: number) => void;
  onCellErase: (r: number, c: number) => void;
  onTracksPatch: (patch: Record<string, TrackType>) => void;
}

const CELL = 76;
const PAD = 28;

function TrackSvg({ type, x, y, isHint }: { type: TrackType; x: number; y: number; isHint?: boolean }) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  const half = CELL / 2;
  const railColor = isHint ? '#0D8A61' : '#16233B';
  const tieColor = isHint ? '#78C7A9' : '#B59B78';

  const renderPath = (d: string, ties: Array<[number, number, number, number]>) => (
    <g>
      {ties.map(([x1, y1, x2, y2], idx) => (
        <line
          key={idx}
          x1={x + x1}
          y1={y + y1}
          x2={x + x2}
          y2={y + y2}
          stroke={tieColor}
          strokeWidth="5"
          strokeLinecap="round"
        />
      ))}
      <path d={d} fill="none" stroke={railColor} strokeWidth="13" strokeLinecap="butt" />
      <path d={d} fill="none" stroke="#F6F2E9" strokeWidth="6" strokeLinecap="butt" />
      <path d={d} fill="none" stroke={railColor} strokeWidth="1.5" strokeDasharray="4 4" strokeOpacity="0.4" />
    </g>
  );

  switch (type) {
    case 'H':
      return renderPath(`M ${x} ${cy} L ${x + CELL} ${cy}`, [
        [14, half - 10, 14, half + 10],
        [30, half - 10, 30, half + 10],
        [46, half - 10, 46, half + 10],
        [62, half - 10, 62, half + 10],
      ]);
    case 'V':
      return renderPath(`M ${cx} ${y} L ${cx} ${y + CELL}`, [
        [half - 10, 14, half + 10, 14],
        [half - 10, 30, half + 10, 30],
        [half - 10, 46, half + 10, 46],
        [half - 10, 62, half + 10, 62],
      ]);
    case 'NE':
      return renderPath(`M ${cx} ${y} A ${half} ${half} 0 0 0 ${x + CELL} ${cy}`, [
        [half - 9, 14, half + 9, 14],
        [half + 3, 28, half + 19, 19],
        [half + 16, 42, half + 28, 30],
      ]);
    case 'NW':
      return renderPath(`M ${cx} ${y} A ${half} ${half} 0 0 1 ${x} ${cy}`, [
        [half - 9, 14, half + 9, 14],
        [half - 19, 19, half - 3, 28],
        [half - 28, 30, half - 16, 42],
      ]);
    case 'SE':
      return renderPath(`M ${cx} ${y + CELL} A ${half} ${half} 0 0 1 ${x + CELL} ${cy}`, [
        [half - 9, CELL - 14, half + 9, CELL - 14],
        [half + 3, CELL - 28, half + 19, CELL - 19],
        [half + 16, CELL - 42, half + 28, CELL - 30],
      ]);
    case 'SW':
      return renderPath(`M ${cx} ${y + CELL} A ${half} ${half} 0 0 0 ${x} ${cy}`, [
        [half - 9, CELL - 14, half + 9, CELL - 14],
        [half - 19, CELL - 19, half - 3, CELL - 28],
        [half - 28, CELL - 30, half - 16, CELL - 42],
      ]);
    case 'CROSS':
      return (
        <g>
          {renderPath(`M ${x} ${cy} L ${x + CELL} ${cy}`, [
            [12, half - 10, 12, half + 10],
            [64, half - 10, 64, half + 10],
          ])}
          {renderPath(`M ${cx} ${y} L ${cx} ${y + CELL}`, [
            [half - 10, 12, half + 10, 12],
            [half - 10, 64, half + 10, 64],
          ])}
          <polygon
            points={`${cx},${cy - 13} ${cx + 13},${cy} ${cx},${cy + 13} ${cx - 13},${cy}`}
            fill="#16233B"
            stroke="#F5B82E"
            strokeWidth="2.4"
          />
          <circle cx={cx} cy={cy} r="3.5" fill="#F5B82E" />
        </g>
      );
    default:
      return null;
  }
}

function dirAngle(d: Direction): number {
  if (d === 'E') return 0;
  if (d === 'S') return 90;
  if (d === 'W') return 180;
  return 270;
}

export const RailBoard: React.FC<RailBoardProps> = ({
  level,
  tracks,
  tool,
  isPlaying,
  animTrains,
  crash,
  activeNearMiss,
  showHeatmap,
  heatmap,
  hintKey,
  shake,
  onCellClick,
  onCellErase,
  onTracksPatch,
}) => {
  const dragPathRef = useRef<GridPos[]>([]);
  const baseTracksRef = useRef<Record<string, TrackType>>({});
  const isDraggingRef = useRef(false);
  const didDragMoveRef = useRef(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const width = PAD * 2 + level.cols * CELL;
  const height = PAD * 2 + level.rows * CELL;

  const cellFromPointer = (clientX: number, clientY: number): GridPos | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * width;
    const sy = ((clientY - rect.top) / rect.height) * height;
    const c = Math.floor((sx - PAD) / CELL);
    const r = Math.floor((sy - PAD) / CELL);
    if (r < 0 || r >= level.rows || c < 0 || c >= level.cols) return null;
    return { r, c };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPlaying) return;
    const pos = cellFromPointer(e.clientX, e.clientY);
    if (!pos) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (e.button === 2 || tool === 'ERASE') {
      isDraggingRef.current = true;
      didDragMoveRef.current = true;
      onCellErase(pos.r, pos.c);
      return;
    }
    isDraggingRef.current = true;
    didDragMoveRef.current = false;
    baseTracksRef.current = { ...tracks };
    dragPathRef.current = [pos];
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPlaying || !isDraggingRef.current) return;
    const pos = cellFromPointer(e.clientX, e.clientY);
    if (!pos) return;

    if (tool === 'ERASE' || (e.buttons & 2) === 2) {
      onCellErase(pos.r, pos.c);
      return;
    }

    const path = dragPathRef.current;
    const last = path[path.length - 1];
    if (!last || (last.r === pos.r && last.c === pos.c)) return;

    didDragMoveRef.current = true;

    // Backtracking: dragging back onto the previous tile smoothly pops the tail
    if (path.length >= 2) {
      const prev = path[path.length - 2];
      if (prev.r === pos.r && prev.c === pos.c) {
        const poppedKey = posKey(last.r, last.c);
        const trimmed = path.slice(0, -1);
        dragPathRef.current = trimmed;
        if (tool === 'AUTO') {
          const patch = computeDragPatch(level, baseTracksRef.current, trimmed);
          const restored: TrackType = baseTracksRef.current[poppedKey] ?? 'EMPTY';
          onTracksPatch({ [poppedKey]: restored, ...patch });
        }
        return;
      }
    }

    // Bridge fast pointer jumps or diagonal corner swipes into clean orthogonal steps
    const bridged = expandOrthogonalStep(level, last, pos);
    if (bridged.length === 0) return;

    const nextPath = [...path, ...bridged];
    dragPathRef.current = nextPath;

    if (tool === 'AUTO') {
      const patch = computeDragPatch(level, baseTracksRef.current, nextPath);
      if (Object.keys(patch).length > 0) {
        onTracksPatch(patch);
      }
    } else {
      const manualPatch: Record<string, TrackType> = {};
      for (const cell of [path[0], ...bridged]) {
        if (!isFixedCell(level, cell.r, cell.c)) {
          manualPatch[posKey(cell.r, cell.c)] = tool;
        }
      }
      if (Object.keys(manualPatch).length > 0) {
        onTracksPatch(manualPatch);
      }
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (!isDraggingRef.current) return;
    if (e) {
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // ignore if not captured
      }
    }
    const path = dragPathRef.current;
    const wasClick = !didDragMoveRef.current && path.length === 1;
    isDraggingRef.current = false;
    dragPathRef.current = [];
    if (wasClick && !isPlaying) {
      onCellClick(path[0].r, path[0].c);
    }
  };

  const maxHeat = Math.max(1, ...Object.values(heatmap?.tiles ?? {}));

  return (
    <div className={`board-frame ${shake ? 'shake' : ''}`}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        style={{ display: 'block', maxHeight: '415px' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label="Switchyard 6x6 Rail Grid"
      >
        {/* Coordinate Labels */}
        {Array.from({ length: level.cols }).map((_, c) => (
          <text
            key={`col-${c}`}
            x={PAD + c * CELL + CELL / 2}
            y={18}
            textAnchor="middle"
            fill="#6D7A90"
            fontSize="12"
            fontWeight="700"
            fontFamily="ui-monospace, monospace"
          >
            {GRID_COLS[c]}
          </text>
        ))}
        {Array.from({ length: level.rows }).map((_, r) => (
          <text
            key={`row-${r}`}
            x={14}
            y={PAD + r * CELL + CELL / 2 + 4}
            textAnchor="middle"
            fill="#6D7A90"
            fontSize="12"
            fontWeight="700"
            fontFamily="ui-monospace, monospace"
          >
            {r + 1}
          </text>
        ))}

        {/* Grid Cells */}
        {Array.from({ length: level.rows }).map((_, r) =>
          Array.from({ length: level.cols }).map((__, c) => {
            const x = PAD + c * CELL;
            const y = PAD + r * CELL;
            const k = posKey(r, c);
            const coord = coordLabel(r, c);
            const isBlock = level.blocks.some((b) => b.r === r && b.c === c);
            const track = level.fixedTracks?.[k] ?? tracks[k];
            const heatCount = showHeatmap ? (heatmap?.tiles[coord] ?? 0) : 0;
            const heatAlpha = heatCount > 0 ? 0.16 + (heatCount / maxHeat) * 0.42 : 0;
            const isHint = hintKey === k;

            return (
              <g key={k}>
                <rect
                  x={x + 2}
                  y={y + 2}
                  width={CELL - 4}
                  height={CELL - 4}
                  rx={10}
                  fill={isBlock ? '#D9D0BE' : isHint ? '#E3F5EE' : '#FAF7F0'}
                  stroke={isHint ? '#0D8A61' : '#DED6C6'}
                  strokeWidth={isHint ? 2 : 1.2}
                />

                {/* Subtle coord stamp on empty tiles */}
                {!isBlock && !track && (
                  <text
                    x={x + CELL - 8}
                    y={y + CELL - 8}
                    textAnchor="end"
                    fill="#C9C0AE"
                    fontSize="9.5"
                    fontFamily="ui-monospace, monospace"
                  >
                    {coord}
                  </text>
                )}

                {/* Unmistakable Striped Railway Hazard Barricade (Impassable) */}
                {isBlock && (
                  <g pointerEvents="none">
                    {/* Subtle diagonal caution hatch across blocked tile */}
                    <rect
                      x={x + 5}
                      y={y + 5}
                      width={CELL - 10}
                      height={CELL - 10}
                      rx={8}
                      fill="#E5DBC9"
                      stroke="#B8AA92"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    <line x1={x + 12} y1={y + 64} x2={x + 64} y2={y + 12} stroke="#C9BFA9" strokeWidth="2" />
                    <line x1={x + 12} y1={y + 38} x2={x + 38} y2={y + 12} stroke="#C9BFA9" strokeWidth="2" />
                    <line x1={x + 38} y1={y + 64} x2={x + 64} y2={y + 38} stroke="#C9BFA9" strokeWidth="2" />

                    {/* Steel Barricade Legs */}
                    <rect x={x + 17} y={y + 42} width={7} height={20} rx={2} fill="#16233B" />
                    <rect x={x + 52} y={y + 42} width={7} height={20} rx={2} fill="#16233B" />
                    <line x1={x + 13} y1={y + 62} x2={x + 63} y2={y + 62} stroke="#16233B" strokeWidth="3.5" strokeLinecap="round" />

                    {/* Bold Amber & Navy Hazard Beam */}
                    <rect x={x + 10} y={y + 22} width={56} height={22} rx={5} fill="#F5B82E" stroke="#16233B" strokeWidth="2.5" />
                    <polygon points={`${x + 16},${y + 23} ${x + 25},${y + 23} ${x + 18},${y + 43} ${x + 11},${y + 43}`} fill="#16233B" />
                    <polygon points={`${x + 32},${y + 23} ${x + 41},${y + 23} ${x + 34},${y + 43} ${x + 25},${y + 43}`} fill="#16233B" />
                    <polygon points={`${x + 48},${y + 23} ${x + 57},${y + 23} ${x + 50},${y + 43} ${x + 41},${y + 43}`} fill="#16233B" />

                    {/* Red "No Entry" Stop Disc */}
                    <circle cx={x + CELL / 2} cy={y + 33} r={10.5} fill="#E04A2F" stroke="#FFFDF8" strokeWidth="2" />
                    <rect x={x + CELL / 2 - 5.5} y={y + 31.2} width={11} height={3.6} rx={1.5} fill="#FFFDF8" />
                  </g>
                )}

                {/* Placed Track */}
                {track && track !== 'EMPTY' && track !== 'BLOCK' && (
                  <TrackSvg type={track} x={x} y={y} isHint={isHint} />
                )}

                {/* Subreddit Redis Crash Heatmap Overlay */}
                {showHeatmap && heatCount > 0 && !(crash && crash.r === r && crash.c === c) && (
                  <g pointerEvents="none">
                    <rect
                      x={x + 4}
                      y={y + 4}
                      width={CELL - 8}
                      height={CELL - 8}
                      rx={8}
                      fill="#E04A2F"
                      fillOpacity={heatAlpha}
                    />
                    <rect x={x + 12} y={y + 8} width={52} height={18} rx={9} fill="#16233B" fillOpacity="0.88" />
                    <text
                      x={x + CELL / 2}
                      y={y + 20}
                      textAnchor="middle"
                      fill="#F5B82E"
                      fontSize="10"
                      fontWeight="800"
                      fontFamily="ui-monospace, monospace"
                    >
                      💥 {heatCount}
                    </text>
                  </g>
                )}
              </g>
            );
          })
        )}

        {/* Fixed Depots (Starts) & Stations (Goals) */}
        {level.trains.map((t) => {
          const sx = PAD + t.start.c * CELL + CELL / 2;
          const sy = PAD + t.start.r * CELL + CELL / 2;
          const gx = PAD + t.goal.c * CELL + CELL / 2;
          const gy = PAD + t.goal.r * CELL + CELL / 2;
          const ang = dirAngle(t.start.dir);

          return (
            <g key={t.id} pointerEvents="none">
              {/* Launchpad Depot */}
              <rect
                x={sx - 28}
                y={sy - 28}
                width={56}
                height={56}
                rx={13}
                fill={t.color}
                stroke="#16233B"
                strokeWidth="2.5"
              />
              <g transform={`translate(${sx}, ${sy}) rotate(${ang})`}>
                <path d="M -11 -9 L 13 0 L -11 9 L -6 0 Z" fill="#F6F2E9" />
              </g>

              {/* Destination Station */}
              <circle cx={gx} cy={gy} r={26} fill="#FFFDF8" stroke={t.color} strokeWidth="4.5" />
              <circle cx={gx} cy={gy} r={16} fill="none" stroke={t.color} strokeWidth="2" strokeDasharray="4 3" />
              <circle cx={gx} cy={gy} r={7} fill={t.color} />
            </g>
          );
        })}

        {/* Animated Locomotives */}
        {animTrains.map((tr) => {
          const px = PAD + tr.x * CELL + CELL / 2;
          const py = PAD + tr.y * CELL + CELL / 2;
          const ang = dirAngle(tr.dir);
          return (
            <g
              key={tr.id}
              transform={`translate(${px}, ${py}) rotate(${ang})`}
              pointerEvents="none"
            >
              <rect
                x={-21}
                y={-13}
                width={42}
                height={26}
                rx={8}
                fill={tr.color}
                stroke={tr.crashed ? '#F5B82E' : '#16233B'}
                strokeWidth={tr.crashed ? 3.5 : 2.5}
              />
              <rect x={-12} y={-7} width={16} height={14} rx={3} fill="#F6F2E9" fillOpacity="0.9" />
              <circle cx={14} cy={-5} r={2.8} fill="#F5B82E" />
              <circle cx={14} cy={5} r={2.8} fill="#F5B82E" />
            </g>
          );
        })}

        {/* Crash Explosion Spark */}
        {crash && (
          <g
            transform={`translate(${PAD + crash.c * CELL + CELL / 2}, ${PAD + crash.r * CELL + CELL / 2})`}
            pointerEvents="none"
          >
            <circle r={34} fill="#E04A2F" fillOpacity="0.24" />
            <polygon
              points="0,-28 7,-10 26,-12 12,2 22,20 4,11 -12,24 -9,5 -27,-3 -8,-9"
              fill="#F5B82E"
              stroke="#E04A2F"
              strokeWidth="2.5"
            />
            <text
              y={4}
              textAnchor="middle"
              fill="#16233B"
              fontSize="11"
              fontWeight="900"
              fontFamily="ui-monospace, monospace"
            >
              {crash.coord}
            </text>
          </g>
        )}

        {/* Thrilling Near-Miss Badge */}
        {activeNearMiss && (
          <g
            transform={`translate(${PAD + activeNearMiss.c * CELL + CELL / 2}, ${PAD + activeNearMiss.r * CELL - 2})`}
            pointerEvents="none"
          >
            <rect x={-56} y={-14} width={112} height={22} rx={11} fill="#16233B" stroke="#F5B82E" strokeWidth="2" />
            <text
              y={1}
              textAnchor="middle"
              fill="#F5B82E"
              fontSize="10"
              fontWeight="800"
              fontFamily="ui-monospace, monospace"
            >
              ⚡ NEAR MISS {activeNearMiss.coord}!
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};
