import type { ContestData, OfficialRow, StandingGroup, Team } from './types'

/** Split pasted or typed text (newlines, commas, semicolons) into trimmed, unique member identifiers. */
export function parseMembersText(text: string): string[] {
  return normalizeMemberList(text.split(/[\r\n,;]+/))
}

/** Trim, drop empty entries, and deduplicate case-insensitively while preserving the first spelling. */
export function normalizeMemberList(members: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of members) {
    const clean = raw.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

/** Primary identifier saved when selecting a team in the visual picker. */
export function teamIdentifier(team: Team): string {
  if (team.members.length === 1 && team.name === team.members[0]) return team.members[0]
  return team.name || team.id
}

export function memberSetOf(group: StandingGroup): Set<string> {
  const set = new Set<string>()
  for (const m of group.members) {
    const clean = m.trim().toLowerCase()
    if (clean) set.add(clean)
  }
  return set
}

export function teamMatchesSet(team: Team, set: ReadonlySet<string>): boolean {
  if (set.size === 0) return false
  if (set.has(team.id.toLowerCase())) return true
  if (team.name && set.has(team.name.trim().toLowerCase())) return true
  return team.members.some((h) => set.has(h.trim().toLowerCase()))
}

export function filterTeamsForGroup(teams: readonly Team[], group: StandingGroup): Team[] {
  const set = memberSetOf(group)
  return teams.filter((t) => teamMatchesSet(t, set))
}

/**
 * Derive a ContestData scoped strictly to the teams in `group`.
 * Re-computes ranks (1..K) and per-problem first solves within the group when passed to scoring/reveal.
 */
export function scopeContestToGroup(data: ContestData, group: StandingGroup): ContestData {
  const teams = filterTeamsForGroup(data.teams, group)
  const teamIds = new Set(teams.map((t) => t.id))
  const submissions = data.submissions.filter((s) => teamIds.has(s.teamId))
  let official: Record<string, OfficialRow> | undefined
  if (data.official) {
    official = {}
    for (const t of teams) {
      if (data.official[t.id]) official[t.id] = data.official[t.id]
    }
  }
  return {
    ...data,
    teams,
    submissions,
    official,
  }
}

/** Return members listed in `group` that do not match any team in `teams`. */
export function findUnmatchedMembers(teams: readonly Team[], group: StandingGroup): string[] {
  const unmatched: string[] = []
  for (const m of group.members) {
    const clean = m.trim().toLowerCase()
    if (!clean) continue
    const single = new Set([clean])
    if (!teams.some((t) => teamMatchesSet(t, single))) unmatched.push(m)
  }
  return unmatched
}

/** Return teams that do not belong to any group in `groups`. */
export function findUnassignedTeams(teams: readonly Team[], groups: readonly StandingGroup[]): Team[] {
  const sets = groups.map(memberSetOf)
  return teams.filter((t) => !sets.some((s) => teamMatchesSet(t, s)))
}

export interface StandingRoute {
  isAdmin: boolean
  group: string | null
  viewAll: boolean
}

/** Parse either path URLs (/group/<id>, /all, /admin/group/<id>, /admin/all) or query URLs (?group=<id>, ?view=all). */
export function parseStandingRoute(pathname: string, search: string): StandingRoute {
  const clean = pathname.replace(/\/+$/, '') || '/'
  const isAdmin = /^\/admin(\/|$)/.test(clean)
  const sub = isAdmin ? clean.slice('/admin'.length) || '/' : clean
  if (sub === '/all') return { isAdmin, group: null, viewAll: true }
  if (sub.startsWith('/group/')) {
    const raw = sub.slice('/group/'.length)
    try {
      const decoded = decodeURIComponent(raw).trim()
      if (decoded) return { isAdmin, group: decoded, viewAll: false }
    } catch {
      if (raw.trim()) return { isAdmin, group: raw.trim(), viewAll: false }
    }
  }
  const sp = new URLSearchParams(search)
  if (sp.get('view') === 'all') return { isAdmin, group: null, viewAll: true }
  const qGroup = sp.get('group')?.trim() || null
  return { isAdmin, group: qGroup, viewAll: false }
}

export function buildStandingUrl(opts: { isAdmin: boolean; groupId: string | null; viewAll: boolean; search?: string }): string {
  const base = opts.isAdmin ? '/admin' : ''
  const nextPath = opts.viewAll
    ? `${base}/all`
    : opts.groupId
      ? `${base}/group/${encodeURIComponent(opts.groupId)}`
      : base || '/'
  const sp = new URLSearchParams(opts.search || '')
  sp.delete('group')
  sp.delete('view')
  const qs = sp.toString()
  return qs ? `${nextPath}?${qs}` : nextPath
}
