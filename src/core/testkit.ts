// Builds throwaway skill trees for the core tests. Not used at run time.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Env } from './model.ts'

export type SkillOptions = {
  name?: string | null
  description?: string | null
  body?: string
  extra?: string
  files?: Record<string, string>
}

export type Tree = {
  root: string
  path(...parts: string[]): string
  file(rel: string, text: string): Promise<string>
  /** A skill folder with a SKILL.md; `name` defaults to the folder name, null leaves it out. */
  skill(rel: string, options?: SkillOptions): Promise<string>
  /** A symbolic link at `rel` pointing to `target` (absolute, or relative to the tree). */
  link(rel: string, target: string): Promise<string>
  env(vars?: Record<string, string>): Env
  cleanup(): Promise<void>
}

export async function tempTree(): Promise<Tree> {
  const root = await mkdtemp(join(tmpdir(), 'skilldesk-test-'))
  const path = (...parts: string[]): string => join(root, ...parts)
  const file = async (rel: string, text: string): Promise<string> => {
    const full = path(rel)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, text)
    return full
  }
  return {
    root,
    path,
    file,
    async skill(rel, options = {}) {
      const folder = rel.split('/').pop() ?? rel
      const name = options.name === undefined ? folder : options.name
      const description = options.description === undefined ? `Does ${folder} things.` : options.description
      const lines = ['---']
      if (name !== null) lines.push(`name: ${name}`)
      if (description !== null) lines.push(`description: ${description}`)
      if (options.extra) lines.push(options.extra)
      lines.push('---', '', options.body ?? `# ${folder}`, '')
      await file(`${rel}/SKILL.md`, lines.join('\n'))
      for (const [inner, text] of Object.entries(options.files ?? {})) await file(`${rel}/${inner}`, text)
      return path(rel)
    },
    async link(rel, target) {
      const full = path(rel)
      await mkdir(dirname(full), { recursive: true })
      await symlink(target.startsWith('/') ? target : path(target), full)
      return full
    },
    env: (vars = {}) => ({ home: path('home'), vars }),
    cleanup: () => rm(root, { recursive: true, force: true })
  }
}

/**
 * A home with the kinds of trouble a real one has, for worker tests and panel fixtures:
 * four agent-specific copies of one skill, a sync bucket that drifted, a deleted skill in .trash,
 * links shared through ~/.agents/skills, a broken link, a renamed folder, a manual-only skill
 * a project with its own skill, and skills turned off in the settings of Codex (docker, by path) and
 * OpenCode (jira, by permission). Gemini CLI is installed, Antigravity CLI is not.
 */
export async function demoHome(t: Tree): Promise<{ project: string }> {
  const files = { 'scripts/run.py': 'print("run")\n', 'references/notes.md': '# Notes\n\nSee SKILL.md.\n' }
  await t.skill('home/.claude/skills/graphify', { description: 'Turns a codebase into a knowledge graph.', body: '# graphify\n\nClaude variant.', files })
  await t.skill('home/.codex/skills/graphify', { description: 'Turns a codebase into a knowledge graph.', body: '# graphify\n\nCodex variant.', files })
  await t.skill('home/.agents/skills/graphify', { description: 'Turns a codebase into a knowledge graph.', body: '# graphify\n\nShared variant.', files })
  await t.skill('home/.config/opencode/skills/graphify', { description: 'Turns a codebase into a knowledge graph.', body: '# graphify\n\nOpenCode variant.', files })
  await t.skill('home/.claude/skills/synced/bucket-1/pdf', { description: 'Reads and fills PDF files.', body: '# pdf\n\nNewer copy.' })
  await t.skill('home/.agents/skills/synced/bucket-1/pdf', { description: 'Reads and fills PDF files.', body: '# pdf\n\nOlder copy.' })
  await t.skill('home/.config/tools/skills/jira', { description: 'Works with Jira issues.' })
  await t.link('home/.agents/skills/jira', 'home/.config/tools/skills/jira')
  await t.link('home/.claude/skills/jira', 'home/.config/tools/skills/jira')
  await t.skill('home/.agents/skills/.trash/1/emulator', { description: 'Deleted skill.', body: 'first' })
  await t.skill('home/.agents/skills/.trash/2/emulator', { description: 'Deleted skill.', body: 'second' })
  await t.skill('home/.agents/skills/computer-use', { name: 'desk-computer-use', description: 'Drives desktop apps.' })
  await t.link('home/.agents/skills/desk-computer-use', 'home/.agents/skills/computer-use')
  await t.link('home/.agents/skills/old-tool', 'home/.config/tools/skills/removed')
  await t.skill('home/.agents/skills/review', { description: 'Reviews a change when asked by name.', extra: 'disable-model-invocation: true' })
  await t.skill('home/.agents/skills/docker', { description: 'Writes Dockerfiles.' })
  await t.link('home/.pi/agent/skills/docker', 'home/.agents/skills/docker')
  await t.file('home/.codex/config.toml', '[[skills.config]]\npath = "~/.agents/skills/docker/SKILL.md"\nenabled = false\n')
  await t.file('home/.config/opencode/opencode.jsonc', '{\n  // Not for OpenCode.\n  "permission": { "skill": { "jira": "deny", }, },\n}\n')
  await t.file('home/.gemini/settings.json', '{}')
  await t.file('home/work/app/.git/HEAD', 'ref: refs/heads/main\n')
  await t.skill('home/work/app/.agents/skills/deploy', { description: 'Deploys this app.' })
  return { project: t.path('home/work/app') }
}
