// OpenCode 1.18.35. The source registered later wins, so roots are listed from last registered to
// first. Verified with `opencode debug skill`. Config `skills` entries are not covered yet.
// `permission.skill` rules are read from the config files OpenCode merges (binary 1.18.35: a skill
// whose name the last matching rule denies is left out of the agent's list); rules set for one
// agent (`agent.<name>.permission`) are not.
import { join } from 'node:path'
import type { AgentAdapter, AgentSettings, Env, ProjectInfo, Root, ScanContext } from '../model.ts'
import { ancestors, envPath, xdgConfig } from '../paths.ts'
import { mergeDeep, parseJsonc, permissionRules, readConfig, skillAction, watchedFiles, wildcard, type PermissionRule } from '../settings.ts'
import { DEEP_ALL } from './rules.ts'

function globalDir(env: Env): string {
  return join(xdgConfig(env), 'opencode')
}

const NAMES = ['opencode.json', 'opencode.jsonc']

/** Config files in the order OpenCode merges them: global, OPENCODE_CONFIG, the project's from the top down, then config folders. */
function configFiles(ctx: ScanContext, project: ProjectInfo | null): string[] {
  const global = globalDir(ctx.env)
  const files = ['config.json', ...NAMES].map((name) => join(global, name))
  const custom = envPath(ctx.env, 'OPENCODE_CONFIG')
  if (custom) files.push(custom)
  const up = project ? ancestors(project.path, null).reverse() : []
  for (const dir of up) files.push(...NAMES.map((name) => join(dir, name)))
  for (const dir of up) files.push(...NAMES.map((name) => join(dir, '.opencode', name)))
  const extra = envPath(ctx.env, 'OPENCODE_CONFIG_DIR')
  if (extra) files.push(...NAMES.map((name) => join(extra, name)))
  return [...new Set(files)]
}

async function settings(ctx: ScanContext, project: ProjectInfo | null): Promise<AgentSettings> {
  const files = configFiles(ctx, project)
  const texts = await Promise.all(files.map((path) => readConfig(path)))
  let merged: unknown
  const own: { path: string; rules: PermissionRule[] }[] = []
  files.forEach((path, i) => {
    const text = texts[i]
    const data = text ? parseJsonc(text) : null
    if (typeof data !== 'object' || data === null || !('permission' in data)) return
    const permission = (data as { permission: unknown }).permission
    merged = mergeDeep(merged, permission)
    own.push({ path, rules: permissionRules(permission) })
  })
  const rules = permissionRules(merged)
  const denies = (rule: PermissionRule, name: string) => rule.action === 'deny' && wildcard('skill', rule.permission) && wildcard(name, rule.pattern)
  return {
    files: await watchedFiles(files),
    off: (inst) => {
      if (rules.length === 0 || skillAction(rules, inst.name) !== 'deny') return null
      return [...own].reverse().find((f) => f.rules.some((rule) => denies(rule, inst.name)))?.path ?? own[own.length - 1]?.path ?? null
    }
  }
}

export const opencode: AgentAdapter = {
  id: 'opencode',
  label: 'OpenCode',
  verified: 'run',
  resolution: 'first-wins',
  warnsOnCollision: false,
  // Observed: same-name skills in one root win at random from one start to the next.
  sameRootOrder: 'random',
  signals: (env) => [globalDir(env)],
  settings,
  roots: (ctx, project) => {
    const up = project ? ancestors(project.path, null) : []
    const extra = envPath(ctx.env, 'OPENCODE_CONFIG_DIR')
    const roots: Root[] = [
      ...up.map((dir) => ({ path: join(dir, '.opencode', 'skills'), scope: 'project' as const, role: 'project' as const, rule: DEEP_ALL })),
      ...(extra ? [{ path: join(extra, 'skills'), scope: 'global' as const, role: 'user' as const, rule: DEEP_ALL }] : []),
      { path: join(globalDir(ctx.env), 'skills'), scope: 'global', role: 'user', rule: DEEP_ALL },
      ...up.flatMap((dir) => [
        { path: join(dir, '.agents', 'skills'), scope: 'project' as const, role: 'project' as const, rule: DEEP_ALL },
        { path: join(dir, '.claude', 'skills'), scope: 'project' as const, role: 'project' as const, rule: DEEP_ALL }
      ]),
      { path: join(ctx.env.home, '.agents', 'skills'), scope: 'global', role: 'shared', rule: DEEP_ALL },
      { path: join(ctx.env.home, '.claude', 'skills'), scope: 'global', role: 'shared', rule: DEEP_ALL }
    ]
    return roots
  }
}
