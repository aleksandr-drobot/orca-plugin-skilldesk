// Reading the files of one skill for the panel: a bounded listing and one text file at a time,
// never outside the skill's own folder.
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const MAX_FILES = 300
const MAX_DEPTH = 6
export const MAX_TEXT = 60 * 1024

export type FileList = { files: string[]; truncated: boolean }
export type FileText = { file: string; text: string | null; size: number; truncated: boolean; binary: boolean }

function inside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep))
}

/** Files of a skill folder, relative and sorted, folders first by path; links are listed, not followed. */
export async function listFiles(dir: string): Promise<FileList> {
  const out: string[] = []
  let truncated = false
  async function walk(current: string, prefix: string, depth: number): Promise<void> {
    let names: string[]
    try {
      names = (await readdir(current)).sort()
    } catch {
      return
    }
    for (const name of names) {
      if (name === '.DS_Store' || name === 'node_modules' || name === '.git') continue
      if (out.length >= MAX_FILES) {
        truncated = true
        return
      }
      const rel = prefix === '' ? name : `${prefix}/${name}`
      const info = await lstat(join(current, name)).catch(() => null)
      if (!info) continue
      if (info.isDirectory()) {
        if (depth + 1 <= MAX_DEPTH) await walk(join(current, name), rel, depth + 1)
        else truncated = true
      } else {
        out.push(rel)
      }
    }
  }
  await walk(dir, '', 0)
  return { files: out, truncated }
}

/** One file of a skill as text, at most MAX_TEXT bytes. Refuses a path that leaves the skill folder. */
export async function readSkillFile(dir: string, file: string): Promise<FileText> {
  const root = await realpath(dir)
  const target = await realpath(join(root, file))
  if (!inside(target, root)) throw Object.assign(new Error('outside the skill folder'), { code: 'invalid_params' })
  const info = await stat(target)
  if (!info.isFile()) throw Object.assign(new Error('not a file'), { code: 'invalid_params' })
  const handle = await open(target, 'r')
  try {
    const length = Math.min(info.size, MAX_TEXT)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    const binary = buffer.includes(0)
    return { file, text: binary ? null : buffer.toString('utf8'), size: info.size, truncated: info.size > MAX_TEXT, binary }
  } finally {
    await handle.close()
  }
}
