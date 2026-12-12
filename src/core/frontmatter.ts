// SKILL.md front matter: the few keys SkillDesk shows, read without a YAML dependency.
// Adapted from erom/orca-plugin-agent-skills `src/frontmatter.ts` (MIT, Copyright (c) 2026 Romain Ecarnot).

export type Frontmatter = {
  /** A block between two `---` lines opens the file. */
  present: boolean
  name: string | null
  description: string | null
  disableModelInvocation: boolean
}

const STRING_KEYS = ['name', 'description'] as const

function unquote(value: string): string {
  for (const quote of ['"', "'"]) {
    if (value.length >= 2 && value.startsWith(quote) && value.endsWith(quote)) return value.slice(1, -1)
  }
  return value
}

/** Reads `name`, `description` (inline, quoted, or a `>` / `|` block) and `disable-model-invocation`. */
export function parseFrontmatter(text: string): Frontmatter {
  const result: Frontmatter = { present: false, name: null, description: null, disableModelInvocation: false }
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines[0]?.trimEnd() !== '---') return result
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---')
  if (end === -1) return result
  result.present = true
  const block = lines.slice(1, end)
  for (let i = 0; i < block.length; i++) {
    const line = block[i] ?? ''
    if (line.startsWith('disable-model-invocation:')) {
      // A YAML boolean only: Pi checks `=== true`, so a quoted "true" does not count.
      result.disableModelInvocation = line.slice('disable-model-invocation:'.length).trim().toLowerCase() === 'true'
      continue
    }
    const key = STRING_KEYS.find((candidate) => line.startsWith(`${candidate}:`))
    if (!key) continue
    const value = line.slice(key.length + 1).trim()
    let parsed: string
    if (value.startsWith('>') || value.startsWith('|')) {
      const parts: string[] = []
      while (i + 1 < block.length) {
        const next = block[i + 1] ?? ''
        if (!/^[ \t]/.test(next) && next.trim() !== '') break
        parts.push(next.trim())
        i++
      }
      const folded = value.startsWith('>')
      parsed = (folded ? parts.filter((part) => part !== '') : parts).join(folded ? ' ' : '\n').trim()
    } else {
      parsed = unquote(value)
    }
    result[key] = parsed === '' ? null : parsed
  }
  return result
}
