// Skill switches agents keep in their own settings: Codex `[[skills.config]]` in config.toml and
// OpenCode `permission.skill` in its JSON configs. Read only, and only these keys: a small TOML and
// JSONC reader, not a general one.
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { Env, Installation } from './model.ts'
import { expandHome } from './paths.ts'

const MAX_CONFIG = 1024 * 1024

/** A settings file as text, or null when it is missing, unreadable, not a file or over 1 MiB. */
export async function readConfig(path: string): Promise<string | null> {
  try {
    const handle = await open(path, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > MAX_CONFIG) return null
      return await handle.readFile('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** The files to watch for these settings files: each one and, for a link, the file it points to. */
export async function watchedFiles(paths: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const path of paths) {
    out.push(path)
    const real = await realpath(path).catch(() => null)
    if (real !== null && real !== path) out.push(real)
  }
  return [...new Set(out)]
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ---- Codex ----------------------------------------------------------------------------------

/** One `[[skills.config]]` entry of a Codex config.toml; null where the key is absent. */
export type CodexSwitch = { path: string | null; name: string | null; enabled: boolean | null }

const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }

/** A TOML basic or literal one-line string, or a boolean, at the start of `text`; null otherwise. */
function tomlValue(text: string): string | boolean | null {
  const s = text.trim()
  if (s.startsWith('"') && !s.startsWith('"""')) {
    let out = ''
    for (let i = 1; i < s.length; i++) {
      const c = s[i] as string
      if (c === '"') return out
      if (c !== '\\') {
        out += c
        continue
      }
      const next = s[++i]
      if (next === 'u' || next === 'U') {
        const hex = s.slice(i + 1, i + 1 + (next === 'u' ? 4 : 8))
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== (next === 'u' ? 4 : 8)) return null
        out += String.fromCodePoint(parseInt(hex, 16))
        i += hex.length
      } else if (next !== undefined && next in ESCAPES) {
        out += ESCAPES[next]
      } else {
        return null
      }
    }
    return null
  }
  if (s.startsWith("'") && !s.startsWith("'''")) {
    const end = s.indexOf("'", 1)
    return end > 0 ? s.slice(1, end) : null
  }
  const word = /^(true|false)(?=\s|#|$)/.exec(s)
  return word ? word[1] === 'true' : null
}

/**
 * The `[[skills.config]]` entries of a Codex config.toml, in file order. Reads only that table
 * array and its `path`, `name` and `enabled` keys; every other table and key is skipped.
 */
export function codexSwitches(text: string): CodexSwitch[] {
  const out: CodexSwitch[] = []
  let current: CodexSwitch | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      current = /^\[\[\s*skills\s*\.\s*config\s*\]\]\s*(#.*)?$/.test(line) ? { path: null, name: null, enabled: null } : null
      if (current) out.push(current)
      continue
    }
    if (!current) continue
    const m = /^("?)([A-Za-z0-9_-]+)\1\s*=(.*)$/.exec(line)
    if (!m) continue
    const value = tomlValue(m[3] as string)
    if (m[2] === 'path' && typeof value === 'string') current.path = value
    else if (m[2] === 'name' && typeof value === 'string') current.name = value
    else if (m[2] === 'enabled' && typeof value === 'boolean') current.enabled = value
  }
  return out
}

/**
 * Whether Codex's switches turn this installation off. The last entry that selects it decides:
 * by `path` (its SKILL.md or its folder, as Codex reaches it, not through links) or by `name`.
 * Codex ignores an entry with both selectors or neither, or an empty name; so does this.
 */
export function codexOff(switches: readonly CodexSwitch[], inst: Installation, configDir: string, env: Env): boolean {
  let off = false
  for (const s of switches) {
    if (s.enabled === null || (s.path === null) === (s.name === null)) continue
    if (s.name !== null && s.name.trim() === '') continue
    let hit: boolean
    if (s.path !== null) {
      const full = s.path.startsWith('~') ? expandHome(env, s.path) : isAbsolute(s.path) ? resolve(s.path) : resolve(configDir, s.path)
      hit = full === join(inst.id, 'SKILL.md') || full === inst.id
    } else {
      hit = s.name === inst.name
    }
    if (hit) off = !s.enabled
  }
  return off
}

// ---- OpenCode -------------------------------------------------------------------------------

/** One OpenCode permission rule, as its config turns into rules: `permission` and `pattern` take `*` and `?`. */
export type PermissionRule = { permission: string; pattern: string; action: string }

/** The end of the JSON string that opens at `start` (the index after its closing quote). */
function stringEnd(text: string, start: number): number {
  let j = start + 1
  while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
  return j + 1
}

/** JSONC to JSON: comments and trailing commas removed, strings left as they are. */
export function stripJsonc(text: string): string {
  let bare = ''
  for (let i = 0; i < text.length; ) {
    const c = text[i] as string
    if (c === '"') {
      const end = stringEnd(text, i)
      bare += text.slice(i, end)
      i = end
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 2
    } else {
      bare += c
      i++
    }
  }
  let out = ''
  for (let i = 0; i < bare.length; ) {
    const c = bare[i] as string
    if (c === '"') {
      const end = stringEnd(bare, i)
      out += bare.slice(i, end)
      i = end
      continue
    }
    if (c === ',') {
      let j = i + 1
      while (j < bare.length && /\s/.test(bare[j] as string)) j++
      if (bare[j] === '}' || bare[j] === ']') {
        i++
        continue
      }
    }
    out += c
    i++
  }
  return out
}

export function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(stripJsonc(text))
  } catch {
    return null
  }
}

/** OpenCode merges its config files in order: objects key by key (a later key keeps the earlier one's place), anything else is replaced. */
export function mergeDeep(base: unknown, next: unknown): unknown {
  if (next === undefined) return base
  if (!isObject(base) || !isObject(next)) return next
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(next)) out[key] = mergeDeep(out[key], value)
  return out
}

/** The rules a `permission` value stands for, in key order: a string applies to every permission. */
export function permissionRules(permission: unknown): PermissionRule[] {
  if (typeof permission === 'string') return [{ permission: '*', pattern: '*', action: permission }]
  if (!isObject(permission)) return []
  const rules: PermissionRule[] = []
  for (const [key, value] of Object.entries(permission)) {
    if (typeof value === 'string') rules.push({ permission: key, pattern: '*', action: value })
    else if (isObject(value)) {
      for (const [pattern, action] of Object.entries(value)) if (typeof action === 'string') rules.push({ permission: key, pattern, action })
    }
  }
  return rules
}

/** `*` matches any run of characters and `?` one; everything else matches itself. */
export function wildcard(text: string, pattern: string): boolean {
  const source = [...pattern].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\/]/g, '\\$&'))).join('')
  return new RegExp(`^${source}$`, 's').test(text)
}

/** OpenCode's answer for a skill name: the last rule that matches `skill` and the name decides; `ask` when none does. */
export function skillAction(rules: readonly PermissionRule[], name: string): string {
  let action = 'ask'
  for (const rule of rules) if (wildcard('skill', rule.permission) && wildcard(name, rule.pattern)) action = rule.action
  return action
}
