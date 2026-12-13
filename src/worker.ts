// SkillDesk's worker: builds the inventory for the focused workspace, keeps it while nothing
// changes on disk, answers the panel, and logs the skills agents in Orca tabs load (from the
// `agent.tool.after` hook). It changes no file: it writes its own storage (the problems the
// person hid, the load log) and, when asked, types the picked skills into a waiting agent's input.
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { readSkillFile } from './core/files.ts'
import { capHidden } from './core/hide.ts'
import { insertText } from './core/insert.ts'
import { buildInventory } from './core/inventory.ts'
import type { Env, Inventory } from './core/model.ts'
import {
  absolutePath,
  classify,
  emptyLog,
  isAgent,
  matchRead,
  noteSeen,
  parseLog,
  recordLoad,
  summarize,
  type LoadEvent,
  type ToolCall,
  type UsageLog
} from './core/usage.ts'
import { buildDetail, buildSnapshot } from './core/view.ts'
import type { FileContent, Target, ViewWorkspace, WorkspaceInput } from './protocol.ts'

/** Where the agents' environment comes from; tests point it at a fixture home. */
export const runtime = {
  env: (): Env => ({ home: homedir(), vars: process.env }),
  debounceMs: 400,
  /** How long load-log writes are gathered before one storage write and one post. */
  saveMs: 1000,
  now: (): number => Date.now()
}

const HIDDEN = 'hidden'
const INTENDED = 'intended'
const USAGE = 'usage'
/** Stage 0 probe data, no longer used. */
const OLD_KEYS = ['probe.events', 'probe.launches', 'probe.counts']
const MAX_CACHED = 8

type Built = { inventory: Inventory; ms: number; signature: string }

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** What a rescan must differ in to be worth telling the panel. */
function signature(inv: Inventory): string {
  const installs = Object.values(inv.installations).map((i) => `${i.id}:${i.hash ?? ''}:${i.status}:${i.linkChain.length}`)
  const roots = inv.agents.flatMap((a) => a.roots.map((r) => `${a.id}:${r.path}:${r.exists}:${r.skipped ?? ''}`))
  return [...installs.sort(), ...roots].join('\n')
}

export type WatchPlan = {
  /** Existing roots, without those inside another one: a recursive watch covers them. */
  roots: string[]
  /**
   * For roots that do not exist yet: the nearest folder that does, and the names in it that start
   * a missing root. It is watched on its own (a home folder changes all the time), and only those
   * names count; once one appears, the rescan moves the watch one level down.
   */
  parents: Record<string, string[]>
}

export function watchPlan(inv: Inventory): WatchPlan {
  const all = [...new Set(inv.agents.flatMap((a) => a.roots.map((r) => r.path)))]
  const existing = all.filter((p) => existsSync(p)).sort()
  const roots = existing.filter((p, i) => !existing.slice(0, i).some((q) => p.startsWith(q + sep)))
  const covered = (p: string) => roots.some((r) => p === r || p.startsWith(r + sep))
  const parents: Record<string, string[]> = {}
  // Settings files are watched by name in their folder (or the nearest folder that exists), like missing roots.
  const files = [...new Set(inv.agents.flatMap((a) => a.settingsFiles))]
  for (const missing of [...all.filter((p) => !existsSync(p)), ...files]) {
    let child = missing
    let parent = dirname(child)
    while (parent !== child && !existsSync(parent)) {
      child = parent
      parent = dirname(parent)
    }
    if (parent === child || covered(parent)) continue
    const names = (parents[parent] ??= [])
    if (!names.includes(basename(child))) names.push(basename(child))
  }
  for (const names of Object.values(parents)) names.sort()
  return { roots, parents }
}

let stopAll: () => Promise<void> = async () => {}

export default function activate(orca: OrcaWorkerApi): void {
  const cache = new Map<string, Promise<Built>>()
  let watchers: FSWatcher[] = []
  let watchedKey: string | null = null
  let watchedProject: string | null = null
  let watchedPaths = ''
  let timer: ReturnType<typeof setTimeout> | null = null

  void Promise.all(OLD_KEYS.map((key) => orca.storage.delete(key))).catch(() => undefined)

  const hidden = async (): Promise<Record<string, number>> =>
    ((await orca.storage.get(HIDDEN)) as Record<string, number> | null) ?? {}
  const intended = async (): Promise<Record<string, number>> =>
    ((await orca.storage.get(INTENDED)) as Record<string, number> | null) ?? {}
  const marks = async () => ({ hidden: await hidden(), intended: await intended() })

  async function workspaceOf(input: WorkspaceInput): Promise<ViewWorkspace> {
    const none: ViewWorkspace = { id: null, name: null, path: null, repoRoot: null, remote: false }
    let id = input.workspaceId
    if (id === undefined) id = (await orca.host.call('workspace.readContext'))?.workspaceId ?? null
    if (!id) return none
    const row = (await orca.host.call('workspace.list')).workspaces.find((w) => w.id === id)
    if (!row) return { ...none, id }
    // hostId: `local`, `ssh:…`, `runtime:…`, or null for a folder recorded on this machine.
    const remote = row.hostId !== null && row.hostId !== 'local'
    return { id, name: row.name, path: remote ? null : row.path, repoRoot: null, remote }
  }

  function scan(project: string | null): Promise<Built> {
    return (async () => {
      const started = Date.now()
      const inventory = await buildInventory({ env: runtime.env(), project })
      return { inventory, ms: Date.now() - started, signature: signature(inventory) }
    })()
  }

  function remember(key: string, pending: Promise<Built>): void {
    cache.delete(key)
    cache.set(key, pending)
    pending.catch(() => cache.delete(key))
    while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string)
  }

  function closeWatchers(): void {
    for (const w of watchers) w.close()
    watchers = []
    if (timer) clearTimeout(timer)
    timer = null
  }

  /** After a change on disk: drop other workspaces' scans, rescan this one, tell the panels if it differs. */
  async function onDiskChange(): Promise<void> {
    const key = watchedKey
    if (key === null) return
    const before = cache.get(key)
    for (const other of [...cache.keys()]) if (other !== key) cache.delete(other)
    const next = scan(watchedProject)
    try {
      const [old, fresh] = await Promise.all([before?.catch(() => null) ?? null, next])
      remember(key, next)
      if (old?.signature !== fresh.signature) {
        follow(key, watchedProject, fresh.inventory)
        orca.panels.post('inventory.changed', { at: Date.now() })
      }
    } catch (error) {
      orca.log(`rescan failed: ${errorText(error)}`)
    }
  }

  /** Watches the roots of the inventory the panel looks at now. */
  function follow(key: string, project: string | null, inv: Inventory): void {
    const plan = watchPlan(inv)
    const planKey = JSON.stringify(plan)
    if (key === watchedKey && planKey === watchedPaths) return
    closeWatchers()
    watchedKey = key
    watchedProject = project
    watchedPaths = planKey
    const changed = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void onDiskChange(), runtime.debounceMs)
    }
    const add = (path: string, recursive: boolean, names?: string[]) => {
      try {
        const w = watch(path, { recursive }, (_event, file) => {
          if (!names || (file !== null && names.includes(String(file)))) changed()
        })
        w.on('error', (error) => orca.log(`watch ${path}: ${errorText(error)}`))
        watchers.push(w)
      } catch (error) {
        orca.log(`watch ${path}: ${errorText(error)}`)
      }
    }
    for (const path of plan.roots) add(path, true)
    for (const [path, names] of Object.entries(plan.parents)) add(path, false, names)
  }

  /** The inventory for a project folder (null: global only), from the cache when it has one. */
  function builtFor(project: string | null, refresh = false): Promise<Built> {
    const key = project ?? ''
    let pending = refresh ? undefined : cache.get(key)
    if (!pending) {
      pending = scan(project)
      remember(key, pending)
    }
    return pending
  }

  /** The inventory of the workspace the panel looks at; the watchers follow it. */
  async function current(input: WorkspaceInput, refresh = false): Promise<Built & { workspace: ViewWorkspace }> {
    const workspace = await workspaceOf(input)
    const built = await builtFor(workspace.path, refresh)
    follow(workspace.path ?? '', workspace.path, built.inventory)
    return { ...built, workspace: { ...workspace, repoRoot: built.inventory.project?.repoRoot ?? null } }
  }

  // The load log: kept in memory, written to storage a moment after it changes.
  let log: UsageLog = emptyLog(runtime.now())
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const ready = orca.storage
    .get(USAGE)
    .then(async (stored) => {
      log = parseLog(stored, runtime.now())
      if (stored === null) await orca.storage.set(USAGE, log)
    })
    .catch((error) => orca.log(`load log: ${errorText(error)}`))

  async function save(): Promise<void> {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    await orca.storage.set(USAGE, log)
    orca.panels.post('usage.changed', { at: runtime.now() })
  }

  function changed(next: UsageLog): void {
    if (next === log) return
    log = next
    if (!saveTimer) saveTimer = setTimeout(() => void save().catch((error) => orca.log(`save log: ${errorText(error)}`)), runtime.saveMs)
  }

  /** The folder an agent ran in: hooks name a worktree `<repo-id>::<path>`, other ids are looked up. */
  async function projectOf(workspaceId: string | null): Promise<string | null> {
    if (!workspaceId) return null
    const cut = workspaceId.indexOf('::')
    if (cut !== -1 && isAbsolute(workspaceId.slice(cut + 2))) return workspaceId.slice(cut + 2)
    const row = (await orca.host.call('workspace.list')).workspaces.find((w) => w.id === workspaceId)
    return row && (row.hostId === null || row.hostId === 'local') ? row.path : null
  }

  async function onToolCall(call: ToolCall & { workspaceId: string | null }): Promise<void> {
    await ready
    if (!isAgent(call.agent)) return
    const agent = call.agent
    const at = runtime.now()
    changed(noteSeen(log, agent, at))
    const load = classify(call)
    if (!load) return
    const project = await projectOf(call.workspaceId)
    const events: LoadEvent[] = []
    if (load.via === 'tool') {
      events.push({ at, agent, skill: load.skill, via: 'tool', path: null, project, match: null })
    } else {
      // A read counts only when it is a skill the inventory knows: not every SKILL.md is a load.
      const { inventory } = await builtFor(project)
      for (const raw of load.paths) {
        const path = absolutePath(raw, runtime.env().home, project)
        const found = path === null ? null : matchRead(inventory, agent, path)
        if (found) events.push({ at, agent, skill: found.inst.name, via: 'read', path: found.inst.id, project, match: found.match })
      }
    }
    let next = log
    for (const e of events) next = recordLoad(next, e)
    changed(next)
  }

  // Observe only: return at once, so Orca never waits on the scan a read may need.
  orca.hooks.on('agent.tool.after', (event) => {
    void onToolCall(event).catch((error) => orca.log(`tool call: ${errorText(error)}`))
  })

  orca.panels.handle('usage.get', async () => {
    await ready
    return summarize(log)
  })

  orca.panels.handle('usage.clear', async () => {
    await ready
    log = emptyLog(runtime.now())
    await save()
    return { ok: true as const }
  })

  orca.panels.handle('inventory.get', async (input) => {
    const { inventory, ms, workspace } = await current(input ?? {}, input?.refresh === true)
    return buildSnapshot(inventory, workspace, ms, await marks())
  })

  orca.panels.handle('skill.detail', async (input) => {
    const { inventory } = await current(input)
    return buildDetail(inventory, input.name, await marks())
  })

  orca.panels.handle('skill.file', async (input): Promise<FileContent> => {
    const { inventory } = await current(input)
    const inst = inventory.installations[input.id]
    if (!inst?.realPath) fail('invalid_params', 'unknown or unreadable installation')
    const dir = inst.kind === 'dir' ? inst.realPath : dirname(inst.realPath)
    const file = input.file ?? (inst.kind === 'dir' ? 'SKILL.md' : basename(inst.realPath))
    try {
      return { id: input.id, ...(await readSkillFile(dir, file)) }
    } catch (error) {
      const code = (error as { code?: string }).code
      fail(code === 'invalid_params' ? code : 'action_failed', errorText(error))
    }
  })

  async function targets(workspaceId: string | null | undefined): Promise<Target[]> {
    const { agents } = await orca.host.call('agents.list', workspaceId ? { workspaceId } : undefined)
    return agents
      .filter((a) => a.terminalId !== null)
      .map((a) => ({
        terminalId: a.terminalId as string,
        agent: a.agent !== null && isAgent(a.agent) ? a.agent : null,
        kind: a.agent,
        title: a.title,
        state: a.state,
        // `blocked` may be a permission prompt: text typed there would answer it.
        ready: a.state === 'waiting' || a.state === 'done'
      }))
  }

  orca.panels.handle('agents.get', async (input) => {
    try {
      return { agents: await targets(input?.workspaceId) }
    } catch (error) {
      orca.log(`agents: ${errorText(error)}`)
      return { agents: [] }
    }
  })

  orca.panels.handle('skills.insert', async (input) => {
    if (!Array.isArray(input.names) || input.names.length === 0) fail('invalid_params', 'no skills picked')
    // Asked again now: the agent may have started working since the panel listed it.
    const target = (await targets(input.workspaceId)).find((a) => a.terminalId === input.terminalId)
    if (!target) fail('invalid_params', 'no such agent in this workspace')
    if (!target.ready) fail('action_failed', 'the agent is busy')
    const { inventory } = await current(input)
    const { text, skipped } = insertText(inventory, target.agent, input.names)
    if (text === '') fail('invalid_params', 'none of these skills can be named')
    const { accepted } = await orca.host.call('terminal.sendText', { terminalId: target.terminalId, text, enter: false })
    if (!accepted) fail('action_failed', 'Orca did not accept the text')
    return { text, skipped }
  })

  orca.panels.handle('problem.hide', async ({ key, hidden: hide }) => {
    const all = await hidden()
    if (hide) all[key] = Date.now()
    else delete all[key]
    await orca.storage.set(HIDDEN, capHidden(all))
    orca.panels.post('inventory.changed', { at: Date.now() })
    return { ok: true as const }
  })

  orca.panels.handle('problem.intend', async ({ key, intended: intend }) => {
    const all = await intended()
    if (intend) all[key] = Date.now()
    else delete all[key]
    await orca.storage.set(INTENDED, capHidden(all))
    orca.panels.post('inventory.changed', { at: Date.now() })
    return { ok: true as const }
  })

  stopAll = async () => {
    closeWatchers()
    if (saveTimer) await save().catch(() => undefined)
  }
}

export async function deactivate(): Promise<void> {
  await stopAll()
}
