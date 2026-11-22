import { useMemo, useState } from 'react'
import type { Problem } from '../engine/types'
import { DEFAULT_BALLOON_COLORS, defaultBalloonColor } from './Balloons'

export interface SyncSummary {
  managerView: boolean
  contest: {
    id: number
    name: string
    type: string
    phase: string
    durationSec: number
    freezeSec: number | null
  }
  problems: Problem[]
  teamCount: number
  submissionCount: number
}

interface Props {
  problems: Problem[]
  solvedCounts: Record<string, number>
  colorOverrides: Record<string, string>
  onChangeOverrides(next: Record<string, string>): void
  syncing: boolean
  syncResult: SyncSummary | null
  syncError: string | null
  onSync(): void
  storage: 'redis' | 'file' | 'memory'
}

function HexInput({ value, label, onCommit }: { value: string; label: string; onCommit(hex: string): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="text"
      className="hex-input"
      aria-label={label}
      value={draft ?? value}
      maxLength={7}
      onChange={(e) => {
        const raw = e.target.value
        setDraft(raw)
        const v = raw.trim()
        if (/^#[0-9a-fA-F]{6}$/.test(v)) onCommit(v.toLowerCase())
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

export function AdminProblemsEditor({
  problems,
  solvedCounts,
  colorOverrides,
  onChangeOverrides,
  syncing,
  syncResult,
  syncError,
  onSync,
  storage,
}: Props) {
  const [newIndex, setNewIndex] = useState('')
  const [copiedEnv, setCopiedEnv] = useState(false)

  // Merge synced problems with any extra custom indices stored in colorOverrides
  const displayProblems = useMemo(() => {
    const known = new Set(problems.map((p) => p.index))
    const extras: Problem[] = Object.keys(colorOverrides)
      .filter((k) => !known.has(k))
      .map((index) => ({ index, name: 'Custom problem index' }))
    return [...problems, ...extras]
  }, [problems, colorOverrides])

  const effectiveColors = useMemo(() => {
    const out: Record<string, string> = {}
    displayProblems.forEach((p, i) => {
      out[p.index] = colorOverrides[p.index] ?? defaultBalloonColor(i)
    })
    return out
  }, [displayProblems, colorOverrides])

  const setColor = (index: string, pos: number, rawColor: string) => {
    const hex = rawColor.trim().toLowerCase()
    const def = defaultBalloonColor(pos).toLowerCase()
    const next = { ...colorOverrides }
    if (hex === def) delete next[index]
    else next[index] = hex
    onChangeOverrides(next)
  }

  const autoAssignDefaults = () => {
    onChangeOverrides({})
  }

  const addCustomIndex = () => {
    const idx = newIndex.trim().toUpperCase().slice(0, 16)
    if (!idx) return
    if (displayProblems.some((p) => p.index.toUpperCase() === idx)) {
      setNewIndex('')
      return
    }
    const nextColor = defaultBalloonColor(displayProblems.length)
    onChangeOverrides({ ...colorOverrides, [idx]: nextColor })
    setNewIndex('')
  }

  const copyCfColors = async () => {
    try {
      await navigator.clipboard?.writeText(JSON.stringify(colorOverrides))
      setCopiedEnv(true)
      setTimeout(() => setCopiedEnv(false), 2500)
    } catch {
      /* ignore clipboard error */
    }
  }

  return (
    <div className="problems-editor">
      <div className="sync-toolbar">
        <button type="button" onClick={onSync} disabled={syncing}>
          {syncing ? '⟳ Syncing…' : '⟳ Sync Problems from Codeforces'}
        </button>
        <button type="button" onClick={autoAssignDefaults} title="Restore default per-problem balloon colours">
          Reset to defaults
        </button>
      </div>

      {syncError && <div className="notice warn">⚠ {syncError}</div>}
      {syncResult && (
        <div className="sync-box">
          <div>
            <b>{syncResult.contest.name}</b>{' '}
            <span className={`badge ${syncResult.managerView ? 'ok' : 'warn'}`}>
              {syncResult.managerView ? '✓ Manager access (hidden verdicts available)' : 'ℹ Public access only'}
            </span>
          </div>
          <div className="muted">
            Phase: {syncResult.contest.phase} · {syncResult.problems.length} problems · {syncResult.teamCount} teams · {syncResult.submissionCount} submissions
          </div>
        </div>
      )}

      {storage === 'memory' && Object.keys(colorOverrides).length > 0 && (
        <div className="notice warn vercel-sync-hint">
          <span>
            ⚠ On Vercel without Redis, copy <code>CF_BALLOON_COLORS</code> into Environment Variables so all viewers see custom colours.
          </span>
          <button type="button" onClick={copyCfColors}>
            {copiedEnv ? '✓ Copied CF_BALLOON_COLORS' : 'Copy CF_BALLOON_COLORS'}
          </button>
        </div>
      )}

      {displayProblems.length === 0 ? (
        <div className="notice">
          No problems synced yet. Click <b>⟳ Sync Problems from Codeforces</b> above or add a problem index below.
        </div>
      ) : (
        <div className="problem-list">
          {displayProblems.map((p, i) => {
            const color = effectiveColors[p.index]
            const isDefault = !colorOverrides[p.index]
            const solved = solvedCounts[p.index]
            return (
              <div key={p.index} className="problem-row">
                <div className="problem-meta">
                  <span className="problem-idx" style={{ borderColor: color, color }}>
                    {p.index}
                  </span>
                  <div className="problem-info">
                    <b>{p.name}</b>
                    <span className="muted">
                      {typeof p.rating === 'number' ? `Rating ${p.rating}` : ''}
                      {typeof p.rating === 'number' && typeof solved === 'number' ? ' · ' : ''}
                      {typeof solved === 'number' ? `${solved} solved` : ''}
                      {isDefault ? ' · default colour' : ' · custom'}
                    </span>
                  </div>
                </div>

                <div className="problem-color-controls">
                  <div className="preset-dots" title="Quick preset colours">
                    {DEFAULT_BALLOON_COLORS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`preset-dot${color.toLowerCase() === preset.toLowerCase() ? ' active' : ''}`}
                        style={{ background: preset }}
                        title={preset}
                        aria-label={`Set problem ${p.index} to ${preset}`}
                        onClick={() => setColor(p.index, i, preset)}
                      />
                    ))}
                  </div>
                  <input
                    type="color"
                    aria-label={`Problem ${p.index} colour`}
                    value={color}
                    onChange={(e) => setColor(p.index, i, e.target.value)}
                  />
                  <HexInput
                    value={color}
                    label={`Problem ${p.index} hex`}
                    onCommit={(hex) => setColor(p.index, i, hex)}
                  />
                  {!isDefault && (
                    <button
                      type="button"
                      className="reset-one"
                      onClick={() => setColor(p.index, i, defaultBalloonColor(i))}
                      title="Reset to default colour"
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="add-problem-row">
        <input
          type="text"
          placeholder="Add problem index (e.g. A, B, I)"
          value={newIndex}
          maxLength={16}
          onChange={(e) => setNewIndex(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addCustomIndex()
            }
          }}
        />
        <button type="button" onClick={addCustomIndex} disabled={!newIndex.trim()}>
          + Add Problem Index
        </button>
      </div>
    </div>
  )
}
