// Claude Code 2.1.346. Personal skills beat project skills; plugin skills are namespaced and left out.
// Source: https://code.claude.com/docs/en/skills (docs; `skillOverrides` seen in the binary).
import { join } from 'node:path'
import type { AgentAdapter } from '../model.ts'
import { envPath, upToRepo } from '../paths.ts'
import { FLAT, FLAT_SYNCED } from './rules.ts'

function configDir(env: Parameters<AgentAdapter['signals']>[0]): string {
  return envPath(env, 'CLAUDE_CONFIG_DIR') ?? join(env.home, '.claude')
}

export const claude: AgentAdapter = {
  id: 'claude',
  label: 'Claude Code',
  verified: 'docs',
  resolution: 'first-wins',
  warnsOnCollision: false,
  signals: (env) => [configDir(env)],
  manualOnly: (inst) => inst.frontmatter.disableModelInvocation,
  roots: (ctx, project) => [
    { path: join(configDir(ctx.env), 'skills'), scope: 'global', role: 'user', rule: FLAT_SYNCED },
    ...(project ? upToRepo(project) : []).map((dir) => ({
      path: join(dir, '.claude', 'skills'),
      scope: 'project' as const,
      role: 'project' as const,
      rule: FLAT
    }))
  ]
}
