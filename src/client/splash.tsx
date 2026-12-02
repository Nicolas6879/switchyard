import './styles.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { InitPayload } from '../shared/types.ts';

function SplashApp() {
  const [info, setInfo] = useState<InitPayload | null>(null);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: InitPayload | null) => {
        if (d) setInfo(d);
      })
      .catch(() => {});

    const timer = window.setInterval(() => {
      setPhase((p) => (p + 1) % 100);
    }, 36);
    return () => window.clearInterval(timer);
  }, []);

  const launchGame = (e: React.MouseEvent<HTMLButtonElement>) => {
    try {
      requestExpandedMode(e.nativeEvent, 'game');
    } catch {
      window.location.href = '/game.html';
    }
  };

  // Animated "near-miss vs crash" mini rail preview directly inside the Reddit feed!
  const t = phase / 100;
  const redX = 24 + t * 392;
  const blueY = 12 + t * 136;
  const nearCenter = Math.abs(redX - 220) < 26 && Math.abs(blueY - 80) < 22;

  const topCrash = info?.heatmap.topCoord ?? 'C3';
  const crashRate = info?.crashRatePct ?? 72;
  const dayNum = info?.dayNumber ?? 336;
  const titleLine = info?.customLevel
    ? `Community Trap: "${info.customLevel.title}" by u/${info.customLevel.author ?? 'redditor'}`
    : `Today's Switchyard #${dayNum} — 3 Rail Lines`;

  return (
    <div className="splash-wrap">
      <div className="splash-card">
        <div className="splash-top">
          <div className="brand-row">
            <img src="/logo.svg" alt="SWITCHYARD" width={44} height={44} style={{ borderRadius: 10 }} />
            <div>
              <div className="brand-title">
                SWITCH<span>YARD</span>
              </div>
              <div className="brand-sub">{titleLine}</div>
            </div>
          </div>
          <span className="pill pill-danger">💥 {crashRate}% crashed</span>
        </div>

        <div className="splash-stage" aria-label="Live crossing preview">
          <svg viewBox="0 0 440 160" width="100%" style={{ display: 'block' }}>
            {/* Blueprint grid */}
            <g stroke="#F6F2E9" strokeOpacity="0.08" strokeWidth="1">
              {[55, 110, 165, 220, 275, 330, 385].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="160" />
              ))}
              {[40, 80, 120].map((y) => (
                <line key={y} x1="0" y1={y} x2="440" y2={y} />
              ))}
            </g>

            {/* Horizontal Red Track */}
            <line x1="20" y1="80" x2="420" y2="80" stroke="#E04A2F" strokeWidth="10" strokeOpacity="0.35" strokeLinecap="round" />
            <line x1="20" y1="80" x2="420" y2="80" stroke="#F6F2E9" strokeWidth="2" strokeDasharray="7 7" strokeOpacity="0.55" />

            {/* Vertical Blue Track */}
            <line x1="220" y1="10" x2="220" y2="150" stroke="#3898FF" strokeWidth="10" strokeOpacity="0.35" strokeLinecap="round" />
            <line x1="220" y1="10" x2="220" y2="150" stroke="#F6F2E9" strokeWidth="2" strokeDasharray="7 7" strokeOpacity="0.55" />

            {/* Crossing Diamond */}
            <polygon
              points="220,62 238,80 220,98 202,80"
              fill={nearCenter ? '#E04A2F' : '#16233B'}
              stroke="#F5B82E"
              strokeWidth="2.5"
            />
            <text
              x="220"
              y="84"
              textAnchor="middle"
              fill="#F6F2E9"
              fontSize="10"
              fontWeight="800"
              fontFamily="ui-monospace, monospace"
            >
              {topCrash}
            </text>

            {/* Red Locomotive */}
            <g transform={`translate(${redX}, 80)`}>
              <rect x="-15" y="-9" width="30" height="18" rx="6" fill="#E04A2F" stroke="#F6F2E9" strokeWidth="2" />
              <circle cx="8" cy="0" r="3" fill="#F5B82E" />
            </g>

            {/* Blue Locomotive */}
            <g transform={`translate(220, ${blueY})`}>
              <rect x="-9" y="-15" width="18" height="30" rx="6" fill="#2D8CFF" stroke="#F6F2E9" strokeWidth="2" />
              <circle cx="0" cy="8" r="3" fill="#F5B82E" />
            </g>

            {/* Collision Warning Flash */}
            {nearCenter && (
              <g>
                <circle cx="220" cy="80" r="28" fill="none" stroke="#F5B82E" strokeWidth="3" strokeDasharray="6 4" />
                <rect x="136" y="114" width="168" height="24" rx="12" fill="#E04A2F" />
                <text
                  x="220"
                  y="130"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="11"
                  fontWeight="800"
                  fontFamily="ui-monospace, monospace"
                >
                  💥 CRASH AT {topCrash} · DELAY ONE!
                </text>
              </g>
            )}
          </svg>
        </div>

        <div className="splash-hook">
          Looks easy—until both trains hit <strong>{topCrash}</strong> on the exact same tick. Bend one track to slip past without crashing.
        </div>

        <div className="splash-stats">
          <div className="stat-box">
            <div className="stat-val" style={{ color: '#e04a2f' }}>
              {topCrash}
            </div>
            <div className="stat-lbl">Deadliest Tile</div>
          </div>
          <div className="stat-box">
            <div className="stat-val">{info?.heatmap.totalCrashes ?? 69}</div>
            <div className="stat-lbl">Subreddit Crashes</div>
          </div>
          <div className="stat-box">
            <div className="stat-val" style={{ color: '#0d8a61' }}>
              {info?.streak ? `🔥 ${info.streak}d` : '60 sec'}
            </div>
            <div className="stat-lbl">{info?.streak ? 'Your Streak' : 'Daily Run'}</div>
          </div>
        </div>

        <button className="btn btn-primary" style={{ width: '100%', padding: '13px 18px', fontSize: '1rem' }} onClick={launchGame}>
          ▶ PLAY TODAY&apos;S DISPATCH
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
