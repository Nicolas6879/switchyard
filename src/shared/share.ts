import type { LineResultRecord } from './types.ts';

export function buildSpoilerFreeComment(params: {
  dayNumber: number;
  subreddit: string;
  results: LineResultRecord[];
  totalScore: number;
  streak: number;
  topCrashCoord?: string | null;
  customTitle?: string | null;
}): string {
  const { dayNumber, subreddit, results, totalScore, streak, topCrashCoord, customTitle } = params;
  const header = customTitle
    ? `🚂 **SWITCHYARD · Community Trap: "${customTitle}"** — CLEAN DISPATCH!`
    : `🚂 **SWITCHYARD #${dayNumber}** — CLEAN DISPATCH!`;

  const lineNames = ['Line 1 (Local)', 'Line 2 (Express)', 'Line 3 (Central)'];
  const rows = results.map((r) => {
    const bangs = r.crashes === 0 ? '⚡' : '💥'.repeat(Math.min(5, r.crashes));
    const overflow = r.crashes > 5 ? `×${r.crashes}` : '';
    const medalIcon = r.medal === 'GOLD' ? '🥇' : r.medal === 'SILVER' ? '🥈' : '🥉';
    const nm = r.nearMisses > 0 ? ` · ${r.nearMisses} near-miss!` : '';
    const label = customTitle ? 'Trap Run' : (lineNames[r.lineIndex] ?? `Line ${r.lineIndex + 1}`);
    return `- **${label}:** ${bangs}${overflow} → ✅ ${medalIcon} (${r.tracksUsed}/${r.parTracks} tracks${nm})`;
  });

  const crashNote = topCrashCoord
    ? `\n> Today's deadliest crossing in r/${subreddit}: **${topCrashCoord}**`
    : '';

  return [
    header,
    '',
    ...rows,
    '',
    `🏆 **${totalScore.toLocaleString()} pts** · 🔥 **${streak}-day streak** · *Think you can beat my run without crashing?*`,
    crashNote,
  ]
    .filter((l) => l !== '')
    .join('\n');
}
