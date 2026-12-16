import { useEffect, useMemo, useState } from 'react'
import { AdminLogin } from './components/AdminLogin'
import { AdminSettings, type SettingsTab } from './components/AdminSettings'
import { defaultBalloonColor } from './components/Balloons'
import { BalloonColorsPopover } from './components/BalloonColorsPopover'
import { Controls } from './components/Controls'
import { Feed, type FeedItem } from './components/Feed'
import { Scoreboard } from './components/Scoreboard'
import { buildStandingUrl, filterTeamsForGroup, parseStandingRoute, scopeContestToGroup } from './engine/groups'
import { computeBoard, firstSolves, subVisual, verdictLabel, verifyAgainstOfficial, type StateOf } from './engine/scoring'
import { stateFn } from './engine/reveal'
import type { ContestData, Row } from './engine/types'
import { useAdminSession, useContestData, useNowSec, useReveal } from './hooks'

const hm = (sec: number) => {
  if (!isFinite(sec)) return '—'
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

const lsGet = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* ignore */
  }
}
const lsRemove = (k: string) => {
  try {
    localStorage.removeItem(k)
  } catch {
    /* ignore */
  }
}

function readStandingFromLocation() {
  return parseStandingRoute(window.location.pathname, window.location.search)
}

function syncStandingUrl(isAdmin: boolean, groupId: string | null, viewAll: boolean) {
  const next = buildStandingUrl({ isAdmin, groupId, viewAll, search: window.location.search })
  const current = window.location.pathname + window.location.search
  if (next !== current) {
    window.history.pushState(null, '', next)
  }
}

interface PageProps {
  mode: 'user' | 'admin'
  theme: string
  onToggleTheme(): void
  onLogout?: () => void
  onUnauthorized?: () => void
}

function ScoreboardPage({ mode, theme, onToggleTheme, onLogout, onUnauthorized }: PageProps) {
  const isAdmin = mode === 'admin'
  const [paused, setPaused] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const {
    data,
    groups,
    commonStandingName,
    balloonColors: serverBalloonColors,
    contestTitleOverride,
    brandEyebrow,
    brandSubtitle,
    brandLogo,
    showMembers,
    forcePublicFreeze,
    error,
    loading,
    reload,
  } = useContestData(!paused, { isAdmin, onUnauthorized })
  const nowSec = useNowSec(data)
  const [draftBalloonColors, setDraftBalloonColors] = useState<Record<string, string> | null>(null)

  const balloonColors = useMemo(() => {
    const src = draftBalloonColors ?? serverBalloonColors
    const out: Record<string, string> = {}
    ;(data?.problems ?? []).forEach((p, i) => {
      out[p.index] = src[p.index] ?? defaultBalloonColor(i)
    })
    return out
  }, [data?.problems, draftBalloonColors, serverBalloonColors])

  const initialUrl = useMemo(readStandingFromLocation, [])
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(initialUrl.group)
  const [viewAll, setViewAll] = useState<boolean>(initialUrl.viewAll)

  useEffect(() => {
    const onPop = () => {
      const next = readStandingFromLocation()
      setSelectedGroupKey(next.group)
      setViewAll(next.viewAll)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const activeGroup = useMemo(() => {
    if (!selectedGroupKey || groups.length === 0) return null
    const lower = selectedGroupKey.toLowerCase()
    return groups.find((g) => g.id.toLowerCase() === lower || g.name.toLowerCase() === lower) ?? null
  }, [groups, selectedGroupKey])

  const effectiveViewAll = groups.length > 0 && viewAll
  const activeData = useMemo(() => {
    if (!data) return null
    return activeGroup ? scopeContestToGroup(data, activeGroup) : data
  }, [data, activeGroup])

  const groupCounts = useMemo(() => {
    const map = new Map<string, number>()
    if (!data) return map
    for (const g of groups) map.set(g.id, filterTeamsForGroup(data.teams, g).length)
    return map
  }, [data, groups])

  const [speed, setSpeed] = useState(() => Number(lsGet('speed')) || 3)
  useEffect(() => lsSet('speed', String(speed)), [speed])
  const moveMs = Math.round(Math.max(260, 900 / Math.sqrt(speed)))
  const [follow, setFollow] = useState(() => lsGet('follow') !== 'false')
  useEffect(() => lsSet('follow', String(follow)), [follow])

  const contestId = data?.contest.id ?? 0
  const [blindOverride, setBlindOverride] = useState<number | null>(null)
  const [blindDraft, setBlindDraft] = useState<string | null>(null)
  useEffect(() => {
    setDraftBalloonColors(null)
    setBlindDraft(null)
    if (!isAdmin) {
      setBlindOverride(null)
      return
    }
    const v = lsGet(`blind-${contestId}`)
    setBlindOverride(v != null && v !== '' ? Number(v) : null)
  }, [contestId, isAdmin])
  const blindMin = (isAdmin ? blindOverride : null) ?? (data?.contest.freezeSec != null ? data.contest.freezeSec / 60 : 60)
  const freezeAt = data ? data.contest.durationSec - blindMin * 60 : Infinity

  const handleSettingsSaved = async (savedGeneral: boolean) => {
    setDraftBalloonColors(null)
    if (savedGeneral) {
      setBlindOverride(null)
      setBlindDraft(null)
      if (contestId) lsRemove(`blind-${contestId}`)
    }
    await reload()
  }

  const [showFinal, setShowFinal] = useState(false)
  const effectiveShowFinal = isAdmin
    ? showFinal
    : !!data && data.source !== 'demo' && data.contest.phase === 'FINISHED' && !forcePublicFreeze
  const frozen = !!data && !effectiveShowFinal && nowSec >= freezeAt
  const [publicFreezeSaving, setPublicFreezeSaving] = useState(false)
  const [publicFreezeError, setPublicFreezeError] = useState<string | null>(null)
  const togglePublicFreeze = async () => {
    if (!isAdmin || publicFreezeSaving) return
    setPublicFreezeSaving(true)
    setPublicFreezeError(null)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ forcePublicFreeze: !forcePublicFreeze }),
      })
      if (res.status === 401) {
        onUnauthorized?.()
        return
      }
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to update public freeze setting')
      await reload()
    } catch (e) {
      setPublicFreezeError(String((e as Error)?.message || e))
    } finally {
      setPublicFreezeSaving(false)
    }
  }
  const hiddenCount = useMemo(
    () => (activeData ? activeData.submissions.filter((s) => s.timeSec >= freezeAt && (!isAdmin || s.verdict !== null)).length : 0),
    [activeData, freezeAt, isAdmin],
  )

  const reveal = useReveal(isAdmin && !effectiveViewAll ? activeData : null, freezeAt, speed, moveMs)
  const st = isAdmin ? reveal.st : null
  useEffect(() => setPaused(st !== null), [st])

  const first = useMemo(() => (activeData ? firstSolves(activeData) : new Map<string, number>()), [activeData])
  const rows = useMemo(() => {
    if (!activeData || effectiveViewAll) return []
    if (st) return computeBoard(activeData, stateFn(st))
    return computeBoard(activeData, (s) => (frozen && s.timeSec >= freezeAt ? 'hidden' : 'final'))
  }, [activeData, effectiveViewAll, st, frozen, freezeAt])

  // Compute all standings together when "All standings" view is active
  const allStandings = useMemo(() => {
    if (!data || !effectiveViewAll) return [] as Array<{ id: string | null; title: string; scoped: ContestData; rows: Row[] }>
    const stateOf: StateOf = (s) => (frozen && s.timeSec >= freezeAt ? 'hidden' : 'final')
    const out: Array<{ id: string | null; title: string; scoped: ContestData; rows: Row[] }> = groups.map((g) => {
      const scoped = scopeContestToGroup(data, g)
      return { id: g.id, title: g.name, scoped, rows: computeBoard(scoped, stateOf) }
    })
    out.push({ id: null, title: commonStandingName, scoped: data, rows: computeBoard(data, stateOf) })
    return out
  }, [data, effectiveViewAll, groups, commonStandingName, frozen, freezeAt])

  const teamName = useMemo(() => new Map((activeData?.teams ?? []).map((t) => [t.id, t.name])), [activeData])

  const feed: FeedItem[] = useMemo(() => {
    if (!activeData || effectiveViewAll) return []
    if (st) {
      const items: FeedItem[] = []
      if (st.curSubId != null) {
        const s = activeData.submissions.find((x) => x.id === st.curSubId)
        if (s) items.push({ key: `p${s.id}`, team: teamName.get(s.teamId) ?? s.teamId, problem: s.problem, verdict: null, visual: 'pending', timeSec: s.timeSec })
      }
      for (let i = st.log.length - 1; i >= 0 && items.length < 80; i--) {
        const l = st.log[i]
        items.push({
          key: `l${l.subId}`,
          team: teamName.get(l.teamId) ?? l.teamId,
          problem: l.problem,
          verdict: l.verdict,
          visual: l.visual,
          timeSec: l.timeSec,
          extra: l.from !== l.to ? `${l.to < l.from ? '▲' : '▼'} #${l.from} → #${l.to}` : undefined,
        })
      }
      return items
    }
    const out: FeedItem[] = []
    const subs = activeData.submissions
    const vis = [...subs].filter((s) => !(frozen && s.timeSec >= freezeAt)).sort((a, b) => b.timeSec - a.timeSec || b.id - a.id).slice(0, 80)
    for (const s of vis) out.push({ key: `s${s.id}`, team: teamName.get(s.teamId) ?? s.teamId, problem: s.problem, verdict: s.verdict, visual: subVisual(s, 'final', first), timeSec: s.timeSec })
    return out
  }, [activeData, effectiveViewAll, st, frozen, freezeAt, teamName, first])

  const verification = useMemo(
    () => (isAdmin && activeData && activeData.source !== 'demo' ? verifyAgainstOfficial(activeData) : null),
    [isAdmin, activeData],
  )

  const solvedCounts = useMemo(() => {
    const out: Record<string, number> = {}
    if (!data) return out
    const statsRows = effectiveViewAll ? (allStandings[allStandings.length - 1]?.rows ?? []) : rows
    for (const p of data.problems) out[p.index] = 0
    for (const r of statsRows) {
      for (const p of data.problems) {
        if (r.cells[p.index]?.solved) out[p.index]++
      }
    }
    return out
  }, [data, effectiveViewAll, allStandings, rows])

  const { running: revealRunning, setRunning: setRevealRunning, stepOnce } = reveal
  // keyboard shortcuts (admin unfreeze mode only)
  useEffect(() => {
    if (!isAdmin) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || settingsOpen) return
      if (!st) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (st.phase !== 'finished') setRevealRunning((r) => !r)
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') {
        if (!revealRunning) stepOnce()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isAdmin, st, revealRunning, setRevealRunning, stepOnce, settingsOpen])

  const openModal = (tab: SettingsTab) => {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  const selectStanding = (groupId: string | null) => {
    if (st) return
    setViewAll(false)
    setSelectedGroupKey(groupId)
    syncStandingUrl(isAdmin, groupId, false)
  }

  const toggleViewAll = () => {
    if (st) return
    const next = !viewAll
    setViewAll(next)
    if (next) setSelectedGroupKey(null)
    syncStandingUrl(isAdmin, next ? null : selectedGroupKey, next)
  }

  const selectStandingOption = (val: string) => {
    if (st) return
    if (val === '__all__') {
      setViewAll(true)
      setSelectedGroupKey(null)
      syncStandingUrl(isAdmin, null, true)
    } else {
      selectStanding(val || null)
    }
  }

  if (loading && !data) return <div className="center">Loading contest…</div>
  if (!data)
    return (
      <div className="center">
        <p>⚠ {error ?? 'No data'}</p>
        <div>
          <button onClick={reload}>Retry</button>{' '}
          {isAdmin && (
            <>
              <button onClick={() => openModal('groups')}>👥 Groups</button>{' '}
              <button onClick={() => openModal('general')}>⚙ Settings</button>{' '}
              <button onClick={onLogout}>Log out</button>{' '}
            </>
          )}
          <a href="?demo">Try demo data</a>
        </div>
        {isAdmin && (
          <AdminSettings
            open={settingsOpen}
            initialTab={settingsTab}
            teams={[]}
            problems={[]}
            solvedCounts={{}}
            onClose={() => setSettingsOpen(false)}
            onSaved={handleSettingsSaved}
            onUnauthorized={onUnauthorized}
          />
        )}
      </div>
    )

  const phase = data.contest.phase
  const running = nowSec >= 0 && nowSec < Infinity && nowSec < data.contest.durationSec
  let startHint: string | null = null
  if (effectiveViewAll) startHint = 'Select a single standing tab above to run unfreezing.'
  else if (effectiveShowFinal) startHint = 'Turn off “Show final” to see the frozen standings.'
  else if (!frozen) startHint = `The scoreboard freezes at ${hm(freezeAt)} (contest time).`
  else if (hiddenCount === 0) startHint = 'No submissions were made during the frozen period.'
  else startHint = `${hiddenCount} hidden submissions${phase !== 'FINISHED' ? ' — contest is still running; this previews with manager data' : ''}.`

  let message = ''
  if (st && activeData) {
    if (st.phase === 'finished') message = '🏁 Final standings revealed.'
    else if (st.phase === 'pending' && st.curSubId != null) {
      const s = activeData.submissions.find((x) => x.id === st.curSubId)
      if (s) message = `Revealing ${teamName.get(s.teamId)} · problem ${s.problem} …`
    } else if (st.log.length) {
      const l = st.log[st.log.length - 1]
      const mv = l.from !== l.to ? ` · #${l.from} → #${l.to}` : ''
      message = `${teamName.get(l.teamId)} · ${l.problem}: ${l.visual === 'first' ? '🎈 FIRST SOLVE!' : verdictLabel(l.verdict)}${mv}`
    } else message = 'Ready — starting from the bottom of the frozen standings.'
  }

  const curProblem =
    st && activeData
      ? st.curSubId != null
        ? activeData.submissions.find((x) => x.id === st.curSubId)?.problem ?? null
        : st.log.length
          ? st.log[st.log.length - 1].problem
          : null
      : null

  const standingSuffix = activeGroup ? ` · ${activeGroup.name}` : groups.length > 0 ? ` · ${commonStandingName}` : ''
  const displayTitle = contestTitleOverride || data.contest.name

  return (
    <div className="app">
      <header>
        <div className="title">
          <h1 title={contestTitleOverride ? data.contest.name : undefined}>{displayTitle}</h1>
          {isAdmin && <span className="badge admin">ADMIN</span>}
          <span className={`badge phase-${phase}`}>{phase.replace(/_/g, ' ')}</span>
          <span className="badge">{data.contest.type}</span>
          <span className={`badge src-${data.source}`}>
            {data.source === 'demo' ? 'DEMO DATA' : data.source === 'cache' ? 'SAVED DATA' : isAdmin && data.managerView ? 'LIVE · manager view' : 'LIVE'}
          </span>
          {verification && (
            <span className={`badge ${verification.mismatches.length ? 'warn' : 'ok'}`} title={verification.mismatches.slice(0, 20).join('\n') || 'Our scoring matches the official standings'}>
              {verification.mismatches.length ? `⚠ ${verification.mismatches.length} score mismatches` : `✓ matches official (${verification.checked})`}
            </span>
          )}
        </div>
        <div className="tools">
          <span className="clock" title="Contest time">⏱ {running ? hm(nowSec) : hm(data.contest.durationSec)}</span>
          {groups.length > 0 && (
            <label className="standing-select-wrap" title="Switch standing & URL">
              <span>Standing</span>
              <select
                className="standing-select"
                aria-label="Standing"
                disabled={!!st}
                value={effectiveViewAll ? '__all__' : activeGroup?.id ?? ''}
                onChange={(e) => selectStandingOption(e.target.value)}
              >
                <option value="">{commonStandingName} ({data.teams.length})</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({groupCounts.get(g.id) ?? 0})
                  </option>
                ))}
                <option value="__all__">All standings together</option>
              </select>
            </label>
          )}
          {isAdmin && (
            <>
              <label title="Length of the frozen (blind) period (clear to restore server default)">
                Blind
                <input
                  type="number"
                  min={0}
                  max={Math.floor(data.contest.durationSec / 60)}
                  value={blindDraft ?? String(blindMin)}
                  disabled={!!st}
                  onChange={(e) => {
                    const raw = e.target.value
                    setBlindDraft(raw)
                    if (raw.trim() === '') return
                    const v = Math.max(0, Number(raw))
                    if (Number.isFinite(v)) {
                      setBlindOverride(v)
                      lsSet(`blind-${contestId}`, String(v))
                    }
                  }}
                  onBlur={() => {
                    if (blindDraft !== null && blindDraft.trim() === '') {
                      setBlindOverride(null)
                      lsRemove(`blind-${contestId}`)
                    }
                    setBlindDraft(null)
                  }}
                />
                min
              </label>
              <label>
                <input type="checkbox" checked={showFinal} disabled={!!st} onChange={(e) => setShowFinal(e.target.checked)} /> Show final
              </label>
            </>
          )}
          <button onClick={reload} disabled={!!st || data.source === 'demo'} title="Refresh data">⟳</button>
          <button onClick={onToggleTheme} title="Toggle theme">{theme === 'dark' ? '☀' : '🌙'}</button>
          {isAdmin && (
            <>
              <BalloonColorsPopover
                problems={data.problems}
                colors={balloonColors}
                hasDraft={draftBalloonColors !== null}
                disabled={!!st}
                onDraftChange={setDraftBalloonColors}
                onSaved={reload}
                onUnauthorized={onUnauthorized}
              />
              <button onClick={() => openModal('problems')} disabled={!!st} title="Sync contest & problems from Codeforces and customize colours">
                🧩 Problems
              </button>
              <button onClick={() => openModal('groups')} disabled={!!st} title="Create and manage group standings">
                👥 Groups{groups.length > 0 ? ` (${groups.length})` : ''}
              </button>
              <button onClick={() => openModal('general')} disabled={!!st} title="Configure contest ID, API credentials, and freeze settings">
                ⚙ Settings
              </button>
              <button
                type="button"
                className={forcePublicFreeze && data.contest.phase === 'FINISHED' ? 'primary' : undefined}
                disabled={publicFreezeSaving}
                onClick={togglePublicFreeze}
                title={
                  forcePublicFreeze
                    ? data.contest.phase === 'FINISHED'
                      ? 'Reveal final standings on the public page (/)'
                      : 'Public scoreboard (/) will stay frozen after contest ends — click to disable'
                    : data.contest.phase === 'FINISHED'
                      ? 'Final standings are revealed on the public page (/) — click to re-freeze public view'
                      : 'Public scoreboard (/) will reveal final standings when contest ends — click to keep it frozen instead'
                }
              >
                {publicFreezeSaving
                  ? forcePublicFreeze
                    ? 'Revealing…'
                    : 'Saving…'
                  : forcePublicFreeze
                    ? data.contest.phase === 'FINISHED'
                      ? '🌐 Reveal public final'
                      : '🔒 Public stays frozen'
                    : data.contest.phase === 'FINISHED'
                      ? '✓ Public final revealed'
                      : '🔓 Public auto-reveals'}
              </button>
              <a
                className="btn-link"
                href={buildStandingUrl({ isAdmin: false, groupId: activeGroup?.id ?? null, viewAll: effectiveViewAll, search: window.location.search })}
                target="_blank"
                rel="noreferrer"
                title="Open public user scoreboard"
              >
                Public view ↗
              </a>
              <button onClick={onLogout} title="Sign out of admin">
                Log out
              </button>
            </>
          )}
        </div>
      </header>

      {groups.length > 0 && (
        <nav className="standings-bar" aria-label="Standings">
          <div className="standings-tabs">
            <button
              type="button"
              className={`standing-tab${!effectiveViewAll && !activeGroup ? ' active' : ''}`}
              disabled={!!st}
              onClick={() => selectStanding(null)}
              title="Common standing including all participants"
            >
              {commonStandingName} <span className="count">{data.teams.length}</span>
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`standing-tab${!effectiveViewAll && activeGroup?.id === g.id ? ' active' : ''}`}
                disabled={!!st}
                onClick={() => selectStanding(g.id)}
              >
                {g.name} <span className="count">{groupCounts.get(g.id) ?? 0}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`standing-tab view-all${effectiveViewAll ? ' active' : ''}`}
            disabled={!!st}
            onClick={toggleViewAll}
            title="Show all group standings and the common standing together on one page"
          >
            {effectiveViewAll ? '✓ All together' : '⊞ View all together'}
          </button>
        </nav>
      )}

      {error && <div className="notice warn">⚠ {error}</div>}
      {publicFreezeError && <div className="notice warn">⚠ {publicFreezeError}</div>}
      {data.contest.type !== 'ICPC' && <div className="notice warn">This contest is of type {data.contest.type}; scoring here follows ICPC rules (solved, then penalty).</div>}
      {frozen && !st && (
        <div className="notice freeze">
          ❄ Scoreboard frozen at {hm(freezeAt)} — {hiddenCount} submission{hiddenCount === 1 ? '' : 's'} hidden. Cells marked <b>?</b> are waiting to be unfrozen.
        </div>
      )}

      {isAdmin && (
        <Controls
          active={!!st}
          canStart={frozen && hiddenCount > 0 && !effectiveViewAll}
          startHint={startHint}
          running={reveal.running}
          finished={st?.phase === 'finished'}
          busy={st?.phase === 'pending'}
          speed={speed}
          follow={follow}
          onFollow={setFollow}
          revealed={st?.revealed ?? 0}
          total={st?.total ?? 0}
          message={message}
          onStart={reveal.start}
          onToggle={() => reveal.setRunning((r) => !r)}
          onNext={reveal.stepOnce}
          onRestart={reveal.restart}
          onSkip={reveal.skip}
          onExit={reveal.exit}
          onSpeed={setSpeed}
        />
      )}

      {effectiveViewAll ? (
        <div className="multi-standings">
          {allStandings.map((entry) => (
            <section key={entry.id ?? '__common__'} className="standing-section">
              <div className="standing-section-head">
                <h2>
                  {entry.title}{' '}
                  <span className="badge">{entry.id === null ? 'Common Standing' : 'Group'}</span>{' '}
                  <span className="muted">({entry.rows.length} teams)</span>
                </h2>
                <button type="button" onClick={() => selectStanding(entry.id)}>
                  Focus standing ↗
                </button>
              </div>
              <Scoreboard
                rows={entry.rows}
                problems={data.problems}
                curTeamId={null}
                curProblem={null}
                version={0}
                move={null}
                moveMs={moveMs}
                follow={false}
                colors={balloonColors}
                showMembers={showMembers}
                brandEyebrow={brandEyebrow}
                brandSubtitle={brandSubtitle}
                brandLogo={brandLogo}
              />
            </section>
          ))}
        </div>
      ) : (
        <main>
          <Scoreboard
            rows={rows}
            problems={data.problems}
            curTeamId={st?.curTeamId ?? null}
            curProblem={curProblem}
            version={st?.version ?? 0}
            move={st?.move ?? null}
            moveMs={moveMs}
            follow={follow && !!st}
            colors={balloonColors}
            showMembers={showMembers}
            brandEyebrow={brandEyebrow}
            brandSubtitle={brandSubtitle}
            brandLogo={brandLogo}
          />
          <Feed items={feed} title={(st ? 'Reveal log' : frozen ? 'Submissions (before freeze)' : 'Latest submissions') + standingSuffix} colors={balloonColors} />
        </main>
      )}

      <footer>
        <span className="legend"><i className="lg first" /> First solve 🎈🎈</span>
        <span className="legend"><i className="lg ac" /> Accepted</span>
        <span className="legend"><i className="lg wa" /> Rejected</span>
        <span className="legend"><i className="lg pending" /> Pending</span>
        <span className="legend"><i className="lg frozen" /> Frozen / hidden</span>
      </footer>

      {isAdmin && (
        <AdminSettings
          open={settingsOpen}
          initialTab={settingsTab}
          teams={data.teams}
          problems={data.problems}
          solvedCounts={solvedCounts}
          onClose={() => setSettingsOpen(false)}
          onSaved={handleSettingsSaved}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  )
}

export default function App() {
  const isAdminRoute = /^\/admin(\/|$)/.test(window.location.pathname)
  const [theme, setTheme] = useState<string>(() => lsGet('theme') ?? (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'))
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    lsSet('theme', theme)
  }, [theme])

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
  const admin = useAdminSession(isAdminRoute)

  if (!isAdminRoute) {
    return <ScoreboardPage mode="user" theme={theme} onToggleTheme={toggleTheme} />
  }

  if (admin.checking) {
    return <div className="center">Checking admin session…</div>
  }

  if (!admin.authenticated) {
    return (
      <AdminLogin
        configured={admin.configured}
        error={admin.authError}
        submitting={admin.submitting}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogin={admin.login}
      />
    )
  }

  return (
    <ScoreboardPage
      mode="admin"
      theme={theme}
      onToggleTheme={toggleTheme}
      onLogout={admin.logout}
      onUnauthorized={admin.expire}
    />
  )
}
