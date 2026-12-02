import React, { useState } from 'react';
import { countPlayerTracks, nextTrackRotation, posKey, simulateDispatch } from '../../shared/engine.ts';
import type { Direction, GridPos, LevelSpec, TrackType, TrainSpec } from '../../shared/types.ts';
import { RailBoard } from './RailBoard.tsx';
import { railAudio } from '../sound.ts';

interface TrapBuilderProps {
  username: string;
  subreddit: string;
  onPlayCustomNow: (level: LevelSpec) => void;
}

const DEFAULT_TRAINS: TrainSpec[] = [
  { id: 'red', name: 'Red Local', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 5 } },
  { id: 'blue', name: 'Blue Express', color: '#1D6FD8', start: { r: 0, c: 2, dir: 'S' }, goal: { r: 5, c: 2 } },
];

const DIRS: Direction[] = ['E', 'S', 'W', 'N'];

export const TrapBuilder: React.FC<TrapBuilderProps> = ({ username, subreddit, onPlayCustomNow }) => {
  const [title, setTitle] = useState('The Innocent C3 Crossroad');
  const [mode, setMode] = useState<'DESIGN' | 'PROVE'>('DESIGN');
  const [brush, setBrush] = useState<'BLOCK' | 'RED_S' | 'RED_G' | 'BLUE_S' | 'BLUE_G'>('BLOCK');
  const [trains, setTrains] = useState<TrainSpec[]>(DEFAULT_TRAINS);
  const [blocks, setBlocks] = useState<GridPos[]>([
    { r: 4, c: 4 },
    { r: 1, c: 4 },
  ]);
  const [solutionTracks, setSolutionTracks] = useState<Record<string, TrackType>>({});
  const [statusMsg, setStatusMsg] = useState<string>(
    'Step 1: Place barriers or move stations, then switch to "Prove Solvable" and verify your trap!'
  );
  const [verified, setVerified] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);

  const previewLevel: LevelSpec = {
    id: 'ugc-draft',
    lineIndex: 0,
    title: title || 'Untitled Trap',
    subtitle: `Built by u/${username}`,
    rows: 6,
    cols: 6,
    blocks,
    trains,
    budget: 24,
    parTracks: Math.max(4, countPlayerTracks({
      id: 'tmp', lineIndex: 0, title: '', subtitle: '', rows: 6, cols: 6, blocks, trains,
      budget: 24, parTracks: 10, trapHintCoord: 'C3', solutionTracks: {}, obviousTrapTracks: {},
    }, solutionTracks)),
    trapHintCoord: 'C3',
    solutionTracks,
    obviousTrapTracks: {},
    author: username,
  };

  const handleDesignClick = (r: number, c: number) => {
    setVerified(false);
    setPublishedUrl(null);
    railAudio.clickTrack();

    if (brush === 'BLOCK') {
      const occupiedByTrain = trains.some(
        (t) => (t.start.r === r && t.start.c === c) || (t.goal.r === r && t.goal.c === c)
      );
      if (occupiedByTrain) return;
      setBlocks((prev) =>
        prev.some((b) => b.r === r && b.c === c)
          ? prev.filter((b) => !(b.r === r && b.c === c))
          : [...prev, { r, c }]
      );
      return;
    }

    setBlocks((prev) => prev.filter((b) => !(b.r === r && b.c === c)));
    setTrains((prev) =>
      prev.map((t) => {
        if (brush === 'RED_S' && t.id === 'red') {
          const same = t.start.r === r && t.start.c === c;
          const nextDir = same ? DIRS[(DIRS.indexOf(t.start.dir) + 1) % 4] : t.start.dir;
          return { ...t, start: { r, c, dir: nextDir } };
        }
        if (brush === 'RED_G' && t.id === 'red') return { ...t, goal: { r, c } };
        if (brush === 'BLUE_S' && t.id === 'blue') {
          const same = t.start.r === r && t.start.c === c;
          const nextDir = same ? DIRS[(DIRS.indexOf(t.start.dir) + 1) % 4] : t.start.dir;
          return { ...t, start: { r, c, dir: nextDir } };
        }
        if (brush === 'BLUE_G' && t.id === 'blue') return { ...t, goal: { r, c } };
        return t;
      })
    );
  };

  const handleProveClick = (r: number, c: number) => {
    setVerified(false);
    const k = posKey(r, c);
    railAudio.clickTrack();
    setSolutionTracks((prev) => ({
      ...prev,
      [k]: prev[k] ? nextTrackRotation(prev[k]) : 'H',
    }));
  };

  const handleProveErase = (r: number, c: number) => {
    setVerified(false);
    const k = posKey(r, c);
    railAudio.eraseTrack();
    setSolutionTracks((prev) => {
      const copy = { ...prev };
      delete copy[k];
      return copy;
    });
  };

  const verifySolution = () => {
    const sim = simulateDispatch(previewLevel, solutionTracks);
    if (sim.status === 'WIN') {
      railAudio.victoryChord();
      setVerified(true);
      setStatusMsg(
        `✅ Verified solvable in ${sim.tracksUsed} tracks! Your trap is ready to publish to r/${subreddit}.`
      );
    } else {
      railAudio.crashBang();
      setVerified(false);
      setStatusMsg(`💥 Not solved yet: ${sim.crash?.reason ?? sim.status}`);
    }
  };

  const publishTrap = async () => {
    if (!verified) return;
    setPublishing(true);
    try {
      const res = await fetch('/api/ugc/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: previewLevel, solutionTracks }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatusMsg(`❌ ${data.message ?? 'Could not publish trap'}`);
      } else {
        railAudio.victoryChord();
        setPublishedUrl(data.url);
        setStatusMsg(`🚂 Published to r/${subreddit}! Redditors can now try to beat your trap.`);
      }
    } catch {
      setStatusMsg('❌ Network error publishing trap.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="game-grid">
      <div className="panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: '1rem' }}>Community Trap Builder (UGC)</div>
            <div className="brand-sub">Build a deceptively simple crossing &amp; stump r/{subreddit}</div>
          </div>
          <div className="nav-tabs">
            <button
              className={`nav-tab ${mode === 'DESIGN' ? 'active' : ''}`}
              onClick={() => setMode('DESIGN')}
            >
              1. Place Map
            </button>
            <button
              className={`nav-tab ${mode === 'PROVE' ? 'active' : ''}`}
              onClick={() => setMode('PROVE')}
            >
              2. Prove Solvable
            </button>
          </div>
        </div>

        {mode === 'DESIGN' ? (
          <div className="palette-row">
            <button className={`tool-btn ${brush === 'BLOCK' ? 'active' : ''}`} onClick={() => setBrush('BLOCK')}>
              🚧 Barricade
            </button>
            <button className={`tool-btn ${brush === 'RED_S' ? 'active' : ''}`} onClick={() => setBrush('RED_S')}>
              🔴 Depot (tap=rotate)
            </button>
            <button className={`tool-btn ${brush === 'RED_G' ? 'active' : ''}`} onClick={() => setBrush('RED_G')}>
              ⭕ Red Goal
            </button>
            <button className={`tool-btn ${brush === 'BLUE_S' ? 'active' : ''}`} onClick={() => setBrush('BLUE_S')}>
              🔵 Depot (tap=rotate)
            </button>
            <button className={`tool-btn ${brush === 'BLUE_G' ? 'active' : ''}`} onClick={() => setBrush('BLUE_G')}>
              ⭕ Blue Goal
            </button>
          </div>
        ) : (
          <div className="banner banner-info">
            <span>Drag across tiles (or click to rotate) to prove a Clean Dispatch route exists.</span>
            <button className="btn btn-outline btn-sm" onClick={() => { setSolutionTracks({}); setVerified(false); }}>
              Clear Tracks
            </button>
          </div>
        )}

        <RailBoard
          level={previewLevel}
          tracks={mode === 'PROVE' ? solutionTracks : {}}
          tool={mode === 'PROVE' ? 'AUTO' : 'BLOCK'}
          isPlaying={false}
          animTrains={[]}
          showHeatmap={false}
          shake={false}
          onCellClick={mode === 'DESIGN' ? handleDesignClick : handleProveClick}
          onCellErase={mode === 'PROVE' ? handleProveErase : () => {}}
          onTracksPatch={(patch) => {
            if (mode !== 'PROVE') return;
            setVerified(false);
            railAudio.clickTrack();
            setSolutionTracks((prev) => {
              const next = { ...prev, ...patch };
              for (const [k, v] of Object.entries(next)) {
                if (!v || v === 'EMPTY') delete next[k];
              }
              return next;
            });
          }}
        />
      </div>

      <div className="panel">
        <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>Publish as New Interactive Post</div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: '0.8rem', fontWeight: 700 }}>
          Trap Title
          <input
            className="input-field"
            value={title}
            maxLength={48}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. The Innocent C3 Crossroad"
          />
        </label>

        <div className={`banner ${verified ? 'banner-win' : 'banner-info'}`}>{statusMsg}</div>

        <button className="btn btn-navy" onClick={verifySolution}>
          ▶ Verify Solvable ({countPlayerTracks(previewLevel, solutionTracks)} tracks)
        </button>

        <button
          className="btn btn-primary"
          disabled={!verified || publishing}
          onClick={publishTrap}
        >
          {publishing ? 'Publishing to Reddit...' : `🚂 Publish Trap to r/${subreddit} →`}
        </button>

        {verified && (
          <button
            className="btn btn-outline"
            onClick={() => onPlayCustomNow({ ...previewLevel, solutionTracks: {} })}
          >
            Test Play Locally →
          </button>
        )}

        {publishedUrl && (
          <div className="banner banner-win" style={{ flexDirection: 'column', gap: 4 }}>
            <strong>Live Interactive Post Created!</strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', wordBreak: 'break-all' }}>
              {publishedUrl}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
