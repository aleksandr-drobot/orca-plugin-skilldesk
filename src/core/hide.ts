// Problems the person chose to hide, two ways. A hide is tied to the content it is about: any change
// to the installations a problem names (a new hash, a fixed link) gives it a new key and shows it
// again. A mark "intended" is tied only to which copies and agents it is about: updating the files
// keeps it, a copy or an agent coming or going shows the problem again.
import { createHash } from 'node:crypto'
import type { Installation, Problem } from './model.ts'

function digest(parts: string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16)
}

export function problemKey(problem: Problem, installs: Readonly<Record<string, Installation>>): string {
  const parts = [...problem.installations].sort().map((id) => `${id}@${installs[id]?.hash ?? installs[id]?.status ?? '-'}`)
  return digest([problem.kind, problem.skill ?? '', [...problem.agents].sort().join(','), parts.join(';')])
}

/** The key a mark "intended" is stored under: the problem's kind, skill, agents and paths, not their content. */
export function intentKey(problem: Problem): string {
  return digest(['intended', problem.kind, problem.skill ?? '', [...problem.agents].sort().join(','), [...problem.installations].sort().join(';')])
}

/** At most `max` hides, the newest kept. */
export function capHidden(hidden: Record<string, number>, max = 500): Record<string, number> {
  const entries = Object.entries(hidden)
  if (entries.length <= max) return hidden
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, max))
}
