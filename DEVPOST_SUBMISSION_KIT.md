# SWITCHYARD Daily — Reddit "Game of the Day" Hackathon Submission Kit

- **Hackathon Portal:** https://redditgameofday2026.devpost.com
- **Deadline:** Tuesday, Dec 8, 2026 · 6:00 PM PST (**9:00 PM hora Colombia**)
- **Prize Pool:** $35,000 USD cash (23 winners: $15,000 1st Place, 10× $1,000 Honorable Mentions, 5× $200 Feedback Awards)

---

## 1. Tu Checklist Rápido de 3 Minutos para Subirlo a Reddit (ANTES de enviar Devpost)

1. **Crea tu subreddit público de prueba (<200 miembros):**
   - Entra a Reddit → *Create a community* → nombre sugerido: `r/SwitchyardDaily` → visibilidad **Public** (¡muy importante que sea Público para que los jueces puedan entrar sin barreras!).
2. **Conecta tu cuenta de Reddit en terminal y sube la app (SIN `publish` público):**
   ```powershell
   cd c:\Users\jngv0\Desktop\Personal\investigacion\exp6-switchyard
   npx devvit login
   npx devvit upload
   ```
   > ⚠️ **REGLA OFICIAL:** NO corras `npx devvit publish`. Reddit pide explícitamente mantener la app subida vía `devvit upload` durante el hackathon.
3. **Instala y crea el post público en tu subreddit de prueba:**
   ```powershell
   npx devvit install r/SwitchyardDaily
   ```
   *(El trigger `onAppInstall` crea automáticamente el primer post de SWITCHYARD Daily; o entra a tu subreddit → menú de moderador → **"Post Today's Switchyard"**.)*
4. **Graba tu video demo <60s en 1 toma:**
   - Asegúrate de que corra el preview local (`npm run dev:local`) y abre `c:\Users\jngv0\Desktop\Personal\investigacion\demo-studio\switchyard-pitch-demo.html`.
   - Presiona `F` (pantalla completa), lee el teleprompter en la parte inferior y avanza con `→` (oculta el guión con `T` si grabas toda la pantalla). Súbelo público/unlisted a YouTube (<60 segundos).
5. **Llena el formulario en Devpost (`redditgameofday2026.devpost.com`) + Encuesta de Feedback** (para también optar por los 5 premios de $200 si no ganas categoría principal!).

---

## 2. Copy Listo para Pegar en Devpost

### Project Name
`SWITCHYARD Daily`

### Tagline (max ~120 chars)
`A deceptively simple daily rail-timing puzzle where straight tracks crash—with live Redis Crash Heatmaps & UGC traps.`

### About the Project (Inspiration / What it does / How we built it)
**Inspiration**
Most daily browser games are Wordle or trivia clones. We wanted a tactile, 3-second-to-learn puzzle built natively for Reddit's social loop—centered around the psychology of the **"deceptively simple near-miss crash."** At first glance, connecting two trains across a 6×6 rail yard looks trivial. Players drag two straight lines, hit **DISPATCH**, and **💥 CRASH!** right at the center crossing on tick 2. That instant laugh-out-loud failure makes you bend one route by 2 tiles, trigger a thrilling near-miss, and immediately share your crash story (`💥💥 → ✅`) in the comments so other Redditors try to beat it.

**What it does**
- **3 Escalating Daily Lines (UTC Deterministic):** *Local Line* → *Express Line* → *Grand Central* (up to 3 simultaneous locomotives), mathematically verified across all 365 days of 2026 (1,095 puzzles) so straight rails ALWAYS trigger a timing collision and a clever detour ALWAYS solves cleanly within Par.
- **Inline Feed Splash Screen (`splash.html`):** Renders live animated trains approaching today's deadliest crossing alongside real-time Redis crash telemetry (`"58% of r/... crashed at C3"`) right inside the Reddit feed, opening expanded gameplay via `requestExpandedMode`.
- **Live Subreddit Crash Heatmap (Devvit Redis `HINCRBY`):** Every crash is recorded in Redis and visualized as a toggleable heat overlay right over the 6×6 rail grid, turning community failures into shared lore.
- **1-Click Spoiler-Free Comment Sharing (`reddit.submitComment`):** Posts your crash-to-victory arc (`💥 → ✅ 🥇`) directly into the Reddit comments with zero spoilers.
- **15-Second Community UGC Trap Builder (`reddit.submitCustomPost`):** Any Redditor can design a custom rail crossing, prove it solvable live (enforced server-side to prevent unsolvable troll levels), and publish it directly as a new Interactive Post with its own leaderboard and crash heatmap.
- **Automated Daily Scheduler:** Built-in Devvit cron (`0 0 * * *`), `onAppInstall` trigger, and Mod Menu action.

**How we built it**
100% native **Reddit Devvit Web (`@devvit/web@0.15.6`)**: React 19 + TypeScript + Vite 6 client (`splash.html` + `game.html`), crisp custom SVG railway canvas with drag-to-lay auto-curving and automatic Diamond Crossings (`┼`), zero-asset Web Audio API synthesizer, Hono server bundled to `dist/server/index.cjs`, and Devvit Redis (`ZSET`, `HASH`, `KV`). Verified with 16 automated unit, edge-case, Redis API, and 365-day mathematical proof tests (`npm test`).

### Built With
`devvit`, `reddit`, `redis`, `react`, `typescript`, `hono`, `vite`, `svg`, `web-audio-api`

### Links to Paste on Devpost
- **GitHub Repository:** `https://github.com/Nicolas6879/switchyard`
- **Devvit App Listing:** `https://developers.reddit.com/apps/switchyard-daily` *(pegar el link exacto que imprime `npx devvit upload`)*
- **Public Test Subreddit & Demo Post:** `https://www.reddit.com/r/SwitchyardDaily/comments/...` *(pegar el link del post creado)*
- **Demo Video (<60s):** *(pegar tu YouTube link)*
