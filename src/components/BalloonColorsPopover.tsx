import { useEffect, useRef, useState } from 'react'
import type { Problem } from '../engine/types'
import { defaultBalloonColor } from './Balloons'

interface Props {
  problems: Problem[]
  colors: Record<string, string>
  hasDraft: boolean
  disabled?: boolean
  onDraftChange(next: Record<string, string> | null): void
  onSaved(): void | Promise<void>
  onUnauthorized?: () => void
}

export function BalloonColorsPopover({ problems, colors, hasDraft, disabled = false, onDraftChange, onSaved, onUnauthorized }: Props) {
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [isMemoryStorage, setIsMemoryStorage] = useState(false)
  const [copiedEnv, setCopiedEnv] = useState(false)

  useEffect(() => {
    if (disabled && detailsRef.current) detailsRef.current.open = false
  }, [disabled])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const el = detailsRef.current
      if (el?.open && !el.contains(e.target as Node)) el.open = false
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && detailsRef.current?.open) detailsRef.current.open = false
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const compactOverrides = (map: Record<string, string>) => {
    const out: Record<string, string> = {}
    problems.forEach((p, i) => {
      const val = map[p.index]?.toLowerCase()
      if (val && val !== defaultBalloonColor(i).toLowerCase()) {
        out[p.index] = val
      }
    })
    return out
  }

  const persistColors = async (nextMap: Record<string, string>, msg: string) => {
    if (disabled) return
    setSaving(true)
    setError(null)
    setSavedMsg(null)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ balloonColors: nextMap }),
      })
      if (res.status === 401) {
        onUnauthorized?.()
        return
      }
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to save balloon colours')
      setIsMemoryStorage(json.settings?.storage === 'memory')
      await onSaved()
      onDraftChange(null)
      setSavedMsg(msg)
    } catch (e) {
      setError(String((e as Error)?.message || e))
    } finally {
      setSaving(false)
    }
  }

  const copyEnv = async () => {
    try {
      await navigator.clipboard?.writeText(JSON.stringify(compactOverrides(colors)))
      setCopiedEnv(true)
      setTimeout(() => setCopiedEnv(false), 2500)
    } catch {
      /* ignore clipboard error */
    }
  }

  if (disabled) {
    return (
      <button type="button" disabled title="Exit unfreeze to edit balloon colours">
        🎈 Colours
      </button>
    )
  }

  return (
    <details ref={detailsRef} className="balloonpick">
      <summary title="Choose a balloon colour for each problem (saved for all users)">
        🎈 Colours{hasDraft ? ' •' : ''}
      </summary>
      <div className="pop">
        <div className="pop-grid">
          {problems.map((p) => (
            <label key={p.index} title={p.name}>
              <b>{p.index}</b>
              <input
                type="color"
                value={colors[p.index] || '#e5484d'}
                disabled={saving}
                onChange={(e) => {
                  setSavedMsg(null)
                  onDraftChange({ ...colors, [p.index]: e.target.value })
                }}
              />
            </label>
          ))}
        </div>
        {error && <div className="pop-msg warn">⚠ {error}</div>}
        {savedMsg && <div className="pop-msg ok">✓ {savedMsg}</div>}
        {isMemoryStorage && (
          <div className="pop-msg warn">
            <span>Vercel memory mode: </span>
            <button type="button" onClick={copyEnv}>
              {copiedEnv ? '✓ Copied CF_BALLOON_COLORS' : 'Copy CF_BALLOON_COLORS'}
            </button>
          </div>
        )}
        <div className="pop-actions">
          <button type="button" disabled={saving} onClick={() => persistColors({}, 'Reset to defaults')}>
            Reset
          </button>
          {hasDraft && (
            <button type="button" disabled={saving} onClick={() => { onDraftChange(null); setError(null) }}>
              Cancel
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={saving}
            onClick={() => persistColors(compactOverrides(colors), 'Saved for all users')}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </details>
  )
}
