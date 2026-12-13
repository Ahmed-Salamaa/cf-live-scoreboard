# Contributing to CF Live Scoreboard

Thank you for your interest in contributing to **CF Live Scoreboard**! Whether you are fixing a bug, improving animations, or adding contest-management features, this guide covers everything you need to get started.

## Prerequisites

- **Node.js** `22.12.0+` (see [`.nvmrc`](.nvmrc)) and **npm** `10+`
- No Codeforces API credentials are required for most UI and engine development—offline Demo Mode works out of the box.

## Local Development Setup

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/<your-username>/cf-live-scoreboard.git
   cd cf-live-scoreboard
   npm install
   ```
2. Start the development server (Node backend + Vite HMR middleware):
   ```bash
   npm run dev
   ```
3. Open Demo Mode in your browser:
   - **Public Scoreboard (Demo)**: `http://localhost:5173/?demo`
   - **Admin Dashboard & Resolver (Demo)**: configure an admin password hash first (`cp .env.example .env && npm run hash-password`), then open `http://localhost:5173/admin?demo`.

## Architecture Guidelines

- **Pure Domain Engine (`src/engine/`)**: Keep scoring (`scoring.ts`), progressive reveal cursor traversal (`reveal.ts`), division scoping (`groups.ts`), and Codeforces payload normalization (`codeforces.ts`) free of React or DOM dependencies so they remain fast and unit-testable.
- **Dual Backend Parity (`server/server.mjs` & `api/**/*.js`)**: The project supports both standalone Node.js hosting (`server/server.mjs`) and Vercel Serverless Functions (`api/`). Shared logic belongs in `server/auth.mjs`, `server/cf.mjs`, `server/settings.mjs`, or `server/sign.mjs`. Whenever you add or modify an API endpoint, ensure both `server/server.mjs` and the corresponding `api/` handler stay in sync.
- **Anti-Leak Freeze Security**: Public endpoints (`/api/contest`, `/api/config`) must never expose frozen submission verdicts, test counts, unfrozen points/penalties, or API credentials. Always verify changes against `sanitizeForPublic` in `server/cf.mjs`.
- **Zero Secrets or Contestant PII in PRs**: Never commit `.env` files, `data/*.json` snapshots, API keys, or real contestant rosters in pull requests.

## Pre-PR Verification Checklist

Before opening a pull request, run the full check suite locally:

```bash
npm run typecheck
npm test
npm run build
```

All unit tests must run deterministically offline (mock `fetch` for any external HTTP interactions).

## Submitting a Pull Request

1. Create a focused branch from `main` (e.g., `feat/sound-effects` or `fix/freeze-edge-case`).
2. Add or update unit tests in `src/engine/engine.test.ts` or `server/auth.test.mjs` for any behavioral changes.
3. Open a Pull Request describing the motivation, behavior changes, and screenshots/GIFs for UI updates.
