// SkillDesk core from a terminal, without Orca: `node src/cli.ts scan [--project <dir>] [--json] [--matrix] [--all]`.
// Read only. Node 22.18+ runs this file directly (type stripping).
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { buildInventory } from './core/inventory.ts'
import type { Cell, Inventory, Problem } from './core/model.ts'
import { tildify } from './core/paths.ts'

type Options = { project: string | null; json: boolean; matrix: boolean; all: boolean }

function parseArgs(argv: string[]): { command: string; options: Options } {
  const [command = 'help', ...rest] = argv
  const options: Options = { project: null, json: false, matrix: false, all: false }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg === '--json') options.json = true
    else if (arg === '--matrix') options.matrix = true
    else if (arg === '--all') options.all = true
    else if (arg === '--project') options.project = resolve(rest[++i] ?? '.')
    else throw new Error(`unknown option ${arg}`)
  }
  return { command, options }
}

function symbol(cell: Cell | undefined): string {
  if (!cell) return ' '
  if (cell.state === 'absent') return '·'
  if (cell.state === 'broken') return '✕'
  let s = '●'
  if (cell.viaLink) s += '↗'
  if (cell.multiple) s += '²'
  if (cell.manualOnly) s += 'ᵐ'
  if (cell.diverged) s += '≠'
  if (cell.unstable) s += '?'
  if (cell.redundant) s += '+'
  if (cell.shadowing) s += '!'
  return s
}

const PROBLEM_TEXT: Record<Problem['kind'], string> = {
  'broken-link': 'link points to nothing',
  'invalid-skill': 'SKILL.md is missing parts',
  'name-mismatch': 'front matter name differs from the folder',
  'agents-disagree': 'agents load different versions',
  'duplicate-visible': 'agent lists two skills with this name',
  collision: 'a copy with other content is shadowed',
  'redundant-path': 'agent reaches the same files twice',
  'hidden-loaded': 'loaded from a hidden folder',
  'unstable-winner': 'agent picks one of these at random on each start',
  unread: 'no installed agent reads it',
  'untrusted-project': 'project skills ignored: project not trusted'
}

function report(inv: Inventory, matrix: boolean, all: boolean): string {
  const t = (p: string): string => tildify(inv.home, p)
  const lines: string[] = []
  const project = inv.project ? ` · project ${t(inv.project.path)}${inv.project.repoRoot ? ` (repo ${t(inv.project.repoRoot)})` : ''}` : ''
  lines.push(`SkillDesk inventory · home ${t(inv.home)}${project}`, '', 'Agents')
  for (const agent of inv.agents) {
    const count = Object.keys(agent.skills).length
    const roots = agent.roots
      .filter((r) => r.exists)
      .map((r) => `${t(r.path)}${r.skipped ? ' (untrusted)' : ''}`)
      .join(', ')
    const skills = agent.detected ? `${String(count).padStart(4)} skills` : '   - skills'
    lines.push(`  ${agent.id.padEnd(12)} ${agent.detected ? 'detected' : 'absent  '} ${skills}  [${agent.verified}]  ${roots}`)
  }
  const shown = all ? inv.problems : inv.problems.filter((p) => p.severity !== 'info')
  const folded = inv.problems.length - shown.length
  lines.push('', `Problems (${inv.problems.length}${folded ? `, ${folded} info folded: --all shows them` : ''})`)
  if (folded) {
    const byKind = new Map<string, Map<string, number>>()
    for (const p of inv.problems) {
      if (p.severity !== 'info') continue
      const agents = byKind.get(p.kind) ?? new Map<string, number>()
      for (const a of p.agents.length ? p.agents : ['-']) agents.set(a, (agents.get(a) ?? 0) + 1)
      byKind.set(p.kind, agents)
    }
    for (const [kind, agents] of byKind) {
      const total = inv.problems.filter((p) => p.kind === kind).length
      const per = [...agents].map(([a, n]) => (a === '-' ? `${n}` : `${a} ${n}`)).join(', ')
      lines.push(`  info    ${kind.padEnd(17)} ×${String(total).padEnd(4)} ${per.padEnd(28)} ${PROBLEM_TEXT[kind as Problem['kind']]}`)
    }
  }
  for (const p of shown) {
    const where = p.installations.map((id) => {
      const inst = inv.installations[id]
      const target = inst?.status === 'broken-link' && inst.detail ? ` → ${t(inst.detail)}` : ''
      return `${t(id)}${target}`
    })
    lines.push(`  ${p.severity.padEnd(7)} ${p.kind.padEnd(17)} ${(p.skill ?? '-').padEnd(28)} ${p.agents.join(',').padEnd(16)} ${PROBLEM_TEXT[p.kind]}`)
    for (const w of where.slice(0, 6)) lines.push(`${' '.repeat(10)}${w}`)
    if (where.length > 6) lines.push(`${' '.repeat(10)}… ${where.length - 6} more`)
  }
  if (matrix) {
    const detected = inv.agents.filter((a) => a.detected)
    lines.push('', `Matrix (${inv.skills.length} skills)   ● loads  · absent  ✕ broken  ↗ via link  ² listed twice  ᵐ explicit call only  ≠ versions differ  ? random winner  + same files twice  ! shadows a copy`)
    lines.push(`  ${'skill'.padEnd(36)} ${'scope'.padEnd(8)} ${detected.map((a) => a.id.slice(0, 8).padEnd(9)).join('')}`)
    for (const row of inv.skills) {
      lines.push(`  ${row.name.slice(0, 35).padEnd(36)} ${row.scope.padEnd(8)} ${detected.map((a) => symbol(row.cells[a.id]).padEnd(9)).join('')}`)
    }
  }
  return lines.join('\n')
}

async function main(): Promise<void> {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command !== 'scan') {
    process.stdout.write('Usage: node src/cli.ts scan [--project <dir>] [--json] [--matrix] [--all]\n')
    process.exitCode = command === 'help' ? 0 : 2
    return
  }
  const inventory = await buildInventory({ env: { home: homedir(), vars: process.env }, project: options.project })
  process.stdout.write(options.json ? `${JSON.stringify(inventory, null, 2)}\n` : `${report(inventory, options.matrix, options.all)}\n`)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 1
})
