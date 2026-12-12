import { assert, test } from 'orca/testing'
import { buildInventory } from './inventory.ts'
import type { AgentId, Inventory, ProblemKind } from './model.ts'
import { tempTree, type Tree } from './testkit.ts'

/**
 * A home where Claude, Codex, Pi and OpenCode are installed and Gemini is not:
 *   ~/.claude/skills/shared          real folder
 *   ~/.agents/skills/shared          link to it (OpenCode and Pi reach it twice)
 *   ~/.codex/skills/shared           a different copy (Codex lists both, agents disagree)
 *   ~/.claude/skills/synced/b/cloud  a sync bucket (Claude and OpenCode read it)
 *   ~/.agents/skills/.trash/1/old    deleted skill (only OpenCode loads it)
 *   ~/.agents/skills/gone            broken link
 *   ~/.agents/skills/renamed         front matter name differs from the folder
 *   ~/.pi/agent/skills/pi-only       and a root-level notes.md
 *   ~/.gemini/skills/orphan          read by no installed agent
 *   work/repo/.agents/skills/proj    project skill, two levels above the project folder
 */
async function home(t: Tree): Promise<void> {
  await t.skill('home/.claude/skills/shared', { body: 'v1' })
  await t.link('home/.agents/skills/shared', 'home/.claude/skills/shared')
  await t.skill('home/.codex/skills/shared', { body: 'v2' })
  await t.skill('home/.claude/skills/synced/b/cloud')
  await t.skill('home/.agents/skills/.trash/1/old')
  await t.link('home/.agents/skills/gone', 'home/nowhere')
  await t.skill('home/.agents/skills/renamed', { name: 'new-name' })
  await t.skill('home/.pi/agent/skills/pi-only')
  await t.file('home/.pi/agent/skills/notes.md', '---\nname: notes\ndescription: Root notes.\n---\n')
  await t.file('home/.config/opencode/opencode.json', '{}')
  await t.skill('home/.gemini/skills/orphan')
  await t.file('work/repo/.git/HEAD', 'ref: refs/heads/main\n')
  await t.skill('work/repo/.agents/skills/proj')
  await t.file('work/repo/app/src/main.ts', '')
}

const names = (inv: Inventory, agent: AgentId): string[] => Object.keys(inv.agents.find((a) => a.id === agent)?.skills ?? {}).sort()
const kinds = (inv: Inventory, skill: string | null): ProblemKind[] => inv.problems.filter((p) => p.skill === skill).map((p) => p.kind).sort()

test('inventory: what each agent loads from a shared home', async () => {
  const t = await tempTree()
  try {
    await home(t)
    const inv = await buildInventory({ env: t.env(), project: null })
    const detected = inv.agents.filter((a) => a.detected).map((a) => a.id)
    assert.deepEqual(detected, ['claude', 'codex', 'pi', 'opencode'])
    assert.deepEqual(names(inv, 'claude'), ['cloud', 'shared'])
    assert.deepEqual(names(inv, 'codex'), ['new-name', 'shared'])
    assert.deepEqual(names(inv, 'pi'), ['new-name', 'notes', 'pi-only', 'shared'])
    // OpenCode walks ~/.claude/skills deep, so it also loads the sync bucket.
    assert.deepEqual(names(inv, 'opencode'), ['cloud', 'new-name', 'old', 'shared'])

    const codexShared = inv.agents.find((a) => a.id === 'codex')?.skills.shared
    assert.deepEqual(codexShared?.visible, [t.path('home/.codex/skills/shared'), t.path('home/.agents/skills/shared')])
    const row = inv.skills.find((s) => s.name === 'shared')
    assert.equal(row?.versions, 2)
    assert.deepEqual([row?.cells.claude?.state, row?.cells.claude?.diverged], ['loaded', true])
    assert.deepEqual([row?.cells.codex?.multiple, row?.cells.opencode?.redundant], [true, true])
    assert.equal(row?.cells.gemini, undefined)
    assert.equal(inv.skills.find((s) => s.name === 'old')?.cells.claude?.state, 'absent')
    assert.equal(inv.skills.find((s) => s.name === 'gone')?.cells.codex?.state, 'broken')
  } finally {
    await t.cleanup()
  }
})

test('inventory: problems name the skill, the agents and the paths', async () => {
  const t = await tempTree()
  try {
    await home(t)
    const inv = await buildInventory({ env: t.env(), project: null })
    assert.deepEqual(kinds(inv, 'shared'), ['agents-disagree', 'duplicate-visible', 'redundant-path'])
    assert.deepEqual(inv.problems.find((p) => p.kind === 'redundant-path')?.agents, ['opencode'])
    assert.deepEqual(kinds(inv, 'old'), ['hidden-loaded'])
    assert.deepEqual(kinds(inv, 'gone'), ['broken-link'])
    assert.deepEqual(kinds(inv, 'new-name'), ['name-mismatch'])
    assert.deepEqual(kinds(inv, 'orphan'), ['unread'])
    const broken = inv.problems.find((p) => p.kind === 'broken-link')
    assert.deepEqual([broken?.severity, broken?.agents], ['error', ['codex', 'pi', 'opencode']])
    assert.equal(inv.problems[0]?.severity, 'error')
  } finally {
    await t.cleanup()
  }
})

test('inventory: project skills up to the repository root; Pi needs trust', async () => {
  const t = await tempTree()
  try {
    await home(t)
    const project = t.path('work/repo/app/src')
    const untrusted = await buildInventory({ env: t.env(), project })
    assert.equal(untrusted.project?.repoRoot, t.path('work/repo'))
    assert.equal(names(untrusted, 'codex').includes('proj'), true)
    assert.equal(names(untrusted, 'opencode').includes('proj'), true)
    assert.equal(names(untrusted, 'claude').includes('proj'), false)
    assert.equal(names(untrusted, 'pi').includes('proj'), false)
    assert.deepEqual(kinds(untrusted, null), ['untrusted-project'])
    assert.equal(untrusted.skills.find((s) => s.name === 'proj')?.scope, 'project')

    await t.file('home/.pi/agent/trust.json', JSON.stringify({ [t.path('work/repo')]: true }))
    const trusted = await buildInventory({ env: t.env(), project })
    assert.equal(names(trusted, 'pi').includes('proj'), true)
    assert.deepEqual(kinds(trusted, null), [])
  } finally {
    await t.cleanup()
  }
})

test('inventory: agent folders move with the launch environment', async () => {
  const t = await tempTree()
  try {
    await home(t)
    await t.skill('accounts/codex-b/skills/only-b')
    await t.skill('accounts/claude-b/skills/claude-b')
    const inv = await buildInventory({
      env: t.env({ CODEX_HOME: t.path('accounts/codex-b'), CLAUDE_CONFIG_DIR: t.path('accounts/claude-b') }),
      project: null
    })
    assert.deepEqual(names(inv, 'codex'), ['new-name', 'only-b', 'shared'])
    assert.deepEqual(names(inv, 'claude'), ['claude-b'])
  } finally {
    await t.cleanup()
  }
})

test('inventory: skills turned off in the settings of Codex and OpenCode', async () => {
  const t = await tempTree()
  try {
    await home(t)
    // Codex: the shared copy by path (through ~), the renamed one by name. OpenCode: deny `old` and `cl*`, then allow `cloud` again.
    await t.file(
      'home/.codex/config.toml',
      [
        'model = "x" # not a skill switch',
        '[[skills.config]]',
        'path = "~/.agents/skills/shared/SKILL.md"',
        'enabled = false',
        '',
        '[[skills.config]] # by name',
        "name = 'new-name'",
        'enabled = false',
        '[[skills.config]]',
        'path = "/both/selectors"',
        'name = "shared"',
        'enabled = false',
        '[projects."/x"]',
        'enabled = false'
      ].join('\n')
    )
    await t.file('home/.config/opencode/opencode.json', '{ "permission": { "skill": { "old": "deny", "cl*": "deny" } } }')
    await t.file('home/.config/opencode/opencode.jsonc', '{\n  // later file\n  "permission": { "skill": { "cloud": "allow", }, },\n}')
    const inv = await buildInventory({ env: t.env(), project: null })
    const codex = inv.agents.find((a) => a.id === 'codex')
    assert.deepEqual(names(inv, 'codex'), ['shared'])
    assert.deepEqual(codex?.skills.shared?.visible, [t.path('home/.codex/skills/shared')])
    assert.deepEqual(codex?.disabled.shared, [{ id: t.path('home/.agents/skills/shared'), by: t.path('home/.codex/config.toml') }])
    assert.equal(codex?.settingsFiles.includes(t.path('home/.codex/config.toml')), true)
    assert.deepEqual(names(inv, 'opencode'), ['cloud', 'new-name', 'shared'])
    assert.deepEqual(inv.agents.find((a) => a.id === 'opencode')?.disabled.old?.map((o) => o.by), [t.path('home/.config/opencode/opencode.json')])

    const cell = (skill: string, agent: AgentId) => inv.skills.find((s) => s.name === skill)?.cells[agent]
    assert.deepEqual([cell('old', 'opencode')?.state, cell('old', 'opencode')?.off], ['absent', true])
    assert.deepEqual([cell('new-name', 'codex')?.state, cell('new-name', 'codex')?.off], ['absent', true])
    assert.deepEqual([cell('shared', 'codex')?.multiple, cell('shared', 'codex')?.off], [false, false])
    // No duplicate for Codex and no hidden-folder load for OpenCode any more; a copy turned off is not "unread".
    assert.deepEqual(kinds(inv, 'shared'), ['agents-disagree', 'redundant-path'])
    assert.deepEqual(kinds(inv, 'old'), [])
  } finally {
    await t.cleanup()
  }
})
