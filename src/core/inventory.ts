// Builds the whole inventory: which agents are installed, which folders each reads, what is on disk,
// what each agent ends up loading, the matrix rows and the problems. Read only.
import { join } from 'node:path'
import { AGENTS } from './agents/index.ts'
import type { AgentAdapter, AgentId, AgentSettings, AgentView, Installation, Inventory, ProjectInfo, RootView, ScanContext, SkillRow, TurnedOff } from './model.ts'
import { exists, projectInfo } from './paths.ts'
import { findProblems } from './problems.ts'
import { buildCells, resolveAgent, type Candidate } from './resolve.ts'
import { accepts, readInstallation, scanRoot, type RootScan } from './scan.ts'

async function detect(adapter: AgentAdapter, ctx: ScanContext): Promise<string | null> {
  for (const signal of adapter.signals(ctx.env)) {
    if (await exists(signal)) return signal
  }
  return null
}

/** The adapter's roots without repeats (the first, higher-priority occurrence stays). */
function uniqueRoots(adapter: AgentAdapter, ctx: ScanContext, project: ProjectInfo | null) {
  const seen = new Set<string>()
  return adapter.roots(ctx, project).filter((root) => {
    if (seen.has(root.path)) return false
    seen.add(root.path)
    return true
  })
}

export async function buildInventory(ctx: ScanContext, adapters: readonly AgentAdapter[] = AGENTS): Promise<Inventory> {
  const project = ctx.project === null ? null : await projectInfo(ctx.project)
  const scans = new Map<string, Promise<RootScan>>()
  const scan = (path: string): Promise<RootScan> => {
    let pending = scans.get(path)
    if (!pending) {
      pending = scanRoot(path)
      scans.set(path, pending)
    }
    return pending
  }

  const plans = await Promise.all(
    adapters.map(async (adapter) => {
      const signal = await detect(adapter, ctx)
      const roots = uniqueRoots(adapter, ctx, project)
      const trusted = project && adapter.trusted ? await adapter.trusted(ctx, project) : true
      const settings: AgentSettings | null = adapter.settings ? await adapter.settings(ctx, project).catch(() => null) : null
      const views: RootView[] = await Promise.all(
        roots.map(async (root) => ({ ...root, exists: (await scan(root.path)).exists, skipped: root.needsTrust && !trusted ? ('untrusted' as const) : null }))
      )
      return { adapter, signal, views, settings }
    })
  )

  // Every entry of every root, read once; ids are the paths agents see.
  const installs: Record<string, Installation> = {}
  const hashes = new Map<string, Promise<string>>()
  for (const [path, pending] of scans) {
    const result = await pending
    for (const found of result.found) {
      const id = join(path, ...found.segments)
      if (!installs[id]) installs[id] = await readInstallation(path, found, hashes)
    }
  }

  const acceptedBy = new Map<string, Set<AgentId>>()
  const untrusted = new Map<AgentId, string[]>()
  const brokenFor = new Map<string, Set<AgentId>>() // skill name -> agents with a broken link of that name
  const scopeOf = new Map<string, 'global' | 'project'>()
  const agents: AgentView[] = []
  for (const { adapter, signal, views, settings } of plans) {
    const candidates: Candidate[] = []
    const disabled: Record<string, TurnedOff[]> = {}
    for (const root of views) {
      const result = await scan(root.path)
      for (const found of result.found) {
        if (!accepts(root.rule, found)) continue
        const id = join(root.path, ...found.segments)
        if (root.scope === 'global' || !scopeOf.has(id)) scopeOf.set(id, root.scope)
        if (root.skipped === 'untrusted') {
          if (signal !== null) untrusted.set(adapter.id, [...(untrusted.get(adapter.id) ?? []), id])
          continue
        }
        const inst = installs[id]
        // A copy the agent's settings turn off is listed by its root but never loads.
        const by = inst && inst.status !== 'broken-link' && settings ? settings.off(inst) : null
        if (inst && by !== null) (disabled[inst.name] ??= []).push({ id, by })
        else candidates.push({ id, root: root.path, hidden: found.hidden })
        if (signal === null) continue
        const set = acceptedBy.get(id) ?? new Set<AgentId>()
        set.add(adapter.id)
        acceptedBy.set(id, set)
        if (inst?.status === 'broken-link') {
          const agentsWithBroken = brokenFor.get(inst.name) ?? new Set<AgentId>()
          agentsWithBroken.add(adapter.id)
          brokenFor.set(inst.name, agentsWithBroken)
        }
      }
    }
    agents.push({
      id: adapter.id,
      label: adapter.label,
      verified: adapter.verified,
      resolution: adapter.resolution,
      warnsOnCollision: adapter.warnsOnCollision,
      sameRootOrder: adapter.sameRootOrder ?? 'sorted',
      detected: signal !== null,
      signal,
      roots: views,
      skills: resolveAgent(adapter.resolution, candidates, installs, {
        manualOnly: adapter.manualOnly,
        sameRootOrder: adapter.sameRootOrder
      }),
      settingsFiles: settings?.files ?? [],
      disabled
    })
  }

  const byName = new Map<string, string[]>()
  for (const inst of Object.values(installs)) byName.set(inst.name, [...(byName.get(inst.name) ?? []), inst.id])
  const skills: SkillRow[] = [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, ids]) => {
      const scopes = new Set(ids.map((id) => scopeOf.get(id) ?? 'global'))
      const described = ids.map((id) => installs[id]).find((inst) => inst?.description)
      return {
        name,
        description: described?.description ?? null,
        scope: scopes.size > 1 ? 'both' : scopes.has('project') ? 'project' : 'global',
        installations: ids,
        versions: new Set(ids.map((id) => installs[id]?.hash).filter((h) => h)).size,
        cells: buildCells(name, agents, installs, brokenFor.get(name) ?? new Set())
      }
    })

  return {
    generatedAt: new Date().toISOString(),
    home: ctx.env.home,
    project,
    agents,
    installations: installs,
    skills,
    problems: findProblems({ agents, installs, acceptedBy, untrusted })
  }
}
