// What each agent ends up loading, and the matrix cells built from it.
import type { AgentId, AgentSkill, AgentView, Cell, Installation, Resolution } from './model.ts'

/** An installation an agent's root accepts, in that agent's priority order. */
export type Candidate = { id: string; root: string; hidden: boolean }

export type ResolveOptions = {
  manualOnly?: (inst: Installation) => boolean
  sameRootOrder?: 'sorted' | 'random'
}

/**
 * Applies one agent's rules to its candidates (roots in priority order, entries sorted inside a root):
 * the same real path counts once, then `first-wins` keeps the first name and `all-visible` keeps all.
 * Broken links and unreadable folders never load.
 */
export function resolveAgent(
  resolution: Resolution,
  candidates: readonly Candidate[],
  installs: Readonly<Record<string, Installation>>,
  options: ResolveOptions = {}
): Record<string, AgentSkill> {
  const manualOnly = options.manualOnly ?? (() => false)
  const winnerRoot = new Map<string, string>() // skill name -> root of its winner
  const byName = new Map<string, AgentSkill>()
  const loadedReal = new Map<string, string>() // real path -> skill name it loaded under
  for (const { id, root, hidden } of candidates) {
    const inst = installs[id]
    if (!inst || inst.status === 'broken-link' || inst.status === 'unreadable') continue
    const real = inst.realPath ?? id
    const sameFiles = loadedReal.get(real)
    if (sameFiles !== undefined) {
      const owner = byName.get(sameFiles)
      if (owner && !owner.visible.includes(id) && !owner.redundant.includes(id)) owner.redundant.push(id)
      continue
    }
    const entry = byName.get(inst.name)
    if (!entry) {
      byName.set(inst.name, {
        winner: id,
        visible: [id],
        shadowed: [],
        redundant: [],
        viaHidden: hidden ? [id] : [],
        manualOnly: manualOnly(inst) ? [id] : [],
        contenders: []
      })
      winnerRoot.set(inst.name, root)
      loadedReal.set(real, inst.name)
    } else if (resolution === 'all-visible') {
      entry.visible.push(id)
      if (hidden) entry.viaHidden.push(id)
      if (manualOnly(inst)) entry.manualOnly.push(id)
      loadedReal.set(real, inst.name)
    } else if (!entry.shadowed.includes(id)) {
      entry.shadowed.push(id)
      const differs = inst.hash !== (installs[entry.winner]?.hash ?? null)
      if (options.sameRootOrder === 'random' && winnerRoot.get(inst.name) === root && differs) entry.contenders.push(id)
    }
  }
  return Object.fromEntries(byName)
}

/** The hashes an agent loads under a name: its winner, or every visible copy under `all-visible`. */
function loadedHashes(skill: AgentSkill, installs: Readonly<Record<string, Installation>>): string[] {
  return skill.visible.map((id) => installs[id]?.hash ?? id)
}

/**
 * One cell per detected agent. `brokenFor` lists the agents whose roots hold a broken link with this
 * name. A cell is `diverged` when the agents that load the skill do not all load the same content.
 */
export function buildCells(
  name: string,
  agents: readonly AgentView[],
  installs: Readonly<Record<string, Installation>>,
  brokenFor: ReadonlySet<AgentId>
): Partial<Record<AgentId, Cell>> {
  const loaded = agents.filter((a) => a.detected && a.skills[name])
  const contents = new Set(loaded.flatMap((a) => loadedHashes(a.skills[name] as AgentSkill, installs)))
  const disagree = new Set(loaded.map((a) => loadedHashes(a.skills[name] as AgentSkill, installs).join('|'))).size > 1
  const cells: Partial<Record<AgentId, Cell>> = {}
  for (const agent of agents) {
    if (!agent.detected) continue
    const skill = agent.skills[name]
    if (!skill) {
      cells[agent.id] = {
        state: brokenFor.has(agent.id) ? 'broken' : 'absent',
        winner: null,
        viaLink: false,
        multiple: false,
        manualOnly: false,
        unstable: false,
        shadowing: false,
        redundant: false,
        diverged: false,
        off: (agent.disabled[name]?.length ?? 0) > 0
      }
      continue
    }
    cells[agent.id] = {
      state: 'loaded',
      winner: skill.winner,
      viaLink: (installs[skill.winner]?.linkChain.length ?? 1) > 1,
      multiple: skill.visible.length > 1,
      manualOnly: skill.manualOnly.includes(skill.winner),
      unstable: skill.contenders.length > 0,
      shadowing: skill.shadowed.length > 0,
      redundant: skill.redundant.length > 0,
      diverged: disagree && contents.size > 1,
      off: false
    }
  }
  return cells
}
