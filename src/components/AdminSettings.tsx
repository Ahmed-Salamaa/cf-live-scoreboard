import { useEffect, useState, type FormEvent } from 'react'
import type { Problem, StandingGroup, Team } from '../engine/types'
import { AdminGroupsEditor, makeGroupDraft, type GroupDraft } from './AdminGroupsEditor'
import { AdminProblemsEditor, type SyncSummary } from './AdminProblemsEditor'

interface SafeSettings {
  contestId: string
  hasKey: boolean
  hasSecret: boolean
  canEditSecrets: boolean
  githubTokenMissingRepo?: boolean
  asManager: boolean
  freezeMinOverride: number | null
  forcePublicFreeze: boolean
  contestTitleOverride: string
  brandEyebrow: string
  brandSubtitle: string
  brandLogo: string
  showMembers: boolean
  commonStandingName: string
  groups: StandingGroup[]
  balloonColors: Record<string, string>
  storage: 'redis' | 'github' | 'file' | 'memory'
}

export type SettingsTab = 'general' | 'problems' | 'groups'

interface Props {
  open: boolean
  initialTab?: SettingsTab
  teams: Team[]
  problems: Problem[]
  solvedCounts: Record<string, number>
  onClose(): void
  onSaved(savedGeneral: boolean): void | Promise<void>
  onUnauthorized?: () => void
}

export function AdminSettings({
  open,
  initialTab = 'general',
  teams,
  problems,
  solvedCounts,
  onClose,
  onSaved,
  onUnauthorized,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const [contestId, setContestId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [apiSecret, setApiSecret] = useState('')
  const [hasSecret, setHasSecret] = useState(false)
  const [clearCredentials, setClearCredentials] = useState(false)
  const [asManager, setAsManager] = useState(true)
  const [freezeMinOverride, setFreezeMinOverride] = useState('')
  const [forcePublicFreeze, setForcePublicFreeze] = useState(false)
  const [contestTitleOverride, setContestTitleOverride] = useState('')
  const [brandEyebrow, setBrandEyebrow] = useState('')
  const [brandSubtitle, setBrandSubtitle] = useState('')
  const [brandLogo, setBrandLogo] = useState('')
  const [showMembers, setShowMembers] = useState(true)
  const [newAdminPassword, setNewAdminPassword] = useState('')
  const [commonStandingName, setCommonStandingName] = useState('Overall')
  const [groupDrafts, setGroupDrafts] = useState<GroupDraft[]>([])
  const [colorOverrides, setColorOverrides] = useState<Record<string, string>>({})
  const [canEditSecrets, setCanEditSecrets] = useState(true)
  const [githubTokenMissingRepo, setGithubTokenMissingRepo] = useState(false)
  const [storage, setStorage] = useState<'redis' | 'github' | 'file' | 'memory'>('file')
  const [copiedConfig, setCopiedConfig] = useState(false)
  const [dirtyGeneral, setDirtyGeneral] = useState(false)
  const [dirtyColors, setDirtyColors] = useState(false)
  const [dirtyGroups, setDirtyGroups] = useState(false)
  const [saveSeq, setSaveSeq] = useState(0)

  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState<SyncSummary | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, saving, onClose])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError(null)
    setSavedMsg(null)
    setSyncResult(null)
    setSyncError(null)
    setApiKey('')
    setApiSecret('')
    setClearCredentials(false)
    setNewAdminPassword('')
    setDirtyGeneral(false)
    setDirtyColors(false)
    setDirtyGroups(false)
    fetch('/api/admin/settings', { credentials: 'same-origin' })
      .then(async (res) => {
        if (res.status === 401) {
          onUnauthorized?.()
          return null
        }
        const json = await res.json()
        if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to load settings')
        return json.settings as SafeSettings
      })
      .then((s) => {
        if (cancelled || !s) return
        setContestId(s.contestId)
        setHasKey(s.hasKey)
        setHasSecret(s.hasSecret)
        setAsManager(s.asManager)
        setFreezeMinOverride(s.freezeMinOverride != null ? String(s.freezeMinOverride) : '')
        setForcePublicFreeze(s.forcePublicFreeze)
        setContestTitleOverride(s.contestTitleOverride || '')
        setBrandEyebrow(s.brandEyebrow || '')
        setBrandSubtitle(s.brandSubtitle || '')
        setBrandLogo(s.brandLogo || '')
        setShowMembers(s.showMembers !== false)
        setCommonStandingName(s.commonStandingName || 'Overall')
        setGroupDrafts((s.groups ?? []).map((g) => makeGroupDraft(g)))
        setColorOverrides(s.balloonColors ?? {})
        setCanEditSecrets(s.canEditSecrets !== false)
        setGithubTokenMissingRepo(Boolean(s.githubTokenMissingRepo))
        setStorage(s.storage)
      })
      .catch((e) => {
        if (!cancelled) setError(String(e.message || e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, onUnauthorized])

  if (!open) return null

  const applyServerSettings = (s: SafeSettings) => {
    setContestId(s.contestId)
    setHasKey(s.hasKey)
    setHasSecret(s.hasSecret)
    setApiKey('')
    setApiSecret('')
    setClearCredentials(false)
    setAsManager(s.asManager)
    setFreezeMinOverride(s.freezeMinOverride != null ? String(s.freezeMinOverride) : '')
    setForcePublicFreeze(s.forcePublicFreeze)
    setContestTitleOverride(s.contestTitleOverride || '')
    setBrandEyebrow(s.brandEyebrow || '')
    setBrandSubtitle(s.brandSubtitle || '')
    setBrandLogo(s.brandLogo || '')
    setShowMembers(s.showMembers !== false)
    setCommonStandingName(s.commonStandingName || 'Overall')
    setGroupDrafts((prev) =>
      (s.groups ?? []).map((g, i) => {
        const match = prev.find((p) => p.id && p.id === g.id) ?? prev[i]
        return match ? { ...g, key: match.key } : makeGroupDraft(g)
      }),
    )
    setColorOverrides(s.balloonColors ?? {})
    setSaveSeq((n) => n + 1)
    setNewAdminPassword('')
    setCanEditSecrets(s.canEditSecrets !== false)
    setGithubTokenMissingRepo(Boolean(s.githubTokenMissingRepo))
    setStorage(s.storage)
    setDirtyGeneral(false)
    setDirtyColors(false)
    setDirtyGroups(false)
  }

  const runSync = async () => {
    const cid = contestId.trim()
    if (!/^\d{1,10}$/.test(cid)) {
      setSyncError('Contest ID must be a positive integer (e.g. 732371).')
      return
    }
    setSyncing(true)
    setSyncError(null)
    try {
      const res = await fetch('/api/admin/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          contestId: cid,
          apiKey: apiKey.trim() || undefined,
          apiSecret: apiSecret.trim() || undefined,
          clearCredentials,
          asManager,
        }),
      })
      if (res.status === 401) {
        onUnauthorized?.()
        return
      }
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Codeforces sync failed')
      setSyncResult(json as SyncSummary)
    } catch (e) {
      setSyncError(String((e as Error)?.message || e))
      setSyncResult(null)
    } finally {
      setSyncing(false)
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const sendGeneral = tab === 'general' || dirtyGeneral
    const sendColors = tab === 'problems' || dirtyColors
    const sendGroups = tab === 'groups' || dirtyGroups

    if (sendGeneral && !/^\d{1,10}$/.test(contestId.trim())) {
      setTab('general')
      setError('Contest ID must be a positive integer (e.g. 732371).')
      return
    }
    if (sendGeneral && newAdminPassword && newAdminPassword.length < 8) {
      setTab('general')
      setError('New admin password must be at least 8 characters.')
      return
    }
    if (sendGroups && groupDrafts.some((g) => !g.name.trim())) {
      setTab('groups')
      setError('Every standing group must have a non-empty name.')
      return
    }

    setSaving(true)
    setError(null)
    setSavedMsg(null)
    try {
      const payload: Record<string, unknown> = {}
      if (sendGeneral) {
        payload.contestId = contestId.trim()
        if (canEditSecrets) {
          payload.apiKey = apiKey.trim() || undefined
          payload.apiSecret = apiSecret.trim() || undefined
          payload.clearCredentials = clearCredentials
          payload.newAdminPassword = newAdminPassword || undefined
        }
        payload.asManager = asManager
        payload.freezeMinOverride = freezeMinOverride.trim() === '' ? null : Number(freezeMinOverride)
        payload.forcePublicFreeze = forcePublicFreeze
        payload.contestTitleOverride = contestTitleOverride
        payload.brandEyebrow = brandEyebrow
        payload.brandSubtitle = brandSubtitle
        payload.brandLogo = brandLogo
        payload.showMembers = showMembers
      }
      if (sendColors) {
        payload.balloonColors = colorOverrides
      }
      if (sendGroups) {
        payload.commonStandingName = commonStandingName
        payload.groups = groupDrafts.map(({ id, name, members }) => ({ id, name, members }))
      }

      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      })
      if (res.status === 401) {
        onUnauthorized?.()
        return
      }
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to save settings')
      applyServerSettings(json.settings as SafeSettings)
      setSavedMsg('Saved and updated scoreboard.')
      await onSaved(sendGeneral)
    } catch (err) {
      setError(String((err as Error)?.message || err))
    } finally {
      setSaving(false)
    }
  }

  const syncedProblems = syncResult?.problems?.length ? syncResult.problems : problems
  const hasMultipleDirty = [dirtyGeneral, dirtyColors, dirtyGroups].filter(Boolean).length > 1
  const editorStorage: 'redis' | 'file' | 'memory' = storage === 'github' ? 'redis' : storage

  const buildConfigJson = () =>
    JSON.stringify(
      {
        contestId: contestId.trim() || '732371',
        asManager,
        freezeMinOverride: freezeMinOverride.trim() === '' ? null : Number(freezeMinOverride),
        forcePublicFreeze,
        contestTitleOverride: contestTitleOverride.trim(),
        brandEyebrow: brandEyebrow.trim(),
        brandSubtitle: brandSubtitle.trim(),
        brandLogo: brandLogo.trim(),
        showMembers,
        commonStandingName: commonStandingName.trim() || 'Overall',
        groups: groupDrafts
          .filter((g) => g.name.trim())
          .map((g) => ({ ...(g.id ? { id: g.id } : {}), name: g.name.trim(), members: g.members })),
        balloonColors: colorOverrides,
      },
      null,
      2,
    ) + '\n'

  const copyConfigFile = async () => {
    try {
      await navigator.clipboard?.writeText(buildConfigJson())
      setCopiedConfig(true)
      setTimeout(() => setCopiedConfig(false), 2500)
    } catch {
      /* ignore clipboard error */
    }
  }

  const downloadConfigFile = () => {
    const blob = new Blob([buildConfigJson()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'scoreboard.config.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className={`modal-card${tab !== 'general' ? ' wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Admin Settings</h2>
            <span className="muted storage-hint">
              {storage === 'redis'
                ? 'Storage: Redis / Vercel KV (persistent)'
                : storage === 'github'
                  ? 'Config file: scoreboard.config.json (auto-commits directly to GitHub repo)'
                  : storage === 'file'
                    ? 'Config file: scoreboard.config.json (saves directly to repo file; secrets in data/settings.json)'
                    : githubTokenMissingRepo
                      ? 'GITHUB_TOKEN is set, but GITHUB_REPO (owner/repo) is missing in Vercel Env Vars'
                      : 'Vercel read-only disk: add GITHUB_TOKEN env var to auto-commit scoreboard.config.json, or export the file below'}
            </span>
          </div>
          <button type="button" onClick={onClose} disabled={saving} title="Close">✕</button>
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'general'}
            className={tab === 'general' ? 'active' : ''}
            onClick={() => {
              setError(null)
              setSavedMsg(null)
              setTab('general')
            }}
          >
            ⚙ General &amp; API{dirtyGeneral ? ' •' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'problems'}
            className={tab === 'problems' ? 'active' : ''}
            onClick={() => {
              setError(null)
              setSavedMsg(null)
              setTab('problems')
            }}
          >
            🧩 Problems &amp; Colours ({syncedProblems.length}){dirtyColors ? ' •' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'groups'}
            className={tab === 'groups' ? 'active' : ''}
            onClick={() => {
              setError(null)
              setSavedMsg(null)
              setTab('groups')
            }}
          >
            👥 Standing Groups ({groupDrafts.length}){dirtyGroups ? ' •' : ''}
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading settings…</p>
        ) : (
          <form onSubmit={handleSubmit} className="settings-form">
            {error && <div className="notice warn">⚠ {error}</div>}
            {savedMsg && <div className="notice ok">✓ {savedMsg}</div>}

            {tab === 'general' ? (
              <>
                <div className="contest-sync-row">
                  <label>
                    Contest ID
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      placeholder="e.g. 732371"
                      value={contestId}
                      onChange={(e) => {
                        setDirtyGeneral(true)
                        setContestId(e.target.value)
                      }}
                    />
                  </label>
                  <button type="button" onClick={runSync} disabled={syncing || saving} title="Test Codeforces access and sync problems">
                    {syncing ? 'Syncing…' : '⚡ Test & Sync'}
                  </button>
                </div>

                {syncError && <div className="notice warn">⚠ {syncError}</div>}
                {syncResult && (
                  <div className="sync-box">
                    <div>
                      <b>{syncResult.contest.name}</b>{' '}
                      <span className={`badge ${syncResult.managerView ? 'ok' : 'warn'}`}>
                        {syncResult.managerView ? '✓ Manager access' : 'ℹ Public access only'}
                      </span>
                    </div>
                    <div className="muted">
                      Phase: {syncResult.contest.phase} · {syncResult.problems.length} problems synced · {syncResult.teamCount} teams
                    </div>
                  </div>
                )}

                {!canEditSecrets && (
                  <div className="notice">
                    ℹ Secrets (Codeforces API Key/Secret &amp; Admin Password) are managed in Vercel Environment Variables so they are never committed to <code>scoreboard.config.json</code>.
                  </div>
                )}

                <label>
                  Codeforces API Key {hasKey ? <span className="muted">(configured)</span> : <span className="muted">(not set)</span>}
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={!canEditSecrets ? 'Managed in Vercel Env Vars' : hasKey ? '•••••••• (leave blank to keep current)' : 'Enter API key'}
                    value={apiKey}
                    disabled={clearCredentials || !canEditSecrets}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setApiKey(e.target.value)
                    }}
                  />
                </label>

                <label>
                  Codeforces API Secret {hasSecret ? <span className="muted">(configured)</span> : <span className="muted">(not set)</span>}
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={!canEditSecrets ? 'Managed in Vercel Env Vars' : hasSecret ? '•••••••• (leave blank to keep current)' : 'Enter API secret'}
                    value={apiSecret}
                    disabled={clearCredentials || !canEditSecrets}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setApiSecret(e.target.value)
                    }}
                  />
                </label>

                {canEditSecrets && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={clearCredentials}
                      onChange={(e) => {
                        setDirtyGeneral(true)
                        setClearCredentials(e.target.checked)
                        if (e.target.checked) {
                          setApiKey('')
                          setApiSecret('')
                        }
                      }}
                    />
                    Clear stored API key &amp; secret
                  </label>
                )}

                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={asManager}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setAsManager(e.target.checked)
                    }}
                  />
                  Use manager view (<code>asManager=true</code>) for unfrozen verdicts
                </label>

                <label>
                  Custom Scoreboard Title <span className="muted">(optional — blank uses Codeforces contest name)</span>
                  <input
                    type="text"
                    placeholder="Contest default"
                    value={contestTitleOverride}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setContestTitleOverride(e.target.value)
                    }}
                  />
                </label>

                <label>
                  Banner Organization / Eyebrow <span className="muted">(optional — blank uses &ldquo;ICPC Contest&rdquo;)</span>
                  <input
                    type="text"
                    placeholder="ICPC Contest"
                    value={brandEyebrow}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setBrandEyebrow(e.target.value)
                    }}
                  />
                </label>

                <label>
                  Banner Subtitle <span className="muted">(optional — blank uses &ldquo;Official Contest Standings&rdquo;)</span>
                  <input
                    type="text"
                    placeholder="Official Contest Standings"
                    value={brandSubtitle}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setBrandSubtitle(e.target.value)
                    }}
                  />
                </label>

                <label>
                  Banner Logo
                  <select
                    value={brandLogo === '' || brandLogo === 'builtin' || brandLogo === 'none' ? brandLogo : 'custom'}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      const v = e.target.value
                      setBrandLogo(v === 'custom' ? 'https://' : v)
                    }}
                  >
                    <option value="">Generic ICPC balloon emblem (default)</option>
                    <option value="builtin">Bundled community logo</option>
                    <option value="custom">Custom image URL or /path</option>
                    <option value="none">Hidden (no logo)</option>
                  </select>
                </label>

                {brandLogo !== '' && brandLogo !== 'builtin' && brandLogo !== 'none' && (
                  <label>
                    Custom Logo URL <span className="muted">(https://... or /logo.png)</span>
                    <input
                      type="text"
                      placeholder="https://example.org/logo.png"
                      value={brandLogo}
                      onChange={(e) => {
                        setDirtyGeneral(true)
                        setBrandLogo(e.target.value)
                      }}
                    />
                  </label>
                )}

                <label>
                  Freeze duration override (minutes) <span className="muted">(optional — blank uses contest default)</span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    placeholder="Default"
                    value={freezeMinOverride}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setFreezeMinOverride(e.target.value)
                    }}
                  />
                </label>

                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={forcePublicFreeze}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setForcePublicFreeze(e.target.checked)
                    }}
                  />
                  Keep public scoreboard (<code>/</code>) frozen even after contest finishes
                </label>

                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={showMembers}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setShowMembers(e.target.checked)
                    }}
                  />
                  Show contestant handles under team names
                </label>

                {canEditSecrets && (
                  <label>
                    Change Admin Password <span className="muted">(optional — stored as salted scrypt hash)</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="Leave blank to keep current password"
                      value={newAdminPassword}
                      onChange={(e) => {
                        setDirtyGeneral(true)
                        setNewAdminPassword(e.target.value)
                      }}
                    />
                  </label>
                )}
              </>
            ) : tab === 'problems' ? (
              <AdminProblemsEditor
                problems={syncedProblems}
                solvedCounts={solvedCounts}
                colorOverrides={colorOverrides}
                onChangeOverrides={(next) => {
                  setDirtyColors(true)
                  setColorOverrides(next)
                }}
                syncing={syncing}
                syncResult={syncResult}
                syncError={syncError}
                onSync={runSync}
                storage={editorStorage}
              />
            ) : (
              <AdminGroupsEditor
                commonStandingName={commonStandingName}
                onCommonStandingName={(name) => {
                  setDirtyGroups(true)
                  setCommonStandingName(name)
                }}
                groups={groupDrafts}
                onChangeGroups={(next) => {
                  setDirtyGroups(true)
                  setGroupDrafts(next)
                }}
                teams={teams}
                storage={editorStorage}
                saveSeq={saveSeq}
              />
            )}

            <div className="modal-actions">
              <div className="modal-export-btns">
                <button type="button" onClick={copyConfigFile} title="Copy scoreboard.config.json content">
                  {copiedConfig ? '✓ Copied config file' : 'Copy scoreboard.config.json'}
                </button>
                <button type="button" onClick={downloadConfigFile} title="Download scoreboard.config.json">
                  ↓ Download JSON
                </button>
              </div>
              <button type="button" onClick={onClose} disabled={saving}>Close</button>
              <button type="submit" className="primary" disabled={saving}>
                {saving
                  ? 'Saving…'
                  : hasMultipleDirty
                    ? 'Save All & Reload'
                    : tab === 'groups'
                      ? 'Save Groups & Reload'
                      : tab === 'problems'
                        ? 'Save Colours & Reload'
                        : 'Save & Reload'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
