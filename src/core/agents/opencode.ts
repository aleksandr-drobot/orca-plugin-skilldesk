// OpenCode 1.18.35. The source registered later wins, so roots are listed from last registered to
// first. Verified with `opencode debug skill`. Config `skills` entries are not covered yet.
import { join } from 'node:path'
import type { AgentAdapter, Env, Root } from '../model.ts'
import { ancestors, envPath, xdgConfig } from '../paths.ts'
import { DEEP_ALL } from './rules.ts'

function globalDir(env: Env): string {
  return join(xdgConfig(env), 'opencode')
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
