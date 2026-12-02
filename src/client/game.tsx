import './styles.css';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  countPlayerTracks,
  isFixedCell,
  nextTrackRotation,
  posKey,
  simulateDispatch,
} from '../shared/engine.ts';
import { buildSpoilerFreeComment } from '../shared/share.ts';
import type {
  CrashHeatmapData,
  CrashInfo,
  InitPayload,
  LeaderboardEntry,
  LineResultRecord,
  NearMissEvent,
  PlayerProgressState,
  PublicLevelSpec,
  SimulationResult,
  TrackType,
  TrainFrameState,
  TrainId,
} from '../shared/types.ts';
import { RailBoard, type PaletteTool } from './components/RailBoard.tsx';
import { TrapBuilder } from './components/TrapBuilder.tsx';
import { railAudio } from './sound.ts';

const TOOLS: Array<{ id: PaletteTool; label: string }> = [
  { id: 'AUTO', label: 'Auto' },
  { id: 'H', label: '─' },
  { id: 'V', label: '│' },
  { id: 'SE', label: '┌' },
  { id: 'SW', label: '┐' },
  { id: 'NW', label: '┘' },
  { id: 'NE', label: '└' },
  { id: 'CROSS', label: '┼' },
  { id: 'ERASE', label: 'Erase' },
];

function mechanicLegend(level: PublicLevelSpec): string {
  const parts: string[] = [];
  if (level.mechanics.includes('STAGGERED')) parts.push('T+N depot launches later');
  if (level.mechanics.includes('WAYPOINT')) parts.push('★ visit checkpoint before station');
  if (level.mechanics.includes('SIGNAL_GATE')) parts.push('PAD opens LOCKED gate');
  if (level.mechanics.includes('FLIP_SWITCH')) parts.push('FLIP tile toggles dashed rail after pass');
  return parts.length > 0 ? parts.join(' · ') : 'Drag across tiles to lay rails · Tap a rail to rotate';
}

function GameApp() {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'PLAY' | 'UGC' | 'LEADERBOARD'>('PLAY');
  const [localDraft, setLocalDraft] = useState<PublicLevelSpec | null>(null);
  const [lineIdx, setLineIdx] = useState(0);

  const [tracksByLine, setTracksByLine] = useState<Record<number, Record<string, TrackType>>>({});
  const [progress, setProgress] = useState<PlayerProgressState>({
    crashesByLine: {},
    hintsByLine: {},
    solvedByLine: {},
  });

  const [tool, setTool] = useState<PaletteTool>('AUTO');
  const [showManualTools, setShowManualTools] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [animTrains, setAnimTrains] = useState<Array<TrainFrameState & { x: number; y: number }>>([]);
  const [liveSwitches, setLiveSwitches] = useState<Record<string, TrackType> | undefined>(undefined);
  const [liveOpenGates, setLiveOpenGates] = useState<string[] | undefined>(undefined);
  const [liveWaypoints, setLiveWaypoints] = useState<TrainId[] | undefined>(undefined);

  const [lastSim, setLastSim] = useState<SimulationResult | null>(null);
  const [crashCallout, setCrashCallout] = useState<string | null>(null);
  const [activeNearMiss, setActiveNearMiss] = useState<NearMissEvent | null>(null);
  const [shake, setShake] = useState(false);

  const [heatmap, setHeatmap] = useState<CrashHeatmapData>({
    totalCollisions: 0,
    topCoord: null,
    topSharePct: 0,
    tiles: {},
  });
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [percentileBeat, setPercentileBeat] = useState<number | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: InitPayload | null) => {
        if (!data) return;
        setInit(data);
        setHeatmap(data.heatmap);
        setLeaderboard(data.leaderboard);
        setProgress(data.progress);

        // Resume solved tracks or hinted rails from Redis automatically!
        const hydrated: Record<number, Record<string, TrackType>> = {};
        data.lines.forEach((_, idx) => {
          const solved = data.progress.solvedByLine[idx]?.solvedTracks;
          const hints = data.progress.hintsByLine[idx];
          hydrated[idx] = solved ? { ...solved } : hints ? { ...hints } : {};
        });
        setTracksByLine(hydrated);

        // Jump directly to first unsolved sector if returning mid-run
        const firstUnsolved = data.lines.findIndex((_, idx) => !data.progress.solvedByLine[idx]);
        if (firstUnsolved >= 0) setLineIdx(firstUnsolved);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const stopPlayback = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
    setAnimTrains([]);
    setLiveSwitches(undefined);
    setLiveOpenGates(undefined);
    setLiveWaypoints(undefined);
    setActiveNearMiss(null);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const lines: PublicLevelSpec[] = localDraft ? [localDraft] : (init?.lines ?? []);
  const level: PublicLevelSpec | undefined = lines[lineIdx] ?? lines[0];
  const currentTracks = tracksByLine[lineIdx] ?? {};
  const tracksUsed = level ? countPlayerTracks(level, currentTracks) : 0;
  const hintMapForLine = progress.hintsByLine[lineIdx] ?? {};
  const hintKeySet = useMemo(() => new Set(Object.keys(hintMapForLine)), [hintMapForLine]);

  const updateLineTracks = (updater: (prev: Record<string, TrackType>) => Record<string, TrackType>) => {
    setLastSim(null);
    setCrashCallout(null);
    setTracksByLine((prev) => ({ ...prev, [lineIdx]: updater(prev[lineIdx] ?? {}) }));
  };

  const handleCellClick = (r: number, c: number) => {
    if (!level || isFixedCell(level, r, c)) return;
    const k = posKey(r, c);
    if (tool === 'ERASE') {
      handleCellErase(r, c);
      return;
    }
    railAudio.clickTrack();
    updateLineTracks((prev) => {
      const cur = prev[k];
      if (tool === 'AUTO') {
        return { ...prev, [k]: cur ? nextTrackRotation(cur) : 'H' };
      }
      return { ...prev, [k]: cur === tool ? nextTrackRotation(cur) : tool };
    });
  };

  const handleCellErase = (r: number, c: number) => {
    const k = posKey(r, c);
    if (!currentTracks[k]) return;
    railAudio.eraseTrack();
    updateLineTracks((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const handleTracksPatch = (patch: Record<string, TrackType>) => {
    railAudio.clickTrack();
    updateLineTracks((prev) => {
      const next = { ...prev, ...patch };
      for (const [k, v] of Object.entries(next)) {
        if (!v || v === 'EMPTY') delete next[k];
      }
      return next;
    });
  };

  const requestServerHint = async () => {
    if (!level || localDraft) return;
    stopPlayback();
    try {
      const res = await fetch('/api/hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIndex: lineIdx, tracks: currentTracks }),
      });
      const data = await res.json();
      if (data.ok && data.key && data.track) {
        railAudio.clickTrack();
        setProgress(data.progress);
        updateLineTracks((prev) => ({ ...prev, [data.key]: data.track }));
      }
    } catch {
      // ignore offline
    }
  };

  const runDispatch = () => {
    if (!level) return;
    stopPlayback();
    setLastSim(null);
    setCrashCallout(null);

    const priorCrashes = progress.crashesByLine[lineIdx] ?? 0;
    const hintsUsed = Object.keys(progress.hintsByLine[lineIdx] ?? {}).length;

    // Local preview animation runs immediately at 60fps while the server authoritatively verifies & records!
    const localSim = simulateDispatch(level, currentTracks, {
      crashesBefore: priorCrashes,
      hintsUsed,
    });

    const serverPromise = !localDraft
      ? fetch('/api/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lineIndex: lineIdx, tracks: currentTracks }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      : Promise.resolve(null);

    setIsPlaying(true);
    railAudio.dispatchWhistle();

    const msPerTick = 250;
    const totalTicks = Math.max(1, localSim.frames.length - 1);
    const startTs = performance.now();
    let lastSoundTick = 0;

    const step = (now: number) => {
      const elapsed = now - startTs;
      const exactTick = elapsed / msPerTick;
      const idx = Math.min(totalTicks - 1, Math.floor(exactTick));
      const frac = Math.min(1, exactTick - idx);
      const nextFrame = localSim.frames[idx + 1] ?? localSim.frames[localSim.frames.length - 1];

      if (idx + 1 > lastSoundTick) {
        lastSoundTick = idx + 1;
        railAudio.tickStep(lastSoundTick);
        setLiveSwitches(nextFrame.switchStates);
        setLiveOpenGates(nextFrame.openGates);
        setLiveWaypoints(nextFrame.collectedWaypoints);

        const nm = localSim.nearMisses.find((n) => n.tick === lastSoundTick);
        if (nm) {
          setActiveNearMiss(nm);
          railAudio.nearMissSpark();
        }
      }

      const interpolated = nextFrame.trains.map((t) => ({
        ...t,
        x: t.fromC + (t.c - t.fromC) * frac,
        y: t.fromR + (t.r - t.fromR) * frac,
      }));
      setAnimTrains(interpolated);

      if (exactTick < totalTicks) {
        rafRef.current = requestAnimationFrame(step);
        return;
      }

      setIsPlaying(false);

      void serverPromise.then((srv) => {
        const finalSim: SimulationResult = srv?.simulation ?? localSim;
        setLastSim(finalSim);

        if (srv?.ok) {
          setProgress(srv.progress);
          setHeatmap(srv.heatmap);
          setLeaderboard(srv.leaderboard);
          if (srv.callout) setCrashCallout(srv.callout);
          if (srv.percentileBeat !== null && srv.percentileBeat !== undefined) {
            setPercentileBeat(srv.percentileBeat);
          }
          if (srv.runCompleted) {
            setInit((prev) =>
              prev
                ? {
                    ...prev,
                    streak: srv.streak,
                    bestStreak: srv.bestStreak,
                    totalWins: srv.totalWins,
                    alreadyCompletedToday: true,
                  }
                : prev
            );
          }
        }

        if (finalSim.status === 'WIN') {
          railAudio.victoryChord();
        } else {
          railAudio.crashBang();
          setShake(true);
          window.setTimeout(() => setShake(false), 380);
        }
      });
    };

    rafRef.current = requestAnimationFrame(step);
  };

  const completedList: LineResultRecord[] = lines
    .map((_, idx) => progress.solvedByLine[idx])
    .filter((r): r is LineResultRecord => Boolean(r));

  const allCompleted = lines.length > 0 && completedList.length === lines.length;
  const totalScore = completedList.reduce((sum, r) => sum + r.score, 0);
  const totalUserCrashes = Object.values(progress.crashesByLine).reduce((s, n) => s + n, 0);

  const shareMarkdown = useMemo(() => {
    if (completedList.length === 0) return '';
    return buildSpoilerFreeComment({
      username: init?.username ?? 'dispatcher',
      dayNumber: init?.dayNumber ?? 1,
      subreddit: init?.subreddit ?? 'SwitchyardDaily',
      results: completedList,
      totalScore,
      streak: Math.max(1, init?.streak ?? 1),
      topCrashCoord: heatmap.topCoord,
      customTitle: init?.isCustomPost ? lines[0]?.title : null,
    });
  }, [completedList, init, totalScore, heatmap.topCoord, lines]);

  const postToRedditComments = async () => {
    setShareStatus('Posting verified run to comments...');
    try {
      const res = await fetch('/api/share-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.ok) {
        setShareStatus('✅ Posted as u/' + (init?.username ?? 'you') + ' in the comments!');
      } else {
        setShareStatus(`📋 ${data.message ?? data.error ?? 'Use Copy Card to paste into comments.'}`);
      }
    } catch {
      setShareStatus('📋 Use Copy Card to paste into comments.');
    }
  };

  if (loading || !level) {
    return (
      <div className="splash-wrap">
        <div className="pill pill-navy">Loading Switchyard Yard...</div>
      </div>
    );
  }

  const activeCrash: CrashInfo | undefined = lastSim && lastSim.status !== 'WIN' ? lastSim.crash : undefined;

  // Floating In-Board Result Toast so 390px mobile players NEVER need to scroll down!
  const inBoardToast = activeCrash ? (
    <div className="board-toast board-toast-crash">
      <span>💥 {activeCrash.reason}</span>
      <button className="btn btn-outline btn-sm" onClick={() => setLastSim(null)}>
        Edit
      </button>
    </div>
  ) : lastSim?.status === 'WIN' ? (
    <div className="board-toast board-toast-win">
      <span>
        ✅ {lastSim.medal} · {lastSim.score} pts ({lastSim.tracksUsed}/{lastSim.parTracks} rails)
      </span>
      {lineIdx < lines.length - 1 ? (
        <button
          className="btn btn-green btn-sm"
          onClick={() => {
            stopPlayback();
            setLineIdx((i) => i + 1);
            setLastSim(null);
          }}
        >
          Next Sector →
        </button>
      ) : (
        <button className="btn btn-navy btn-sm" onClick={() => setLastSim(null)}>
          Done
        </button>
      )}
    </div>
  ) : null;

  return (
    <div className="app-shell">
      {/* Compact Responsive Header */}
      <header className="topbar">
        <div className="brand-row">
          <img src="/logo.svg" alt="SWITCHYARD Emblem" width={34} height={34} style={{ borderRadius: 8 }} />
          <div>
            <div className="brand-title">
              SWITCH<span>YARD</span>
            </div>
            <div className="brand-sub">
              {init?.isCustomPost
                ? `UGC TRAP · BY u/${level.author ?? 'redditor'}`
                : `DAILY #${init?.dayNumber ?? 1} · ${init?.dateKey ?? ''} · r/${init?.subreddit ?? 'SwitchyardDaily'}`}
            </div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Switchyard views">
          <button className={`nav-tab ${tab === 'PLAY' ? 'active' : ''}`} onClick={() => setTab('PLAY')}>
            🚂 Play
          </button>
          <button className={`nav-tab ${tab === 'UGC' ? 'active' : ''}`} onClick={() => setTab('UGC')}>
            🛠️ Trap
          </button>
          <button
            className={`nav-tab ${tab === 'LEADERBOARD' ? 'active' : ''}`}
            onClick={() => setTab('LEADERBOARD')}
          >
            🏆 Ranks
          </button>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {init?.isAuthenticated ? (
            <>
              <span className="pill pill-ok">🔥 {init.streak}d</span>
              <span className="pill">u/{init.username}</span>
            </>
          ) : (
            <span className="pill">Spectator</span>
          )}
          <button
            className="btn btn-outline btn-sm"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              railAudio.muted = next;
            }}
            aria-label="Toggle sound"
          >
            {muted ? '🔇' : '🔊'}
          </button>
        </div>
      </header>

      {tab === 'PLAY' && (
        <div className="game-grid">
          {/* Left Column: Compact Stepper + Board + Sticky-Friendly Action Row */}
          <div className="panel">
            {lines.length > 1 ? (
              <div className="line-stepper">
                {lines.map((ln, idx) => {
                  const solved = progress.solvedByLine[idx];
                  const crashes = progress.crashesByLine[idx] ?? 0;
                  return (
                    <button
                      key={ln.id}
                      className={`line-step ${lineIdx === idx ? 'active' : solved ? 'done' : ''}`}
                      onClick={() => {
                        stopPlayback();
                        setLineIdx(idx);
                        setLastSim(null);
                      }}
                    >
                      <span>{idx === 0 ? 'S1 · Local' : idx === 1 ? 'S2 · Switch' : 'S3 · Central'}</span>
                      <span>{solved ? '✅' : crashes > 0 ? `💥${crashes}` : `${ln.trains.length}🚂`}</span>
                    </button>
                  );
                })}
              </div>
            ) : localDraft ? (
              <div className="banner banner-info">
                <span>
                  Draft Preview: <strong>{localDraft.title}</strong>
                </span>
                <button className="btn btn-outline btn-sm" onClick={() => setLocalDraft(null)}>
                  Exit Draft
                </button>
              </div>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '0.94rem' }}>{level.title}</strong>
                <span className="pill pill-navy">{level.mechanicBadge}</span>
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <span className={`pill ${tracksUsed > level.budget ? 'pill-danger' : ''}`}>
                  Rails {tracksUsed}/{level.budget}
                </span>
                <span className="pill">Par {level.parTracks}</span>
              </div>
            </div>

            <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>{mechanicLegend(level)}</div>

            <RailBoard
              level={level}
              tracks={currentTracks}
              tool={tool}
              isPlaying={isPlaying}
              animTrains={animTrains}
              liveSwitches={liveSwitches}
              liveOpenGates={liveOpenGates}
              liveWaypoints={liveWaypoints}
              crash={activeCrash}
              activeNearMiss={activeNearMiss}
              showHeatmap={showHeatmap}
              heatmap={heatmap}
              hintKeys={hintKeySet}
              shake={shake}
              toast={inBoardToast}
              onCellClick={handleCellClick}
              onCellErase={handleCellErase}
              onTracksPatch={handleTracksPatch}
            />

            {/* Primary Action Bar (Fits 100% on 1 row on both 390px mobile & desktop!) */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                className="btn btn-primary btn-sm"
                style={{ flex: '1 1 92px', padding: '8px 10px', fontSize: '0.82rem' }}
                onClick={isPlaying ? stopPlayback : runDispatch}
              >
                {isPlaying ? '■ STOP' : '▶ DISPATCH'}
              </button>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => {
                  stopPlayback();
                  setLastSim(null);
                  setTracksByLine((prev) => ({ ...prev, [lineIdx]: {} }));
                }}
              >
                Clear
              </button>
              {!localDraft && (
                <button className="btn btn-outline btn-sm" onClick={requestServerHint} title="-90 pts penalty">
                  💡 Hint
                </button>
              )}
              <button
                className={`btn btn-sm ${showHeatmap ? 'btn-navy' : 'btn-outline'}`}
                onClick={() => setShowHeatmap((s) => !s)}
              >
                🔥 {heatmap.totalCollisions}
              </button>
              <button
                className={`btn btn-sm ${showManualTools ? 'btn-navy' : 'btn-outline'}`}
                onClick={() => setShowManualTools((v) => !v)}
              >
                Rails {showManualTools ? '▴' : '▾'}
              </button>
            </div>

            {/* Collapsible Manual Piece Drawer (keeps mobile viewport clean while preserving precision editing) */}
            {showManualTools && (
              <div className="palette-row" aria-label="Track pieces">
                {TOOLS.map((t) => (
                  <button
                    key={t.id}
                    className={`tool-btn ${tool === t.id ? 'active' : ''}`}
                    onClick={() => setTool(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Honest Verified Telemetry & Spoiler-Free Share */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {crashCallout && (
              <div className="banner banner-crash">
                <strong>💥 {crashCallout}</strong>
              </div>
            )}

            {/* Honest Subreddit Collision Heatmap Summary */}
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>🔥 Verified Collision Heatmap</div>
                <span className="pill">{heatmap.totalCollisions} logged</span>
              </div>
              <p style={{ fontSize: '0.8rem', color: 'var(--muted)', lineHeight: 1.44 }}>
                {heatmap.topCoord ? (
                  <>
                    <strong>{heatmap.topSharePct}%</strong> of verified train/gate collisions on this post happened at{' '}
                    <strong>{heatmap.topCoord}</strong> ({init?.collisionUsersCount ?? 0} dispatchers caught).
                  </>
                ) : (
                  'Zero collisions recorded on this post so far — only real server-verified train & gate collisions appear on the heatmap.'
                )}
              </p>
              <div className="splash-stats">
                <div className="stat-box">
                  <div className="stat-val">
                    {completedList.length}/{lines.length}
                  </div>
                  <div className="stat-lbl">Sectors Solved</div>
                </div>
                <div className="stat-box">
                  <div className="stat-val" style={{ color: 'var(--green)' }}>
                    {totalScore}
                  </div>
                  <div className="stat-lbl">Verified Score</div>
                </div>
                <div className="stat-box">
                  <div className="stat-val" style={{ color: 'var(--red)' }}>
                    {totalUserCrashes}
                  </div>
                  <div className="stat-lbl">Attempts Lost</div>
                </div>
              </div>
            </div>

            {/* Spoiler-Free Reddit Comment Share */}
            {completedList.length > 0 && (
              <div className="panel">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>
                    {allCompleted ? '🏆 All Sectors Dispatched!' : '📋 Verified Scorecard'}
                  </div>
                  {percentileBeat !== null && <span className="pill pill-ok">Top {100 - percentileBeat + 1}%</span>}
                </div>
                <div className="share-box">{shareMarkdown}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    disabled={!init?.isAuthenticated}
                    onClick={postToRedditComments}
                  >
                    {init?.isAuthenticated ? `💬 Comment as u/${init.username}` : 'Sign in to Comment'}
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(shareMarkdown);
                      setShareStatus('📋 Copied verified scorecard!');
                    }}
                  >
                    Copy
                  </button>
                </div>
                {shareStatus && (
                  <div style={{ fontSize: '0.76rem', color: 'var(--green)', fontWeight: 700 }}>{shareStatus}</div>
                )}
              </div>
            )}

            {/* Concise Mechanic Guide (Zero Solution Spoilers!) */}
            <div className="panel" style={{ gap: 5 }}>
              <div style={{ fontWeight: 800, fontSize: '0.84rem' }}>Yard Signals Legend</div>
              <div style={{ fontSize: '0.77rem', color: 'var(--muted)', lineHeight: 1.48 }}>
                • <strong>┼ Crossing:</strong> Perpendicular rails cross automatically.<br />
                • <strong>★ Checkpoint:</strong> Matching train must pass ★ before its ring.<br />
                • <strong>PAD → LOCKED:</strong> Any train hitting PAD unlocks the gate.<br />
                • <strong>FLIP:</strong> Toggles to the dashed rail each time a train crosses.<br />
                • <strong>T+1 / T+2:</strong> Train waits N ticks before leaving depot.
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'UGC' && (
        <TrapBuilder
          username={init?.username ?? null}
          isAuthenticated={Boolean(init?.isAuthenticated)}
          subreddit={init?.subreddit ?? 'SwitchyardDaily'}
          onPlayCustomNow={(lvl) => {
            setLocalDraft(lvl);
            setLineIdx(0);
            setTracksByLine({ 0: {} });
            setTab('PLAY');
          }}
        />
      )}

      {tab === 'LEADERBOARD' && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>
                🏆 r/{init?.subreddit ?? 'SwitchyardDaily'} Verified Leaderboard
              </div>
              <div className="brand-sub">100% SERVER-SIMULATED SCORES · POST #{init?.dayNumber ?? 1}</div>
            </div>
            <span className="pill pill-navy">🔥 Best Streak: {init?.bestStreak ?? 0}d</span>
          </div>

          {leaderboard.length === 0 ? (
            <div className="banner banner-info">
              No verified full 3-sector dispatches on this post yet — solve all 3 sectors to claim #1!
            </div>
          ) : (
            <table className="lb-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Dispatcher</th>
                  <th>Score</th>
                  <th>Failed Attempts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={row.username} className={row.username === init?.username ? 'me' : ''}>
                    <td>#{row.rank}</td>
                    <td>u/{row.username}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 800 }}>{row.score.toLocaleString()}</td>
                    <td>{row.crashes === 0 ? '⚡ 0' : `💥 ${row.crashes}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GameApp />
  </StrictMode>
);
