import React, { useState } from 'react';
import { countPlayerTracks, nextTrackRotation, posKey, simulateDispatch } from '../../shared/engine.ts';
import type { Direction, GridPos, PublicLevelSpec, TrackType, TrainSpec } from '../../shared/types.ts';
import { RailBoard } from './RailBoard.tsx';
import { railAudio } from '../sound.ts';

interface TrapBuilderProps {
  username: string | null;
  isAuthenticated: boolean;
  subreddit: string;
  onPlayCustomNow: (level: PublicLevelSpec) => void;
}

const DEFAULT_TRAINS: TrainSpec[] = [
  { id: 'red', name: 'Red Express', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 5 } },
  { id: 'blue', name: 'Blue Local', color: '#1D6FD8', start: { r: 0, c: 2, dir: 'S' }, goal: { r: 5, c: 2 } },
];

const DIRS: Direction[] = ['E', 'S', 'W', 'N'];

export const TrapBuilder: React.FC<TrapBuilderProps> = ({
  username,
  isAuthenticated,
  subreddit,
  onPlayCustomNow,
}) => {
  const [title, setTitle] = useState('The C3 Timing Trap');
  const [mode, setMode] = useState<'DESIGN' | 'PROVE'>('DESIGN');
  const [brush, setBrush] = useState<'BLOCK' | 'RED_S' | 'RED_G' | 'BLUE_S' | 'BLUE_G'>('BLOCK');
  const [trains, setTrains] = useState<TrainSpec[]>(DEFAULT_TRAINS);
  const [blocks, setBlocks] = useState<GridPos[]>([
    { r: 4, c: 4 },
    { r: 1, c: 4 },
  ]);
  const [solutionTracks, setSolutionTracks] = useState<Record<string, TrackType>>({});
  const [statusMsg, setStatusMsg] = useState<string>(
    '1. Set stations & barricades (straight routes MUST collide!). 2. Prove a winning route exists.'
  );
  const [verified, setVerified] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);

  const previewBase: PublicLevelSpec = {
    id: 'ugc-draft',
    lineIndex: 0,
    title: title || 'Untitled Trap',
    mechanicBadge: 'Community Trap',
    mechanics: ['CROSSING'],
    rows: 6,
    cols: 6,
    blocks,
    trains,
    budget: 26,
    parTracks: 10,
    author: username ?? 'guest',
  };
  const usedCount = countPlayerTracks(previewBase, solutionTracks);
  const previewLevel: PublicLevelSpec = {
    ...previewBase,
    parTracks: Math.max(4, usedCount),
    budget: Math.min(28, Math.max(4, usedCount) + 4),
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
      setBlocks((prev) => {
        const exists = prev.some((b) => b.r === r && b.c === c);
        if (exists) return prev.filter((b) => !(b.r === r && b.c === c));
        if (prev.length >= 10) return prev;
        return [...prev, { r, c }];
      });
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
        `✅ Route solves in ${sim.tracksUsed} rails! Server will also verify the shortest path collides on publish.`
      );
    } else {
      railAudio.crashBang();
      setVerified(false);
      setStatusMsg(`💥 Route failed: ${sim.crash?.reason ?? sim.status}`);
    }
  };

  const publishTrap = async () => {
    if (!verified || !isAuthenticated) return;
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
        setStatusMsg(`🚂 Published to r/${subreddit} (Par ${data.parTracks} rails)!`);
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>Community Trap Builder (Max 2/day)</div>
          <div className="nav-tabs">
            <button
              className={`nav-tab ${mode === 'DESIGN' ? 'active' : ''}`}
              onClick={() => setMode('DESIGN')}
            >
              1. Map
            </button>
            <button
              className={`nav-tab ${mode === 'PROVE' ? 'active' : ''}`}
              onClick={() => setMode('PROVE')}
            >
              2. Prove Route
            </button>
          </div>
        </div>

        {mode === 'DESIGN' ? (
          <div className="palette-row">
            <button className={`tool-btn ${brush === 'BLOCK' ? 'active' : ''}`} onClick={() => setBrush('BLOCK')}>
              🚧 Barricade ({blocks.length}/10)
            </button>
            <button className={`tool-btn ${brush === 'RED_S' ? 'active' : ''}`} onClick={() => setBrush('RED_S')}>
              🔴 Depot
            </button>
            <button className={`tool-btn ${brush === 'RED_G' ? 'active' : ''}`} onClick={() => setBrush('RED_G')}>
              ⭕ Red Goal
            </button>
            <button className={`tool-btn ${brush === 'BLUE_S' ? 'active' : ''}`} onClick={() => setBrush('BLUE_S')}>
              🔵 Depot
            </button>
            <button className={`tool-btn ${brush === 'BLUE_G' ? 'active' : ''}`} onClick={() => setBrush('BLUE_G')}>
              ⭕ Blue Goal
            </button>
          </div>
        ) : (
          <div className="banner banner-info">
            <span>Draw a winning route so the server can verify solvability &amp; non-triviality.</span>
            <button className="btn btn-outline btn-sm" onClick={() => { setSolutionTracks({}); setVerified(false); }}>
              Clear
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
        <div style={{ fontWeight: 800, fontSize: '0.94rem' }}>Publish Verified Trap Post</div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: '0.79rem', fontWeight: 700 }}>
          Trap Title (3–44 chars)
          <input
            className="input-field"
            value={title}
            maxLength={44}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. The C3 Timing Trap"
          />
        </label>

        <div className={`banner ${verified ? 'banner-win' : 'banner-info'}`}>{statusMsg}</div>

        <button className="btn btn-navy" onClick={verifySolution}>
          ▶ Test Route ({usedCount} rails)
        </button>

        <button
          className="btn btn-primary"
          disabled={!verified || publishing || !isAuthenticated}
          onClick={publishTrap}
        >
          {!isAuthenticated
            ? 'Sign in to Reddit to Publish'
            : publishing
              ? 'Verifying & Publishing...'
              : `🚂 Publish Trap to r/${subreddit} →`}
        </button>

        {verified && (
          <button
            className="btn btn-outline btn-sm"
            onClick={() => onPlayCustomNow(previewLevel)}
          >
            Play Draft Locally →
          </button>
        )}

        {publishedUrl && (
          <div className="banner banner-win" style={{ flexDirection: 'column', gap: 4 }}>
            <strong>Live Interactive Post Created!</strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.71rem', wordBreak: 'break-all' }}>
              {publishedUrl}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
