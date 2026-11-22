import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  JWT_ABSOLUTE_MAX_SEC,
  JWT_SLIDING_TTL_SEC,
  checkLoginRateLimit,
  clearLoginFailures,
  clientIp,
  hashPassword,
  recordLoginFailure,
  refreshSession,
  signSession,
  verifyPassword,
  verifySession,
  verifySessionPayload,
} from './auth.mjs'
import { sanitizeForPublic } from './cf.mjs'
import { getSettings, sanitizeBalloonColors, sanitizeGroups, storageMode, toSafeAdminSettings, updateSettings } from './settings.mjs'

describe('admin auth', () => {
  const origPass = process.env.ADMIN_PASSWORD
  const origHash = process.env.ADMIN_PASSWORD_HASH
  const origSecret = process.env.CF_API_SECRET

  beforeEach(() => {
    delete process.env.ADMIN_PASSWORD
    process.env.ADMIN_PASSWORD_HASH = hashPassword('super-secret-password')
    process.env.CF_API_SECRET = 'cf-secret'
  })

  afterEach(() => {
    if (origPass === undefined) delete process.env.ADMIN_PASSWORD
    else process.env.ADMIN_PASSWORD = origPass
    if (origHash === undefined) delete process.env.ADMIN_PASSWORD_HASH
    else process.env.ADMIN_PASSWORD_HASH = origHash
    if (origSecret === undefined) delete process.env.CF_API_SECRET
    else process.env.CF_API_SECRET = origSecret
  })

  it('hashes with salted scrypt and verifies password, rejecting wrong/malformed/unconfigured hashes', () => {
    const h1 = hashPassword('same-pass')
    const h2 = hashPassword('same-pass')
    expect(h1.startsWith('scrypt$16384$8$1$')).toBe(true)
    expect(h1).not.toBe(h2) // unique random salt per hash
    expect(verifyPassword('super-secret-password')).toBe(true)
    expect(verifyPassword('wrong')).toBe(false)
    expect(verifyPassword('')).toBe(false)
    process.env.ADMIN_PASSWORD_HASH = 'scrypt$bad$format'
    expect(verifyPassword('super-secret-password')).toBe(false)
    delete process.env.ADMIN_PASSWORD_HASH
    expect(verifyPassword('super-secret-password')).toBe(false)
  })

  it('signs and verifies short-lived HS256 JWTs, rejects alg:none/tampered/expired, and caps sliding refresh at maxExp', () => {
    const now = 1700000000
    const token = signSession(now)
    const parts = token.split('.')
    expect(parts.length).toBe(3)
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' })

    // Valid within 15m sliding window
    const payload = verifySessionPayload(token, now + 60)
    expect(payload).not.toBeNull()
    expect(payload.exp).toBe(now + JWT_SLIDING_TTL_SEC)
    expect(payload.maxExp).toBe(now + JWT_ABSOLUTE_MAX_SEC)

    // Rejects tampered, alg:none, and expired (>15m idle)
    expect(verifySession(token + 'x', now + 10)).toBe(false)
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    expect(verifySession(`${noneHeader}.${parts[1]}.`, now + 10)).toBe(false)
    expect(verifySession(token, now + JWT_SLIDING_TTL_SEC + 1)).toBe(false)

    // Does not refresh too early (< 2 min)
    expect(refreshSession(payload, now + 30)).toBeNull()

    // Slides exp forward after 5 min while preserving original maxExp
    const refreshed = refreshSession(payload, now + 5 * 60)
    expect(refreshed).not.toBeNull()
    const nextPayload = verifySessionPayload(refreshed.token, now + 5 * 60 + 1)
    expect(nextPayload.exp).toBe(now + 5 * 60 + JWT_SLIDING_TTL_SEC)
    expect(nextPayload.maxExp).toBe(payload.maxExp)

    // Clamps exp to maxExp near the 4h absolute cap and refuses refresh once cap is reached
    const nearCap = now + JWT_ABSOLUTE_MAX_SEC - 60
    const clamped = refreshSession(nextPayload, nearCap)
    expect(clamped).not.toBeNull()
    const clampedPayload = verifySessionPayload(clamped.token, nearCap + 1)
    expect(clampedPayload.exp).toBe(payload.maxExp)
    expect(refreshSession(clampedPayload, payload.maxExp)).toBeNull()
    expect(verifySession(clamped.token, payload.maxExp + 1)).toBe(false)

    // Changing CF_API_SECRET does not invalidate an active admin JWT
    const rotated = signSession(now, { adminPasswordHash: process.env.ADMIN_PASSWORD_HASH, apiSecret: 'old-secret' })
    expect(verifySession(rotated, now + 10, { adminPasswordHash: process.env.ADMIN_PASSWORD_HASH, apiSecret: 'new-secret' })).toBe(true)
  })

  it('ignores spoofed X-Forwarded-For headers when not behind Vercel proxy', () => {
    const req = { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '127.0.0.1' } }
    expect(clientIp(req)).toBe('127.0.0.1')
  })

  it('rate-limits repeated failed logins per IP and clears on success', () => {
    const ip = '203.0.113.42'
    const now = 1700000000000
    clearLoginFailures(ip)
    for (let i = 0; i < 5; i++) {
      expect(checkLoginRateLimit(ip, now).allowed).toBe(true)
      recordLoginFailure(ip, now)
    }
    const blocked = checkLoginRateLimit(ip, now + 1000)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThan(0)
    clearLoginFailures(ip)
    expect(checkLoginRateLimit(ip, now + 1000).allowed).toBe(true)
  })
})

describe('sanitizeForPublic', () => {
  const sample = (phase, freezeDurationSeconds = 3600) => ({
    ok: true,
    source: 'live',
    managerView: true,
    standings: {
      contest: { id: 1, phase, durationSeconds: 18000, freezeDurationSeconds },
      rows: [
        {
          party: { members: [{ handle: 'zoe' }] },
          rank: 1,
          points: 2,
          penalty: 120,
          problemResults: [{ points: 1 }, { points: 1 }],
        },
        {
          party: { members: [{ handle: 'alice' }] },
          rank: 2,
          points: 1,
          penalty: 50,
          problemResults: [{ points: 1 }, { points: 0 }],
        },
      ],
    },
    submissions: [
      { id: 1, author: { members: [{ handle: 'alice' }] }, problem: { index: 'A' }, relativeTimeSeconds: 1000, verdict: 'OK', passedTestCount: 42 },
      { id: 2, author: { members: [{ handle: 'zoe' }] }, problem: { index: 'B' }, relativeTimeSeconds: 15000, verdict: 'OK', passedTestCount: 99, timeConsumedMillis: 123 },
    ],
  })

  it('strips frozen verdicts, passedTestCount, problemResults, rank, and row order during CODING', () => {
    const pub = sanitizeForPublic(sample('CODING'))
    expect(pub.managerView).toBe(false)
    expect(pub.submissions[0].verdict).toBe('OK')
    expect(pub.submissions[1].verdict).toBe('TESTING')
    expect(pub.submissions[1].passedTestCount).toBeUndefined()
    expect(pub.submissions[1].timeConsumedMillis).toBeUndefined()
    // Rows are sorted by party key (alice before zoe), not unfrozen rank (zoe before alice)
    expect(pub.standings.rows.map((r) => r.party.members[0].handle)).toEqual(['alice', 'zoe'])
    expect(pub.standings.rows[0].points).toBe(0)
    expect(pub.standings.rows[0].penalty).toBe(0)
    expect(pub.standings.rows[0].rank).toBeUndefined()
    expect(pub.standings.rows[0].problemResults).toBeUndefined()
  })

  it('defaults to 3600s freeze when freezeDurationSeconds is omitted', () => {
    const pub = sanitizeForPublic(sample('CODING', undefined))
    expect(pub.submissions[1].verdict).toBe('TESTING')
  })

  it('keeps verdicts once contest is FINISHED unless forcePublicFreeze is enabled', () => {
    const pub = sanitizeForPublic(sample('FINISHED'))
    expect(pub.managerView).toBe(false)
    expect(pub.submissions[1].verdict).toBe('OK')
    expect(pub.standings.rows[0].points).toBe(2)

    const forced = sanitizeForPublic(sample('FINISHED'), { forcePublicFreeze: true, freezeMinOverride: 60 })
    expect(forced.submissions[1].verdict).toBe('TESTING')
    expect(forced.standings.rows[0].points).toBe(0)
    expect(forced.standings.contest.freezeDurationSeconds).toBe(3600)
  })
})

describe('toSafeAdminSettings', () => {
  it('never exposes apiKey, apiSecret, or password hashes', () => {
    const safe = toSafeAdminSettings({
      contestId: '732371',
      apiKey: 'pub-key',
      apiSecret: 'top-secret',
      asManager: true,
      freezeMinOverride: 45,
      forcePublicFreeze: true,
      adminPasswordHash: 'scrypt$16384$8$1$aa$bb',
      adminPassword: 'plain',
      storage: 'file',
    })
    expect(safe.hasKey).toBe(true)
    expect(safe.hasSecret).toBe(true)
    expect(safe.commonStandingName).toBe('Overall')
    expect(safe.contestTitleOverride).toBe('')
    expect(safe.showMembers).toBe(true)
    expect(safe.groups).toEqual([])
    expect(safe.balloonColors).toEqual({})
    expect(safe).not.toHaveProperty('apiKey')
    expect(safe).not.toHaveProperty('apiSecret')
    expect(safe).not.toHaveProperty('adminPasswordHash')
    expect(safe).not.toHaveProperty('adminPassword')
  })
})

describe('sanitizeBalloonColors', () => {
  it('normalizes valid 3- and 6-digit hex colors and rejects invalid values in strict mode', () => {
    expect(sanitizeBalloonColors({ A: '#E5484D', B: '#0f0', C: 'bad' })).toEqual({
      A: '#e5484d',
      B: '#00ff00',
    })
    expect(() => sanitizeBalloonColors({ A: 'not-a-color' }, { strict: true })).toThrow()
    expect(() => sanitizeBalloonColors(['#ffffff'], { strict: true })).toThrow()
  })
})

describe('file-backed config separation', () => {
  const origSettings = process.env.SETTINGS_FILE
  const origConfig = process.env.CONFIG_FILE
  const origVercel = process.env.VERCEL
  const origGhToken = process.env.GITHUB_TOKEN
  const origGhRepo = process.env.GITHUB_REPO
  let tmpDir

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-settings-unit-'))
    process.env.SETTINGS_FILE = path.join(tmpDir, 'secrets.json')
    process.env.CONFIG_FILE = path.join(tmpDir, 'scoreboard.config.json')
    delete process.env.VERCEL
    delete process.env.GITHUB_TOKEN
    delete process.env.GITHUB_REPO
  })

  afterEach(() => {
    if (origSettings === undefined) delete process.env.SETTINGS_FILE
    else process.env.SETTINGS_FILE = origSettings
    if (origConfig === undefined) delete process.env.CONFIG_FILE
    else process.env.CONFIG_FILE = origConfig
    if (origVercel === undefined) delete process.env.VERCEL
    else process.env.VERCEL = origVercel
    if (origGhToken === undefined) delete process.env.GITHUB_TOKEN
    else process.env.GITHUB_TOKEN = origGhToken
    if (origGhRepo === undefined) delete process.env.GITHUB_REPO
    else process.env.GITHUB_REPO = origGhRepo
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('writes non-secret settings to scoreboard.config.json and keeps secrets in SETTINGS_FILE', async () => {
    expect(storageMode()).toBe('file')
    await updateSettings({
      contestId: '733329',
      apiKey: 'secret-key',
      apiSecret: 'secret-val',
      contestTitleOverride: 'Finals 2026',
      groups: [{ name: 'Div 1', members: ['alice'] }],
      balloonColors: { A: '#ff0000' },
    })

    const pubCfg = JSON.parse(fs.readFileSync(process.env.CONFIG_FILE, 'utf8'))
    const secCfg = JSON.parse(fs.readFileSync(process.env.SETTINGS_FILE, 'utf8'))

    expect(pubCfg.contestId).toBe('733329')
    expect(pubCfg.contestTitleOverride).toBe('Finals 2026')
    expect(pubCfg.groups).toEqual([{ id: 'div-1', name: 'Div 1', members: ['alice'] }])
    expect(pubCfg.balloonColors).toEqual({ A: '#ff0000' })
    expect(pubCfg).not.toHaveProperty('apiKey')
    expect(pubCfg).not.toHaveProperty('apiSecret')
    expect(pubCfg).not.toHaveProperty('adminPasswordHash')

    expect(secCfg.apiKey).toBe('secret-key')
    expect(secCfg.apiSecret).toBe('secret-val')
    expect(secCfg).not.toHaveProperty('groups')
    expect(secCfg).not.toHaveProperty('balloonColors')

    const loaded = await getSettings({ fresh: true })
    expect(loaded.contestId).toBe('733329')
    expect(loaded.apiKey).toBe('secret-key')
    expect(loaded.groups.length).toBe(1)
  })

  it('uses github storage mode when GITHUB_TOKEN and repo are configured and blocks secret commits', async () => {
    process.env.VERCEL = '1'
    process.env.GITHUB_TOKEN = 'ghp_test'
    process.env.GITHUB_REPO = 'Ahmed-Salamaa/cf-live-scoreboard'
    expect(storageMode()).toBe('github')
    await expect(updateSettings({ apiSecret: 'should-block' })).rejects.toThrow(/Environment Variables/)
  })
})

describe('sanitizeGroups', () => {
  it('generates unique URL-safe IDs, deduplicates members, and rejects empty names in strict mode', () => {
    const groups = sanitizeGroups([
      { name: 'Div 1', members: ['alice', 'ALICE', ' bob '] },
      { name: 'Div 1', members: 'carol, dave\neve' },
      { id: 'all', name: 'All', members: ['x'] },
      { name: 'المستوى الأول', members: ['y'] },
    ])
    expect(groups).toEqual([
      { id: 'div-1', name: 'Div 1', members: ['alice', 'bob'] },
      { id: 'div-1-2', name: 'Div 1', members: ['carol', 'dave', 'eve'] },
      { id: 'all-2', name: 'All', members: ['x'] },
      { id: 'group-4', name: 'المستوى الأول', members: ['y'] },
    ])
    expect(() => sanitizeGroups([{ name: '  ', members: [] }], { strict: true })).toThrow()
  })
})
