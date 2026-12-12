// Panel state and the requests that fill it. Imports `orca` and types only: the panel has no Node.
import { atom, plugin, read, set, update, type TableSort } from 'orca'
import type { FileContent, SkillDetail, Snapshot, UsageSummary } from '../protocol.ts'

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
export const detail = atom<SkillDetail | null>(null)
export const detailLoading = atom(false)
export const fileView = atom<FileView | null>(null)
/** The load log's summary; null until the worker answers. */
export const usage = atom<UsageSummary | null>(null)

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

export async function clearUsage(): Promise<void> {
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
  set(tab, 'skill')
  void loadDetail(true)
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
