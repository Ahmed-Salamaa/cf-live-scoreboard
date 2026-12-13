import { memo, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { RankMove } from '../engine/reveal'
import type { Cell, Problem, Row } from '../engine/types'
import { Balloons } from './Balloons'
import whiteLogo from './white-logo.png'

export const ROW_H = 64

interface CellProps {
  cell: Cell
  color: string
  /** Changes when this cell was just updated so the highlight / balloon-pop animation restarts. */
  flashKey: number | null
  active: boolean
}

function CellView({ cell, color, flashKey, active }: CellProps) {
  let cls = 'cell'
  let body: React.ReactNode = null
  const minus = cell.rejected > 0 ? <small>−{cell.rejected}</small> : null
  if (cell.solved) {
    cls += cell.firstSolve ? ' first' : ' ac'
    body = (
      <>
        <b>{cell.solveMin}</b>
        {cell.rejected > 0 && <small>+{cell.rejected}</small>}
        {cell.firstSolve && <Balloons color={color} pop={flashKey !== null} />}
      </>
    )
  } else if (cell.pending > 0) {
    cls += ' pending' + (active ? ' live' : '')
    body = (
      <>
        <b>?{cell.pending > 1 ? cell.pending : ''}</b>
        {minus}
      </>
    )
  } else if (cell.hidden > 0) {
    cls += ' frozen'
    body = (
      <>
        <b>?{cell.hidden > 1 ? cell.hidden : ''}</b>
        {minus}
      </>
    )
  } else if (cell.rejected > 0) {
    cls += ' wa'
    body = <b>−{cell.rejected}</b>
  } else if (cell.ignored > 0) {
    cls += ' neutral'
    body = <b>·</b>
  }
  return (
    <div className="cellwrap">
      <div key={flashKey ?? 'static'} className={cls + (flashKey !== null ? ' flash' : '')}>
        {body}
      </div>
    </div>
  )
}

interface RowProps {
  row: Row
  index: number
  problems: Problem[]
  isCurrent: boolean
  curProblem: string | null
  version: number
  move: RankMove | null
  colors: Record<string, string>
  showMembers: boolean
}

const RowView = memo(function RowView({ row, index, problems, isCurrent, curProblem, version, move, colors, showMembers }: RowProps) {
  const delta = move && move.teamId === row.team.id && move.from !== move.to ? move.from - move.to : 0
  const podium = row.solved > 0 && row.rank <= 3 ? ` rank-${row.rank}` : ''
  const membersText = row.team.members.join(', ')
  return (
    <div
      className={`row grid${index % 2 === 1 ? ' alt' : ''}${isCurrent ? ' current' : ''}`}
      style={{ transform: `translateY(${index * ROW_H}px)` }}
    >
      <div className="rank">
        <span className={`rank-badge${podium}`}>{row.rank}</span>
      </div>
      <div className="team">
        <div className="team-top">
          <span className="tname" title={membersText}>{row.team.name}</span>
          {delta !== 0 && (
            <span key={version} className={`delta ${delta > 0 ? 'up' : 'down'}`}>
              {delta > 0 ? '▲' : '▼'}
              {Math.abs(delta)}
            </span>
          )}
        </div>
        {showMembers && membersText && (
          <span className="members" title={membersText}>{membersText}</span>
        )}
      </div>
      <div className="solved">
        <span className={`solved-pill${row.solved > 0 ? ' has-solves' : ''}`}>{row.solved}</span>
      </div>
      <div className="penalty">{row.penalty}</div>
      {problems.map((p) => {
        const cell = row.cells[p.index]
        const flashing = isCurrent && curProblem === p.index
        return <CellView key={p.index} cell={cell} color={colors[p.index]} flashKey={flashing ? version : null} active={isCurrent} />
      })}
    </div>
  )
}, areEqualRow)

function areEqualRow(a: RowProps, b: RowProps) {
  // Re-render only when this row's data, position or highlight state could differ.
  return (
    a.row === b.row &&
    a.index === b.index &&
    a.isCurrent === b.isCurrent &&
    a.curProblem === b.curProblem &&
    (a.isCurrent ? a.version === b.version : true) &&
    a.move?.teamId === b.move?.teamId &&
    a.problems === b.problems &&
    a.colors === b.colors &&
    a.showMembers === b.showMembers
  )
}

interface Props {
  rows: Row[]
  problems: Problem[]
  curTeamId: string | null
  curProblem: string | null
  version: number
  move: RankMove | null
  moveMs: number
  /** Scroll the page so the current team stays in view. */
  follow: boolean
  /** Balloon colour per problem index. */
  colors: Record<string, string>
  showMembers?: boolean
  brandEyebrow?: string
  brandSubtitle?: string
  brandLogo?: string
}

function GenericScoreboardEmblem() {
  return (
    <div className="board-emblem" aria-hidden="true">
      <svg width="42" height="42" viewBox="0 0 48 48" fill="none">
        <circle cx="17" cy="17" r="9" fill="#e5484d" />
        <path d="M13.5 13.5c1-1.5 2.5-2.2 4-2" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M17 26c-1 3 1.5 6 0 11" stroke="#a6b4ff" strokeOpacity="0.7" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="31" cy="15" r="8.5" fill="#3e63dd" />
        <path d="M27.8 11.8c1-1.4 2.3-2 3.8-1.8" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M31 23.5c1 3.5-1.5 6.5 0 12.5" stroke="#a6b4ff" strokeOpacity="0.7" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="24" cy="22" r="9" fill="#30a46c" />
        <path d="M20.5 18.5c1-1.5 2.5-2.2 4-2" stroke="#fff" strokeOpacity="0.65" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M24 31c-0.8 3.5 1.2 6.5 0 11" stroke="#fff" strokeOpacity="0.75" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </div>
  )
}

export function Scoreboard({
  rows,
  problems,
  curTeamId,
  curProblem,
  version,
  move,
  moveMs,
  follow,
  colors,
  showMembers = true,
  brandEyebrow = '',
  brandSubtitle = '',
  brandLogo = '',
}: Props) {
  const np = problems.length
  const rowsRef = useRef<HTMLDivElement>(null)
  const curIndex = curTeamId ? rows.findIndex((r) => r.team.id === curTeamId) : -1

  const solvedCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const p of problems) map[p.index] = 0
    for (const r of rows) {
      for (const p of problems) {
        if (r.cells[p.index]?.solved) map[p.index]++
      }
    }
    return map
  }, [rows, problems])

  const totalSolved = useMemo(() => Object.values(solvedCounts).reduce((sum, n) => sum + n, 0), [solvedCounts])

  // Auto-focus: centre the current team in the visible area (below the sticky control bar).
  // Runs when the team changes and again when its position changes, so the view follows it as it climbs.
  useEffect(() => {
    if (!follow || curIndex < 0 || !rowsRef.current) return
    const rowCenter = rowsRef.current.getBoundingClientRect().top + window.scrollY + curIndex * ROW_H + ROW_H / 2
    const barH = document.querySelector<HTMLElement>('.controls')?.offsetHeight ?? 0
    window.scrollTo({ top: Math.max(0, rowCenter - (window.innerHeight + barH) / 2), behavior: 'smooth' })
  }, [follow, curTeamId, curIndex])

  const style = { '--np': np, '--rowh': `${ROW_H}px`, '--move': `${moveMs}ms` } as CSSProperties
  const eyebrowText = brandEyebrow.trim() || 'ICPC Contest'
  const subtitleText = brandSubtitle.trim() || 'Official Contest Standings'
  const logoMode = brandLogo.trim()
  const logoSrc = logoMode === 'builtin' ? whiteLogo : logoMode && logoMode !== 'none' ? logoMode : null
  const showLogoArea = logoMode !== 'none'

  return (
    <section className="board-card" aria-label="Live Scoreboard">
      <div className="board-banner">
        <div className="board-brand">
          {showLogoArea && (
            <>
              {logoSrc ? <img src={logoSrc} alt={eyebrowText} className="board-logo" /> : <GenericScoreboardEmblem />}
              <div className="board-brand-sep" aria-hidden="true" />
            </>
          )}
          <div className="board-brand-copy">
            <span className="board-eyebrow">{eyebrowText}</span>
            <h2 className="board-heading">Live Scoreboard</h2>
            <span className="board-sub">{subtitleText}</span>
          </div>
        </div>
        <div className="board-stats" aria-label="Scoreboard summary">
          <div className="board-stat">
            <span className="board-stat-val">{rows.length}</span>
            <span className="board-stat-lbl">Teams</span>
          </div>
          <div className="board-stat">
            <span className="board-stat-val">{problems.length}</span>
            <span className="board-stat-lbl">Problems</span>
          </div>
          <div className="board-stat">
            <span className="board-stat-val">{totalSolved}</span>
            <span className="board-stat-lbl">Solves</span>
          </div>
        </div>
      </div>

      <div className="boardscroll">
        <div className="board" style={style}>
          <div className="head grid">
            <div className="rank">#</div>
            <div className="team">Team</div>
            <div className="solved">Solved</div>
            <div className="penalty">Penalty</div>
            {problems.map((p) => {
              const count = solvedCounts[p.index] ?? 0
              return (
                <div key={p.index} className="ph" title={`${p.index}. ${p.name} (${count} solved)`}>
                  <span className="ph-idx">{p.index}</span>
                  <i className="sw" style={{ background: colors[p.index] }} />
                  <span className="ph-count">{count}</span>
                </div>
              )
            })}
          </div>
          <div className="rows" ref={rowsRef} style={{ height: rows.length * ROW_H, minHeight: rows.length === 0 ? 84 : undefined }}>
            {rows.length === 0 ? (
              <div className="board-empty muted">No participants match this standing yet.</div>
            ) : (
              rows.map((r, i) => (
                <RowView
                  key={r.team.id}
                  row={r}
                  index={i}
                  problems={problems}
                  isCurrent={r.team.id === curTeamId}
                  curProblem={curProblem}
                  version={version}
                  move={move}
                  colors={colors}
                  showMembers={showMembers}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
