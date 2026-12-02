import type { LineResultRecord } from './types.ts';

export function buildSpoilerFreeComment(params: {
  username: string;
  dayNumber: number;
  subreddit: string;
  results: LineResultRecord[];
  totalScore: number;
  streak: number;
  topCrashCoord?: string | null;
  customTitle?: string | null;
}): string {
  const { username, dayNumber, subreddit, results, totalScore, streak, topCrashCoord, customTitle } = params;
  const header = customTitle
    ? `🚂 **SWITCHYARD · Trap "${customTitle}"** — Dispatched by u/${username}!`
    : `🚂 **SWITCHYARD #${dayNumber}** — Dispatched by u/${username}!`;

  const lineNames = ['Sector 1 (Local)', 'Sector 2 (Interlock)', 'Sector 3 (Central)'];
  const rows = results.map((r) => {
    const bangs = r.crashes === 0 ? '⚡' : '💥'.repeat(Math.min(5, r.crashes));
    const overflow = r.crashes > 5 ? `×${r.crashes}` : '';
    const medalIcon = r.medal === 'GOLD' ? '🥇' : r.medal === 'SILVER' ? '🥈' : '🥉';
    const nm = r.nearMisses > 0 ? ` · ${r.nearMisses} near-miss` : '';
    const label = customTitle ? 'Trap Run' : (lineNames[r.lineIndex] ?? `Sector ${r.lineIndex + 1}`);
    return `- **${label}:** ${bangs}${overflow} → ✅ ${medalIcon} (${r.tracksUsed}/${r.parTracks} rails${nm})`;
  });

  const crashNote = topCrashCoord
    ? `\n> Most collided junction in r/${subreddit}: **${topCrashCoord}**`
    : '';

  return [
    header,
    '',
    ...rows,
    '',
    `🏆 **${totalScore.toLocaleString()} pts** · 🔥 **${streak}-day streak**`,
    crashNote,
  ]
    .filter((l) => l !== '')
    .join('\n');
}
