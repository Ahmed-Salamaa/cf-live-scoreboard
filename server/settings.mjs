import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SETTINGS_FILE = path.join(root, 'data', 'settings.json')
const DEFAULT_CONFIG_FILE = fileURLToPath(new URL('../scoreboard.config.json', import.meta.url))
const REDIS_KEY = 'cf_live_scoreboard:settings'
const REDIS_CACHE_MS = 5000
const GITHUB_CACHE_MS = 10000
const DEFAULT_COMMON_NAME = 'Overall'

const PUBLIC_KEYS = [
  'contestId',
  'asManager',
  'freezeMinOverride',
  'forcePublicFreeze',
  'contestTitleOverride',
  'brandEyebrow',
  'brandSubtitle',
  'brandLogo',
  'showMembers',
  'commonStandingName',
  'groups',
  'balloonColors',
]

function settingsFilePath() {
  return process.env.SETTINGS_FILE || DEFAULT_SETTINGS_FILE
}

function configFilePath() {
  if (process.env.CONFIG_FILE) return process.env.CONFIG_FILE
  if (process.env.SETTINGS_FILE) return `${process.env.SETTINGS_FILE}.config.json`
  if (fs.existsSync(DEFAULT_CONFIG_FILE)) return DEFAULT_CONFIG_FILE
  return path.join(process.cwd(), 'scoreboard.config.json')
}

function redisConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || ''
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || ''
  return url && token ? { url: url.replace(/\/+$/, ''), token } : null
}

function githubConfig() {
  const token = (process.env.GITHUB_TOKEN || '').trim()
  if (!token) return null
  const repo =
    (process.env.GITHUB_REPO || '').trim() ||
    (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
      ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
      : '')
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return null
  const branch = (process.env.GITHUB_BRANCH || process.env.VERCEL_GIT_COMMIT_REF || 'main').trim()
  const filePath = (process.env.GITHUB_CONFIG_PATH || 'scoreboard.config.json').replace(/^\/+/, '')
  return { token, repo, branch, filePath }
}

export function storageMode() {
  if (redisConfig()) return 'redis'
  if (githubConfig()) return 'github'
  if (!process.env.VERCEL) return 'file'
  return 'memory'
}

function normalizeMembers(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\r\n,;]+/) : []
  const seen = new Set()
  const out = []
  for (const entry of list) {
    if (typeof entry !== 'string') continue
    const clean = entry.trim().slice(0, 120)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= 2000) break
  }
  return out
}

function slugifyId(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

export function sanitizeGroups(raw, { strict = false } = {}) {
  if (!Array.isArray(raw)) {
    if (strict) {
      const err = new Error('Groups must be an array.')
      err.statusCode = 400
      throw err
    }
    return []
  }
  if (raw.length > 50) {
    const err = new Error('Maximum 50 standing groups are allowed.')
    err.statusCode = 400
    throw err
  }
  const usedIds = new Set()
  const out = []
  for (let i = 0; i < raw.length; i++) {
    const g = raw[i]
    const name = typeof g?.name === 'string' ? g.name.trim().slice(0, 80) : ''
    if (!name) {
      if (strict) {
        const err = new Error(`Group #${i + 1} must have a non-empty name.`)
        err.statusCode = 400
        throw err
      }
      continue
    }
    const baseId = slugifyId(g?.id) || slugifyId(name) || `group-${i + 1}`
    let id = baseId
    let suffix = 2
    while (usedIds.has(id) || id === 'all') {
      id = `${baseId}-${suffix++}`
    }
    usedIds.add(id)
    out.push({
      id,
      name,
      members: normalizeMembers(g?.members),
    })
  }
  return out
}

function envGroups() {
  const raw = process.env.CF_GROUPS
  if (!raw) return []
  try {
    return sanitizeGroups(JSON.parse(raw))
  } catch {
    return []
  }
}

export function sanitizeBalloonColors(raw, { strict = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict && raw !== undefined) {
      const err = new Error('Balloon colors must be an object mapping problem index to hex color.')
      err.statusCode = 400
      throw err
    }
    return {}
  }
  const out = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim().slice(0, 16)
    if (!key) continue
    if (typeof v !== 'string') {
      if (strict) {
        const err = new Error(`Invalid color for problem ${key}.`)
        err.statusCode = 400
        throw err
      }
      continue
    }
    let hex = v.trim().toLowerCase()
    if (/^#[0-9a-f]{3}$/.test(hex)) {
      hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    }
    if (!/^#[0-9a-f]{6}$/.test(hex)) {
      if (strict) {
        const err = new Error(`Invalid hex color "${v}" for problem ${key}.`)
        err.statusCode = 400
        throw err
      }
      continue
    }
    out[key] = hex
    if (++count >= 100) break
  }
  return out
}

export function sanitizeBrandLogo(raw, { strict = false } = {}) {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') {
    if (strict) {
      const err = new Error('Brand logo must be a string.')
      err.statusCode = 400
      throw err
    }
    return ''
  }
  const val = raw.trim().slice(0, 500)
  if (!val) return ''
  const lower = val.toLowerCase()
  if (lower === 'builtin' || lower === 'default') return 'builtin'
  if (lower === 'none') return 'none'
  if ((val.startsWith('/') && !val.startsWith('//')) || /^https?:\/\/\S+$/i.test(val)) {
    return val
  }
  if (strict) {
    const err = new Error('Brand logo must be empty (generic icon), "builtin", "none", a relative "/path", or an http(s):// URL.')
    err.statusCode = 400
    throw err
  }
  return ''
}

function envBalloonColors() {
  const raw = process.env.CF_BALLOON_COLORS
  if (!raw) return {}
  try {
    return sanitizeBalloonColors(JSON.parse(raw))
  } catch {
    return {}
  }
}

function envDefaults() {
  return {
    contestId: process.env.CF_CONTEST_ID || '732371',
    apiKey: process.env.CF_API_KEY || '',
    apiSecret: process.env.CF_API_SECRET || '',
    asManager: (process.env.CF_AS_MANAGER ?? 'true') !== 'false',
    freezeMinOverride: null,
    forcePublicFreeze: false,
    contestTitleOverride: (process.env.CF_CONTEST_TITLE || '').trim().slice(0, 120),
    brandEyebrow: (process.env.CF_BRAND_EYEBROW || '').trim().slice(0, 80),
    brandSubtitle: (process.env.CF_BRAND_SUBTITLE || '').trim().slice(0, 120),
    brandLogo: sanitizeBrandLogo(process.env.CF_BRAND_LOGO || ''),
    showMembers: (process.env.CF_SHOW_MEMBERS ?? 'true') !== 'false',
    commonStandingName: (process.env.CF_COMMON_STANDING_NAME || '').trim() || DEFAULT_COMMON_NAME,
    groups: envGroups(),
    balloonColors: envBalloonColors(),
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
    adminPassword: process.env.ADMIN_PASSWORD || '',
  }
}

function pickPublicKeys(obj) {
  const out = {}
  if (!obj || typeof obj !== 'object') return out
  for (const k of PUBLIC_KEYS) {
    if (obj[k] !== undefined) out[k] = obj[k]
  }
  return out
}

function readLocalJson(file) {
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    }
  } catch (e) {
    console.warn(`[warn] Failed reading ${path.basename(file)}: ${e.message}`)
  }
  return {}
}

let memOverrides = {}
let redisLoadedAt = 0
let memGithubConfig = null
let memGithubSha = null
let githubLoadedAt = 0

async function fetchGithubConfigFile({ fresh = false } = {}) {
  const gh = githubConfig()
  if (!gh) return { data: readLocalJson(configFilePath()), sha: null }
  if (!fresh && memGithubConfig && Date.now() - githubLoadedAt < GITHUB_CACHE_MS) {
    return { data: memGithubConfig, sha: memGithubSha }
  }
  const encodedPath = gh.filePath.split('/').map(encodeURIComponent).join('/')
  const url = `https://api.github.com/repos/${gh.repo}/contents/${encodedPath}?ref=${encodeURIComponent(gh.branch)}`
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${gh.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'cf-live-scoreboard',
      },
    })
    if (res.status === 404) {
      memGithubConfig = readLocalJson(configFilePath())
      memGithubSha = null
      githubLoadedAt = Date.now()
      return { data: memGithubConfig, sha: null }
    }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) throw new Error(body?.message || `HTTP ${res.status}`)
    const decoded = body.content ? Buffer.from(body.content, 'base64').toString('utf8') : '{}'
    const parsed = JSON.parse(decoded)
    memGithubConfig = pickPublicKeys(parsed)
    memGithubSha = body.sha ?? null
    githubLoadedAt = Date.now()
    return { data: memGithubConfig, sha: memGithubSha }
  } catch (e) {
    console.warn(`[warn] GitHub config read failed: ${e.message}`)
    return { data: memGithubConfig ?? readLocalJson(configFilePath()), sha: memGithubSha }
  }
}

async function writeGithubConfigFile(nextPublic) {
  const gh = githubConfig()
  if (!gh) throw new Error('GITHUB_TOKEN is not configured.')
  const encodedPath = gh.filePath.split('/').map(encodeURIComponent).join('/')
  const apiUrl = `https://api.github.com/repos/${gh.repo}/contents/${encodedPath}`
  const contentB64 = Buffer.from(JSON.stringify(nextPublic, null, 2) + '\n', 'utf8').toString('base64')

  for (let attempt = 0; attempt < 2; attempt++) {
    const { sha } = await fetchGithubConfigFile({ fresh: true })
    const res = await fetch(apiUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${gh.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'cf-live-scoreboard',
      },
      body: JSON.stringify({
        message: 'Update scoreboard.config.json from admin panel',
        content: contentB64,
        branch: gh.branch,
        ...(sha ? { sha } : {}),
      }),
    })
    const body = await res.json().catch(() => null)
    if (res.status === 409 && attempt === 0) continue
    if (!res.ok) throw new Error(body?.message || `GitHub commit failed (HTTP ${res.status})`)
    memGithubConfig = { ...nextPublic }
    memGithubSha = body?.content?.sha ?? sha
    githubLoadedAt = Date.now()
    return
  }
}

async function readOverrides({ fresh = false } = {}) {
  const mode = storageMode()
  if (mode === 'redis') {
    if (!fresh && Date.now() - redisLoadedAt < REDIS_CACHE_MS) return memOverrides
    const { url, token } = redisConfig()
    try {
      const res = await fetch(`${url}/get/${encodeURIComponent(REDIS_KEY)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json().catch(() => null)
      if (json && typeof json.result === 'string' && json.result) {
        memOverrides = JSON.parse(json.result)
      }
      redisLoadedAt = Date.now()
    } catch (e) {
      console.warn(`[warn] Redis settings read failed: ${e.message}`)
    }
    return { ...pickPublicKeys(readLocalJson(configFilePath())), ...memOverrides }
  }

  if (mode === 'github') {
    const { data } = await fetchGithubConfigFile({ fresh })
    return { ...data, ...memOverrides }
  }

  if (mode === 'file') {
    const localSecrets = readLocalJson(settingsFilePath())
    const repoCfg = pickPublicKeys(readLocalJson(configFilePath()))
    return { ...localSecrets, ...repoCfg }
  }

  return { ...pickPublicKeys(readLocalJson(configFilePath())), ...memOverrides }
}

async function writeOverrides(next, { touchedPublic, touchedSecret }) {
  const mode = storageMode()
  if (mode === 'redis') {
    memOverrides = { ...next }
    const { url, token } = redisConfig()
    const res = await fetch(`${url}/set/${encodeURIComponent(REDIS_KEY)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
      body: JSON.stringify(memOverrides),
    })
    if (!res.ok) throw new Error(`Redis save failed (HTTP ${res.status})`)
    redisLoadedAt = Date.now()
    return
  }

  if (mode === 'github') {
    if (touchedSecret) {
      if (touchedPublic) {
        await writeGithubConfigFile(pickPublicKeys(next))
      }
      const err = new Error(
        'API key/secret and admin password cannot be committed to GitHub. Set CF_API_KEY, CF_API_SECRET, and ADMIN_PASSWORD_HASH in Vercel Environment Variables.',
      )
      err.statusCode = 400
      throw err
    }
    if (touchedPublic) {
      await writeGithubConfigFile(pickPublicKeys(next))
    }
    return
  }

  if (mode === 'file') {
    if (touchedPublic) {
      const cfgFile = configFilePath()
      const existing = pickPublicKeys(readLocalJson(cfgFile))
      const nextPublic = { ...existing, ...pickPublicKeys(next) }
      fs.mkdirSync(path.dirname(cfgFile), { recursive: true })
      fs.writeFileSync(cfgFile, JSON.stringify(nextPublic, null, 2) + '\n')
    }
    if (touchedSecret) {
      const secFile = settingsFilePath()
      const existingSec = readLocalJson(secFile)
      // Keep only secret fields in data/settings.json
      const nextSec = { ...existingSec }
      for (const k of PUBLIC_KEYS) delete nextSec[k]
      if (next.apiKey !== undefined) nextSec.apiKey = next.apiKey
      if (next.apiSecret !== undefined) nextSec.apiSecret = next.apiSecret
      if (next.adminPasswordHash !== undefined) nextSec.adminPasswordHash = next.adminPasswordHash
      fs.mkdirSync(path.dirname(secFile), { recursive: true })
      fs.writeFileSync(secFile, JSON.stringify(nextSec, null, 2), { mode: 0o600 })
    }
    return
  }

  memOverrides = { ...next }
}

export async function getSettings({ fresh = false } = {}) {
  const base = envDefaults()
  const ov = await readOverrides({ fresh })
  return {
    contestId: typeof ov.contestId === 'string' && ov.contestId.trim() ? ov.contestId.trim() : base.contestId,
    apiKey: typeof ov.apiKey === 'string' ? ov.apiKey : base.apiKey,
    apiSecret: typeof ov.apiSecret === 'string' ? ov.apiSecret : base.apiSecret,
    asManager: typeof ov.asManager === 'boolean' ? ov.asManager : base.asManager,
    freezeMinOverride: typeof ov.freezeMinOverride === 'number' && Number.isFinite(ov.freezeMinOverride) ? ov.freezeMinOverride : base.freezeMinOverride,
    forcePublicFreeze: typeof ov.forcePublicFreeze === 'boolean' ? ov.forcePublicFreeze : base.forcePublicFreeze,
    contestTitleOverride: typeof ov.contestTitleOverride === 'string' ? ov.contestTitleOverride.trim().slice(0, 120) : base.contestTitleOverride,
    brandEyebrow: typeof ov.brandEyebrow === 'string' ? ov.brandEyebrow.trim().slice(0, 80) : base.brandEyebrow,
    brandSubtitle: typeof ov.brandSubtitle === 'string' ? ov.brandSubtitle.trim().slice(0, 120) : base.brandSubtitle,
    brandLogo: typeof ov.brandLogo === 'string' ? sanitizeBrandLogo(ov.brandLogo) : base.brandLogo,
    showMembers: typeof ov.showMembers === 'boolean' ? ov.showMembers : base.showMembers,
    commonStandingName:
      typeof ov.commonStandingName === 'string' && ov.commonStandingName.trim() ? ov.commonStandingName.trim().slice(0, 80) : base.commonStandingName,
    groups: Array.isArray(ov.groups) ? sanitizeGroups(ov.groups) : base.groups,
    balloonColors: ov.balloonColors && typeof ov.balloonColors === 'object' ? sanitizeBalloonColors(ov.balloonColors) : base.balloonColors,
    adminPasswordHash: typeof ov.adminPasswordHash === 'string' && ov.adminPasswordHash ? ov.adminPasswordHash : base.adminPasswordHash,
    adminPassword: base.adminPassword,
    storage: storageMode(),
  }
}

export function toPublicConfigSnapshot(s) {
  return {
    contestId: s.contestId,
    asManager: s.asManager,
    freezeMinOverride: s.freezeMinOverride ?? null,
    forcePublicFreeze: Boolean(s.forcePublicFreeze),
    contestTitleOverride: s.contestTitleOverride || '',
    brandEyebrow: s.brandEyebrow || '',
    brandSubtitle: s.brandSubtitle || '',
    brandLogo: sanitizeBrandLogo(s.brandLogo || ''),
    showMembers: s.showMembers !== false,
    commonStandingName: s.commonStandingName || DEFAULT_COMMON_NAME,
    groups: sanitizeGroups(s.groups ?? []),
    balloonColors: sanitizeBalloonColors(s.balloonColors ?? {}),
  }
}

/** Safe subset of settings returned to the authenticated Admin UI (never exposes apiKey, apiSecret, or password hashes). */
export function toSafeAdminSettings(s) {
  return {
    ...toPublicConfigSnapshot(s),
    hasKey: Boolean(s.apiKey),
    hasSecret: Boolean(s.apiSecret),
    canEditSecrets: s.storage !== 'github',
    githubTokenMissingRepo: Boolean((process.env.GITHUB_TOKEN || '').trim() && !githubConfig()),
    storage: s.storage,
  }
}

export async function updateSettings(patch) {
  const current = await readOverrides({ fresh: true })
  const next = { ...current }
  let touchedPublic = false
  let touchedSecret = false

  if (patch.contestId !== undefined) {
    const cid = String(patch.contestId).trim()
    if (!/^\d{1,10}$/.test(cid)) {
      const err = new Error('Contest ID must be a positive integer (e.g. 732371).')
      err.statusCode = 400
      throw err
    }
    next.contestId = cid
    touchedPublic = true
  }

  if (patch.clearCredentials === true) {
    next.apiKey = ''
    next.apiSecret = ''
    touchedSecret = true
  } else {
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim() !== '') {
      next.apiKey = patch.apiKey.trim()
      touchedSecret = true
    }
    if (typeof patch.apiSecret === 'string' && patch.apiSecret.trim() !== '') {
      next.apiSecret = patch.apiSecret.trim()
      touchedSecret = true
    }
  }

  if (typeof patch.asManager === 'boolean') {
    next.asManager = patch.asManager
    touchedPublic = true
  }

  if (patch.freezeMinOverride !== undefined) {
    if (patch.freezeMinOverride === null || patch.freezeMinOverride === '') {
      next.freezeMinOverride = null
    } else {
      const n = Number(patch.freezeMinOverride)
      if (!Number.isFinite(n) || n < 0 || n > 10000) {
        const err = new Error('Freeze duration override must be a non-negative number of minutes.')
        err.statusCode = 400
        throw err
      }
      next.freezeMinOverride = Math.round(n)
    }
    touchedPublic = true
  }

  if (typeof patch.forcePublicFreeze === 'boolean') {
    next.forcePublicFreeze = patch.forcePublicFreeze
    touchedPublic = true
  }

  if (patch.contestTitleOverride !== undefined) {
    next.contestTitleOverride = String(patch.contestTitleOverride ?? '').trim().slice(0, 120)
    touchedPublic = true
  }

  if (patch.brandEyebrow !== undefined) {
    next.brandEyebrow = String(patch.brandEyebrow ?? '').trim().slice(0, 80)
    touchedPublic = true
  }

  if (patch.brandSubtitle !== undefined) {
    next.brandSubtitle = String(patch.brandSubtitle ?? '').trim().slice(0, 120)
    touchedPublic = true
  }

  if (patch.brandLogo !== undefined) {
    next.brandLogo = sanitizeBrandLogo(patch.brandLogo, { strict: true })
    touchedPublic = true
  }

  if (typeof patch.showMembers === 'boolean') {
    next.showMembers = patch.showMembers
    touchedPublic = true
  }

  if (patch.commonStandingName !== undefined) {
    const name = String(patch.commonStandingName ?? '').trim().slice(0, 80)
    next.commonStandingName = name || DEFAULT_COMMON_NAME
    touchedPublic = true
  }

  if (patch.groups !== undefined) {
    next.groups = sanitizeGroups(patch.groups, { strict: true })
    touchedPublic = true
  }

  if (patch.balloonColors !== undefined) {
    next.balloonColors = sanitizeBalloonColors(patch.balloonColors, { strict: true })
    touchedPublic = true
  }

  if (typeof patch.adminPasswordHash === 'string' && patch.adminPasswordHash.startsWith('scrypt$')) {
    next.adminPasswordHash = patch.adminPasswordHash
    touchedSecret = true
  }

  await writeOverrides(next, { touchedPublic, touchedSecret })
  return getSettings({ fresh: true })
}
