import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SETTINGS_FILE = path.join(root, 'data', 'settings.json')
const REDIS_KEY = 'cf_live_scoreboard:settings'
const REDIS_CACHE_MS = 5000
const DEFAULT_COMMON_NAME = 'Overall'

function settingsFilePath() {
  return process.env.SETTINGS_FILE || DEFAULT_SETTINGS_FILE
}

function redisConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || ''
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || ''
  return url && token ? { url: url.replace(/\/+$/, ''), token } : null
}

export function storageMode() {
  if (redisConfig()) return 'redis'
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
    showMembers: (process.env.CF_SHOW_MEMBERS ?? 'true') !== 'false',
    commonStandingName: (process.env.CF_COMMON_STANDING_NAME || '').trim() || DEFAULT_COMMON_NAME,
    groups: envGroups(),
    balloonColors: envBalloonColors(),
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
    adminPassword: process.env.ADMIN_PASSWORD || '',
  }
}

let memOverrides = {}
let redisLoadedAt = 0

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
    return memOverrides
  }

  if (mode === 'file') {
    const file = settingsFilePath()
    try {
      if (fs.existsSync(file)) {
        return JSON.parse(fs.readFileSync(file, 'utf8'))
      }
    } catch (e) {
      console.warn(`[warn] Settings file read failed: ${e.message}`)
    }
    return memOverrides
  }

  return memOverrides
}

async function writeOverrides(next) {
  memOverrides = { ...next }
  const mode = storageMode()
  if (mode === 'redis') {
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

  if (mode === 'file') {
    const file = settingsFilePath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(memOverrides, null, 2), { mode: 0o600 })
  }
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

/** Safe subset of settings returned to the authenticated Admin UI (never exposes apiKey, apiSecret, or password hashes). */
export function toSafeAdminSettings(s) {
  return {
    contestId: s.contestId,
    hasKey: Boolean(s.apiKey),
    hasSecret: Boolean(s.apiSecret),
    asManager: s.asManager,
    freezeMinOverride: s.freezeMinOverride,
    forcePublicFreeze: s.forcePublicFreeze,
    contestTitleOverride: s.contestTitleOverride || '',
    showMembers: s.showMembers !== false,
    commonStandingName: s.commonStandingName || DEFAULT_COMMON_NAME,
    groups: sanitizeGroups(s.groups ?? []),
    balloonColors: sanitizeBalloonColors(s.balloonColors ?? {}),
    storage: s.storage,
  }
}

export async function updateSettings(patch) {
  const current = await readOverrides({ fresh: true })
  const next = { ...current }

  if (patch.contestId !== undefined) {
    const cid = String(patch.contestId).trim()
    if (!/^\d{1,10}$/.test(cid)) {
      const err = new Error('Contest ID must be a positive integer (e.g. 732371).')
      err.statusCode = 400
      throw err
    }
    next.contestId = cid
  }

  if (patch.clearCredentials === true) {
    next.apiKey = ''
    next.apiSecret = ''
  } else {
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim() !== '') {
      next.apiKey = patch.apiKey.trim()
    }
    if (typeof patch.apiSecret === 'string' && patch.apiSecret.trim() !== '') {
      next.apiSecret = patch.apiSecret.trim()
    }
  }

  if (typeof patch.asManager === 'boolean') {
    next.asManager = patch.asManager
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
  }

  if (typeof patch.forcePublicFreeze === 'boolean') {
    next.forcePublicFreeze = patch.forcePublicFreeze
  }

  if (patch.contestTitleOverride !== undefined) {
    next.contestTitleOverride = String(patch.contestTitleOverride ?? '').trim().slice(0, 120)
  }

  if (typeof patch.showMembers === 'boolean') {
    next.showMembers = patch.showMembers
  }

  if (patch.commonStandingName !== undefined) {
    const name = String(patch.commonStandingName ?? '').trim().slice(0, 80)
    next.commonStandingName = name || DEFAULT_COMMON_NAME
  }

  if (patch.groups !== undefined) {
    next.groups = sanitizeGroups(patch.groups, { strict: true })
  }

  if (patch.balloonColors !== undefined) {
    next.balloonColors = sanitizeBalloonColors(patch.balloonColors, { strict: true })
  }

  if (typeof patch.adminPasswordHash === 'string' && patch.adminPasswordHash.startsWith('scrypt$')) {
    next.adminPasswordHash = patch.adminPasswordHash
  }

  await writeOverrides(next)
  return getSettings()
}
