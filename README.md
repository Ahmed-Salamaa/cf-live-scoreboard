# CF Live Scoreboard

An animated, real-time ICPC-style scoreboard and progressive resolver for Codeforces contests. Built for live contest presentation, public viewing, and official award ceremonies with smooth animations, division standings, balloon tracking, and anti-leak data security.

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture & Security](#architecture--security)
  - [System Architecture](#system-architecture)
  - [Security & Anti-Leak Freeze Masking](#security--anti-leak-freeze-masking)
  - [Multi-Tier Storage Engine](#multi-tier-storage-engine)
- [Prerequisites & Quick Start](#prerequisites--quick-start)
  - [Local Installation](#local-installation)
  - [Demo Mode](#demo-mode)
- [Configuration & Environment Variables](#configuration--environment-variables)
  - [Environment Variables Reference](#environment-variables-reference)
  - [Settings Persistence Model](#settings-persistence-model)
- [Codeforces API Integration](#codeforces-api-integration)
  - [Obtaining API Credentials](#obtaining-api-credentials)
  - [Manager Role & Hidden Verdicts](#manager-role--hidden-verdicts)
  - [Pacing, Caching & Network Fallback](#pacing-caching--network-fallback)
- [Usage Guide](#usage-guide)
  - [Public Scoreboard (`/`)](#public-scoreboard-)
  - [Admin Dashboard (`/admin`)](#admin-dashboard-admin)
  - [Resolver / Unfreeze Ceremony](#resolver--unfreeze-ceremony)
  - [Keyboard Shortcuts](#keyboard-shortcuts)
- [ICPC Scoring Engine](#icpc-scoring-engine)
  - [Scoring Rules](#scoring-rules)
  - [Official Score Verification](#official-score-verification)
- [Deployment Guide](#deployment-guide)
  - [Vercel (Serverless)](#vercel-serverless)
  - [Self-Hosted / VPS (Node.js)](#self-hosted--vps-nodejs)
- [Project Structure](#project-structure)
- [Development & Testing](#development--testing)
- [Project Improvement Roadmap](#project-improvement-roadmap)

---

## Key Features

- **Animated Live Scoreboard**: Real-time ICPC standing table with animated row transitions (`translateY`) when teams climb or drop ranks.
- **Progressive Resolver (Unfreeze)**: Bottom-up unfreeze simulation that reveals hidden submissions one-by-one, follows climbing teams dynamically, leaves them at their new rank, and resumes when the cursor catches up.
- **Anti-Cheat Freeze Protection**: Server-side response sanitization (`sanitizeForPublic`) scrubs frozen verdicts, ranks, and official totals so hidden outcomes cannot leak through browser DevTools.
- **Standing Groups & Divisions**: Segment participants into custom divisions (e.g. *Level 1 & 0*, *Seniors*, *Div 1/Div 2*). Each group receives isolated 1..K ranks, group-specific first-solve balloons, and dedicated URL routes (`/group/<id> ` or `/all`).
- **Balloon Studio**: Interactive per-problem balloon color picker with real-time preview and persistence. Includes pop burst animations on first solves.
- **Dual Deployment Ready**: Seamless execution as a standalone Node.js server (local development, contest LAN servers, VPS) or as Vercel serverless functions with static assets.
- **Official Cross-Check**: Real-time automated verification comparing internal scoring calculations against official Codeforces standings rows.
- **Offline Demo Mode**: Deterministic seeded contest generator (`/?demo`) for testing animations, group filtering, and unfreeze flows without API credentials.

---

## Architecture & Security

### System Architecture

```mermaid
flowchart TD
    subgraph Client["Client Browser (React 18 + Vite SPA)"]
        UI["Scoreboard UI / Feed / Controls / Balloon Studio"]
        Hooks["Hooks (useContestData, useReveal, useAdminSession)"]
        Engine["Engine (scoring.ts, reveal.ts, groups.ts, codeforces.ts)"]
        UI --> Hooks --> Engine
    end

    subgraph Host["Backend Runtime (Node.js Server or Vercel Serverless)"]
        Router["HTTP Router / Serverless Endpoints (/api/*)"]
        Auth["Auth Service (auth.mjs)<br/>• Salted scrypt password hash<br/>• HS256 sliding JWT (15m idle, 4h max)<br/>• In-memory IP rate limiter"]
        CFProxy["CF API Proxy (cf.mjs & sign.mjs)<br/>• 2.1s request pacing queue<br/>• HMAC-SHA512 request signing<br/>• In-memory TTL cache (5s)<br/>• Disk snapshot fallback (data/contest-*.json)"]
        Sanitize["Public Data Sanitizer (cf.mjs: sanitizeForPublic)<br/>• Masks verdicts (TESTING)<br/>• Strips ranks & points<br/>• Sorts parties alphabetically"]
        SettingsMgr["Settings Manager (settings.mjs)"]
    end

    subgraph External["External Services & Storage"]
        CFAPI["Codeforces REST API<br/>(contest.standings / contest.status)"]
        StorageEngine{"Persistence Adapter"}
        FileStore["Local Filesystem<br/>(scoreboard.config.json & data/settings.json)"]
        GHStore["GitHub Contents API<br/>(Auto-commit scoreboard.config.json)"]
        RedisStore["Upstash Redis / Vercel KV<br/>(REST API)"]
    end

    Client -- "GET /api/contest" --> Router
    Client -- "POST /api/admin/*" --> Router
    Router --> Auth
    Router --> CFProxy
    CFProxy --> Sanitize
    Sanitize -- "Safe payload" --> Client
    CFProxy -- "Signed requests" --> CFAPI
    Router --> SettingsMgr
    SettingsMgr --> StorageEngine
    StorageEngine --> FileStore
    StorageEngine --> GHStore
    StorageEngine --> RedisStore
```

### Security & Anti-Leak Freeze Masking

When a contest enters the frozen (blind) window (`relativeTimeSeconds >= freezeAt`):
1. **Public Requests (`/api/contest`)**:
   - The server inspects the contest phase. If the contest is running (or `forcePublicFreeze` is active), all submissions within the freeze window have their verdicts rewritten to `TESTING`.
   - Test counts (`passedTestCount`) and execution metrics (`timeConsumedMillis`) are stripped.
   - Row points and penalties are set to `0`, ranks are deleted, and rows are sorted alphabetically by party identifier so relative positions cannot be deduced from response order.
2. **Admin Requests (`/api/contest?admin=1`)**:
   - Authenticated via `cf_admin` HTTP-only cookie.
   - Serves the unmasked payload with real verdicts, allowing contest managers to rehearse and run the unfreeze ceremony.
3. **Admin Authentication**:
   - Passwords are encrypted with salted `scrypt` (N=16384, r=8, p=1, 512-bit key).
   - Sessions use short-lived HS256 JWTs with a 15-minute sliding expiry and a strict 4-hour hard cap (`maxExp`).
   - Failed login attempts trigger an IP-based rate limiter (max 5 failed attempts per 15-minute window).

### Multi-Tier Storage Engine

Settings are split into **Public Configurations** (`scoreboard.config.json`) and **Secrets** (`data/settings.json` or environment variables):

| Storage Mode | Trigger Condition | Public Settings (`contestId`, `groups`, `balloonColors`, etc.) | Secrets (`apiKey`, `apiSecret`, `adminPasswordHash`) |
| --- | --- | --- | --- |
| **`file`** | Default for local Node.js (`npm start` / `npm run dev`) | Saved to [scoreboard.config.json](scoreboard.config.json) (version controllable) | Saved to `data/settings.json` (chmod 0600) |
| **`github`** | Vercel deployment with `GITHUB_TOKEN` set | Auto-committed to GitHub via Contents API | Kept strictly in Vercel Environment Variables |
| **`redis`** | `UPSTASH_REDIS_REST_URL` set | Stored in Redis key `cf_live_scoreboard:settings` | Stored in Redis / Env Variables |
| **`memory`** | Vercel without GitHub token or Redis | Ephemeral in-memory fallback | Vercel Environment Variables |

---

## Prerequisites & Quick Start

### Local Installation

1. **Prerequisites**: Node.js 18.0.0 or higher, and npm.
2. **Clone and install**:
   ```bash
   git clone <repo-url> cf-live-scoreboard
   cd cf-live-scoreboard
   npm install
   ```
3. **Configure environment**:
   ```bash
   cp .env.example .env
   ```
4. **Generate admin password hash**:
   ```bash
   npm run hash-password
   # Enter your desired admin password when prompted
   # Copy the generated ADMIN_PASSWORD_HASH into your .env file
   ```
5. **Start the application**:
   - **Development mode** (Vite middleware with hot module replacement):
     ```bash
     npm run dev
     ```
   - **Production mode** (builds optimized SPA bundle and starts local server):
     ```bash
     npm start
     ```
6. Open your browser:
   - **Public Scoreboard**: [http://localhost:5173/](http://localhost:5173/)
   - **Admin Dashboard**: [http://localhost:5173/admin](http://localhost:5173/admin)

### Demo Mode

To test the application without a Codeforces API key or internet access:
- Open `http://localhost:5173/?demo` in your browser, or
- Leave `CF_API_KEY` and `CF_API_SECRET` empty in `.env`.
The application loads a deterministic 30-team, 8-problem sample contest with pre-generated freeze submissions and climb events.

---

## Configuration & Environment Variables

### Environment Variables Reference

| Variable | Type | Default | Description |
| --- | --- | --- | --- |
| `PORT` | Number | `5173` | Port for the local HTTP server. |
| `CF_CONTEST_ID` | String | `732371` | Codeforces contest ID to monitor. |
| `CF_API_KEY` | String | *empty* | Codeforces API key generated from `codeforces.com/settings/api`. |
| `CF_API_SECRET` | String | *empty* | Codeforces API secret corresponding to the key. |
| `CF_AS_MANAGER` | Boolean | `true` | Requests manager permissions to retrieve frozen submissions. |
| `ADMIN_PASSWORD_HASH` | String | *empty* | Salted scrypt hash for `/admin` access (`npm run hash-password`). |
| `ADMIN_PASSWORD` | String | *empty* | Plaintext fallback for admin password (hashing is strongly recommended). |
| `JWT_SECRET` | String | *empty* | Optional salt added to JWT signing keys. |
| `UPSTASH_REDIS_REST_URL` | String | *empty* | REST URL for Upstash Redis / Vercel KV persistence. |
| `UPSTASH_REDIS_REST_TOKEN`| String | *empty* | REST Token for Upstash Redis / Vercel KV. |
| `GITHUB_TOKEN` | String | *empty* | GitHub Personal Access Token (repo contents write) for auto-committing config from Vercel. |
| `GITHUB_REPO` | String | *auto* | GitHub repository in `owner/repo` format. |
| `GITHUB_BRANCH` | String | `main` | Branch for configuration auto-commits. |
| `GITHUB_CONFIG_PATH` | String | `scoreboard.config.json` | Path to public configuration file in repository. |
| `CF_CONTEST_TITLE` | String | *empty* | Custom title overriding the official Codeforces contest name. |
| `CF_COMMON_STANDING_NAME` | String | `Overall` | Name of the primary full-roster standing tab. |
| `CF_SHOW_MEMBERS` | Boolean | `true` | Display individual team members under the team name. |
| `CF_GROUPS` | JSON String | `[]` | Fallback JSON array of standing groups if not in config file. |
| `CF_BALLOON_COLORS` | JSON String | `{}` | Fallback JSON map of problem indices to hex color strings. |

---

## Codeforces API Integration

### Obtaining API Credentials

1. Visit [Codeforces API Settings](https://codeforces.com/settings/api).
2. Click **Create API Key**.
3. Copy the **Key** and **Secret** into your `.env` file or Vercel Environment Variables.

### Manager Role & Hidden Verdicts

- In private or official contests, Codeforces hides submissions submitted during the freeze from regular participants.
- To reveal the frozen scoreboard, the API key owner **must be a Manager** of the contest or group.
- The server automatically appends `asManager=true` to API requests. If manager permissions are denied (HTTP 400 from Codeforces), the server automatically falls back to standard participant mode and logs a warning.

### Pacing, Caching & Network Fallback

- **Pacing**: Codeforces enforces a rate limit of 1 request every 2 seconds. The server chains all outbound requests through a sequential queue with a minimum gap of **2100 ms**.
- **Caching**: Contest payloads are cached in memory for **5 seconds**, allowing multiple spectator tabs to be served without increasing Codeforces API load.
- **Failover Snapshot**: Every successful live fetch is written to `data/contest-<id>.json`. If Codeforces experiences an outage or network disconnect during an unfreeze ceremony, the server seamlessly serves the local snapshot with a `SAVED DATA` indicator.

---

## Usage Guide

### Public Scoreboard (`/`)

- **Group Navigation**: When standing groups exist, spectators can toggle between divisions via header tabs or dropdown menus.
  - Common standing: `/`
  - Group standing: `/group/<group-id>` or `/?group=<group-id>`
  - Combined standings: `/all` or `/?view=all`
- **First Solve Balloons**: The earliest accepted solve for each problem across the standing displays floating balloon icons in the problem's assigned color.
- **Submission Feed**: A side-panel feed displays recent submissions with relative contest timestamps, verdict badges, and rank delta indicators (`▲ #14 → #8`).
- **Dark / Light Theme**: Click the theme toggle icon (`☀` / `🌙`) in the header to switch color themes. Preference is stored in browser `localStorage`.

### Admin Dashboard (`/admin`)

Access requires entering the admin password configured in `ADMIN_PASSWORD_HASH`:

1. **General Settings Tab**:
   - Change active Contest ID.
   - Set custom scoreboard header title.
   - Override freeze duration in minutes.
   - Toggle member handle visibility.
   - Rotate admin password.
2. **Problems & Balloon Studio (`🧩 Problems` / `🎈 Colours`)**:
   - Trigger a live sync check (`POST /api/admin/sync`) to verify Codeforces connectivity and manager privileges.
   - Assign custom hex colors for each problem balloon.
   - Reset problem colors to standard presets.
3. **Standing Groups Editor (`👥 Groups`)**:
   - Create and organize contest divisions.
   - Enter member handles, team names, or numeric team IDs (case-insensitive, separated by commas or newlines).
   - Visual team picker lists unassigned participants and lets you assign teams with a single click.

### Resolver / Unfreeze Ceremony

When the contest reaches the freeze point, the unfreeze controls activate in `/admin`:

1. The cursor initializes at the bottom of the frozen standings (last place).
2. Submissions for the lowest team with frozen submissions are evaluated one at a time.
3. If an accepted solve moves the team **up** the board:
   - The team animates smoothly to its new rank.
   - The cursor **leaves** that team and continues scanning from the position vacated.
   - If that team has more hidden submissions, it is **resumed** when the cursor reaches its new position.
4. If a submission is rejected (or does not change position), the resolver continues evaluating the same team.

### Keyboard Shortcuts

The unfreeze resolver can be driven entirely via keyboard shortcuts from `/admin`:

| Key | Action |
| --- | --- |
| `Space` | Pause / Resume automated unfreezing |
| `→` or `N` | Step forward (reveal next submission) |
| `Follow` (Checkbox) | Keep viewport centered on the active team as it moves |
| `Speed` (Slider) | Adjust playback speed from `1×` to `10×` |
| `Skip to final` | Jump directly to fully unfrozen final standings |
| `↺ Restart` | Reset reveal state back to the frozen snapshot |

---

## ICPC Scoring Engine

### Scoring Rules

Scoring adheres to the standard International Collegiate Programming Contest (ICPC) rules implemented in [src/engine/scoring.ts](src/engine/scoring.ts):

1. **Ranking Hierarchy**:
   - Most solved problems (descending).
   - Lowest total penalty minutes (ascending).
   - Ties share the same rank number (e.g. `1, 2, 2, 4`).
2. **Problem Penalty**:
   - A solved problem's penalty equals $\lfloor \text{minutes from contest start to AC} \rfloor + 20 \times \text{rejected attempts before AC}$.
   - Submissions submitted after the team has already solved the problem are ignored.
3. **Non-Penalizing Verdicts**:
   - `COMPILATION_ERROR`, `SKIPPED`, `TESTING`, `FAILED`, and `CRASHED` attempts do not incur penalty.
   - Rejected attempts on problems that were never solved by the team do not contribute to penalty.

### Official Score Verification

The header displays an automated cross-check badge:
- **`✓ matches official (N)`**: Confirms the local scoring engine produces the exact points and penalties reported by Codeforces for all $N$ teams.
- **`⚠ N score mismatches`**: Indicates differences between local calculations and Codeforces (hover to inspect specific teams and score differences).

---

## Deployment Guide

### Vercel (Serverless)

The project includes [vercel.json](vercel.json) pre-configured with security headers, SPA rewrite rules, and serverless routing:

1. Push your repository to GitHub.
2. Import the project in the [Vercel Dashboard](https://vercel.com).
3. Set the following **Environment Variables** in Vercel:
   - `CF_CONTEST_ID`
   - `CF_API_KEY`
   - `CF_API_SECRET`
   - `ADMIN_PASSWORD_HASH`
4. **Choose a Settings Persistence Method**:
   - **Option A (GitHub Auto-Commit)**: Create a GitHub Personal Access Token with `repo` permissions and set `GITHUB_TOKEN` and `GITHUB_REPO` (`owner/repo`). Changes made in `/admin` will commit directly to `scoreboard.config.json`.
   - **Option B (Upstash Redis)**: Connect a Redis database and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
5. Deploy. Routes `/`, `/group/*`, `/all`, and `/admin` will serve the React SPA, while `/api/*` routes to serverless functions in `api/`.

### Self-Hosted / VPS (Node.js)

To deploy on an Ubuntu / Debian server or contest local network:

1. Install Node.js 18+ and git.
2. Clone repository and run `npm install`.
3. Create `.env` and set `PORT=80` (or reverse proxy with Nginx).
4. Run `npm run build`.
5. Run under a process manager like `pm2`:
   ```bash
   npm install -g pm2
   pm2 start server/server.mjs --name cf-scoreboard
   pm2 save
   ```

---

## Project Structure

```
cf-live-scoreboard/
├── api/                         # Vercel serverless function entrypoints
│   ├── admin/
│   │   ├── login.js             # POST: Admin credential authentication & JWT issuance
│   │   ├── logout.js            # POST: Clears session cookie
│   │   ├── session.js           # GET: Validates admin session
│   │   ├── settings.js          # GET/POST/PUT: Reads/updates contest configuration
│   │   └── sync.js              # POST: Live Codeforces contest synchronization check
│   ├── config.js                # GET: Public settings (groups, titles, balloon colors)
│   └── contest.js               # GET: Public or admin contest standings & submissions
├── data/                        # Local snapshot directory (auto-created)
│   ├── contest-<id>.json        # Disk failover cache for Codeforces data
│   └── settings.json            # Local secret settings (chmod 0600)
├── server/                      # Local Node.js server & core backend utilities
│   ├── auth.mjs                 # Scrypt hashing, HS256 JWT, cookie handling, rate limiter
│   ├── auth.test.mjs            # Unit tests for security & authentication
│   ├── cf.mjs                   # Codeforces API fetcher, request pacing, public sanitizer
│   ├── hash-password.mjs        # CLI utility for generating scrypt password hashes
│   ├── server.mjs               # Standalone HTTP server (Vite dev middleware & prod static)
│   ├── settings.mjs             # Multi-tier storage adapter (file, github, redis, memory)
│   ├── sign.mjs                 # Codeforces SHA-512 API request signing
│   └── sign.test.mjs            # Unit tests for API signature generation
├── src/                         # Frontend React application
│   ├── components/
│   │   ├── AdminGroupsEditor.tsx    # Standing groups & division manager
│   │   ├── AdminLogin.tsx           # Admin authentication form
│   │   ├── AdminProblemsEditor.tsx  # Problems sync overview & balloon color studio
│   │   ├── AdminSettings.tsx        # Admin settings modal container
│   │   ├── BalloonColorsPopover.tsx # Quick balloon color popover in header
│   │   ├── Balloons.tsx             # SVG balloon components & pop animations
│   │   ├── Controls.tsx             # Unfreeze ceremony playback toolbar
│   │   ├── Feed.tsx                 # Real-time submission activity feed
│   │   └── Scoreboard.tsx           # Main scoreboard grid with row transition animations
│   ├── engine/                  # Pure TypeScript domain logic (unit tested)
│   │   ├── codeforces.ts        # API response normalization & party mapping
│   │   ├── demo.ts              # Deterministic offline mock contest generator
│   │   ├── engine.test.ts       # Vitest suite covering scoring, resolver, and groups
│   │   ├── groups.ts            # Group scoping, URL routing, and handle matching
│   │   ├── reveal.ts            # Resolver state machine (cursor traversal & climb rules)
│   │   ├── scoring.ts           # ICPC scoring algorithms & official cross-checking
│   │   └── types.ts             # TypeScript interfaces for contest, teams, and submissions
│   ├── App.tsx                  # Root page router and layout coordinator
│   ├── hooks.ts                 # React hooks for polling, keyboard shortcuts, and sessions
│   ├── main.tsx                 # React DOM mount point
│   └── styles.css               # Scoreboard layout, color palettes, and animation keyframes
├── .env.example                 # Template for environment variables
├── package.json                 # Project dependencies and script definitions
├── scoreboard.config.json       # Version-controlled public contest configuration
├── tsconfig.json                # TypeScript compiler configuration
├── vercel.json                  # Vercel serverless routes, security headers, and rewrites
└── vite.config.ts               # Vite bundler configuration
```

---

## Development & Testing

| Command | Action |
| --- | --- |
| `npm run dev` | Starts local Node server in development mode with Vite hot-reload. |
| `npm run build` | Compiles TypeScript and builds optimized production assets in `dist/`. |
| `npm start` | Builds production bundle and starts local server on `http://localhost:5173`. |
| `npm run serve` | Starts local server directly from existing `dist/` directory without rebuilding. |
| `npm test` | Runs the full Vitest test suite across scoring, reveal, auth, and signatures. |
| `npm run typecheck` | Validates TypeScript types across the entire codebase without emitting files. |
| `npm run hash-password` | Interactive CLI tool to generate salted `scrypt` password hashes. |

---

## Project Improvement Roadmap

The following prioritized roadmap outlines proposed enhancements to improve architecture, real-time user experience, contest management, and DevOps automation:

### Phase 1: Architecture & Reliability
- [ ] **Distributed Serverless Rate Limiter**: Implement a Redis-backed sliding window mutex for Codeforces API requests across Vercel serverless lambdas to guarantee the 1 req / 2s limit under high spectator traffic.
- [ ] **Unified Request Controller**: Consolidate route handling logic between `server/server.mjs` and `api/*.js` into a shared request pipeline to eliminate duplication.
- [ ] **System Health Endpoint**: Expose `GET /api/health` reporting server uptime, storage adapter status, Codeforces cache age, and memory usage.

### Phase 2: Live Experience & Sound
- [ ] **Real-Time Push via Server-Sent Events (SSE)**: Replace the 15-second client polling interval with an SSE stream (`/api/stream`) broadcasting incoming submissions, judged verdicts, and freeze announcements instantly.
- [ ] **Resolver Audio & Sound Effects**: Add optional celebratory audio effects during unfreezing:
  - Suspense ticking / drumroll while submissions are pending.
  - Triumphant chime on Accepted (`OK`) verdicts.
  - Celebration fanfare when a team earns a first-solve balloon.
  - Subdued buzzer on rejected submissions.
- [ ] **Podium & Ceremony Presentation View**: Add a dedicated full-screen presentation mode for closing ceremonies, featuring gold/silver/bronze medal overlays and animated champion cards.

### Phase 3: Usability & Team Tools
- [ ] **Scoreboard Team Search & Pinning**: Provide a quick search box to find teams by name or handle, with the ability to "pin" favorite teams to the top of the viewport.
- [ ] **Data Export Capabilities**: Add one-click export buttons in `/admin` and public views to export standings in CSV format, JSON snapshots, or printable PDFs.
- [ ] **Configurable Scoring Profiles**: Enable customizable scoring configurations (e.g. 10m vs 20m penalty, penalty-free first attempts, or partial-credit IOI format).

### Phase 4: DevOps, CI/CD & Containerization
- [ ] **GitHub Actions CI Workflow**: Add `.github/workflows/ci.yml` to automatically run `npm test` and `npm run typecheck` on every commit and pull request.
- [ ] **Docker Containerization**: Provide a multi-stage `Dockerfile` (Node 20 Alpine) and `docker-compose.yml` for turnkey containerized deployment on any Linux VPS.
- [ ] **Code Linting & Formatting**: Introduce ESLint and Prettier configurations to ensure uniform code standards across JavaScript ESM modules and TypeScript components.
