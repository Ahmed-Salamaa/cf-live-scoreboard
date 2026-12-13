import { clearCookieHeader, verifySameOrigin } from '../../server/auth.mjs'

export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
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
  res.setHeader('Set-Cookie', clearCookieHeader(req))
  res.statusCode = 200
  res.end(JSON.stringify({ ok: true }))
}
