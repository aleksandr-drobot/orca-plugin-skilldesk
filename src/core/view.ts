// Turns an inventory into what the panel draws: a compact snapshot (the full inventory is too large
// for one render) and, on demand, the detail of one skill.
import type { DetailAgent, DetailInstall, SkillDetail, Snapshot, ViewAgent, ViewProblem, ViewRoot, ViewSkill, ViewWorkspace } from '../protocol.ts'
import { listFiles } from './files.ts'
import { intentKey, problemKey } from './hide.ts'
import type { AgentView, Inventory, Problem } from './model.ts'

const RANK = { error: 0, warning: 1, info: 2 } as const

function roots(agent: AgentView): ViewRoot[] {
  return agent.roots.map((r) => ({ path: r.path, exists: r.exists, scope: r.scope, untrusted: r.skipped === 'untrusted' }))
}

/** Problems the person hid (by `key`) or marked intended (by `intentKey`). */
export type Marks = { hidden: Readonly<Record<string, number>>; intended: Readonly<Record<string, number>> }

const NO_MARKS: Marks = { hidden: {}, intended: {} }

export function viewProblems(inv: Inventory, marks: Marks = NO_MARKS): ViewProblem[] {
  return inv.problems.map((p: Problem) => {
    const key = problemKey(p, inv.installations)
    const intent = intentKey(p)
    const intended = intent in marks.intended
    return { key, kind: p.kind, severity: p.severity, skill: p.skill, agents: p.agents, paths: p.installations, hidden: key in marks.hidden || intended, intentKey: intent, intended }
  })
}

export function buildSnapshot(inv: Inventory, workspace: ViewWorkspace, ms: number, marks: Marks = NO_MARKS): Snapshot {
  const problems = viewProblems(inv, marks)
  const bySkill = new Map<string, ViewProblem[]>()
  for (const p of problems) {
    if (p.skill === null || p.hidden) continue
    bySkill.set(p.skill, [...(bySkill.get(p.skill) ?? []), p])
  }
  const agents: ViewAgent[] = inv.agents.map((a) => ({
    id: a.id,
    label: a.label,
    verified: a.verified,
    detected: a.detected,
    skills: a.detected ? Object.keys(a.skills).length : 0,
    roots: roots(a)
  }))
  const skills: ViewSkill[] = inv.skills.map((row) => {
    const own = bySkill.get(row.name) ?? []
    const worst = own.reduce<ViewProblem['severity'] | null>((w, p) => (w === null || RANK[p.severity] < RANK[w] ? p.severity : w), null)
    return {
      name: row.name,
      description: row.description && row.description.length > 400 ? `${row.description.slice(0, 399)}…` : row.description,
      scope: row.scope,
      versions: row.versions,
      installs: row.installations.length,
      cells: row.cells,
      severity: worst,
      problems: own.length
    }
  })
  return { generatedAt: inv.generatedAt, ms, home: inv.home, workspace, agents, skills, problems }
}

/** The installation most detected agents load under this name; ties go to the first agent. */
function mainInstall(inv: Inventory, name: string): string | null {
  const votes = new Map<string, number>()
  for (const agent of inv.agents) {
    const winner = agent.detected ? agent.skills[name]?.winner : undefined
    if (winner) votes.set(winner, (votes.get(winner) ?? 0) + 1)
  }
  let best: string | null = null
  for (const [id, count] of votes) if (best === null || count > (votes.get(best) ?? 0)) best = id
  return best ?? inv.skills.find((s) => s.name === name)?.installations.find((id) => inv.installations[id]?.status !== 'broken-link') ?? null
}

export async function buildDetail(inv: Inventory, name: string, marks: Marks = NO_MARKS): Promise<SkillDetail | null> {
  const row = inv.skills.find((s) => s.name === name)
  if (!row) return null
  const scopeOf = (id: string): 'global' | 'project' => {
    const inst = inv.installations[id]
    const root = inv.agents.flatMap((a) => a.roots).find((r) => r.path === inst?.root)
    return root?.scope ?? 'global'
  }
  const installs: DetailInstall[] = await Promise.all(
    row.installations.map(async (id) => {
      const inst = inv.installations[id]
      if (!inst) throw new Error(`unknown installation ${id}`)
      // A Pi root-level markdown skill is one file: list it by its own name.
      const single = inst.kind === 'md-file' && inst.realPath ? [inst.realPath.split('/').pop() ?? ''] : []
      const listing = inst.kind === 'dir' && inst.realPath ? await listFiles(inst.realPath) : { files: single, truncated: false }
      return {
        id,
        root: inst.root,
        scope: scopeOf(id),
        kind: inst.kind,
        status: inst.status,
        detail: inst.detail,
        linkChain: inst.linkChain,
        realPath: inst.realPath,
        hash: inst.hash,
        modifiedAt: inst.modifiedAt,
        hidden: inst.hidden,
        frontmatterName: inst.frontmatter.name,
        disableModelInvocation: inst.frontmatter.disableModelInvocation,
        codexManualOnly: inst.codexManualOnly,
        files: listing.files,
        filesTruncated: listing.truncated
      }
    })
  )
  const agents: DetailAgent[] = inv.agents
    .filter((a) => a.detected)
    .map((a) => {
      const skill = a.skills[name]
      const cell = row.cells[a.id]
      return {
        id: a.id,
        label: a.label,
        state: cell?.state ?? 'absent',
        winner: skill?.winner ?? null,
        visible: skill?.visible ?? [],
        shadowed: skill?.shadowed ?? [],
        redundant: skill?.redundant ?? [],
        contenders: skill?.contenders ?? [],
        viaHidden: skill?.viaHidden ?? [],
        manualOnly: cell?.manualOnly ?? false,
        off: a.disabled[name] ?? [],
        roots: roots(a)
      }
    })
  const problems = viewProblems(inv, marks).filter((p) => p.skill === name)
  return {
    name,
    description: row.description,
    home: inv.home,
    installs,
    agents,
    problems: problems.sort((a, b) => RANK[a.severity] - RANK[b.severity]),
    main: mainInstall(inv, name)
  }
}
