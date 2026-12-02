import './styles.css';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { generateDailyBundle, getUtcDateKey } from '../shared/daily.ts';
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
  LevelSpec,
  LineResultRecord,
  NearMissEvent,
  SimulationResult,
  TrackType,
  TrainFrameState,
} from '../shared/types.ts';
import { RailBoard, type PaletteTool } from './components/RailBoard.tsx';
import { TrapBuilder } from './components/TrapBuilder.tsx';
import { railAudio } from './sound.ts';

const TOOLS: Array<{ id: PaletteTool; label: string }> = [
  { id: 'AUTO', label: 'Drag/Auto' },
  { id: 'H', label: '─' },
  { id: 'V', label: '│' },
  { id: 'SE', label: '┌' },
  { id: 'SW', label: '┐' },
  { id: 'NW', label: '┘' },
  { id: 'NE', label: '└' },
  { id: 'CROSS', label: '┼' },
  { id: 'ERASE', label: 'Erase' },
];

function GameApp() {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [tab, setTab] = useState<'PLAY' | 'UGC' | 'LEADERBOARD'>('PLAY');
  const [activeCustom, setActiveCustom] = useState<LevelSpec | null>(null);
  const [lineIdx, setLineIdx] = useState(0);
  const [tracksByLine, setTracksByLine] = useState<Record<number, Record<string, TrackType>>>({
    0: {},
    1: {},
    2: {},
  });
  const [crashesByLine, setCrashesByLine] = useState<Record<number, number>>({ 0: 0, 1: 0, 2: 0 });
  const [hintsByLine, setHintsByLine] = useState<Record<number, number>>({ 0: 0, 1: 0, 2: 0 });
  const [resultsByLine, setResultsByLine] = useState<Record<number, LineResultRecord>>({});

  const [tool, setTool] = useState<PaletteTool>('AUTO');
  const [muted, setMuted] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [hintKey, setHintKey] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [animTrains, setAnimTrains] = useState<Array<TrainFrameState & { x: number; y: number }>>([]);
  const [lastSim, setLastSim] = useState<SimulationResult | null>(null);
  const [crashCallout, setCrashCallout] = useState<string | null>(null);
  const [activeNearMiss, setActiveNearMiss] = useState<NearMissEvent | null>(null);
  const [shake, setShake] = useState(false);

  const [heatmap, setHeatmap] = useState<CrashHeatmapData>({
    totalCrashes: 0,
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
        if (data.customLevel) setActiveCustom(data.customLevel);
      })
      .catch(() => {});
  }, []);

  const dateKey = init?.dateKey ?? getUtcDateKey();
  const bundle = useMemo(() => generateDailyBundle(dateKey), [dateKey]);
  const level: LevelSpec = activeCustom ?? bundle.lines[lineIdx];
  const currentTracks = tracksByLine[lineIdx] ?? {};
  const tracksUsed = countPlayerTracks(level, currentTracks);
  const totalLines = activeCustom ? 1 : 3;
  const allCompleted = activeCustom
    ? Boolean(resultsByLine[0])
    : Boolean(resultsByLine[0] && resultsByLine[1] && resultsByLine[2]);

  const stopPlayback = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
    setAnimTrains([]);
    setActiveNearMiss(null);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const updateLineTracks = (updater: (prev: Record<string, TrackType>) => Record<string, TrackType>) => {
    setLastSim(null);
    setCrashCallout(null);
    setTracksByLine((prev) => ({ ...prev, [lineIdx]: updater(prev[lineIdx] ?? {}) }));
  };

  const handleCellClick = (r: number, c: number) => {
    if (isFixedCell(level, r, c)) return;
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

  const applyHint = () => {
    // Pick one unplaced or differing tile from the verified solutionTracks
    for (const [k, track] of Object.entries(level.solutionTracks)) {
      if (currentTracks[k] !== track) {
        railAudio.clickTrack();
        setHintKey(k);
        setHintsByLine((prev) => ({ ...prev, [lineIdx]: (prev[lineIdx] ?? 0) + 1 }));
        updateLineTracks((prev) => ({ ...prev, [k]: track }));
        return;
      }
    }
  };

  const loadObviousTrapPreview = () => {
    stopPlayback();
    railAudio.clickTrack();
    setLastSim(null);
    setCrashCallout(null);
    setTracksByLine((prev) => ({ ...prev, [lineIdx]: { ...level.obviousTrapTracks } }));
  };

  const runDispatch = () => {
    stopPlayback();
    const sim = simulateDispatch(level, currentTracks, {
      crashesBefore: crashesByLine[lineIdx] ?? 0,
      hintsUsed: hintsByLine[lineIdx] ?? 0,
    });
    setLastSim(null);
    setCrashCallout(null);
    setIsPlaying(true);
    railAudio.dispatchWhistle();

    const msPerTick = 260;
    const totalTicks = Math.max(1, sim.frames.length - 1);
    const startTs = performance.now();
    let lastSoundTick = 0;

    const step = (now: number) => {
      const elapsed = now - startTs;
      const exactTick = elapsed / msPerTick;
      const idx = Math.min(totalTicks - 1, Math.floor(exactTick));
      const frac = Math.min(1, exactTick - idx);
      const nextFrame = sim.frames[idx + 1] ?? sim.frames[sim.frames.length - 1];

      if (idx + 1 > lastSoundTick) {
        lastSoundTick = idx + 1;
        railAudio.tickStep(lastSoundTick);
        const nm = sim.nearMisses.find((n) => n.tick === lastSoundTick);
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

      // Simulation ended
      setIsPlaying(false);
      setLastSim(sim);

      if (sim.status === 'WIN') {
        railAudio.victoryChord();
        const rec: LineResultRecord = {
          lineIndex: lineIdx,
          crashes: crashesByLine[lineIdx] ?? 0,
          tracksUsed: sim.tracksUsed,
          parTracks: sim.parTracks,
          nearMisses: sim.nearMisses.length,
          hintsUsed: hintsByLine[lineIdx] ?? 0,
          score: sim.score,
          medal: sim.medal === 'NONE' ? 'BRONZE' : sim.medal,
        };
        const updated = { ...resultsByLine, [lineIdx]: rec };
        setResultsByLine(updated);

        // Submit to Devvit Redis if all lines (or custom trap) are complete
        const isDoneNow = activeCustom
          ? Boolean(updated[0])
          : Boolean(updated[0] && updated[1] && updated[2]);
        if (isDoneNow) {
          const ordered = activeCustom ? [updated[0]] : [updated[0], updated[1], updated[2]];
          const totalScore = ordered.reduce((s, r) => s + r.score, 0);
          const totalCrashes = ordered.reduce((s, r) => s + r.crashes, 0);
          void fetch('/api/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ totalScore, totalCrashes, results: ordered }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (!d?.ok) return;
              setLeaderboard(d.leaderboard);
              setHeatmap(d.heatmap);
              setPercentileBeat(d.percentileBeat);
              setInit((prev) =>
                prev
                  ? { ...prev, streak: d.streak, bestStreak: d.bestStreak, totalWins: d.totalWins }
                  : prev
              );
            })
            .catch(() => {});
        }
      } else {
        railAudio.crashBang();
        setShake(true);
        window.setTimeout(() => setShake(false), 380);
        setCrashesByLine((prev) => ({ ...prev, [lineIdx]: (prev[lineIdx] ?? 0) + 1 }));
        if (sim.crash) {
          void fetch('/api/crash', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ coord: sim.crash.coord, lineIndex: lineIdx, kind: sim.crash.kind }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.ok) {
                setHeatmap(d.heatmap);
                setCrashCallout(d.callout);
              }
            })
            .catch(() => {});
        }
      }
    };

    rafRef.current = requestAnimationFrame(step);
  };

  const completedList: LineResultRecord[] = activeCustom
    ? resultsByLine[0]
      ? [resultsByLine[0]]
      : []
    : ([0, 1, 2].map((i) => resultsByLine[i]).filter(Boolean) as LineResultRecord[]);

  const totalScore = completedList.reduce((sum, r) => sum + r.score, 0);

  const shareMarkdown = useMemo(() => {
    if (completedList.length === 0) return '';
    return buildSpoilerFreeComment({
      dayNumber: bundle.dayNumber,
      subreddit: init?.subreddit ?? 'SwitchyardDaily',
      results: completedList,
      totalScore,
      streak: Math.max(1, init?.streak ?? 1),
      topCrashCoord: heatmap.topCoord,
      customTitle: activeCustom?.title ?? null,
    });
  }, [completedList, bundle.dayNumber, init?.subreddit, init?.streak, totalScore, heatmap.topCoord, activeCustom]);

  const postToRedditComments = async () => {
    setShareStatus('Posting spoiler-free run to comments...');
    try {
      const res = await fetch('/api/share-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          results: completedList,
          totalScore,
          streak: Math.max(1, init?.streak ?? 1),
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setShareStatus('✅ Posted your spoiler-free crash story to the Reddit comments!');
      } else {
        setShareStatus(`📋 Copied fallback (${data.error ?? 'use Copy Card'})`);
      }
    } catch {
      setShareStatus('📋 Use Copy Card to paste into comments.');
    }
  };

  const activeCrash: CrashInfo | undefined = lastSim && lastSim.status !== 'WIN' ? lastSim.crash : undefined;

  return (
    <div className="app-shell">
      {/* Top Dispatch Header */}
      <header className="topbar">
        <div className="brand-row">
          <img src="/logo.svg" alt="SWITCHYARD Emblem" width={38} height={38} style={{ borderRadius: 9 }} />
          <div>
            <div className="brand-title">
              SWITCH<span>YARD</span>
            </div>
            <div className="brand-sub">
              {activeCustom
                ? `UGC TRAP · BY u/${activeCustom.author ?? 'redditor'}`
                : `DAILY #${bundle.dayNumber} · ${dateKey} · r/${init?.subreddit ?? 'SwitchyardDaily'}`}
            </div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Switchyard views">
          <button className={`nav-tab ${tab === 'PLAY' ? 'active' : ''}`} onClick={() => setTab('PLAY')}>
            🚂 Play
          </button>
          <button className={`nav-tab ${tab === 'UGC' ? 'active' : ''}`} onClick={() => setTab('UGC')}>
            🛠️ Trap Builder
          </button>
          <button
            className={`nav-tab ${tab === 'LEADERBOARD' ? 'active' : ''}`}
            onClick={() => setTab('LEADERBOARD')}
          >
            🏆 Leaderboard
          </button>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="pill pill-ok">🔥 {init?.streak ?? 0}d</span>
          <span className="pill">u/{init?.username ?? 'guest'}</span>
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
          {/* Left Column: Board & Controls */}
          <div className="panel">
            {!activeCustom ? (
              <div className="line-stepper">
                {bundle.lines.map((ln, idx) => {
                  const done = Boolean(resultsByLine[idx]);
                  const crashes = crashesByLine[idx] ?? 0;
                  return (
                    <button
                      key={ln.id}
                      className={`line-step ${lineIdx === idx ? 'active' : done ? 'done' : ''}`}
                      onClick={() => {
                        stopPlayback();
                        setLineIdx(idx);
                        setLastSim(null);
                        setHintKey(null);
                      }}
                    >
                      <span>{idx === 0 ? '1 · Local' : idx === 1 ? '2 · Express' : '3 · Central'}</span>
                      <span>{done ? '✅' : crashes > 0 ? `💥${crashes}` : `${ln.trains.length}🚂`}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="banner banner-info">
                <span>
                  Playing Community Trap <strong>&quot;{activeCustom.title}&quot;</strong>
                </span>
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setActiveCustom(null);
                    setResultsByLine({});
                    setLineIdx(0);
                  }}
                >
                  Back to Daily
                </button>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>{level.title}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>{level.subtitle}</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span className={`pill ${tracksUsed > level.budget ? 'pill-danger' : ''}`}>
                  Rails {tracksUsed}/{level.budget}
                </span>
                <span className="pill">Par {level.parTracks}</span>
              </div>
            </div>

            <RailBoard
              level={level}
              tracks={currentTracks}
              tool={tool}
              isPlaying={isPlaying}
              animTrains={animTrains}
              crash={activeCrash}
              activeNearMiss={activeNearMiss}
              showHeatmap={showHeatmap}
              heatmap={heatmap}
              hintKey={hintKey}
              shake={shake}
              onCellClick={handleCellClick}
              onCellErase={handleCellErase}
              onTracksPatch={handleTracksPatch}
            />

            {/* Primary Dispatch + Helper Controls */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                className="btn btn-primary btn-sm"
                style={{ flex: '1 1 135px', padding: '9px 12px', fontSize: '0.84rem' }}
                onClick={isPlaying ? stopPlayback : runDispatch}
              >
                {isPlaying ? '■ STOP & EDIT' : '▶ DISPATCH'}
              </button>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => {
                  stopPlayback();
                  setLastSim(null);
                  setHintKey(null);
                  setTracksByLine((prev) => ({ ...prev, [lineIdx]: {} }));
                }}
              >
                Clear
              </button>
              <button className="btn btn-outline btn-sm" onClick={loadObviousTrapPreview} title="Lay straight rails to see the trap">
                Straight
              </button>
              <button className="btn btn-outline btn-sm" onClick={applyHint}>
                💡 Hint
              </button>
              <button
                className={`btn btn-sm ${showHeatmap ? 'btn-navy' : 'btn-outline'}`}
                onClick={() => setShowHeatmap((s) => !s)}
              >
                🔥 Heatmap
              </button>
            </div>

            {/* Compact Track Palette */}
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
          </div>

          {/* Right Column: Live Status, Crash Telemetry & Share Card */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {activeCrash && (
              <div className="panel" style={{ borderColor: 'rgba(224,74,47,0.5)' }}>
                <div className="banner banner-crash" style={{ flexDirection: 'column', gap: 6 }}>
                  <strong>💥 {activeCrash.reason}</strong>
                  {crashCallout && <span>{crashCallout}</span>}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  <strong>Pro Tip:</strong> Drag a 2-tile curved detour <em>upstream</em> on one train so it crosses 2 ticks later!
                </div>
              </div>
            )}

            {lastSim?.status === 'WIN' && (
              <div className="panel" style={{ borderColor: 'rgba(13,138,97,0.5)' }}>
                <div className="banner banner-win" style={{ flexDirection: 'column', gap: 5 }}>
                  <strong>
                    ✅ CLEAN DISPATCH! · {lastSim.medal} MEDAL · {lastSim.score} pts
                  </strong>
                  <span>
                    Used {lastSim.tracksUsed} rails (Par {lastSim.parTracks})
                    {lastSim.nearMisses.length > 0
                      ? ` · ⚡ ${lastSim.nearMisses.length} thrilling near-miss (+40 bonus)!`
                      : ''}
                  </span>
                </div>
                {!activeCustom && lineIdx < 2 && (
                  <button
                    className="btn btn-green"
                    onClick={() => {
                      stopPlayback();
                      setLineIdx((i) => Math.min(2, i + 1));
                      setLastSim(null);
                      setHintKey(null);
                    }}
                  >
                    Next Line ({lineIdx === 0 ? '2 · Express' : '3 · Grand Central'}) →
                  </button>
                )}
              </div>
            )}

            {/* Subreddit Crash Heatmap Card */}
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>🔥 Subreddit Crash Telemetry</div>
                <span className="pill pill-danger">{heatmap.totalCrashes} crashes today</span>
              </div>
              <p style={{ fontSize: '0.82rem', color: 'var(--muted)', lineHeight: 1.45 }}>
                {heatmap.topCoord ? (
                  <>
                    <strong>{heatmap.topSharePct}%</strong> of all crashes in{' '}
                    <strong>r/{init?.subreddit ?? 'SwitchyardDaily'}</strong> happened at crossing{' '}
                    <strong>{heatmap.topCoord}</strong>. Toggle <strong>Crash Map</strong> to see where Redditors wrecked!
                  </>
                ) : (
                  'Be the first dispatcher to test today’s crossing!'
                )}
              </p>
              <div className="splash-stats">
                <div className="stat-box">
                  <div className="stat-val">{completedList.length}/{totalLines}</div>
                  <div className="stat-lbl">Lines Cleared</div>
                </div>
                <div className="stat-box">
                  <div className="stat-val" style={{ color: 'var(--green)' }}>{totalScore}</div>
                  <div className="stat-lbl">Total Score</div>
                </div>
                <div className="stat-box">
                  <div className="stat-val" style={{ color: 'var(--red)' }}>
                    {(crashesByLine[0] ?? 0) + (crashesByLine[1] ?? 0) + (crashesByLine[2] ?? 0)}
                  </div>
                  <div className="stat-lbl">Your Crashes</div>
                </div>
              </div>
            </div>

            {/* Spoiler-Free Reddit Share Card */}
            {completedList.length > 0 && (
              <div className="panel">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>
                    {allCompleted ? '🏆 Daily Run Complete!' : '📋 Share Progress (Spoiler-Free)'}
                  </div>
                  {percentileBeat !== null && (
                    <span className="pill pill-ok">Beat {percentileBeat}% today!</span>
                  )}
                </div>
                <div className="share-box">{shareMarkdown}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={postToRedditComments}>
                    💬 Post to Reddit Comments
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(shareMarkdown);
                      setShareStatus('📋 Copied spoiler-free scorecard!');
                    }}
                  >
                    Copy Card
                  </button>
                </div>
                {shareStatus && <div style={{ fontSize: '0.78rem', color: 'var(--green)', fontWeight: 700 }}>{shareStatus}</div>}
              </div>
            )}

            {/* Quick How-To-Play */}
            <div className="panel" style={{ gap: 6 }}>
              <div style={{ fontWeight: 800, fontSize: '0.86rem' }}>3-Second Dispatch Rules</div>
              <div style={{ fontSize: '0.79rem', color: 'var(--muted)', lineHeight: 1.48 }}>
                1. <strong>Drag across tiles</strong> from each colored arrow to its matching ring (or tap tiles to rotate).<br />
                2. Crossing tracks merge into a <strong>Diamond Crossing (┼)</strong> automatically.<br />
                3. Hit <strong>▶ DISPATCH</strong>—if trains collide, add a 2-tile bend so one arrives 2 ticks later!
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'UGC' && (
        <TrapBuilder
          username={init?.username ?? 'rail_guest'}
          subreddit={init?.subreddit ?? 'SwitchyardDaily'}
          onPlayCustomNow={(lvl) => {
            setActiveCustom(lvl);
            setLineIdx(0);
            setTracksByLine({ 0: {}, 1: {}, 2: {} });
            setResultsByLine({});
            setTab('PLAY');
          }}
        />
      )}

      {tab === 'LEADERBOARD' && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>
                🏆 r/{init?.subreddit ?? 'SwitchyardDaily'} Daily Leaderboard
              </div>
              <div className="brand-sub">POWERED BY DEVVIT REDIS · TOP 10 CLEAN DISPATCHERS TODAY</div>
            </div>
            <span className="pill pill-navy">🔥 Your Best Streak: {init?.bestStreak ?? 0}d</span>
          </div>

          {leaderboard.length === 0 ? (
            <div className="banner banner-info">No dispatches logged yet today—finish all 3 lines to claim #1!</div>
          ) : (
            <table className="lb-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Redditor</th>
                  <th>Score</th>
                  <th>Crashes Before Win</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={row.username} className={row.username === init?.username ? 'me' : ''}>
                    <td>#{row.rank}</td>
                    <td>u/{row.username}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 800 }}>{row.score.toLocaleString()}</td>
                    <td>{row.crashes === 0 ? '⚡ Flawless' : `💥 ${row.crashes}`}</td>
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
