import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildInventory } from './core/inventory.ts'
import { demoHome, tempTree, type Tree } from './core/testkit.ts'
import * as main from './worker.ts'

const codeOf = (e: unknown): string => String((e as { code?: unknown }).code)

async function setup(t: Tree) {
  const { project } = await demoHome(t)
  main.runtime.env = () => t.env()
  main.runtime.debounceMs = 50
  main.runtime.saveMs = 20
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws-app', branch: 'main', displayName: 'app', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-app', kind: 'folder', name: 'app', path: project, branch: 'main', hostId: 'local' },
          { id: 'ws-remote', kind: 'worktree', name: 'server', path: '/srv/app', branch: 'main', hostId: 'ssh:box' }
        ],
        truncated: false
      },
      'agents.list': {
        agents: [
          { terminalId: 't-codex', title: 'fix the build', agent: 'codex', state: 'waiting', stateStartedAt: 1 },
          { terminalId: 't-claude', title: null, agent: 'claude', state: 'working', stateStartedAt: 1 },
          { terminalId: 't-other', title: null, agent: 'aider', state: 'done', stateStartedAt: 1 },
          { terminalId: null, title: null, agent: 'pi', state: 'done', stateStartedAt: 1 }
        ]
      },
      'terminal.sendText': { accepted: true }
    }
  })
  return { project, worker: await mountWorker(main, { host }) }
}

async function until(check: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return check()
}

test('worker: inventory for the focused workspace, a remote one, and no workspace', async () => {
  const t = await tempTree()
  const { project, worker } = await setup(t)
  try {
    const focused = await worker.request('inventory.get', {})
    assert.deepEqual([focused.workspace.path, focused.workspace.repoRoot], [project, project])
    assert.equal(focused.skills.some((s) => s.name === 'deploy'), true)

    const remote = await worker.request('inventory.get', { workspaceId: 'ws-remote' })
    assert.deepEqual([remote.workspace.remote, remote.workspace.path], [true, null])
    assert.equal(remote.skills.some((s) => s.name === 'deploy'), false)

    const none = await worker.request('inventory.get', { workspaceId: null })
    assert.equal(none.workspace.id, null)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: skill detail and files, never outside the skill', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    const detail = await worker.request('skill.detail', { name: 'graphify' })
    assert.equal(detail?.installs.length, 4)
    const main = detail?.main as string
    const skillMd = await worker.request('skill.file', { id: main })
    assert.equal(skillMd.file, 'SKILL.md')
    assert.match(skillMd.text ?? '', /Shared variant/)
    const script = await worker.request('skill.file', { id: main, file: 'scripts/run.py' })
    assert.equal(script.text, 'print("run")\n')
    await assert.rejects(worker.request('skill.file', { id: main, file: '../../../.gemini/settings.json' }), (e) => codeOf(e) === 'invalid_params')
    await assert.rejects(worker.request('skill.file', { id: '/etc' }), (e) => codeOf(e) === 'invalid_params')
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: a hide is stored and shown in the next snapshot', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    const before = await worker.request('inventory.get', {})
    const problem = before.problems.find((p) => p.kind === 'broken-link')
    assert.ok(problem)
    await worker.request('problem.hide', { key: problem.key, hidden: true })
    assert.ok(problem.key in (worker.host.data().storage.hidden as Record<string, number>))
    assert.equal(worker.posts.at(-1)?.event, 'inventory.changed')
    const after = await worker.request('inventory.get', {})
    assert.equal(after.problems.find((p) => p.key === problem.key)?.hidden, true)
    assert.equal(after.skills.find((s) => s.name === 'old-tool')?.severity, null)
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: a mark "intended" is stored apart from hides and shown in the next snapshot', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    const before = await worker.request('inventory.get', {})
    const problem = before.problems.find((p) => p.kind === 'agents-disagree' && p.skill === 'pdf')
    assert.ok(problem)
    await worker.request('problem.intend', { key: problem.intentKey, intended: true })
    assert.ok(problem.intentKey in (worker.host.data().storage.intended as Record<string, number>))
    assert.equal(worker.host.data().storage.hidden, undefined)
    assert.equal(worker.posts.at(-1)?.event, 'inventory.changed')
    const after = await worker.request('inventory.get', {})
    const shown = after.problems.find((p) => p.intentKey === problem.intentKey)
    assert.deepEqual([shown?.hidden, shown?.intended], [true, true])
    await worker.request('problem.intend', { key: problem.intentKey, intended: false })
    const cleared = await worker.request('inventory.get', {})
    assert.equal(cleared.problems.find((p) => p.intentKey === problem.intentKey)?.intended, false)
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: picked skills are typed to a waiting agent, with the copies it loads and no Enter', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    const { agents } = await worker.request('agents.get', {})
    assert.deepEqual(
      agents.map((a) => [a.terminalId, a.agent, a.ready]),
      [
        ['t-codex', 'codex', true],
        ['t-claude', 'claude', false],
        ['t-other', null, true]
      ]
    )
    const sent = await worker.request('skills.insert', { terminalId: 't-codex', names: ['graphify', 'jira', 'nothing'] })
    assert.deepEqual(sent.skipped, ['nothing'])
    // Codex has its own graphify; the line is one line.
    assert.match(sent.text, /^Use these skills for this task: graphify \(\S+\/\.codex\/skills\/graphify\/SKILL\.md\), jira \(\S+SKILL\.md\)\. $/)
    const call = worker.host.calls.filter((c) => c.method === 'terminal.sendText').at(-1)
    assert.deepEqual(call?.params, { terminalId: 't-codex', text: sent.text, enter: false })
    // A working agent, an unknown terminal and no known skill are all refused, and nothing is typed.
    const before = worker.host.calls.filter((c) => c.method === 'terminal.sendText').length
    await assert.rejects(worker.request('skills.insert', { terminalId: 't-claude', names: ['jira'] }), /busy/)
    await assert.rejects(worker.request('skills.insert', { terminalId: 't-gone', names: ['jira'] }), /no such agent/)
    await assert.rejects(worker.request('skills.insert', { terminalId: 't-codex', names: ['nothing'] }), /none of these/)
    assert.equal(worker.host.calls.filter((c) => c.method === 'terminal.sendText').length, before)
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: a change on disk reaches the panel, a read does not', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    await worker.request('inventory.get', {})
    await worker.request('skill.file', { id: t.path('home/.agents/skills/docker') })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(worker.posts.length, 0)
    await t.skill('home/.agents/skills/fresh')
    assert.equal(await until(() => worker.posts.some((p) => p.event === 'inventory.changed')), true)
    const snap = await worker.request('inventory.get', {})
    assert.equal(snap.skills.some((s) => s.name === 'fresh'), true)
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: watches the folder a missing root would appear in, for that name only', async () => {
  const t = await tempTree()
  const { project } = await demoHome(t)
  try {
    const plan = main.watchPlan(await buildInventory({ env: t.env(), project }))
    assert.equal(plan.roots.includes(t.path('home/work/app/.agents/skills')), true)
    // Gemini CLI's ~/.gemini/skills and Antigravity's folders under ~/.gemini, none there yet.
    assert.equal(plan.parents[t.path('home/.gemini')]?.includes('skills'), true)
    assert.equal(plan.parents[project]?.includes('.claude'), true)
    // Settings files with skill switches, watched by name in their folder.
    assert.equal(plan.parents[t.path('home/.codex')]?.includes('config.toml'), true)
    assert.equal(plan.parents[t.path('home/.config/opencode')]?.includes('opencode.jsonc'), true)
    // A root inside one already watched recursively is not watched again.
    assert.equal(plan.roots.some((r) => r.startsWith(t.path('home/.agents/skills') + '/')), false)
  } finally {
    await t.cleanup()
  }
})

test('worker: a skill folder created in the project is noticed, other files there are not', async () => {
  const t = await tempTree()
  const { worker } = await setup(t)
  try {
    await worker.request('inventory.get', {})
    await t.file('home/work/app/README.md', 'notes')
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(worker.posts.length, 0)
    await t.skill('home/work/app/.claude/skills/local-only')
    assert.equal(await until(() => worker.posts.some((p) => p.event === 'inventory.changed')), true)
    const snap = await worker.request('inventory.get', {})
    assert.equal(snap.skills.find((s) => s.name === 'local-only')?.cells.claude?.state, 'loaded')
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: loads from the tool-call hook land in the log, other calls do not', async () => {
  const t = await tempTree()
  const { project, worker } = await setup(t)
  const ws = `repo-1::${project}`
  const fire = (agent: string, tool: string, input: unknown, output?: unknown) =>
    worker.hooks.fire('agent.tool.after', { agent, workspaceId: ws, tool, input: input as never, ...(output === undefined ? {} : { output: output as never }) })
  try {
    assert.equal((await fire('claude', 'Skill', { skill: 'graphify' })).kind, 'continue')
    await fire('codex', 'Bash', { command: `cat ${t.path('home/.codex/skills/graphify/SKILL.md')}` })
    await fire('codex', 'Bash', { command: 'sed -n 1,80p .agents/skills/deploy/SKILL.md' })
    // Not loads: Claude reading a skill file, Codex writing one, a SKILL.md no agent reads.
    await fire('claude', 'Read', { file_path: t.path('home/.claude/skills/pdf/SKILL.md') })
    await fire('codex', 'Bash', { command: "cat > .agents/skills/new/SKILL.md <<'EOF'\nx\nEOF" })
    await fire('codex', 'Bash', { command: 'cat docs/SKILL.md' })
    await fire('pi', 'bash', { command: 'ls' })
    // Reads wait for a scan, so the two loads may be saved in separate writes.
    let usage = await worker.request('usage.get', {})
    for (let i = 0; i < 100 && !(usage.stats.deploy && worker.posts.some((p) => p.event === 'usage.changed')); i++) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      usage = await worker.request('usage.get', {})
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    usage = await worker.request('usage.get', {})
    assert.deepEqual(Object.keys(usage.stats).sort(), ['deploy', 'graphify'])
    assert.deepEqual([usage.stats.graphify?.claude?.via, usage.stats.graphify?.claude?.project], ['tool', project])
    assert.equal(usage.stats.graphify?.codex?.path, t.path('home/.codex/skills/graphify'))
    assert.equal(usage.stats.deploy?.codex?.path, t.path('home/work/app/.agents/skills/deploy'))
    assert.equal(usage.stats.pdf, undefined)
    // Pi's calls show that Orca reports them, though none was a load.
    assert.deepEqual(Object.keys(usage.seen).sort(), ['claude', 'codex', 'pi'])
    assert.equal(usage.recent[0]?.skill, 'deploy')
    const stored = worker.host.data().storage.usage as { stats: Record<string, unknown> }
    assert.deepEqual(Object.keys(stored.stats).sort(), ['deploy', 'graphify'])
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})

test('worker: clearing the log starts counting again', async () => {
  const t = await tempTree()
  const { project, worker } = await setup(t)
  try {
    await worker.hooks.fire('agent.tool.after', { agent: 'claude', workspaceId: `r::${project}`, tool: 'Skill', input: { skill: 'jira' } })
    assert.equal(await until(() => worker.posts.some((p) => p.event === 'usage.changed')), true)
    assert.equal((await worker.request('usage.get', {})).loads, 1)
    await worker.request('usage.clear', {})
    const after = await worker.request('usage.get', {})
    assert.deepEqual([after.loads, after.recent.length, Object.keys(after.stats).length], [0, 0, 0])
  } finally {
    await worker.deactivate()
    await t.cleanup()
  }
})
