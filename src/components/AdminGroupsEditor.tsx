import { useEffect, useMemo, useState } from 'react'
import {
  filterTeamsForGroup,
  findUnassignedTeams,
  findUnmatchedMembers,
  memberSetOf,
  parseMembersText,
  teamIdentifier,
  teamMatchesSet,
} from '../engine/groups'
import type { StandingGroup, Team } from '../engine/types'

export interface GroupDraft extends StandingGroup {
  /** Local key for React rendering & draft textarea map. */
  key: string
}

interface Props {
  commonStandingName: string
  onCommonStandingName(name: string): void
  groups: GroupDraft[]
  onChangeGroups(next: GroupDraft[]): void
  teams: Team[]
  storage: 'redis' | 'file' | 'memory'
  saveSeq: number
}

function safeTeamIdentifier(team: Team, duplicateNames: ReadonlySet<string>): string {
  const id = teamIdentifier(team)
  if (team.name && duplicateNames.has(team.name.trim().toLowerCase())) return team.id
  return id
}

function addTeamToMembers(members: string[], team: Team, duplicateNames: ReadonlySet<string>): string[] {
  const set = new Set(members.map((m) => m.trim().toLowerCase()))
  if (teamMatchesSet(team, set)) return members
  return [...members, safeTeamIdentifier(team, duplicateNames)]
}

function removeTeamFromMembers(members: string[], team: Team): string[] {
  const keys = new Set([team.id.toLowerCase(), team.name.trim().toLowerCase(), ...team.members.map((m) => m.trim().toLowerCase())])
  return members.filter((m) => !keys.has(m.trim().toLowerCase()))
}

let draftSeq = 1
export function makeGroupDraft(g?: Partial<StandingGroup>): GroupDraft {
  return {
    key: `gd-${draftSeq++}`,
    id: g?.id ?? '',
    name: g?.name ?? '',
    members: [...(g?.members ?? [])],
  }
}

export function AdminGroupsEditor({ commonStandingName, onCommonStandingName, groups, onChangeGroups, teams, storage, saveSeq }: Props) {
  const [textByKey, setTextByKey] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {}
    for (const g of groups) map[g.key] = g.members.join('\n')
    return map
  })
  const [pickerKey, setPickerKey] = useState<string | null>(() => groups[0]?.key ?? null)
  const [search, setSearch] = useState('')
  const [copiedEnv, setCopiedEnv] = useState(false)

  // Re-sync normalized textarea text after server save while keeping pickerKey open
  useEffect(() => {
    if (saveSeq === 0) return
    const map: Record<string, string> = {}
    for (const g of groups) map[g.key] = g.members.join('\n')
    setTextByKey(map)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveSeq])

  const duplicateNames = useMemo(() => {
    const seen = new Set<string>()
    const dups = new Set<string>()
    for (const t of teams) {
      const n = t.name.trim().toLowerCase()
      if (!n) continue
      if (seen.has(n)) dups.add(n)
      else seen.add(n)
    }
    return dups
  }, [teams])

  const unassignedTeams = useMemo(() => findUnassignedTeams(teams, groups), [teams, groups])

  // Precompute which groups each team belongs to (keyed by group.key so duplicate names stay distinct)
  const teamGroupEntries = useMemo(() => {
    const map = new Map<string, Array<{ key: string; name: string }>>()
    for (const g of groups) {
      const set = memberSetOf(g)
      for (const t of teams) {
        if (teamMatchesSet(t, set)) {
          const entry = { key: g.key, name: g.name || 'Unnamed' }
          const list = map.get(t.id)
          if (list) list.push(entry)
          else map.set(t.id, [entry])
        }
      }
    }
    return map
  }, [groups, teams])

  const updateGroup = (key: string, updater: (g: GroupDraft) => GroupDraft, syncText?: string) => {
    onChangeGroups(groups.map((g) => (g.key === key ? updater(g) : g)))
    if (syncText !== undefined) {
      setTextByKey((prev) => ({ ...prev, [key]: syncText }))
    }
  }

  const addGroup = () => {
    const nextNum = groups.length + 1
    const g = makeGroupDraft({ name: `Group ${nextNum}`, members: [] })
    onChangeGroups([...groups, g])
    setTextByKey((prev) => ({ ...prev, [g.key]: '' }))
    setPickerKey(g.key)
  }

  const removeGroup = (key: string) => {
    onChangeGroups(groups.filter((g) => g.key !== key))
    if (pickerKey === key) setPickerKey(null)
  }

  const moveGroup = (index: number, dir: -1 | 1) => {
    const target = index + dir
    if (target < 0 || target >= groups.length) return
    const copy = [...groups]
    ;[copy[index], copy[target]] = [copy[target], copy[index]]
    onChangeGroups(copy)
  }

  const filteredTeams = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return teams
    return teams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.members.some((m) => m.toLowerCase().includes(q)),
    )
  }, [teams, search])

  const copyCfGroups = async () => {
    const compact = groups
      .filter((g) => g.name.trim())
      .map((g) => ({ ...(g.id ? { id: g.id } : {}), name: g.name.trim(), members: g.members }))
    try {
      await navigator.clipboard?.writeText(JSON.stringify(compact))
      setCopiedEnv(true)
      setTimeout(() => setCopiedEnv(false), 2500)
    } catch {
      /* ignore clipboard error */
    }
  }

  return (
    <div className="groups-editor">
      {storage === 'memory' && groups.length > 0 && (
        <div className="notice warn vercel-sync-hint">
          <span>
            ⚠ Running on Vercel without Redis: saving here only updates this serverless instance. Add Upstash Redis env vars or copy{' '}
            <code>CF_GROUPS</code> into Vercel Environment Variables so the public page sees these groups.
          </span>
          <button type="button" onClick={copyCfGroups}>
            {copiedEnv ? '✓ Copied CF_GROUPS' : 'Copy CF_GROUPS JSON'}
          </button>
        </div>
      )}
      <div className="common-row">
        <label>
          Common Standing Name <span className="muted">(always shown alongside groups)</span>
          <input
            type="text"
            placeholder="Overall"
            value={commonStandingName}
            onChange={(e) => onCommonStandingName(e.target.value)}
          />
        </label>
        <div className="common-meta muted">
          {teams.length > 0 ? (
            <>
              {teams.length} total teams · {unassignedTeams.length} not in any group
            </>
          ) : (
            'Load a contest to use the interactive team picker, or paste handles directly.'
          )}
        </div>
      </div>

      <div className="groups-bar">
        <strong>Groups ({groups.length})</strong>
        <button type="button" onClick={addGroup}>
          + Add Group
        </button>
      </div>

      {groups.length === 0 ? (
        <div className="notice">
          No groups defined yet. Click <b>+ Add Group</b> to split participants into separate standings while keeping the common standing.
        </div>
      ) : (
        <div className="group-list">
          {groups.map((g, idx) => {
            const matched = filterTeamsForGroup(teams, g)
            const unmatched = teams.length > 0 ? findUnmatchedMembers(teams, g) : []
            const isPickerOpen = pickerKey === g.key
            const draftText = textByKey[g.key] ?? g.members.join('\n')
            const gSet = memberSetOf(g)

            return (
              <div key={g.key} className="group-card">
                <div className="group-card-head">
                  <input
                    type="text"
                    required
                    pattern=".*\S.*"
                    title="Group name cannot be blank"
                    aria-label={`Group ${idx + 1} name`}
                    placeholder={`Group ${idx + 1} name`}
                    value={g.name}
                    onChange={(e) => updateGroup(g.key, (cur) => ({ ...cur, name: e.target.value }))}
                  />
                  <span className="badge" title="Matched teams in current contest">
                    {teams.length > 0 ? `${matched.length} teams` : `${g.members.length} entries`}
                  </span>
                  <div className="group-card-btns">
                    <button type="button" disabled={idx === 0} onClick={() => moveGroup(idx, -1)} title="Move up">
                      ↑
                    </button>
                    <button type="button" disabled={idx === groups.length - 1} onClick={() => moveGroup(idx, 1)} title="Move down">
                      ↓
                    </button>
                    <button type="button" onClick={() => removeGroup(g.key)} title="Delete group">
                      🗑
                    </button>
                  </div>
                </div>

                <label>
                  Members <span className="muted">(Codeforces handles or team names, separated by newline or comma)</span>
                  <textarea
                    rows={3}
                    placeholder={'alice\nbob\nCairo Coders'}
                    value={draftText}
                    onChange={(e) => {
                      const val = e.target.value
                      setTextByKey((prev) => ({ ...prev, [g.key]: val }))
                      updateGroup(g.key, (cur) => ({ ...cur, members: parseMembersText(val) }))
                    }}
                  />
                </label>

                {unmatched.length > 0 && (
                  <div className="group-warn">
                    ⚠ {unmatched.length} not in current roster: {unmatched.slice(0, 6).join(', ')}
                    {unmatched.length > 6 ? ` (+${unmatched.length - 6} more)` : ''}
                  </div>
                )}

                {teams.length > 0 && (
                  <div className="picker-section">
                    <div className="picker-toggle-row">
                      <button type="button" onClick={() => setPickerKey(isPickerOpen ? null : g.key)}>
                        {isPickerOpen ? '▾ Hide team picker' : `▸ Pick from contest teams (${teams.length})`}
                      </button>
                      {unassignedTeams.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            let nextMembers = g.members
                            for (const t of unassignedTeams) nextMembers = addTeamToMembers(nextMembers, t, duplicateNames)
                            updateGroup(g.key, (cur) => ({ ...cur, members: nextMembers }), nextMembers.join('\n'))
                          }}
                          title="Add every team that is not yet in any group"
                        >
                          + Add {unassignedTeams.length} unassigned
                        </button>
                      )}
                      {g.members.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateGroup(g.key, (cur) => ({ ...cur, members: [] }), '')}
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {isPickerOpen && (
                      <div className="picker-box">
                        <div className="picker-search-row">
                          <input
                            type="text"
                            placeholder="Filter teams or handles…"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.preventDefault()
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              let nextMembers = g.members
                              for (const t of filteredTeams) nextMembers = addTeamToMembers(nextMembers, t, duplicateNames)
                              updateGroup(g.key, (cur) => ({ ...cur, members: nextMembers }), nextMembers.join('\n'))
                            }}
                          >
                            Select shown ({filteredTeams.length})
                          </button>
                        </div>
                        <div className="picker-list">
                          {filteredTeams.map((t) => {
                            const checked = teamMatchesSet(t, gSet)
                            const others = (teamGroupEntries.get(t.id) ?? []).filter((e) => e.key !== g.key).map((e) => e.name)
                            const memberStr = t.members.join(', ')
                            const showHandles = memberStr && memberStr !== t.name
                            return (
                              <label key={t.id} className={`picker-item${checked ? ' checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextMembers = e.target.checked
                                      ? addTeamToMembers(g.members, t, duplicateNames)
                                      : removeTeamFromMembers(g.members, t)
                                    updateGroup(g.key, (cur) => ({ ...cur, members: nextMembers }), nextMembers.join('\n'))
                                  }}
                                />
                                <span className="picker-name">
                                  <b>{t.name}</b>
                                  {showHandles && <small className="muted"> ({memberStr})</small>}
                                </span>
                                {others.length > 0 && <span className="badge">{others.join(', ')}</span>}
                              </label>
                            )
                          })}
                          {filteredTeams.length === 0 && <div className="muted picker-empty">No matching teams.</div>}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
