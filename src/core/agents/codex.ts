// Codex 0.175.0. Lists every skill, even two with one name. Verified with `codex debug prompt-input`.
// `[[skills.config]]` switches in $CODEX_HOME/config.toml are read (verified: a `path` entry with
// `enabled = false` drops that copy from the catalog); project and system config layers are not.
// Plugin skills ($CODEX_HOME/plugins/cache/**/skills) are not covered yet.
import { dirname, join } from 'node:path'
import type { AgentAdapter, Env } from '../model.ts'
import { envPath, upToRepo } from '../paths.ts'
import { codexOff, codexSwitches, readConfig, watchedFiles } from '../settings.ts'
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
  settings: async (ctx) => {
    const file = join(codexHome(ctx.env), 'config.toml')
    const text = await readConfig(file)
    const switches = text === null ? [] : codexSwitches(text)
    return {
      files: await watchedFiles([file]),
      off: (inst) => (switches.length > 0 && codexOff(switches, inst, dirname(file), ctx.env) ? file : null)
    }
  },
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
