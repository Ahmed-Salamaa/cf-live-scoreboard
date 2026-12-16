// Local server: serves both User (/) and Admin (/admin) pages and proxies signed Codeforces API calls.
// The API secret and admin password stay here (read from .env / data/settings.json) and never reach the browser.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MIN_ADMIN_PASSWORD_LENGTH,
  checkLoginRateLimit,
  clearCookieHeader,
  clearLoginFailures,
  clientIp,
  getAdminSession,
  hashPassword,
  isAdminConfigured,
  isAdminRequest,
  maybeRefreshCookieHeader,
  readJsonBody,
  recordLoginFailure,
  sessionCookieHeader,
  signSession,
  verifyPassword,
  verifySameOrigin,
  syncRateLimiter,
  scoreboardRateLimiter,
  adminSettingsRateLimiter,
} from './auth.mjs'
import { getContest, invalidateContestCache, syncContest } from './cf.mjs'
import { getSettings, toSafeAdminSettings, updateSettings } from './settings.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const isDev = process.argv.includes('--dev')

function loadEnv(file) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
loadEnv(path.join(root, '.env'))

const PORT = Number(process.env.PORT || 5173)
const CACHE_DIR = path.join(root, 'data')

// ---- HTTP ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json' }
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  ...(!isDev
    ? {
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
      }
    : {}),
}

function sendJson(res, obj, status = 200, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...extraHeaders })
  res.end(JSON.stringify(obj))
}

let vite = null
if (isDev) {
  const { createServer } = await import('vite')
  vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' })
}

const server = http.createServer(async (req, res) => {
  let url
  try {
    url = new URL(req.url || '/', 'http://localhost')
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' })
    return res.end('Bad Request')
  }

  if (url.pathname === '/api/config') {
    const settings = await getSettings()
    return sendJson(res, {
      contestId: settings.contestId,
      hasKey: Boolean(settings.apiKey && settings.apiSecret),
      asManager: settings.asManager,
      adminConfigured: isAdminConfigured(settings),
      isAdmin: isAdminRequest(req, settings),
      commonStandingName: settings.commonStandingName || 'Overall',
      groups: settings.groups ?? [],
      balloonColors: settings.balloonColors ?? {},
      contestTitleOverride: settings.contestTitleOverride || '',
      brandEyebrow: settings.brandEyebrow || '',
      brandSubtitle: settings.brandSubtitle || '',
      brandLogo: settings.brandLogo || '',
      showMembers: settings.showMembers !== false,
      forcePublicFreeze: Boolean(settings.forcePublicFreeze),
    })
  }

  if (url.pathname === '/api/admin/session') {
    const settings = await getSettings({ fresh: true })
    const session = getAdminSession(req, settings)
    const refreshCookie = session ? maybeRefreshCookieHeader(session, req, settings) : null
    return sendJson(
      res,
      { authenticated: Boolean(session), configured: isAdminConfigured(settings) },
      200,
      refreshCookie ? { 'Set-Cookie': refreshCookie } : {},
    )
  }

  if (url.pathname === '/api/admin/login') {
    if (req.method !== 'POST') return sendJson(res, { ok: false, error: 'Method not allowed' }, 405)
    const csrf = verifySameOrigin(req)
    if (!csrf.ok) return sendJson(res, { ok: false, error: csrf.error }, 403)
    const settings = await getSettings({ fresh: true })
    if (!isAdminConfigured(settings)) return sendJson(res, { ok: false, error: 'ADMIN_PASSWORD_HASH is not configured on the server.' }, 503)
    const ip = clientIp(req)
    const limit = checkLoginRateLimit(ip)
    if (!limit.allowed) {
      return sendJson(res, { ok: false, error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` }, 429, {
        'Retry-After': String(limit.retryAfterSec),
      })
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (e) {
      return sendJson(res, { ok: false, error: e?.message || 'Invalid request body' }, e?.statusCode || 400)
    }
    if (!verifyPassword(body?.password, settings)) {
      recordLoginFailure(ip)
      return sendJson(res, { ok: false, error: 'Incorrect password.' }, 401)
    }
    clearLoginFailures(ip)
    return sendJson(res, { ok: true }, 200, { 'Set-Cookie': sessionCookieHeader(signSession(undefined, settings), req) })
  }

  if (url.pathname === '/api/admin/logout') {
    if (req.method !== 'POST') return sendJson(res, { ok: false, error: 'Method not allowed' }, 405)
    const csrf = verifySameOrigin(req)
    if (!csrf.ok) return sendJson(res, { ok: false, error: csrf.error }, 403)
    return sendJson(res, { ok: true }, 200, { 'Set-Cookie': clearCookieHeader(req) })
  }

  if (url.pathname === '/api/admin/settings') {
    const settings = await getSettings({ fresh: true })
    const session = getAdminSession(req, settings)
    if (!session) return sendJson(res, { ok: false, unauthorized: true, error: 'Admin login required' }, 401)
    
    // Rate limit: 30 requests per minute per IP
    const ip = clientIp(req)
    const adminSettingsLimit = adminSettingsRateLimiter.check(ip)
    if (!adminSettingsLimit.allowed) {
      return sendJson(res, { ok: false, error: `Rate limit exceeded. Try again in ${adminSettingsLimit.retryAfterSec}s.` }, 429, {
        'Retry-After': String(adminSettingsLimit.retryAfterSec),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + adminSettingsLimit.retryAfterSec),
      })
    }
    // Record the request
    adminSettingsRateLimiter.record(ip)
    
    if (req.method === 'GET') {
      const refreshCookie = maybeRefreshCookieHeader(session, req, settings)
      // Add rate limit headers
      const settingsRateLimitHeaders = {
        'X-RateLimit-Remaining': String(adminSettingsLimit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
      }
      const combinedHeaders = refreshCookie ? { 'Set-Cookie': refreshCookie, ...settingsRateLimitHeaders } : settingsRateLimitHeaders
      return sendJson(res, { ok: true, settings: toSafeAdminSettings(settings) }, 200, combinedHeaders)
    }
    if (req.method !== 'PUT' && req.method !== 'POST') return sendJson(res, { ok: false, error: 'Method not allowed' }, 405)
    const csrf = verifySameOrigin(req)
    if (!csrf.ok) return sendJson(res, { ok: false, error: csrf.error }, 403)
    let body
    try {
      body = await readJsonBody(req, 262144)
    } catch (e) {
      return sendJson(res, { ok: false, error: e?.message || 'Invalid request body' }, e?.statusCode || 400)
    }
    const patch = {
      contestId: body?.contestId,
      apiKey: body?.apiKey,
      apiSecret: body?.apiSecret,
      clearCredentials: body?.clearCredentials,
      asManager: body?.asManager,
      freezeMinOverride: body?.freezeMinOverride,
      forcePublicFreeze: body?.forcePublicFreeze,
      contestTitleOverride: body?.contestTitleOverride,
      brandEyebrow: body?.brandEyebrow,
      brandSubtitle: body?.brandSubtitle,
      brandLogo: body?.brandLogo,
      showMembers: body?.showMembers,
      commonStandingName: body?.commonStandingName,
      groups: body?.groups,
      balloonColors: body?.balloonColors,
    }
    if (typeof body?.newAdminPassword === 'string' && body.newAdminPassword.length > 0) {
      if (body.newAdminPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
        return sendJson(res, { ok: false, error: `New admin password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.` }, 400)
      }
      patch.adminPasswordHash = hashPassword(body.newAdminPassword)
    }
    try {
      const updated = await updateSettings(patch)
      invalidateContestCache()
      const nowSec = Math.floor(Date.now() / 1000)
      const token = signSession(nowSec, updated, session.maxExp)
      const maxAge = Math.max(1, Math.min(nowSec + 15 * 60, session.maxExp) - nowSec)
      // Add rate limit headers
      const settingsRateLimitHeaders = {
        'X-RateLimit-Remaining': String(adminSettingsLimit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
      }
      return sendJson(res, { ok: true, settings: toSafeAdminSettings(updated) }, 200, {
        'Set-Cookie': sessionCookieHeader(token, req, maxAge),
        ...settingsRateLimitHeaders,
      })
    } catch (e) {
      return sendJson(res, { ok: false, error: e?.message || 'Failed to update settings' }, e?.statusCode || 500)
    }
  }

  if (url.pathname === '/api/admin/sync') {
    if (req.method !== 'POST') return sendJson(res, { ok: false, error: 'Method not allowed' }, 405)

    const csrf = verifySameOrigin(req)
    if (!csrf.ok) return sendJson(res, { ok: false, error: csrf.error }, 403)
    const settings = await getSettings({ fresh: true })
    const session = getAdminSession(req, settings)
    if (!session) return sendJson(res, { ok: false, unauthorized: true, error: 'Admin login required' }, 401)
    const refreshCookie = maybeRefreshCookieHeader(session, req, settings)

    // Rate limit only authenticated requests so anonymous traffic can't lock the admin out
    // 10 requests per minute per IP
    const ip = clientIp(req)
    const syncLimit = syncRateLimiter.check(ip)
    if (!syncLimit.allowed) {
      return sendJson(res, { ok: false, error: `Rate limit exceeded. Try again in ${syncLimit.retryAfterSec}s.` }, 429, {
        'Retry-After': String(syncLimit.retryAfterSec),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + syncLimit.retryAfterSec),
      })
    }
    // Record the request
    syncRateLimiter.record(ip)

    let body = {}
    try {
      body = await readJsonBody(req)
    } catch (e) {
      return sendJson(res, { ok: false, error: e?.message || 'Invalid request body' }, e?.statusCode || 400)
    }
    const contestId = body?.contestId !== undefined ? String(body.contestId).trim() : settings.contestId
    if (!/^\d{1,10}$/.test(contestId)) return sendJson(res, { ok: false, error: 'Contest ID must be a positive integer.' }, 400)
    const clear = body?.clearCredentials === true
    const apiKey = clear ? '' : typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : settings.apiKey
    const apiSecret = clear ? '' : typeof body?.apiSecret === 'string' && body.apiSecret.trim() ? body.apiSecret.trim() : settings.apiSecret
    const asManager = typeof body?.asManager === 'boolean' ? body.asManager : settings.asManager
    const matchesSaved =
      contestId === settings.contestId && apiKey === settings.apiKey && apiSecret === settings.apiSecret && asManager === settings.asManager
    try {
      const result = await syncContest({ contestId, apiKey, apiSecret, asManager, cacheDir: CACHE_DIR, persist: matchesSaved })
      // Add rate limit headers to successful response
      const syncRateLimitHeaders = {
        'X-RateLimit-Remaining': String(syncLimit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
      }
      return sendJson(res, result, 200, refreshCookie ? { 'Set-Cookie': refreshCookie, ...syncRateLimitHeaders } : syncRateLimitHeaders)
    } catch (e) {
      return sendJson(res, { ok: false, error: e?.message || 'Codeforces sync failed' }, 502, refreshCookie ? { 'Set-Cookie': refreshCookie } : {})
    }
  }

  if (url.pathname === '/api/contest') {
    // Rate limit: 100 requests per minute per IP
    const ip = clientIp(req)
    const scoreboardLimit = scoreboardRateLimiter.check(ip)
    if (!scoreboardLimit.allowed) {
      return sendJson(res, { ok: false, error: `Rate limit exceeded. Try again in ${scoreboardLimit.retryAfterSec}s.` }, 429, {
        'Retry-After': String(scoreboardLimit.retryAfterSec),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + scoreboardLimit.retryAfterSec),
      })
    }
    // Record the request
    scoreboardRateLimiter.record(ip)

    const wantsAdmin = url.searchParams.get('admin') === '1'
    const settings = await getSettings({ fresh: wantsAdmin })
    if (wantsAdmin) {
      const session = getAdminSession(req, settings)
      if (!session) return sendJson(res, { ok: false, unauthorized: true, error: 'Admin login required' }, 401)
      const refreshCookie = maybeRefreshCookieHeader(session, req, settings)
      return sendJson(
        res,
        await getContest({ isAdmin: true, cacheDir: CACHE_DIR, settings }),
        200,
        refreshCookie
          ? { 'Cache-Control': 'private, no-store', 'Set-Cookie': refreshCookie }
          : { 'Cache-Control': 'private, no-store' },
      )
    }
    // Add rate limit headers to successful response
    const rateLimitHeaders = {
      'X-RateLimit-Remaining': String(scoreboardLimit.remaining),
      'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
    }
    return sendJson(res, await getContest({ isAdmin: false, cacheDir: CACHE_DIR, settings }), 200, rateLimitHeaders)
  }

  if (vite) return vite.middlewares(req, res, () => { res.statusCode = 404; res.end('Not found') })

  const dist = path.join(root, 'dist')
  let file = path.join(dist, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''))
  if ((file !== dist && !file.startsWith(dist + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html')
  if (!fs.existsSync(file)) { res.statusCode = 500; return res.end('Run "npm run build" first (or use "npm start").') }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...SEC_HEADERS })
  fs.createReadStream(file).pipe(res)
})

const boot = await getSettings()
server.listen(PORT, () => {
  console.log(`\n  CF Live Scoreboard`)
  console.log(`  User page   →  http://localhost:${PORT}/`)
  console.log(`  Admin page  →  http://localhost:${PORT}/admin`)
  console.log(`  Contest ${boot.contestId} · API key ${boot.apiKey && boot.apiSecret ? 'configured' : 'NOT set (demo data)'} · manager view ${boot.asManager ? 'on' : 'off'} · admin password ${isAdminConfigured(boot) ? 'set' : 'NOT set'}\n`)
})
