// Panel state and the requests that fill it. Imports `orca` and types only: the panel has no Node.
import { atom, plugin, read, set, update, type TableSort } from 'orca'
import type { FileContent, SkillDetail, Snapshot, Target, UsageSummary } from '../protocol.ts'

export type Tab = 'overview' | 'skills' | 'skill'
export type ScopeFilter = 'all' | 'global' | 'project'
export type UseFilter = 'any' | 'used' | 'unused'
export type FileView = { id: string; file: string | null; content: FileContent | null; loading: boolean; error: string | null }

export const tab = atom<Tab>('tab', 'overview')
/** The focused workspace as `workspace.changed` last said; undefined until it says. */
export const workspaceId = atom<string | null | undefined>('workspaceId', undefined)
export const snapshot = atom<Snapshot | null>(null)
export const loading = atom(false)
export const loadError = atom<string | null>(null)

export const query = atom('query', '')
export const scope = atom<ScopeFilter>('scope', 'all')
export const agentFilter = atom<string>('agentFilter', 'any')
export const problemsOnly = atom('problemsOnly', false)
export const useFilter = atom<UseFilter>('useFilter', 'any')
export const sort = atom<TableSort>('sort', { column: 'name', direction: 'asc' })

export const selected = atom<string | null>('selected', null)
/** The tab a skill was opened from, where Back returns. */
export const cameFrom = atom<Exclude<Tab, 'skill'>>('cameFrom', 'skills')
/** The load history is cleared on a second press. */
export const confirmClear = atom(false)
export const detail = atom<SkillDetail | null>(null)
export const detailLoading = atom(false)
export const fileView = atom<FileView | null>(null)
/** The load log's summary; null until the worker answers. */
export const usage = atom<UsageSummary | null>(null)

/** Skills picked to be named to an agent, in the order picked. */
export const picked = atom<string[]>('picked', [])
/** Agents open in the workspace; null until the worker answers. */
export const targets = atom<Target[] | null>(null)
/** The terminal chosen to type into; the first ready agent when it is gone. */
export const targetId = atom<string | null>(null)
export const inserting = atom(false)
/** What the last insert did: the line typed, or why it failed. */
export const insertNote = atom<{ ok: boolean; text: string; skipped: string[] } | null>(null)

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const input = (): { workspaceId?: string | null } => {
  const id = read(workspaceId)
  return id === undefined ? {} : { workspaceId: id }
}

let loadSeq = 0
let detailSeq = 0
let fileSeq = 0
let usageSeq = 0

export async function loadUsage(): Promise<void> {
  const mine = ++usageSeq
  try {
    const result = await plugin.request('usage.get', {})
    if (mine === usageSeq) set(usage, result)
  } catch {
    // The inventory is still worth showing without loads.
  }
}

let targetSeq = 0

export async function loadTargets(): Promise<void> {
  const mine = ++targetSeq
  try {
    const result = await plugin.request('agents.get', input())
    if (mine === targetSeq) set(targets, result.agents)
  } catch {
    if (mine === targetSeq) set(targets, [])
  }
}

export function setPicked(names: string[]): void {
  set(picked, names)
  set(insertNote, null)
  if (names.length > 0) void loadTargets()
}

/** Types the picked skills into the agent's input; the pick is kept so it can go to another agent. */
export async function insertPicked(terminalId: string): Promise<void> {
  set(inserting, true)
  try {
    const result = await plugin.request('skills.insert', { ...input(), terminalId, names: read(picked) })
    set(insertNote, { ok: true, text: result.text, skipped: result.skipped })
  } catch (error) {
    set(insertNote, { ok: false, text: message(error), skipped: [] })
  } finally {
    set(inserting, false)
    void loadTargets()
  }
}

export async function clearUsage(): Promise<void> {
  set(confirmClear, false)
  await plugin.request('usage.clear', {})
  await loadUsage()
}

export async function load(refresh = false): Promise<void> {
  const mine = ++loadSeq
  set(loading, true)
  try {
    const result = await plugin.request('inventory.get', { ...input(), refresh }, { timeoutMs: 60_000 })
    if (mine !== loadSeq) return
    set(snapshot, result)
    set(loadError, null)
  } catch (error) {
    if (mine === loadSeq) set(loadError, message(error))
  } finally {
    if (mine === loadSeq) set(loading, false)
  }
  if (mine === loadSeq && read(picked).length > 0) void loadTargets()
  if (mine === loadSeq && read(selected) !== null) await loadDetail(false)
}

export async function loadFile(id: string, file: string | null): Promise<void> {
  const mine = ++fileSeq
  set(fileView, { id, file, content: null, loading: true, error: null })
  try {
    const content = await plugin.request('skill.file', { ...input(), id, ...(file === null ? {} : { file }) })
    if (mine === fileSeq) set(fileView, { id, file, content, loading: false, error: null })
  } catch (error) {
    if (mine === fileSeq) set(fileView, { id, file, content: null, loading: false, error: message(error) })
  }
}

/** Loads the selected skill; `reset` also shows its main SKILL.md again. */
export async function loadDetail(reset = true): Promise<void> {
  const name = read(selected)
  if (name === null) return
  const mine = ++detailSeq
  set(detailLoading, true)
  try {
    const result = await plugin.request('skill.detail', { ...input(), name })
    if (mine !== detailSeq) return
    set(detail, result)
    const shown = read(fileView)
    const stillThere = shown !== null && result?.installs.some((i) => i.id === shown.id)
    if (result?.main && (reset || !stillThere)) await loadFile(result.main, null)
    else if (!result) set(fileView, null)
  } catch {
    if (mine === detailSeq) set(detail, null)
  } finally {
    if (mine === detailSeq) set(detailLoading, false)
  }
}

export function openSkill(name: string): void {
  if (read(selected) !== name) {
    set(selected, name)
    set(detail, null)
    set(fileView, null)
  }
  const from = read(tab)
  if (from !== 'skill') set(cameFrom, from)
  set(tab, 'skill')
  void loadDetail(true)
}

export function back(): void {
  set(tab, read(cameFrom))
}

/** Adds the skill to the ones picked for an agent, or takes it out. */
export function togglePicked(name: string): void {
  const now = read(picked)
  setPicked(now.includes(name) ? now.filter((n) => n !== name) : [...now, name])
}

export function resetFilters(): void {
  set(query, '')
  set(scope, 'all')
  set(agentFilter, 'any')
  set(problemsOnly, false)
  set(useFilter, 'any')
}

export async function hideProblem(key: string, hidden: boolean): Promise<void> {
  await plugin.request('problem.hide', { key, hidden })
}

/** Marks a problem intended by its `intentKey`, or takes the mark back. */
export async function intendProblem(key: string, intended: boolean): Promise<void> {
  await plugin.request('problem.intend', { key, intended })
}

export function showAgent(agent: string): void {
  set(agentFilter, agent)
  update(query, () => '')
  set(tab, 'skills')
}
