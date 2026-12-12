// Content hash of a whole skill folder, so two copies compare equal only when every file matches.
// Adapted from erom/orca-plugin-agent-skills `src/fsops.ts` (MIT, Copyright (c) 2026 Romain Ecarnot).
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const IGNORED = new Set(['.DS_Store'])
const MAX_DEPTH = 24
const MAX_FILES = 5000

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..')
}

/**
 * SHA-256 over sorted relative paths and file bytes. A link to a file inside the skill counts as that
 * file; a link that leaves the skill, points to a folder, or is broken is left out, so a real copy
 * hashes like its source. Stops at MAX_DEPTH levels and MAX_FILES files.
 */
export async function hashDir(dir: string): Promise<string> {
  const hash = createHash('sha256')
  const source = await realpath(dir)
  let files = 0
  const addFile = async (rel: string, file: string): Promise<void> => {
    if (++files > MAX_FILES) return
    const bytes = await readFile(file)
    hash.update(`F\0${rel}\0${bytes.length}\0`)
    hash.update(bytes)
    hash.update('\0')
  }
  async function walk(current: string, prefix: string, depth: number): Promise<void> {
    const names = (await readdir(current)).filter((name) => !IGNORED.has(name)).sort()
    for (const name of names) {
      const full = join(current, name)
      const rel = prefix === '' ? name : `${prefix}/${name}`
      const info = await lstat(full)
      if (info.isSymbolicLink()) {
        const real = await realpath(full).catch(() => null)
        if (real === null || !isInside(real, source)) continue
        if ((await stat(real)).isFile()) await addFile(rel, real)
      } else if (info.isDirectory()) {
        if (depth + 1 > MAX_DEPTH) continue
        hash.update(`D\0${rel}\0`)
        await walk(full, rel, depth + 1)
      } else if (info.isFile()) {
        await addFile(rel, full)
      }
    }
  }
  await walk(source, '', 0)
  return hash.digest('hex')
}

/** SHA-256 of one file (a Pi root-level markdown skill). */
export async function hashFile(file: string): Promise<string> {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}
