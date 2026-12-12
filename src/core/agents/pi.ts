// Pi 1.4.0 (@earendil-works/pi-coding-agent). First found wins with a `collision` diagnostic; the
// same real path is skipped silently. Project roots load only for a trusted project.
// Source: dist/core/skills.js, package-manager.js, trust-manager.js, config.js.
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { AgentAdapter, Env, ProjectInfo } from '../model.ts'
import { ancestors, envPath } from '../paths.ts'
import { DEEP_VISIBLE, DEEP_VISIBLE_MD } from './rules.ts'

export function piAgentDir(env: Env): string {
  return envPath(env, 'PI_CODING_AGENT_DIR') ?? join(env.home, '.pi', 'agent')
}

async function canonical(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

/** Pi's ProjectTrustStore: the nearest entry at or above the project in `<agentDir>/trust.json`. */
export async function piTrusts(env: Env, project: ProjectInfo): Promise<boolean> {
  let data: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse((await readFile(join(piAgentDir(env), 'trust.json'), 'utf8')).replace(/^﻿/, ''))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    data = parsed as Record<string, unknown>
  } catch {
    return false
  }
  let current = await canonical(project.path)
  for (;;) {
    const value = data[current]
    if (value === true || value === false) return value
    const parent = dirname(current)
    if (parent === current) return false
    current = parent
  }
}

export const pi: AgentAdapter = {
  id: 'pi',
  label: 'Pi',
  verified: 'code',
  resolution: 'first-wins',
  warnsOnCollision: true,
  signals: (env) => [piAgentDir(env)],
  roots: (ctx, project) => {
    const userAgents = join(ctx.env.home, '.agents', 'skills')
    return [
      { path: join(piAgentDir(ctx.env), 'skills'), scope: 'global', role: 'user', rule: DEEP_VISIBLE_MD },
      ...(project
        ? [
            { path: join(project.path, '.pi', 'skills'), scope: 'project' as const, role: 'project' as const, rule: DEEP_VISIBLE_MD, needsTrust: true },
            ...ancestors(project.path, project.repoRoot)
              .map((dir) => join(dir, '.agents', 'skills'))
              .filter((dir) => dir !== userAgents)
              .map((path) => ({ path, scope: 'project' as const, role: 'project' as const, rule: DEEP_VISIBLE, needsTrust: true }))
          ]
        : []),
      { path: userAgents, scope: 'global', role: 'shared', rule: DEEP_VISIBLE }
    ]
  },
  trusted: (ctx, project) => piTrusts(ctx.env, project),
  manualOnly: (inst) => inst.frontmatter.disableModelInvocation
}
