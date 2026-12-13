import { getAdminSession, maybeRefreshCookieHeader, readJsonBody, verifySameOrigin } from '../../server/auth.mjs'
import { syncContest } from '../../server/cf.mjs'
import { getSettings } from '../../server/settings.mjs'

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'private, no-store')

  if (req.method !== 'POST') {
    res.statusCode = 405
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }))
    return
  }

  const csrf = verifySameOrigin(req)
  if (!csrf.ok) {
    res.statusCode = 403
    res.end(JSON.stringify({ ok: false, error: csrf.error }))
    return
  }

  const settings = await getSettings({ fresh: true })
  const session = getAdminSession(req, settings)
  if (!session) {
    res.statusCode = 401
    res.end(JSON.stringify({ ok: false, unauthorized: true, error: 'Admin login required' }))
    return
  }
  const refreshCookie = maybeRefreshCookieHeader(session, req, settings)
  if (refreshCookie) res.setHeader('Set-Cookie', refreshCookie)

  let body = {}
  try {
    body = await readJsonBody(req)
  } catch (e) {
    res.statusCode = e?.statusCode || 400
    res.end(JSON.stringify({ ok: false, error: e?.message || 'Invalid request body' }))
    return
  }

  const contestId = body?.contestId !== undefined ? String(body.contestId).trim() : settings.contestId
  if (!/^\d{1,10}$/.test(contestId)) {
    res.statusCode = 400
    res.end(JSON.stringify({ ok: false, error: 'Contest ID must be a positive integer.' }))
    return
  }

  const clear = body?.clearCredentials === true
  const apiKey = clear ? '' : typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : settings.apiKey
  const apiSecret = clear ? '' : typeof body?.apiSecret === 'string' && body.apiSecret.trim() ? body.apiSecret.trim() : settings.apiSecret
  const asManager = typeof body?.asManager === 'boolean' ? body.asManager : settings.asManager
  const matchesSaved =
    contestId === settings.contestId && apiKey === settings.apiKey && apiSecret === settings.apiSecret && asManager === settings.asManager

  try {
    const result = await syncContest({ contestId, apiKey, apiSecret, asManager, persist: matchesSaved })
    res.statusCode = 200
    res.end(JSON.stringify(result))
  } catch (e) {
    res.statusCode = 502
    res.end(JSON.stringify({ ok: false, error: e?.message || 'Codeforces sync failed' }))
  }
}
