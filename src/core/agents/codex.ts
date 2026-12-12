// Codex 0.175.0. Lists every skill, even two with one name. Verified with `codex debug prompt-input`.
// Plugin skills ($CODEX_HOME/plugins/cache/**/skills) are not covered yet.
import { join } from 'node:path'
import type { AgentAdapter, Env } from '../model.ts'
import { envPath, upToRepo } from '../paths.ts'
import { FLAT, FLAT_SYNCED } from './rules.ts'

function codexHome(env: Env): string {
  return envPath(env, 'CODEX_HOME') ?? join(env.home, '.codex')
}

export const codex: AgentAdapter = {
  id: 'codex',
  label: 'Codex',
  verified: 'run',
  resolution: 'all-visible',
  warnsOnCollision: false,
  signals: (env) => [codexHome(env)],
  // Observed: both keep the skill out of the prompt catalog; `$name` still calls it.
  manualOnly: (inst) => inst.frontmatter.disableModelInvocation || inst.codexManualOnly,
  roots: (ctx, project) => [
    ...(project ? upToRepo(project) : []).map((dir) => ({
      path: join(dir, '.agents', 'skills'),
      scope: 'project' as const,
      role: 'project' as const,
      rule: FLAT
    })),
    { path: join(codexHome(ctx.env), 'skills'), scope: 'global', role: 'user', rule: FLAT },
    { path: join(ctx.env.home, '.agents', 'skills'), scope: 'global', role: 'shared', rule: FLAT_SYNCED },
    { path: '/etc/codex/skills', scope: 'global', role: 'system', rule: FLAT },
    { path: join(codexHome(ctx.env), 'skills', '.system'), scope: 'global', role: 'system', rule: FLAT }
  ]
}
