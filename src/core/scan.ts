// Reads skill folders from disk. Each root is walked once with the widest rule any agent uses
// (six levels, hidden folders included); agents then keep what their own rule accepts.
import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, readlink, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { parseFrontmatter } from './frontmatter.ts'
import { hashDir, hashFile } from './hash.ts'
import type { Found, Installation, WalkRule } from './model.ts'

export const MAX_SCAN_DEPTH = 6
const MAX_DIRS = 4000
const MAX_SKILL_FILE = 512 * 1024
const MAX_LINK_HOPS = 16

export type RootScan = { path: string; exists: boolean; found: Found[]; truncated: boolean }

async function isFileEntry(dir: string, entry: Dirent): Promise<boolean> {
  if (entry.isFile()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return (await stat(join(dir, entry.name))).isFile()
  } catch {
    return false
  }
}

export async function scanRoot(path: string): Promise<RootScan> {
  const root = resolve(path)
  const result: RootScan = { path: root, exists: false, found: [], truncated: false }
  let rootReal: string
  try {
    if (!(await stat(root)).isDirectory()) return result
    rootReal = await realpath(root)
  } catch {
    return result
  }
  result.exists = true
  let budget = MAX_DIRS

  async function walk(dir: string, segments: string[], depth: number, ancestry: Set<string>): Promise<void> {
    if (--budget < 0) {
      result.truncated = true
      return
    }
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    if (depth > 0) {
      const marker = entries.find((entry) => entry.name === 'SKILL.md')
      if (marker && (await isFileEntry(dir, marker))) {
        result.found.push({ segments, kind: 'dir', hidden: segments.some((s) => s.startsWith('.')) })
        return
      }
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      const next = [...segments, entry.name]
      const hidden = next.some((s) => s.startsWith('.'))
      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      if (entry.isSymbolicLink()) {
        try {
          const info = await stat(full)
          isDir = info.isDirectory()
          isFile = info.isFile()
        } catch {
          result.found.push({ segments: next, kind: 'broken-link', hidden })
          continue
        }
      }
      if (isDir) {
        if (depth + 1 > MAX_SCAN_DEPTH) continue
        let real: string
        try {
          real = await realpath(full)
        } catch {
          continue
        }
        if (ancestry.has(real)) continue // a link back to a folder above: a cycle
        await walk(full, next, depth + 1, new Set([...ancestry, real]))
      } else if (isFile && depth === 0 && entry.name.endsWith('.md') && entry.name !== 'SKILL.md') {
        result.found.push({ segments: next, kind: 'md-file', hidden })
      }
    }
  }

  await walk(root, [], 0, new Set([rootReal]))
  return result
}

/** Whether an agent's walk rule lists this entry. Broken links count where a skill folder could be. */
export function accepts(rule: WalkRule, found: Found): boolean {
  const depth = found.segments.length
  switch (rule.kind) {
    case 'flat':
      return found.kind !== 'md-file' && depth === 1
    case 'flat+synced':
      return found.kind !== 'md-file' && (depth === 1 || (depth === 3 && found.segments[0] === 'synced'))
    case 'deep':
      if (rule.skipHidden && found.hidden) return false
      if (found.kind === 'md-file') return rule.rootMarkdown === true
      return depth <= rule.maxDepth
  }
}

/** Each hop of a link chain, starting with `path` itself. */
export async function linkChain(path: string): Promise<string[]> {
  const chain = [path]
  let current = path
  for (let hop = 0; hop < MAX_LINK_HOPS; hop++) {
    let info
    try {
      info = await lstat(current)
    } catch {
      break
    }
    if (!info.isSymbolicLink()) break
    current = resolve(dirname(current), await readlink(current))
    chain.push(current)
  }
  return chain
}

/** Codex's per-skill policy file turns off implicit invocation. */
async function codexPolicyManual(dir: string): Promise<boolean> {
  try {
    const text = await readText(join(dir, 'agents', 'openai.yaml'))
    return /^\s*allow_implicit_invocation:\s*["']?false["']?\s*(#.*)?$/m.test(text)
  } catch {
    return false
  }
}

async function readText(file: string): Promise<string> {
  const info = await stat(file)
  if (info.size > MAX_SKILL_FILE) throw new Error(`larger than ${MAX_SKILL_FILE} bytes`)
  return readFile(file, 'utf8')
}

/** Reads one found entry into an installation. `hashes` caches folder hashes by real path. */
export async function readInstallation(root: string, found: Found, hashes: Map<string, Promise<string>>): Promise<Installation> {
  const id = join(root, ...found.segments)
  const last = found.segments[found.segments.length - 1] ?? basename(root)
  const folderName = found.kind === 'md-file' ? last.replace(/\.md$/, '') : last
  const base: Installation = {
    id,
    root,
    segments: found.segments,
    name: folderName,
    folderName,
    description: null,
    kind: found.kind,
    linkChain: await linkChain(id),
    realPath: null,
    hidden: found.hidden,
    hash: null,
    modifiedAt: null,
    status: 'ok',
    detail: null,
    frontmatter: { name: null, disableModelInvocation: false },
    codexManualOnly: false
  }
  if (found.kind === 'broken-link') {
    return { ...base, status: 'broken-link', detail: base.linkChain[base.linkChain.length - 1] ?? null }
  }
  try {
    const realPath = await realpath(id)
    const skillFile = found.kind === 'dir' ? join(realPath, 'SKILL.md') : realPath
    const [text, info] = await Promise.all([readText(skillFile), stat(skillFile)])
    const fm = parseFrontmatter(text)
    let hash = hashes.get(realPath)
    if (!hash) {
      hash = found.kind === 'dir' ? hashDir(realPath) : hashFile(realPath)
      hashes.set(realPath, hash)
    }
    const detail = !fm.present ? 'no front matter' : fm.name === null ? 'no name' : fm.description === null ? 'no description' : null
    return {
      ...base,
      name: fm.name ?? folderName,
      description: fm.description,
      realPath,
      hash: await hash,
      modifiedAt: info.mtime.toISOString(),
      status: detail === null ? 'ok' : 'invalid',
      detail,
      frontmatter: { name: fm.name, disableModelInvocation: fm.disableModelInvocation },
      codexManualOnly: found.kind === 'dir' && (await codexPolicyManual(realPath))
    }
  } catch (error) {
    return { ...base, status: 'unreadable', detail: error instanceof Error ? error.message : String(error) }
  }
}
