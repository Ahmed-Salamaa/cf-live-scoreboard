# CF Live Scoreboard

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An animated, real-time ICPC-style scoreboard and progressive award-ceremony resolver ("unfreeze") for Codeforces contests. Built for live contest projection, public spectator viewing, and closing ceremonies—with smooth rank-climb animations, custom division standings, first-solve balloons, configurable organization branding, and server-side anti-leak freeze protection.

---

## Visual Preview

<!-- Replace placeholders below with screenshots or a short GIF recorded from http://localhost:5173/?demo and http://localhost:5173/admin?demo -->

| Live Public Scoreboard (`/`) | Progressive Unfreeze Ceremony (`/admin`) |
| :---: | :---: |
| *`[Placeholder: docs/screenshots/public-scoreboard.png]`* | *`[Placeholder: docs/screenshots/admin-unfreeze.gif]`* |

---

## Key Features

- **Animated ICPC Standings**: Real-time scoreboard with smooth GPU-accelerated row transitions (`translateY`), rank-delta badges (`▲` / `▼`), and podium highlights for top 3 teams.
- **Progressive Unfreeze Ceremony**: Classic ICPC bottom-up resolver in `/admin` that reveals frozen submissions one-by-one, dynamically follows climbing teams, leaves them at their new rank when an Accepted solve moves them up, and resumes them when the cursor catches up.
- **Server-Side Freeze Protection**: `sanitizeForPublic` scrubs frozen verdicts (`TESTING`), test counts, execution times, official points/penalties, and row rank ordering on the backend so hidden outcomes cannot leak through browser DevTools.
- **Divisions & Standing Groups**: Split a single Codeforces contest into custom divisions (e.g., *Level 1 & 0*, *Div 1*, *Div 2*) alongside the overall standing—each with isolated `1..K` ranking, division-scoped first-solve balloons, dedicated URLs (`/group/<id>`, `/all`), and independent `/admin/group/<id>` unfreeze ceremonies.
- **Balloon Studio & Configurable Branding**: Customize per-problem hex balloon colors with pop-burst first-solve animations, and tailor banner organization eyebrow, subtitle, and logo URL (or use the generic built-in ICPC emblem) right from `/admin` without modifying source code.
- **Official Score Cross-Check**: Admin header badge automatically verifies internal ICPC scoring and penalty calculations against official Codeforces standings rows.
- **Zero-Config Offline Demo Mode**: Deterministic seeded 30-team, 8-problem mock contest (`/?demo`) for testing animations, group views, and ceremony controls without API keys or internet access.
- **Dual Runtime Ready**: Run as a single zero-backend-dependency Node.js server (local LAN, laptop, or VPS) or deploy serverlessly on Vercel with optional GitHub auto-commit or Upstash Redis / Vercel KV persistence.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Quick Start](#quick-start)
- [Configuration & Persistence](#configuration--persistence)
- [Codeforces API & Ceremony Checklist](#codeforces-api--ceremony-checklist)
- [Usage & Keyboard Shortcuts](#usage--keyboard-shortcuts)
- [ICPC Scoring Rules](#icpc-scoring-rules)
- [Customizing Organization Branding](#customizing-organization-branding)
- [Deployment](#deployment)
- [Project Structure](#project-structure)
- [Development & Testing](#development--testing)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Client["Browser SPA (React 18 + TypeScript + Vite)"]
        UI["Scoreboard / Controls / Submission Feed / Admin Modals"]
        Hooks["Hooks (useContestData, useReveal, useAdminSession)"]
        Engine["Domain Engine (scoring.ts, reveal.ts, groups.ts, codeforces.ts)"]
        UI --> Hooks --> Engine
    end

    subgraph Backend["Backend Runtime (Node.js HTTP Server OR Vercel Functions)"]
        API["Routes (/api/contest, /api/config, /api/admin/*)"]
        Auth["Auth (server/auth.mjs)<br/>• Salted scrypt KDF<br/>• HS256 sliding JWT (15m idle / 4h max)<br/>• CSRF Origin + JSON checks<br/>• Per-IP login rate limiter"]
        Proxy["CF Proxy (server/cf.mjs + sign.mjs)<br/>• 2.1s sequential request pacing<br/>• SHA-512 API signing<br/>• 5s memory cache + disk failover"]
        Mask["Public Sanitizer (sanitizeForPublic)<br/>• Rewrites frozen verdicts to TESTING<br/>• Strips ranks/points & sorts parties A–Z"]
        Store["Settings Adapter (server/settings.mjs)"]
    end

    subgraph External["External APIs & Persistence"]
        CF["Codeforces API<br/>(contest.standings + contest.status)"]
        Disk["Local Disk<br/>(scoreboard.config.json + data/*.json)"]
        GH["GitHub Contents API<br/>(scoreboard.config.json auto-commit)"]
        KV["Upstash Redis / Vercel KV"]
    end

    Client -- "GET /api/contest" --> API
    Client -- "POST/PUT /api/admin/*" --> API
    API --> Auth
    API --> Proxy --> Mask --> Client
    Proxy -- "Signed HTTPS" --> CF
    API --> Store
    Store --> Disk
    Store --> GH
    Store --> KV
```

---

## Quick Start

### Prerequisites

- **Node.js** `22.12.0+` (see [`.nvmrc`](.nvmrc)) and **npm** `10+`
- *(Optional for live contests)* A [Codeforces API Key & Secret](https://codeforces.com/settings/api) belonging to a **Manager** of your contest or group

### 1. Clone & Install

```bash
git clone https://github.com/Ahmed-Salamaa/cf-live-scoreboard.git
cd cf-live-scoreboard
npm install
```

### 2. Try Offline Demo Mode Immediately (No Credentials Needed)

```bash
npm run dev
```

Open **[http://localhost:5173/?demo](http://localhost:5173/?demo)** to explore a deterministic 30-team contest right away.

### 3. Configure for Your Own Contest

1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
2. Generate a salted `scrypt` password hash (minimum 8 characters) for `/admin`:
   ```bash
   npm run hash-password
   # Or non-interactively: npm run hash-password -- "your-strong-password"
   ```
3. Paste the generated `ADMIN_PASSWORD_HASH` (plus `JWT_SECRET`, `CF_CONTEST_ID`, `CF_API_KEY`, and `CF_API_SECRET`) into `.env`.
   > **Note on `$` characters:** `ADMIN_PASSWORD_HASH` uses `$` delimiters (`scrypt$16384$8$1$...`). Keep single quotes (`ADMIN_PASSWORD_HASH='scrypt$...'`) in shell/Docker environments so `$16384` is not expanded as a variable (colon-delimited `scrypt:16384:8:1:...` hashes are also accepted).
4. Reset or customize [`scoreboard.config.json`](scoreboard.config.json):
   > **Note:** The repository ships with a sample live-demo configuration in `scoreboard.config.json`. Because `scoreboard.config.json` overrides `.env` defaults, either set it to `{}` for a fresh contest or update the Contest ID, branding, and groups directly from **`/admin` → `⚙ Settings`**.
5. Build and launch:
   ```bash
   npm start
   ```
6. Open in your browser:
   - **Public Scoreboard**: [http://localhost:5173/](http://localhost:5173/)
   - **Admin Dashboard & Resolver**: [http://localhost:5173/admin](http://localhost:5173/admin)

---

## Configuration & Persistence

### Storage Modes

`server/settings.mjs` separates **non-secret public settings** (`contestId`, `groups`, `balloonColors`, `contestTitleOverride`, `brandEyebrow`, `brandSubtitle`, `brandLogo`, `freezeMinOverride`, `forcePublicFreeze`, `showMembers`, `commonStandingName`) from **secrets** (`apiKey`, `apiSecret`, `adminPasswordHash`):

| Mode | Activated When | Public Settings | Secrets (`apiKey`, `apiSecret`, `adminPasswordHash`) |
| :--- | :--- | :--- | :--- |
| **`redis`** | `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_*`) are set | Stored in Redis key `cf_live_scoreboard:settings` | Stored in Redis / Environment Variables |
| **`github`** | `GITHUB_TOKEN` + `GITHUB_REPO` (or Vercel Git metadata) are set | Auto-committed to `scoreboard.config.json` via GitHub API | Managed strictly via Environment Variables (blocked from git) |
| **`file`** | Default when running locally (`!process.env.VERCEL`) | Written to [`scoreboard.config.json`](scoreboard.config.json) | Written to `data/settings.json` (`chmod 0600`) |
| **`memory`** | Vercel deployment without Redis or GitHub token | Ephemeral per-lambda memory (UI provides one-click JSON/env export) | Environment Variables |

### Environment Variables Reference

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5173` | HTTP port for `server/server.mjs`. |
| `CF_CONTEST_ID` | `732371` | Fallback Codeforces contest ID (overridden if set in `scoreboard.config.json`). |
| `CF_API_KEY` | *empty* | Codeforces API key (`https://codeforces.com/settings/api`). |
| `CF_API_SECRET` | *empty* | Codeforces API secret. *(When key/secret are empty, demo mode is served.)* |
| `CF_AS_MANAGER` | `true` | Pass `asManager=true` to fetch hidden verdicts during freeze (auto-falls back on HTTP 400). |
| `ADMIN_PASSWORD_HASH` | *empty* | Salted `scrypt` hash for `/admin` (`npm run hash-password`). |
| `ADMIN_PASSWORD` | *empty* | Plaintext fallback if `ADMIN_PASSWORD_HASH` is unset *(not recommended for production)*. |
| `JWT_SECRET` | *empty* | Extra secret mixed into HS256 admin session signing keys *(recommended in production)*. |
| `TRUST_PROXY` | `false` | Set to `true` when self-hosting behind Nginx/Caddy to trust `X-Forwarded-For` / `X-Forwarded-Proto`. |
| `UPSTASH_REDIS_REST_URL` / `KV_REST_API_URL` | *empty* | Upstash Redis / Vercel KV REST endpoint. |
| `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_TOKEN` | *empty* | Upstash Redis / Vercel KV REST bearer token. |
| `GITHUB_TOKEN` | *empty* | Fine-grained GitHub PAT (`Contents: Read and write`) for Vercel `/admin` config commits. |
| `GITHUB_REPO` | *auto on Vercel* | Target GitHub repo (`owner/repo`). Auto-detected on Vercel when linked to GitHub. |
| `GITHUB_BRANCH` | `main` | Target branch for GitHub config auto-commits. |
| `GITHUB_CONFIG_PATH` | `scoreboard.config.json` | Repository path for public config JSON. |
| `CF_CONTEST_TITLE` | *empty* | Fallback custom scoreboard header title. |
| `CF_BRAND_EYEBROW` | *empty* | Fallback banner organization eyebrow (defaults to `"ICPC Contest"`). |
| `CF_BRAND_SUBTITLE` | *empty* | Fallback banner subtitle (defaults to `"Official Contest Standings"`). |
| `CF_BRAND_LOGO` | *empty* | Fallback banner logo (`""` = generic ICPC emblem, `"builtin"`, `"none"`, `/path`, or `https://...`). |
| `CF_COMMON_STANDING_NAME` | `Overall` | Fallback tab label for the full-roster standing. |
| `CF_SHOW_MEMBERS` | `true` | Fallback toggle (`true`/`false`) to display member handles under team names. |
| `CF_GROUPS` | `[]` | Fallback JSON array of standing groups when not using file/Redis/GitHub storage. |
| `CF_BALLOON_COLORS` | `{}` | Fallback JSON map of problem index → hex color (`{"A":"#ff0000"}`). |
| `CONFIG_FILE` / `SETTINGS_FILE` | *auto* | Optional custom file paths for `scoreboard.config.json` and `data/settings.json`. |

---

## Codeforces API & Ceremony Checklist

1. **Manager Access for Hidden Verdicts**: During a freeze, Codeforces only returns real verdicts via the API if the API key owner has **Manager** access to the contest or group. Click **⚡ Test & Sync** inside `/admin` → `⚙ Settings` before the contest starts to confirm `✓ Manager access`.
2. **Keep Public View Frozen After Contest Ends (`forcePublicFreeze`)**:
   > **Ceremony Tip:** As soon as a Codeforces contest timer finishes, Codeforces sets `contest.phase = "FINISHED"`. Before the freeze begins, enable **"Keep public scoreboard (`/`) frozen even after contest finishes"** in `/admin` → `⚙ Settings` so spectators on `/` cannot see final verdicts until your closing ceremony is over.
3. **Rate-Limit Pacing & Outage Failover**:
   - Outbound Codeforces calls are chained through a **2100 ms** sequential pacing queue (respecting Codeforces' 1 req / 2s limit) and cached in memory for **5 seconds**.
   - On local/VPS deployments (`file` mode), every successful live fetch writes `data/contest-<id>.json`. If internet or Codeforces goes down mid-ceremony, the server automatically falls back to `SAVED DATA`.

---

## Usage & Keyboard Shortcuts

### URL Routes

| Route | View |
| :--- | :--- |
| `/` | Public overall scoreboard (frozen verdicts masked) |
| `/group/<group-id>` or `/?group=<group-id>` | Public scoreboard scoped to a single division |
| `/all` or `/?view=all` | Public stacked view of all divisions + overall standing |
| `/admin` | Password-protected admin dashboard, settings, and overall unfreeze ceremony |
| `/admin/group/<group-id>` | Admin view & independent unfreeze ceremony scoped to a single division |
| `/?demo` / `/admin?demo` | Offline deterministic 30-team demo contest |

### Unfreeze Ceremony Controls (`/admin`)

| Control / Key | Action |
| :--- | :--- |
| `Space` | Pause / Resume automatic unfreezing |
| `→` or `N` | Reveal next submission (while paused) |
| `Speed` (`1×`–`10×`) | Adjust reveal & row-climb animation speed |
| `Follow` | Auto-scroll viewport to track the currently active team |
| `Skip to final` | Reveal all remaining frozen submissions immediately |
| `↺ Restart` | Reset the ceremony back to the initial frozen snapshot |
| `Blind (min)` | Preview or override the freeze window length locally in `/admin` |

---

## ICPC Scoring Rules

Implemented in [`src/engine/scoring.ts`](src/engine/scoring.ts) and cross-checked against official Codeforces rows:

- **Ranking**: Sorted by problems solved (descending), then total penalty minutes (ascending), then team name. Tied Solved + Penalty share the same competition rank (`1, 2, 2, 4`).
- **Penalty**: For each solved problem, $\lfloor \text{AC time in seconds} / 60 \rfloor + 20 \times (\text{penalized wrong attempts before AC})$. Unsolved problems and post-AC submissions add `0` penalty.
- **Non-Penalizing Verdicts**: `COMPILATION_ERROR`, `SKIPPED`, `TESTING`, `FAILED`, `CRASHED`, and `REJECTED` never add penalty minutes.
- **Official Cross-Check (Admin Header)**: Displays `✓ matches official (N)` in `/admin` when every team's computed score and penalty match Codeforces' official standings, or `⚠ K score mismatches` with per-team hover details.

---

## Customizing Organization Branding

You can brand the scoreboard banner for any university, club, or regional contest without editing code:

1. Open **`/admin` → `⚙ Settings` → `General & API`** (or edit [`scoreboard.config.json`](scoreboard.config.json)):
   - **Banner Organization / Eyebrow** (`brandEyebrow`): Defaults to `"ICPC Contest"` when blank.
   - **Banner Subtitle** (`brandSubtitle`): Defaults to `"Official Contest Standings"` when blank.
   - **Banner Logo** (`brandLogo`):
     - `""` *(default)*: Displays a generic multi-balloon ICPC SVG emblem.
     - `"https://..."` or `"/my-logo.png"`: Displays your custom organization logo URL/path.
     - `"builtin"`: Displays the bundled community logo (`src/components/white-logo.png`).
     - `"none"`: Hides the banner logo completely.

---

## Deployment

### Option A: Vercel (Serverless)

[`vercel.json`](vercel.json) is pre-configured with SPA rewrites and security headers (including `Content-Security-Policy`):

1. Push your fork/repository to GitHub and import it into [Vercel](https://vercel.com).
2. Configure Environment Variables in Vercel:
   - `CF_CONTEST_ID`, `CF_API_KEY`, `CF_API_SECRET`, `ADMIN_PASSWORD_HASH`, and `JWT_SECRET`.
3. Enable persistent `/admin` edits across serverless cold starts (pick one):
   - **GitHub Auto-Commit**: Add `GITHUB_TOKEN` (fine-grained PAT with `Contents: Read and write` on your repo) and `GITHUB_REPO` (`owner/repo`). Non-secret settings edited in `/admin` commit straight to `scoreboard.config.json`.
   - **Vercel KV / Upstash Redis**: Link a KV/Upstash store (`KV_REST_API_URL` & `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_*`).
4. Deploy.

### Option B: Self-Hosted / Contest LAN / VPS (Node.js)

```bash
git clone https://github.com/Ahmed-Salamaa/cf-live-scoreboard.git
cd cf-live-scoreboard
npm ci
cp .env.example .env
# Edit .env with CF_API_KEY, CF_API_SECRET, ADMIN_PASSWORD_HASH, JWT_SECRET, PORT=5173
# Set TRUST_PROXY=true in .env if running behind Nginx / Caddy
npm run build
node server/server.mjs
```

For background process management on Linux, run `server/server.mjs` under `pm2` or `systemd` behind Nginx/Caddy with HTTPS enabled.

---

## Project Structure

```text
cf-live-scoreboard/
├── .github/                         # CI workflow, Issue templates & PR template
├── api/                             # Vercel serverless endpoints
│   ├── admin/
│   │   ├── login.js                 # POST: Password verification, CSRF/rate limit, JWT cookie
│   │   ├── logout.js                # POST: Clears cf_admin session cookie
│   │   ├── session.js               # GET: Validates/refreshes sliding admin JWT
│   │   ├── settings.js              # GET/PUT/POST: Reads & updates contest configuration
│   │   └── sync.js                  # POST: Live Codeforces connectivity & manager check
│   ├── config.js                    # GET: Public scoreboard metadata & branding
│   └── contest.js                   # GET: Sanitized public or full admin contest payload
├── server/                          # Standalone Node.js server & shared backend modules
│   ├── auth.mjs                     # Salted scrypt, HS256 sliding JWT, CSRF, rate limiter
│   ├── auth.test.mjs                # Offline unit tests for auth, CSRF, sanitizer & storage
│   ├── cf.mjs                       # CF fetcher, 2.1s pacing queue, cache, public sanitizer
│   ├── hash-password.mjs            # CLI helper for generating ADMIN_PASSWORD_HASH
│   ├── server.mjs                   # Local HTTP server (Vite dev middleware + prod static)
│   ├── settings.mjs                 # Multi-tier storage engine (redis, github, file, memory)
│   ├── sign.mjs                     # Codeforces SHA-512 API URL signer
│   └── sign.test.mjs                # API signature unit tests
├── src/                             # React 18 + TypeScript frontend
│   ├── components/                  # Scoreboard UI, Controls, Feed, Balloons, Admin modals
│   ├── engine/                      # Pure TypeScript domain logic & Vitest unit tests
│   │   ├── codeforces.ts            # Codeforces API payload normalizer
│   │   ├── demo.ts                  # Seeded offline contest generator (mulberry32)
│   │   ├── engine.test.ts           # Scoring, reveal cursor, normalize, and group tests
│   │   ├── groups.ts                # Division scoping, handle matching, URL router
│   │   ├── reveal.ts                # Progressive unfreeze state machine
│   │   ├── scoring.ts               # ICPC scoring engine & official cross-checker
│   │   └── types.ts                 # Shared TypeScript data models
│   ├── App.tsx                      # Root page router & state coordinator
│   ├── hooks.ts                     # Polling, contest clock, admin session, reveal timers
│   ├── main.tsx                     # React DOM entry point
│   └── styles.css                   # Dark/light theme tokens, grid layout, CSS keyframes
├── .env.example                     # Environment variable template
├── .nvmrc                           # Recommended Node.js LTS version (22)
├── CONTRIBUTING.md                  # Contributor setup & PR guidelines
├── LICENSE                          # MIT License
├── SECURITY.md                      # Private vulnerability disclosure policy
├── package.json                     # Scripts and dependencies
├── scoreboard.config.json           # Version-controlled public contest & branding config
├── tsconfig.json                    # TypeScript compiler settings
├── vercel.json                      # Vercel security headers and SPA/API rewrites
└── vite.config.ts                   # Vite & Vitest configuration
```

---

## Development & Testing

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start local Node server with Vite HMR on `http://localhost:5173` |
| `npm test` | Run the offline Vitest unit test suite (`src/engine` + `server/`) |
| `npm run typecheck` | Type-check TypeScript sources (`tsc --noEmit`) |
| `npm run build` | Build production SPA bundle into `dist/` |
| `npm start` | Build production bundle and start `server/server.mjs` |
| `npm run serve` | Start `server/server.mjs` using an existing `dist/` build |
| `npm run hash-password` | Generate a salted `scrypt` `ADMIN_PASSWORD_HASH` |

---

## Roadmap

- [ ] **Distributed Serverless Rate Limiter**: Redis-backed mutex for Codeforces API pacing across concurrent Vercel lambdas.
- [ ] **Unified Request Controller**: Consolidate `server/server.mjs` and `api/**/*.js` route dispatch into a single shared router.
- [ ] **Real-Time Server-Sent Events (SSE)**: Push new submissions and freeze transitions via `/api/stream`.
- [ ] **Ceremony Sound Effects & Podium View**: Optional audio cues (drumroll, AC chime, first-solve fanfare) and full-screen medal presentation cards.
- [ ] **Team Search, Pinning & CSV/PDF Export**: Quick handle filter, pinned favorite teams, and one-click standings export.

---

## Contributing

Contributions, bug fixes, and feature enhancements are welcome! Please read **[CONTRIBUTING.md](CONTRIBUTING.md)** for local setup instructions, architecture guidelines, and pre-PR checks, and **[SECURITY.md](SECURITY.md)** for reporting security issues privately.

---

## License

Distributed under the **[MIT License](LICENSE)**.
