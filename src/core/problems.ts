// The problems Overview lists, derived from the inventory. Structured only: the panel and the CLI
// word them in their own language.
import type { AgentId, AgentView, Installation, Problem } from './model.ts'

export type ProblemInput = {
  agents: readonly AgentView[]
  installs: Readonly<Record<string, Installation>>
  /** For each installation, the detected agents whose roots list it (trust-skipped roots excluded). */
  acceptedBy: ReadonlyMap<string, ReadonlySet<AgentId>>
  /** Installations in roots an agent skips because it does not trust the project. */
  untrusted: ReadonlyMap<AgentId, readonly string[]>
}

const SEVERITY = { error: 0, warning: 1, info: 2 } as const

export function findProblems(input: ProblemInput): Problem[] {
  const { installs, acceptedBy } = input
  const agents = input.agents.filter((a) => a.detected)
  const problems: Problem[] = []
  const loadedBy = new Map<string, Set<AgentId>>()
  const touched = new Set<string>()
  for (const agent of agents) {
    for (const skill of Object.values(agent.skills)) {
      for (const id of skill.visible) {
        const set = loadedBy.get(id) ?? new Set<AgentId>()
        set.add(agent.id)
        loadedBy.set(id, set)
      }
      for (const id of [...skill.visible, ...skill.shadowed, ...skill.redundant]) touched.add(id)
    }
  }

  for (const inst of Object.values(installs)) {
    const by = [...(acceptedBy.get(inst.id) ?? [])]
    if (inst.status === 'broken-link') {
      if (by.length > 0) problems.push({ kind: 'broken-link', severity: 'error', skill: inst.name, agents: by, installations: [inst.id] })
      continue
    }
    if (inst.status === 'invalid' || inst.status === 'unreadable') {
      if (by.length > 0) problems.push({ kind: 'invalid-skill', severity: 'error', skill: inst.name, agents: by, installations: [inst.id] })
    }
    const loaders = [...(loadedBy.get(inst.id) ?? [])]
    if (inst.kind === 'dir' && inst.frontmatter.name !== null && inst.frontmatter.name !== inst.folderName && loaders.length > 0) {
      problems.push({ kind: 'name-mismatch', severity: 'warning', skill: inst.name, agents: loaders, installations: [inst.id] })
    }
    if (!touched.has(inst.id) && by.length === 0 && ![...input.untrusted.values()].some((ids) => ids.includes(inst.id))) {
      problems.push({ kind: 'unread', severity: 'info', skill: inst.name, agents: [], installations: [inst.id] })
    }
  }

  const names = new Set(agents.flatMap((a) => Object.keys(a.skills)))
  for (const name of names) {
    const loading = agents.filter((a) => a.skills[name])
    const contents = new Map<string, string>() // hash -> an installation with it
    for (const agent of loading) {
      for (const id of agent.skills[name]?.visible ?? []) contents.set(installs[id]?.hash ?? id, id)
    }
    const signatures = new Set(loading.map((a) => (a.skills[name]?.visible ?? []).map((id) => installs[id]?.hash ?? id).join('|')))
    if (signatures.size > 1 && contents.size > 1) {
      problems.push({ kind: 'agents-disagree', severity: 'warning', skill: name, agents: loading.map((a) => a.id), installations: [...contents.values()] })
    }
    for (const agent of loading) {
      const skill = agent.skills[name]
      if (!skill) continue
      if (skill.visible.length > 1) {
        problems.push({ kind: 'duplicate-visible', severity: 'warning', skill: name, agents: [agent.id], installations: skill.visible })
      }
      if (skill.shadowed.length > 0) {
        problems.push({ kind: 'collision', severity: agent.warnsOnCollision ? 'warning' : 'info', skill: name, agents: [agent.id], installations: [skill.winner, ...skill.shadowed] })
      }
      if (skill.redundant.length > 0) {
        problems.push({ kind: 'redundant-path', severity: 'info', skill: name, agents: [agent.id], installations: [skill.winner, ...skill.redundant] })
      }
      if (skill.contenders.length > 0) {
        problems.push({ kind: 'unstable-winner', severity: 'warning', skill: name, agents: [agent.id], installations: [skill.winner, ...skill.contenders] })
      }
      if (skill.viaHidden.length > 0) {
        problems.push({ kind: 'hidden-loaded', severity: 'warning', skill: name, agents: [agent.id], installations: skill.viaHidden })
      }
    }
  }

  for (const [agent, ids] of input.untrusted) {
    if (ids.length > 0) problems.push({ kind: 'untrusted-project', severity: 'info', skill: null, agents: [agent], installations: [...ids] })
  }

  return problems.sort(
    (a, b) =>
      SEVERITY[a.severity] - SEVERITY[b.severity] ||
      a.kind.localeCompare(b.kind) ||
      (a.skill ?? '').localeCompare(b.skill ?? '') ||
      a.agents.join().localeCompare(b.agents.join())
  )
}
