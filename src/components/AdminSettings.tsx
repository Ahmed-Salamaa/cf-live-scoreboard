import { useEffect, useState, type FormEvent } from 'react'
import type { StandingGroup, Team } from '../engine/types'
import { AdminGroupsEditor, makeGroupDraft, type GroupDraft } from './AdminGroupsEditor'

interface SafeSettings {
  contestId: string
  hasKey: boolean
  hasSecret: boolean
  asManager: boolean
  freezeMinOverride: number | null
  forcePublicFreeze: boolean
  commonStandingName: string
  groups: StandingGroup[]
  storage: 'redis' | 'file' | 'memory'
}

export type SettingsTab = 'general' | 'groups'

interface Props {
  open: boolean
  initialTab?: SettingsTab
  teams: Team[]
  onClose(): void
  onSaved(savedGeneral: boolean): void | Promise<void>
  onUnauthorized?: () => void
}

export function AdminSettings({ open, initialTab = 'general', teams, onClose, onSaved, onUnauthorized }: Props) {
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
  const [newAdminPassword, setNewAdminPassword] = useState('')
  const [commonStandingName, setCommonStandingName] = useState('Overall')
  const [groupDrafts, setGroupDrafts] = useState<GroupDraft[]>([])
  const [storage, setStorage] = useState<'redis' | 'file' | 'memory'>('file')
  const [dirtyGeneral, setDirtyGeneral] = useState(false)
  const [dirtyGroups, setDirtyGroups] = useState(false)
  const [saveSeq, setSaveSeq] = useState(0)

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
    setApiKey('')
    setApiSecret('')
    setClearCredentials(false)
    setNewAdminPassword('')
    setDirtyGeneral(false)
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
        setCommonStandingName(s.commonStandingName || 'Overall')
        setGroupDrafts((s.groups ?? []).map((g) => makeGroupDraft(g)))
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
    setCommonStandingName(s.commonStandingName || 'Overall')
    // Preserve draft keys so an open team picker stays open across saves
    setGroupDrafts((prev) =>
      (s.groups ?? []).map((g, i) => {
        const match = prev.find((p) => p.id && p.id === g.id) ?? prev[i]
        return match ? { ...g, key: match.key } : makeGroupDraft(g)
      }),
    )
    setSaveSeq((n) => n + 1)
    setNewAdminPassword('')
    setStorage(s.storage)
    setDirtyGeneral(false)
    setDirtyGroups(false)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const sendGeneral = tab === 'general' || dirtyGeneral
    const sendGroups = tab === 'groups' || dirtyGroups

    if (sendGeneral && !/^\d{1,10}$/.test(contestId.trim())) {
      setTab('general')
      setError('Contest ID must be a positive integer (e.g. 732371).')
      return
    }
    if (sendGeneral && newAdminPassword && newAdminPassword.length < 6) {
      setTab('general')
      setError('New admin password must be at least 6 characters.')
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
        payload.apiKey = apiKey.trim() || undefined
        payload.apiSecret = apiSecret.trim() || undefined
        payload.clearCredentials = clearCredentials
        payload.asManager = asManager
        payload.freezeMinOverride = freezeMinOverride.trim() === '' ? null : Number(freezeMinOverride)
        payload.forcePublicFreeze = forcePublicFreeze
        payload.newAdminPassword = newAdminPassword || undefined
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
      setSavedMsg(
        sendGeneral && sendGroups
          ? 'Settings & standing groups saved.'
          : sendGroups
            ? 'Standing groups saved and scoreboard updated.'
            : 'Settings saved and scoreboard refreshed.',
      )
      await onSaved(sendGeneral)
    } catch (err) {
      setError(String((err as Error)?.message || err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className={`modal-card${tab === 'groups' ? ' wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Admin Settings</h2>
            <span className="muted storage-hint">
              {storage === 'redis'
                ? 'Storage: Redis / Vercel KV (persistent)'
                : storage === 'file'
                  ? 'Storage: local file (data/settings.json)'
                  : 'Storage: in-memory on Vercel (add Upstash Redis / Vercel KV env vars to persist across cold starts)'}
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

                <label>
                  Codeforces API Key {hasKey ? <span className="muted">(configured)</span> : <span className="muted">(not set)</span>}
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={hasKey ? '•••••••• (leave blank to keep current)' : 'Enter API key'}
                    value={apiKey}
                    disabled={clearCredentials}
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
                    placeholder={hasSecret ? '•••••••• (leave blank to keep current)' : 'Enter API secret'}
                    value={apiSecret}
                    disabled={clearCredentials}
                    onChange={(e) => {
                      setDirtyGeneral(true)
                      setApiSecret(e.target.value)
                    }}
                  />
                </label>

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
              </>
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
                storage={storage}
                saveSeq={saveSeq}
              />
            )}

            <div className="modal-actions">
              <button type="button" onClick={onClose} disabled={saving}>Close</button>
              <button type="submit" className="primary" disabled={saving}>
                {saving
                  ? 'Saving…'
                  : dirtyGeneral && dirtyGroups
                    ? 'Save All & Reload'
                    : tab === 'groups'
                      ? 'Save Groups & Reload'
                      : 'Save & Reload'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
