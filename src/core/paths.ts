// Path helpers shared by the scanner and the agent adapters.
import { lstat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Env, ProjectInfo } from './model.ts'

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

/** A variable from the agent's environment, or null when it is unset or empty. */
export function envPath(env: Env, name: string): string | null {
  const value = env.vars[name]
  if (value === undefined || value.trim() === '') return null
  return expandHome(env, value.trim())
}

export function expandHome(env: Env, path: string): string {
  if (path === '~') return env.home
  if (path.startsWith('~/')) return join(env.home, path.slice(2))
  return resolve(path)
}

/** `$XDG_CONFIG_HOME`, or `~/.config`. */
export function xdgConfig(env: Env): string {
  return envPath(env, 'XDG_CONFIG_HOME') ?? join(env.home, '.config')
}

/** `dir` and each parent up to `stop` (included), nearest first; up to the filesystem root without `stop`. */
export function ancestors(dir: string, stop: string | null): string[] {
  const out: string[] = []
  let current = resolve(dir)
  for (;;) {
    out.push(current)
    if (stop !== null && current === resolve(stop)) break
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return out
}

/** The nearest folder at or above `dir` holding `.git` (a folder, or a file in a worktree). */
export async function findRepoRoot(dir: string): Promise<string | null> {
  for (const candidate of ancestors(dir, null)) {
    if (await exists(join(candidate, '.git'))) return candidate
  }
  return null
}

export async function projectInfo(path: string): Promise<ProjectInfo> {
  const absolute = resolve(path)
  return { path: absolute, repoRoot: await findRepoRoot(absolute) }
}

/** Ancestors walked up to the repository root, or only the folder itself outside a repository. */
export function upToRepo(project: ProjectInfo): string[] {
  return project.repoRoot === null ? [project.path] : ancestors(project.path, project.repoRoot)
}

/** Ancestors up to the repository root, or up to the filesystem root outside a repository. */
export function upToRepoOrRoot(project: ProjectInfo): string[] {
  return ancestors(project.path, project.repoRoot)
}

export { tildify } from './text.ts'
