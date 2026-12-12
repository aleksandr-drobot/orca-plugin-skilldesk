// Gemini CLI 0.65.0 (legacy, replaced by Antigravity CLI for unpaid users). Docs only.
// Workspace beats user; within a tier `.agents` beats `.gemini`.
import { join } from 'node:path'
import type { AgentAdapter } from '../model.ts'
import { FLAT } from './rules.ts'

export const gemini: AgentAdapter = {
  id: 'gemini',
  label: 'Gemini CLI',
  verified: 'docs',
  resolution: 'first-wins',
  warnsOnCollision: false,
  signals: (env) => [join(env.home, '.gemini', 'settings.json')],
  roots: (ctx, project) => [
    ...(project
      ? [
          { path: join(project.path, '.agents', 'skills'), scope: 'project' as const, role: 'project' as const, rule: FLAT },
          { path: join(project.path, '.gemini', 'skills'), scope: 'project' as const, role: 'project' as const, rule: FLAT }
        ]
      : []),
    { path: join(ctx.env.home, '.agents', 'skills'), scope: 'global', role: 'shared', rule: FLAT },
    { path: join(ctx.env.home, '.gemini', 'skills'), scope: 'global', role: 'user', rule: FLAT }
  ]
}
