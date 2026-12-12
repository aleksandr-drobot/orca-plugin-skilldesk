// Problems the person chose to hide. A hide is tied to the content it is about: any change to the
// installations a problem names (a new hash, a fixed link) gives it a new key and shows it again.
import { createHash } from 'node:crypto'
import type { Installation, Problem } from './model.ts'

export function problemKey(problem: Problem, installs: Readonly<Record<string, Installation>>): string {
  const parts = [...problem.installations].sort().map((id) => `${id}@${installs[id]?.hash ?? installs[id]?.status ?? '-'}`)
  const text = [problem.kind, problem.skill ?? '', [...problem.agents].sort().join(','), parts.join(';')].join('|')
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** At most `max` hides, the newest kept. */
export function capHidden(hidden: Record<string, number>, max = 500): Record<string, number> {
  const entries = Object.entries(hidden)
  if (entries.length <= max) return hidden
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, max))
}
