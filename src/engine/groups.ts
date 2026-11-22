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
