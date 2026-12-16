import { describe, expect, it } from 'vitest'
import { createRateLimiter } from './auth.mjs'

describe('createRateLimiter', () => {
  it('blocks after maxRequests and resets after the window', () => {
    const rl = createRateLimiter({ maxRequests: 2, windowMs: 1000 })
    const t = 1000
    expect(rl.check('a', t).allowed).toBe(true)
    rl.record('a', t)
    rl.record('a', t)
    const blocked = rl.check('a', t + 10)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThan(0)
    expect(rl.check('b', t).allowed).toBe(true)
    expect(rl.check('a', t + 1001).allowed).toBe(true)
  })
})
