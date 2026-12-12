// Which agent tool calls load a skill, and the load log kept from them. Free of Orca: the worker
// feeds it `agent.tool.after` events, tests feed it plain objects.
//
// Agents load skills in two ways. Claude Code, OpenCode and Gemini CLI call a tool with the skill's
// name. Codex and Pi have no such tool: the model reads SKILL.md, through a shell command (Codex)
// or a read tool (Pi). Only the way each agent really loads counts, so Claude reading a SKILL.md
// to edit it, or Codex writing one with a heredoc, is not a load.
import { realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { AgentId, Installation, Inventory } from './model.ts'

export type LoadVia = 'tool' | 'read'

/** An `agent.tool.after` event, as far as the classifier needs it. */
export type ToolCall = { agent: string; tool: string; input: unknown; output?: unknown }

/** What one call shows: a skill loaded by name, or skill files read (paths as the call gives them). */
export type Load = { via: 'tool'; skill: string } | { via: 'read'; paths: string[] }

type Rule = {
  /** Tools that load a skill by name, with the input fields that may hold the name. */
  tools: Record<string, string[]>
  /** The agent loads a skill by reading its file: shell reads and read tools count. */
  reads: boolean
}

export const RULES: Record<AgentId, Rule> = {
  claude: { tools: { Skill: ['skill', 'name', 'command'] }, reads: false },
  codex: { tools: {}, reads: true },
  pi: { tools: {}, reads: true },
  opencode: { tools: { skill: ['name', 'id', 'skill'] }, reads: false },
  gemini: { tools: { activate_skill: ['name', 'skill', 'id'] }, reads: false },
  // Not installed here: Gemini CLI's tool, and the SKILL.md reads its docs describe.
  antigravity: { tools: { activate_skill: ['name', 'skill', 'id'] }, reads: true }
}

export function isAgent(id: string): id is AgentId {
  return Object.hasOwn(RULES, id)
}

const READ_TOOLS = new Set(['read', 'read_file', 'readfile', 'view', 'view_file'])
const PATH_KEYS = ['path', 'file_path', 'filePath', 'absolute_path', 'file']
const SHELL_TOOLS = new Set(['bash', 'shell', 'exec_command', 'run_shell_command', 'local_shell', 'shell_command'])
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])
const PREFIXES = new Set(['sudo', 'command', 'exec', 'time', 'nice', 'env', 'builtin', 'noglob'])
/** Commands that print a file. `sed` only without `-i`; editors, `cp` and `grep` are not loads. */
const READERS = new Set(['cat', 'head', 'tail', 'sed', 'less', 'more', 'bat', 'batcat', 'nl', 'tac', 'get-content', 'gc', 'type'])

function stringify(value: unknown): string {
  try {
    return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  } catch {
    return ''
  }
}

function pickString(input: unknown, keys: string[]): string | null {
  if (input === null || typeof input !== 'object') return null
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return null
}

/** A call that failed loads nothing: a non-zero exit, an error flag, or an error printed first. */
function failed(output: unknown): boolean {
  if (output !== null && typeof output === 'object' && !Array.isArray(output)) {
    const o = output as Record<string, unknown>
    for (const key of ['exit_code', 'exitCode']) if (typeof o[key] === 'number' && o[key] !== 0) return true
    if (o.is_error === true || o.isError === true || o.success === false) return true
  }
  const head = stringify(output).slice(0, 300)
  return /No such file or directory|ENOENT|<tool_use_error>|^Unknown skill/im.test(head)
}

type Token = { op: string } | { word: string }

/**
 * Splits a shell command into words and operators, closely enough to find what it reads: quotes
 * and escapes are honoured, heredoc bodies are dropped (their text is data, not commands).
 */
export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let word: string | null = null
  let heredocs: string[] = []
  const push = () => {
    if (word !== null) out.push({ word })
    word = null
  }
  let i = 0
  while (i < src.length) {
    const c = src[i] as string
    const two = src.slice(i, i + 2)
    if (c === '\n') {
      push()
      out.push({ op: '\n' })
      i++
      for (const delim of heredocs) {
        while (i < src.length) {
          const end = src.indexOf('\n', i)
          const line = src.slice(i, end === -1 ? src.length : end)
          i = end === -1 ? src.length : end + 1
          if (line.trim() === delim) break
        }
      }
      heredocs = []
    } else if (c === ' ' || c === '\t' || c === '\r') {
      push()
      i++
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1)
      word = (word ?? '') + src.slice(i + 1, end === -1 ? src.length : end)
      i = end === -1 ? src.length : end + 1
    } else if (c === '"') {
      let j = i + 1
      let text = ''
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) {
          text += src[j + 1]
          j += 2
        } else {
          text += src[j]
          j++
        }
      }
      word = (word ?? '') + text
      i = j + 1
    } else if (c === '\\' && i + 1 < src.length) {
      word = (word ?? '') + src[i + 1]
      i += 2
    } else if (two === '<<') {
      push()
      let j = i + 2
      if (src[j] === '<') {
        // A here-string (`<<<`): the next word is data.
        out.push({ op: '<<<' })
        i = j + 1
        continue
      }
      if (src[j] === '-') j++
      while (src[j] === ' ') j++
      const m = src.slice(j).match(/^(['"]?)([^\s'"<>;|&]+)\1/)
      if (m) {
        heredocs.push(m[2] as string)
        j += m[0].length
      }
      out.push({ op: '<<' })
      i = j
    } else if (two === '&&' || two === '||') {
      push()
      out.push({ op: two })
      i += 2
    } else if (c === '>' || (two === '&>' && word === null) || (/[0-9]/.test(c) && src[i + 1] === '>' && word === null)) {
      push()
      i += c === '>' ? 1 : 2
      if (src[i] === '>' || src[i] === '|') i++
      if (src[i] === '&') {
        // `2>&1`: a descriptor, not a file.
        i++
        while (/[0-9-]/.test(src[i] ?? '')) i++
        out.push({ op: '>&' })
      } else out.push({ op: '>' })
    } else if (c === '<') {
      push()
      out.push({ op: '<' })
      i++
    } else if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '`') {
      push()
      out.push({ op: c === '|' ? '|' : ';' })
      i++
    } else {
      word = (word ?? '') + c
      i++
    }
  }
  push()
  return out
}

const isSkillFile = (path: string) => /(^|[\\/])SKILL\.md$/.test(path)
const SEPARATORS = new Set(['&&', '||', ';', '|', '\n'])

/** The SKILL.md paths a shell command prints, as written in it. */
export function shellReads(command: string, depth = 0): string[] {
  const found: string[] = []
  let segment: Token[] = []
  const flush = () => {
    found.push(...segmentReads(segment, depth))
    segment = []
  }
  for (const token of tokenize(command)) {
    if ('op' in token && SEPARATORS.has(token.op)) flush()
    else segment.push(token)
  }
  flush()
  return [...new Set(found)]
}

function segmentReads(segment: Token[], depth: number): string[] {
  const words: string[] = []
  let skipNext = false
  for (const token of segment) {
    if ('op' in token) {
      // The word after `>` is written to, the one after `<<<` is data; after `<` it is read.
      skipNext = token.op === '>' || token.op === '<<<'
      continue
    }
    if (skipNext) {
      skipNext = false
      continue
    }
    words.push(token.word)
  }
  let k = 0
  while (k < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k] as string) || PREFIXES.has(words[k] as string))) k++
  const verb = (words[k] ?? '').split(/[\\/]/).pop()?.toLowerCase() ?? ''
  const args = words.slice(k + 1)
  if (SHELLS.has(verb)) {
    const flag = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a))
    const inner = flag === -1 ? undefined : args[flag + 1]
    return inner !== undefined && depth < 3 ? shellReads(inner, depth + 1) : []
  }
  if (!READERS.has(verb)) return []
  if (verb === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) return []
  return args.filter((a) => !a.startsWith('-') && isSkillFile(a))
}

function commandOf(input: unknown): string | null {
  const value = input !== null && typeof input === 'object' ? ((input as Record<string, unknown>).command ?? (input as Record<string, unknown>).cmd) : null
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    const argv = value as string[]
    const flag = argv.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a))
    if (SHELLS.has((argv[0] ?? '').split('/').pop() ?? '') && flag !== -1 && argv[flag + 1] !== undefined) return argv[flag + 1] as string
    return argv.map((a) => (/[\s'"]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a)).join(' ')
  }
  return null
}

/** What a finished tool call loaded, under the rules of the agent that made it; null for anything else. */
export function classify(call: ToolCall): Load | null {
  if (!isAgent(call.agent)) return null
  const rule = RULES[call.agent]
  const keys = rule.tools[call.tool]
  if (keys) {
    if (failed(call.output)) return null
    const skill = pickString(call.input, keys)?.replace(/^\//, '')
    return skill ? { via: 'tool', skill } : null
  }
  if (!rule.reads) return null
  const tool = call.tool.toLowerCase()
  let paths: string[] = []
  if (READ_TOOLS.has(tool)) {
    const path = pickString(call.input, PATH_KEYS)
    // Any Markdown file: Pi also loads `<root>/<name>.md` skills. The worker keeps only skill files.
    if (path && /\.md$/i.test(path)) paths = [path]
  } else if (SHELL_TOOLS.has(tool)) {
    const command = commandOf(call.input)
    if (command) paths = shellReads(command)
  }
  if (paths.length === 0 || failed(call.output)) return null
  return { via: 'read', paths }
}

/** A path from a tool call made absolute: `~` is the home folder, a relative path is under `cwd`. */
export function absolutePath(path: string, home: string, cwd: string | null): string | null {
  let p = path.trim()
  if (p === '~' || p.startsWith('~/')) p = join(home, p.slice(1))
  else if (p.startsWith('$HOME/')) p = join(home, p.slice(5))
  else if (!isAbsolute(p)) {
    if (cwd === null) return null
    p = resolve(cwd, p)
  }
  return resolve(p)
}

export type Match =
  /** The copy the inventory says this agent loads, or another path to its files. */
  | 'winner'
  /** Another copy the agent lists under the name (Codex lists both). */
  | 'visible'
  /** A copy the inventory does not expect this agent to load. */
  | 'other'

function skillFile(inst: Installation, path: string): string {
  return inst.kind === 'dir' ? join(path, 'SKILL.md') : path
}

function realpathOr(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/** Which installation a file read by `agent` is, and whether the inventory expected that copy. */
export function matchRead(inv: Inventory, agent: AgentId, path: string): { inst: Installation; match: Match } | null {
  const all = Object.values(inv.installations).filter((i) => i.kind !== 'broken-link')
  let candidates = all.filter((i) => skillFile(i, i.id) === path)
  if (candidates.length === 0) {
    const real = realpathOr(path)
    candidates = real === null ? [] : all.filter((i) => i.realPath !== null && skillFile(i, i.realPath) === real)
  }
  if (candidates.length === 0) return null
  const view = inv.agents.find((a) => a.id === agent)
  const skillOf = (i: Installation) => view?.skills[i.name]
  const winner = candidates.find((i) => skillOf(i)?.winner === i.id)
  if (winner) return { inst: winner, match: 'winner' }
  const visible = candidates.find((i) => skillOf(i)?.visible.includes(i.id))
  if (visible) return { inst: visible, match: 'visible' }
  const sameFiles = candidates.find((i) => {
    const w = skillOf(i)?.winner
    const real = w ? inv.installations[w]?.realPath : null
    return real != null && real === i.realPath
  })
  if (sameFiles) return { inst: sameFiles, match: 'winner' }
  return { inst: candidates[0] as Installation, match: 'other' }
}

// The load log.

export type LoadEvent = {
  at: number
  agent: AgentId
  skill: string
  via: LoadVia
  /** The installation read (`read` loads); null when the agent loaded by name. */
  path: string | null
  /** The workspace folder the agent ran in. */
  project: string | null
  match: Match | null
}

export type LoadStat = {
  /** Loads, with repeats within REPEAT_MS of each other counted once. */
  n: number
  first: number
  last: number
  via: LoadVia
  path: string | null
  project: string | null
  match: Match | null
}

export type UsageLog = {
  v: 1
  /** When counting started (or the log was last cleared). */
  since: number
  /** When each agent's tool calls were last seen at all: it shows that Orca reports them. */
  seen: Partial<Record<AgentId, number>>
  /** Skill name -> agent -> loads. */
  stats: Record<string, Partial<Record<AgentId, LoadStat>>>
  /** Newest last. */
  recent: LoadEvent[]
}

export const REPEAT_MS = 5 * 60_000
export const SEEN_MS = 60 * 60_000
export const MAX_RECENT = 200
export const MAX_STATS = 3000

export function emptyLog(now: number): UsageLog {
  return { v: 1, since: now, seen: {}, stats: {}, recent: [] }
}

/** The stored log, or a new one when nothing usable is stored. */
export function parseLog(value: unknown, now: number): UsageLog {
  const v = value as Partial<UsageLog> | null
  if (!v || v.v !== 1 || typeof v.since !== 'number' || typeof v.stats !== 'object' || !Array.isArray(v.recent)) return emptyLog(now)
  return { v: 1, since: v.since, seen: v.seen ?? {}, stats: v.stats ?? {}, recent: v.recent }
}

/** Notes a tool call from `agent`; the same log back when it was seen less than SEEN_MS ago. */
export function noteSeen(log: UsageLog, agent: AgentId, at: number): UsageLog {
  const last = log.seen[agent]
  if (last !== undefined && at - last < SEEN_MS) return log
  return { ...log, seen: { ...log.seen, [agent]: at } }
}

function capStats(stats: UsageLog['stats']): UsageLog['stats'] {
  const rows = Object.entries(stats).flatMap(([skill, agents]) =>
    Object.entries(agents).map(([agent, stat]) => ({ skill, agent, last: (stat as LoadStat).last }))
  )
  if (rows.length <= MAX_STATS) return stats
  const keep = new Set(
    rows
      .sort((a, b) => b.last - a.last)
      .slice(0, MAX_STATS)
      .map((r) => `${r.skill}\u0000${r.agent}`)
  )
  const out: UsageLog['stats'] = {}
  for (const [skill, agents] of Object.entries(stats)) {
    for (const [agent, stat] of Object.entries(agents)) {
      if (keep.has(`${skill}\u0000${agent}`)) (out[skill] ??= {})[agent as AgentId] = stat
    }
  }
  return out
}

/** Adds a load. A repeat of the same skill, agent and copy within REPEAT_MS only moves `last`. */
export function recordLoad(log: UsageLog, e: LoadEvent): UsageLog {
  const prev = log.stats[e.skill]?.[e.agent]
  const repeat = prev !== undefined && e.at - prev.last < REPEAT_MS && prev.path === e.path
  const stat: LoadStat = {
    n: (prev?.n ?? 0) + (repeat ? 0 : 1),
    first: prev?.first ?? e.at,
    last: e.at,
    via: e.via,
    path: e.path,
    project: e.project,
    match: e.match
  }
  const stats = capStats({ ...log.stats, [e.skill]: { ...log.stats[e.skill], [e.agent]: stat } })
  const recent = [...log.recent]
  if (repeat) {
    for (let i = recent.length - 1; i >= 0; i--) {
      const r = recent[i] as LoadEvent
      if (r.skill === e.skill && r.agent === e.agent && r.path === e.path) {
        recent.splice(i, 1)
        break
      }
    }
  }
  recent.push(e)
  return { ...log, stats, recent: recent.slice(-MAX_RECENT) }
}

/** What the panel gets: everything but the older events. */
export type UsageSummary = Omit<UsageLog, 'v' | 'recent'> & { recent: LoadEvent[]; loads: number }

export function summarize(log: UsageLog, recent = 20): UsageSummary {
  const loads = Object.values(log.stats).reduce((sum, agents) => sum + Object.values(agents).reduce((s, x) => s + (x?.n ?? 0), 0), 0)
  return { since: log.since, seen: log.seen, stats: log.stats, recent: log.recent.slice(-recent).reverse(), loads }
}
