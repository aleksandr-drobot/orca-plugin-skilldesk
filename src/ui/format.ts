// Small text builders shared by the panel views. No Node imports.
import type { AgentId, Cell } from '../core/model.ts'
import { tildify } from '../core/text.ts'
import { CODES, fill, type Strings } from '../i18n.ts'
import type { Severity, Snapshot, UsageSummary, ViewSkill } from '../protocol.ts'

/** What "used" means: loaded in the last 30 days. */
export const RECENT_MS = 30 * 86_400_000

/** When `agent` (or any agent) last loaded the skill, or null. */
export function lastLoad(usage: UsageSummary | null, skill: string, agent?: AgentId): number | null {
  const stats = usage?.stats[skill]
  if (!stats) return null
  if (agent) return stats[agent]?.last ?? null
  const all = Object.values(stats).map((s) => s?.last ?? 0)
  return all.length > 0 ? Math.max(...all) : null
}

/** How many times `agent` (or every agent together) loaded the skill since counting began. */
export function loadCount(usage: UsageSummary | null, skill: string, agent?: AgentId): number {
  const stats = usage?.stats[skill]
  if (!stats) return 0
  if (agent) return stats[agent]?.n ?? 0
  return Object.values(stats).reduce((sum, s) => sum + (s?.n ?? 0), 0)
}

/** Skills by total loads, most first, each with its loads per agent (`Cl 12 · Cx 3`). */
export function topLoaded(usage: UsageSummary, max: number): { skill: string; n: number; by: string }[] {
  return Object.entries(usage.stats)
    .map(([skill, stats]) => ({
      skill,
      n: loadCount(usage, skill),
      by: (Object.keys(CODES) as AgentId[])
        .filter((id) => (stats[id]?.n ?? 0) > 0)
        .map((id) => `${CODES[id]} ${stats[id]?.n}`)
        .join(' · ')
    }))
    .filter((e) => e.n > 0)
    .sort((a, b) => b.n - a.n || a.skill.localeCompare(b.skill))
    .slice(0, max)
}

export function usedRecently(usage: UsageSummary | null, skill: string, now: number, agent?: AgentId): boolean {
  return (lastLoad(usage, skill, agent) ?? 0) >= now - RECENT_MS
}

export function ago(at: number, now: number, t: Strings): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return t.ago.now
  if (minutes < 60) return fill(t.ago.min, { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return fill(t.ago.hour, { n: hours })
  return fill(t.ago.day, { n: Math.floor(hours / 24) })
}

export function dateOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

export function tone(severity: Severity): 'danger' | 'warning' | 'neutral' {
  return severity === 'error' ? 'danger' : severity === 'warning' ? 'warning' : 'neutral'
}

export function icon(severity: Severity): 'error' | 'warning' | 'info' {
  return severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'info'
}

/** `Cx²` for one agent's cell; empty when the agent does not see the skill. */
export function cellCode(agent: AgentId, cell: Cell | undefined): string {
  if (!cell || cell.state === 'absent') return cell?.off ? `${CODES[agent]}⊘` : ''
  if (cell.state === 'broken') return `${CODES[agent]}✕`
  let code = CODES[agent]
  if (cell.multiple) code += '²'
  if (cell.unstable) code += '?'
  if (cell.manualOnly) code += 'ᵐ'
  return code
}

/** The agents column of the skills table: detected agents that see the skill, in panel order; `•` marks recent loads. */
export function agentsText(snapshot: Snapshot, skill: ViewSkill, usage: UsageSummary | null = null, now = Date.now()): string {
  const codes = snapshot.agents
    .filter((a) => a.detected)
    .map((a) => {
      const code = cellCode(a.id, skill.cells[a.id])
      return code !== '' && usedRecently(usage, skill.name, now, a.id) ? `${code}•` : code
    })
    .filter((code) => code !== '')
  const diverged = Object.values(skill.cells).some((c) => c?.diverged)
  return `${codes.join(' ')}${diverged ? ' ≠' : ''}`
}

export function nameText(skill: ViewSkill): string {
  if (skill.severity === 'error') return `${skill.name} ⛔`
  if (skill.severity === 'warning') return `${skill.name} ⚠`
  return skill.name
}

export function labelOf(snapshot: { agents: { id: AgentId; label: string }[] }, id: AgentId): string {
  return snapshot.agents.find((a) => a.id === id)?.label ?? id
}

export function shortPath(home: string, path: string): string {
  return tildify(home, path)
}

export function day(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '—'
}
