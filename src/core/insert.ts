// The line SkillDesk types into an agent's input so the agent uses the skills a person picked.
// One line, no Enter: the person adds the task and sends it.
import { join } from 'node:path'
import type { AgentId, Inventory } from './model.ts'

export const MAX_INSERT = 12

/** No control characters: a newline in an agent's input would send the message. */
const SAFE = /^[^\u0000-\u001f\u007f]+$/

/** The file of `name` that `agent` loads, or the one most detected agents load when it has none. */
export function skillFile(inv: Inventory, agent: AgentId | null, name: string): string | null {
  const own = agent ? inv.agents.find((a) => a.id === agent)?.skills[name]?.winner : undefined
  const votes = new Map<string, number>()
  for (const a of inv.agents) {
    const winner = a.detected ? a.skills[name]?.winner : undefined
    if (winner) votes.set(winner, (votes.get(winner) ?? 0) + 1)
  }
  const common = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0]
  const inst = inv.installations[own ?? common ?? '']
  if (!inst || inst.status === 'broken-link') return null
  return inst.kind === 'dir' ? join(inst.id, 'SKILL.md') : inst.id
}

/** `Use these skills for this task: a (/path/SKILL.md), b (…). ` and the names left out as unknown or unsafe. */
export function insertText(inv: Inventory, agent: AgentId | null, names: readonly string[]): { text: string; skipped: string[] } {
  const parts: string[] = []
  const skipped: string[] = []
  for (const name of [...new Set(names)].slice(0, MAX_INSERT)) {
    const file = skillFile(inv, agent, name)
    if (file && SAFE.test(name) && SAFE.test(file)) parts.push(`${name} (${file})`)
    else skipped.push(name)
  }
  return { text: parts.length > 0 ? `Use these skills for this task: ${parts.join(', ')}. ` : '', skipped }
}
