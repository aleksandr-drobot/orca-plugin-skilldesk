// Checks the core's prediction against what the agents themselves report:
//   Codex    `codex debug prompt-input` (the skill catalog of the model prompt)
//   OpenCode `opencode debug skill`
// Usage: node scripts/verify-agents.ts [--project <dir>]   (default: the current folder)
// Plugin skills and built-ins are left out on both sides: the core does not cover them yet.
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildInventory } from '../src/core/inventory.ts'
import type { AgentId, Inventory } from '../src/core/model.ts'
import { exists, tildify } from '../src/core/paths.ts'

/** MCP servers started by the agents (puppeteer) write `logs/` into the folder they run in. */
const MCP_LOG = /^mcp-[\w.-]+\.log$|^\.[0-9a-f]{40}-audit\.json$/

/** Runs `fn`, then removes a `logs/` folder it left in `cwd` if it holds only MCP logs. */
async function leavingNoLogs<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  const logs = join(cwd, 'logs')
  const had = await exists(logs)
  try {
    return await fn()
  } finally {
    const names = had ? null : await readdir(logs).catch(() => null)
    if (names && names.every((name) => MCP_LOG.test(name))) await rm(logs, { recursive: true, force: true })
    else if (names) process.stdout.write(`note: an agent created ${logs}; left in place\n`)
  }
}

function run(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((done, fail) => {
    const child = execFile(command, args, { cwd, timeout: 90_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) =>
      error ? fail(error) : done(stdout)
    )
    child.stdin?.end()
  })
}

function texts(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) texts(item, out)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) texts(item, out)
  return out
}

/** SKILL.md paths in Codex's prompt catalog, aliases expanded. */
async function codexReports(cwd: string): Promise<string[]> {
  const all = texts(JSON.parse(await run('codex', ['debug', 'prompt-input'], cwd))).join('\n')
  const aliases = new Map<string, string>()
  for (const m of all.matchAll(/^- `(r\d+)` = `([^`]+)`$/gm)) aliases.set(m[1] as string, m[2] as string)
  const out: string[] = []
  for (const m of all.matchAll(/\(file: ([^)]+SKILL\.md)\)/g)) {
    const file = m[1] as string
    const slash = file.indexOf('/')
    const alias = aliases.get(file.slice(0, slash))
    out.push(alias ? join(alias, file.slice(slash + 1)) : file)
  }
  return out
}

/** OpenCode cuts a long stdout short when it is a pipe, so its output goes through a file. */
async function opencodeReports(cwd: string): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'skilldesk-verify-'))
  const out = join(dir, 'skills.json')
  let text: string
  try {
    await run('sh', ['-c', 'opencode debug skill > "$1"', 'sh', out], cwd)
    text = await readFile(out, 'utf8')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  const list = JSON.parse(text) as { location?: string }[]
  return list.map((s) => s.location ?? '').filter((l) => l.endsWith('SKILL.md'))
}

type Prediction = { expected: string[]; alternatives: Map<string, string[]> }

/**
 * What the agent should report: its visible skills, without manual-only ones when `catalog` is set.
 * Where the winner is random, any contender may stand in for it.
 */
function predicted(inv: Inventory, agent: AgentId, catalog: boolean): Prediction {
  const view = inv.agents.find((a) => a.id === agent)
  const prediction: Prediction = { expected: [], alternatives: new Map() }
  if (!view) return prediction
  const file = (id: string): string => join(id, 'SKILL.md')
  for (const skill of Object.values(view.skills)) {
    for (const id of skill.visible) {
      if (catalog && skill.manualOnly.includes(id)) continue
      prediction.expected.push(file(id))
      if (id === skill.winner && skill.contenders.length > 0) prediction.alternatives.set(file(id), skill.contenders.map(file))
    }
  }
  return prediction
}

const PLUGIN = /\/plugins\/cache\/|\/\.codex\/plugins\//

async function compare(label: string, reported: string[], prediction: Prediction, home: string): Promise<boolean> {
  const real = async (p: string): Promise<string> => realpath(p).catch(() => p)
  const got = reported.filter((p) => !PLUGIN.test(p))
  // A random winner counts as predicted when the agent picked any of its contenders.
  const expected = prediction.expected.map((p) => {
    const other = prediction.alternatives.get(p)?.find((alt) => got.includes(alt))
    return other ?? p
  })
  const random = prediction.alternatives.size
  const exactMissing = expected.filter((p) => !got.includes(p))
  const exactExtra = got.filter((p) => !expected.includes(p))
  // A path that differs only by a link resolves to the same file: note it, do not fail on it.
  const gotReal = await Promise.all(got.map(real))
  const expReal = await Promise.all(expected.map(real))
  const missing = exactMissing.filter((_, i) => !gotReal.includes(expReal[expected.indexOf(exactMissing[i] as string)] as string))
  const extra = exactExtra.filter((p) => !expReal.includes(gotReal[got.indexOf(p)] as string))
  const count = (list: string[]): number => new Set(list).size
  const ok = missing.length === 0 && extra.length === 0 && got.length === expected.length
  process.stdout.write(
    `${label}: reported ${got.length} (${count(got)} distinct), predicted ${expected.length} (${count(expected)} distinct)` +
      `${reported.length - got.length ? `, ${reported.length - got.length} plugin skills left out` : ''} → ${ok ? 'MATCH' : 'DIFFERENT'}\n`
  )
  for (const p of missing) process.stdout.write(`  predicted, not reported: ${tildify(home, p)}\n`)
  for (const p of extra) process.stdout.write(`  reported, not predicted: ${tildify(home, p)}\n`)
  const renamed = exactMissing.filter((p) => !missing.includes(p))
  for (const p of renamed) process.stdout.write(`  same files, other path: ${tildify(home, p)}\n`)
  if (random) process.stdout.write(`  ${random} skill(s) with a random winner, any contender accepted\n`)
  return ok
}

async function main(): Promise<void> {
  const flag = process.argv.indexOf('--project')
  const project = resolve(flag >= 0 ? (process.argv[flag + 1] ?? '.') : '.')
  const home = homedir()
  const inv = await buildInventory({ env: { home, vars: process.env }, project })
  process.stdout.write(`project ${tildify(home, project)}\n`)
  let ok = true
  // Codex shows the model's catalog (manual-only skills left out); OpenCode lists every loaded skill.
  for (const [label, agent, read, catalog] of [
    ['codex', 'codex', codexReports, true],
    ['opencode', 'opencode', opencodeReports, false]
  ] as const) {
    try {
      const reported = await leavingNoLogs(project, () => read(project))
      ok = (await compare(label, reported, predicted(inv, agent, catalog), home)) && ok
    } catch (error) {
      process.stdout.write(`${label}: not checked (${error instanceof Error ? error.message.split('\n')[0] : String(error)})\n`)
    }
  }
  process.exitCode = ok ? 0 : 1
}

await main()
