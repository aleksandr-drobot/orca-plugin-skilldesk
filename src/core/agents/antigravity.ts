// Antigravity CLI (`agy`). Docs only, not yet run: the CLI-only folders beat the workspace, which
// beats `~/.gemini/config`. Skill folders sit directly inside `skills/`.
import { join } from 'node:path'
import type { AgentAdapter } from '../model.ts'
import { upToRepo } from '../paths.ts'
import { FLAT } from './rules.ts'

export const antigravity: AgentAdapter = {
  id: 'antigravity',
  label: 'Antigravity CLI',
  verified: 'docs',
  resolution: 'first-wins',
  warnsOnCollision: false,
  signals: (env) => [join(env.home, '.gemini', 'antigravity-cli'), join(env.home, '.local', 'bin', 'agy')],
  roots: (ctx, project) => [
    { path: join(ctx.env.home, '.gemini', 'antigravity-cli', 'skills'), scope: 'global', role: 'user', rule: FLAT },
    { path: join(ctx.env.home, '.gemini', 'skills'), scope: 'global', role: 'user', rule: FLAT },
    ...(project ? upToRepo(project) : []).flatMap((dir) =>
      ['.agents', '.agent', '_agents', '_agent'].map((name) => ({
        path: join(dir, name, 'skills'),
        scope: 'project' as const,
        role: 'project' as const,
        rule: FLAT
      }))
    ),
    { path: join(ctx.env.home, '.gemini', 'config', 'skills'), scope: 'global', role: 'user', rule: FLAT },
    { path: join(ctx.env.home, '.gemini', 'antigravity', 'skills'), scope: 'global', role: 'user', rule: FLAT }
  ]
}
