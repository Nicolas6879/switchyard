import './styles.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { InitPayload } from '../shared/types.ts';

function SplashApp() {
  const [info, setInfo] = useState<InitPayload | null>(null);

  useEffect(() => {
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: InitPayload | null) => {
        if (d) setInfo(d);
      })
      .catch(() => {});
  }, []);

  const launchGame = (e: React.MouseEvent<HTMLButtonElement>) => {
    try {
      requestExpandedMode(e.nativeEvent, 'game');
    } catch {
      window.location.href = '/game.html';
    }
  };

  const collisions = info?.heatmap.totalCollisions ?? 0;
  const topCoord = info?.heatmap.topCoord ?? null;
  const players = info?.totalPlayersToday ?? 0;
  const firstLine = info?.lines?.[0];

  const subtitle = info?.isCustomPost
    ? `Community Trap: "${firstLine?.title ?? 'Custom Yard'}" by u/${firstLine?.author ?? 'redditor'}`
    : info
      ? `Daily #${info.dayNumber} · ${info.dateKey} · 3 Choreography Sectors`
      : '3 Daily Rail Choreography Sectors';

  return (
    <div className="splash-wrap">
      <div className="splash-card">
        <div className="splash-top">
          <div className="brand-row">
            <img src="/logo.svg" alt="SWITCHYARD" width={42} height={42} style={{ borderRadius: 10 }} />
            <div>
              <div className="brand-title">
                SWITCH<span>YARD</span>
              </div>
              <div className="brand-sub">{subtitle}</div>
            </div>
          </div>
          {collisions > 0 ? (
            <span className="pill pill-danger">💥 {collisions} collisions</span>
          ) : (
            <span className="pill pill-navy">⚡ Fresh Yard</span>
          )}
        </div>

        {/* Pure GPU CSS-Animated Crossing Preview (zero JS timers) */}
        <div className="splash-stage" aria-label="Crossing preview">
          <svg viewBox="0 0 440 160" width="100%" style={{ display: 'block' }}>
            <g stroke="#F6F2E9" strokeOpacity="0.08" strokeWidth="1">
              {[55, 110, 165, 220, 275, 330, 385].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="160" />
              ))}
              {[40, 80, 120].map((y) => (
                <line key={y} x1="0" y1={y} x2="440" y2={y} />
              ))}
            </g>

            <line x1="20" y1="80" x2="420" y2="80" stroke="#E04A2F" strokeWidth="10" strokeOpacity="0.35" strokeLinecap="round" />
            <line x1="20" y1="80" x2="420" y2="80" stroke="#F6F2E9" strokeWidth="2" strokeDasharray="7 7" strokeOpacity="0.55" />

            <line x1="220" y1="10" x2="220" y2="150" stroke="#3898FF" strokeWidth="10" strokeOpacity="0.35" strokeLinecap="round" />
            <line x1="220" y1="10" x2="220" y2="150" stroke="#F6F2E9" strokeWidth="2" strokeDasharray="7 7" strokeOpacity="0.55" />

            <circle
              className="splash-ring-pulse"
              cx="220"
              cy="80"
              r="28"
              fill="none"
              stroke="#F5B82E"
              strokeWidth="2.5"
              strokeDasharray="6 4"
            />

            <polygon points="220,62 238,80 220,98 202,80" fill="#16233B" stroke="#F5B82E" strokeWidth="2.5" />
            <text
              x="220"
              y="84"
              textAnchor="middle"
              fill="#F6F2E9"
              fontSize="10"
              fontWeight="800"
              fontFamily="ui-monospace, monospace"
            >
              {topCoord ?? '┼'}
            </text>

            <g className="splash-train-h">
              <rect x="-15" y="-9" width="30" height="18" rx="6" fill="#E04A2F" stroke="#F6F2E9" strokeWidth="2" />
              <circle cx="8" cy="0" r="3" fill="#F5B82E" />
            </g>

            <g className="splash-train-v">
              <rect x="-9" y="-15" width="18" height="30" rx="6" fill="#2D8CFF" stroke="#F6F2E9" strokeWidth="2" />
              <circle cx="0" cy="8" r="3" fill="#F5B82E" />
            </g>
          </svg>
        </div>

        <div className="splash-hook">
          {topCoord ? (
            <>
              Deadliest junction on this post: <strong>{topCoord}</strong>. Route every locomotive cleanly through checkpoints, switches &amp; gates.
            </>
          ) : (
            <>
              Draw the rails, coordinate switches &amp; signal gates, and dispatch every locomotive without a collision.
            </>
          )}
        </div>

        <div className="splash-stats">
          <div className="stat-box">
            <div className="stat-val" style={{ color: topCoord ? '#e04a2f' : 'var(--navy)' }}>
              {topCoord ?? (info?.isCustomPost ? '1 Trap' : '3 Sectors')}
            </div>
            <div className="stat-lbl">{topCoord ? 'Hotspot Tile' : 'Daily Format'}</div>
          </div>
          <div className="stat-box">
            <div className="stat-val">{collisions}</div>
            <div className="stat-lbl">Verified Crashes</div>
          </div>
          <div className="stat-box">
            <div className="stat-val" style={{ color: '#0d8a61' }}>
              {info?.alreadyCompletedToday ? `${info.todayBestScore} pts` : players > 0 ? `${players} solved` : 'Be #1'}
            </div>
            <div className="stat-lbl">{info?.alreadyCompletedToday ? 'Your Score' : 'Leaderboard'}</div>
          </div>
        </div>

        <button className="btn btn-primary" style={{ width: '100%', padding: '12px 18px', fontSize: '0.98rem' }} onClick={launchGame}>
          {info?.alreadyCompletedToday ? '▶ VIEW / IMPROVE DISPATCH' : "▶ PLAY TODAY'S DISPATCH"}
        </button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SplashApp />
  </StrictMode>
);
