import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import { demo } from './fixtures/demo.ts'
import { demoUsage } from './fixtures/usage.ts'
import * as panel from './panel.tsx'
import type { FileContent } from './protocol.ts'

function file(input: { id: string; file?: string }): FileContent {
  const found = demo.files[`${input.id}|${input.file ?? 'SKILL.md'}`]
  if (!found) throw hostError('invalid_params', 'no such file')
  return found
}

function host(extra: Record<string, unknown> = {}) {
  const hides: { key: string; hidden: boolean }[] = []
  const intends: { key: string; intended: boolean }[] = []
  const inserts: { terminalId: string; names: string[] }[] = []
  const inventoryCalls: unknown[] = []
  const usageCalls: unknown[] = []
  const clears: unknown[] = []
  const h = mockHost({
    requests: {
      'inventory.get': (input) => {
        inventoryCalls.push(input)
        return demo.snapshot
      },
      'skill.detail': (input) => demo.details[input.name] ?? null,
      'skill.file': file,
      'problem.hide': (input) => {
        hides.push(input)
        return { ok: true as const }
      },
      'agents.get': () => ({
        agents: [
          { terminalId: 't-codex', agent: 'codex' as const, kind: 'codex', title: 'fix the build', state: 'waiting' as const, ready: true },
          { terminalId: 't-claude', agent: 'claude' as const, kind: 'claude', title: null, state: 'working' as const, ready: false }
        ]
      }),
      'skills.insert': (input) => {
        inserts.push({ terminalId: input.terminalId, names: input.names })
        return { text: 'Use these skills for this task: jira (/home/u/.claude/skills/jira/SKILL.md). ', skipped: [] }
      },
      'problem.intend': (input) => {
        intends.push(input)
        return { ok: true as const }
      },
      'usage.get': (input) => {
        usageCalls.push(input)
        return demoUsage()
      },
      'usage.clear': (input) => {
        clears.push(input)
        return { ok: true as const }
      },
      ...extra
    }
  })
  return { h, hides, intends, inserts, inventoryCalls, usageCalls, clears }
}

test('overview: agents found, the one missing, problems first', async () => {
  const view = await mount(panel, { host: host().h })
  assert.deepEqual(view.rowsOf({ label: 'Agents' }), ['claude', 'codex', 'pi', 'opencode', 'gemini'])
  assert.ok(view.find({ text: 'Not installed: Antigravity CLI' }))
  // The period of the Used column is named beside it, not only under Loads.
  const columns = view.find({ label: 'Agents', type: 'Table' })?.props.columns as { key: string; label: string }[]
  assert.equal(columns.find((c) => c.key === 'used')?.label, 'Used, 30 d')
  assert.ok(view.find({ text: /^Used: how many of these skills the agent loaded in the last 30 days/ }))
  // One titled list per kind, naming the skills.
  assert.ok(view.find({ text: 'Broken link · 1' }))
  assert.ok(view.find({ text: 'Agents load different versions · 2' }))
  assert.ok(view.find({ type: 'ListItem', label: 'old-tool' }))
  // Info problems stay folded.
  assert.equal(view.find({ type: 'ListItem', label: 'docker' }), null)
  assert.ok(view.find({ label: /^Info \(\d+\)$/ }))
  assert.deepEqual([view.errors, view.warnings, view.refusals], [[], [], []])
  await view.unmount()
})

test('a problem opens its skill: agents, copies and the SKILL.md most agents load', async () => {
  const view = await mount(panel, { host: host().h })
  await view.press({ type: 'ListItem', label: 'graphify' })
  assert.equal(view.valueOf({ label: 'SkillDesk views' }), 'skill')
  assert.ok(view.find({ type: 'Heading', text: 'graphify' }))
  assert.ok(view.find({ text: '4 versions' }))
  const md = view.find({ type: 'Markdown' })
  assert.match(String(md?.props.content), /Shared variant/)
  assert.equal(String(md?.props.content).startsWith('---'), false)
  assert.ok(view.find({ label: 'Agents and the copies they load' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('skill card: a copy the agent\'s settings turn off, and the file that does it', async () => {
  const view = await mount(panel, { host: host().h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  await view.activateRow({ label: 'Skills', type: 'Table' }, 'jira')
  const tree = view.find({ label: 'Agents and the copies they load' })
  const items = (tree?.props.items ?? []) as { label: string; children?: { label: string; description?: string }[] }[]
  const oc = items.find((i) => i.label.startsWith('OpenCode'))
  assert.equal(oc?.label, 'OpenCode — turned off in its settings')
  assert.deepEqual(
    oc?.children?.filter((c) => c.label.startsWith('Turned off')).map((c) => [c.label, c.description]),
    [
      ['Turned off: ~/.agents/skills/jira', 'by ~/.config/opencode/opencode.jsonc'],
      ['Turned off: ~/.claude/skills/jira', 'by ~/.config/opencode/opencode.jsonc']
    ]
  )
  await view.unmount()
})

test('graphify card: the copies and their files', async () => {
  const view = await mount(panel, { host: host().h })
  await view.press({ type: 'ListItem', label: 'graphify' })
  await view.selectItem({ label: 'Copies and their files' }, 'f|/home/u/.agents/skills/graphify|scripts/run.py')
  assert.equal(view.find({ type: 'CodeView' })?.props.code, 'print("run")\n')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('skills: search, agent filter and problems only', async () => {
  const view = await mount(panel, { host: host().h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  const table = { label: 'Skills', type: 'Table' }
  assert.equal(view.rowsOf(table).length, 9)
  await view.type({ label: 'Search skills' }, 'pd')
  assert.deepEqual(view.rowsOf(table), ['pdf'])
  await view.type({ label: 'Search skills' }, '', { replace: true })
  await view.select({ label: 'Agent' }, 'claude')
  assert.deepEqual(view.rowsOf(table), ['graphify', 'jira', 'pdf'])
  await view.select({ label: 'Agent' }, 'any')
  await view.toggle({ label: 'Only skills with problems' })
  assert.deepEqual(view.rowsOf(table), ['desk-computer-use', 'emulator', 'graphify', 'old-tool', 'pdf'])
  await view.activateRow(table, 'pdf')
  assert.equal(view.valueOf({ label: 'SkillDesk views' }), 'skill')
  await view.unmount()
})

test('an agent row lists that agent’s skills', async () => {
  const view = await mount(panel, { host: host().h })
  await view.activateRow({ label: 'Agents' }, 'claude')
  assert.equal(view.valueOf({ label: 'SkillDesk views' }), 'skills')
  assert.deepEqual(view.rowsOf({ label: 'Skills', type: 'Table' }), ['graphify', 'jira', 'pdf'])
  await view.unmount()
})

test('hide a problem from the skill view', async () => {
  const { h, hides } = host()
  const view = await mount(panel, { host: h })
  await view.press({ type: 'ListItem', label: 'old-tool' })
  await view.press({ text: 'Hide until it changes' })
  assert.equal(hides.length, 1)
  assert.equal(hides[0]?.hidden, true)
  await view.unmount()
})

test('mark a problem intended, and take the mark back', async () => {
  const { h, intends } = host()
  const view = await mount(panel, { host: h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  await view.activateRow({ label: 'Skills', type: 'Table' }, 'pdf')
  const problem = demo.details.pdf?.problems.find((p) => p.kind === 'agents-disagree')
  assert.ok(problem)
  await view.press({ text: 'This is intended' })
  assert.deepEqual(intends, [{ key: problem.intentKey, intended: true }])
  await view.unmount()

  // A detail whose problem is marked: the note, and only the button that takes the mark back.
  const pdf = demo.details.pdf
  assert.ok(pdf)
  const marked = { ...pdf, problems: pdf.problems.map((p) => ({ ...p, hidden: true, intended: true })) }
  const again = host({ 'skill.detail': () => marked })
  const view2 = await mount(panel, { host: again.h })
  await view2.select({ label: 'SkillDesk views' }, 'skills')
  await view2.activateRow({ label: 'Skills', type: 'Table' }, 'pdf')
  assert.ok(view2.find({ text: /^Marked as intended/ }))
  assert.equal(view2.find({ text: 'This is intended' }), null)
  assert.equal(view2.find({ text: 'Hide until it changes' }), null)
  await view2.press({ text: 'Not intended any more' })
  assert.deepEqual(again.intends, [{ key: problem.intentKey, intended: false }])
  await view2.unmount()
})

test('a broken link can be hidden but not marked intended', async () => {
  const view = await mount(panel, { host: host().h })
  await view.press({ type: 'ListItem', label: 'old-tool' })
  assert.ok(view.find({ text: 'Hide until it changes' }))
  assert.equal(view.find({ text: 'This is intended' }), null)
  await view.unmount()
})

test('skills: picked rows go to a waiting agent, and the pick outlives a filter', async () => {
  const { h, inserts } = host()
  const view = await mount(panel, { host: h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  const table = { label: 'Skills', type: 'Table' }
  const basket = () => view.findAll({ type: 'Callout' }).find((c) => String(c.props.title).startsWith('Picked for an agent'))
  assert.equal(basket(), undefined)
  await view.selectRows(table, ['jira', 'pdf'])
  assert.equal(basket()?.props.title, 'Picked for an agent (2)')
  // Hidden by the search, pdf stays picked.
  await view.type({ label: 'Search skills' }, 'jira')
  await view.selectRows(table, ['jira'])
  assert.ok(view.find({ text: 'pdf, jira' }))
  // Only Codex waits for a message.
  await view.press({ text: 'Insert into Codex' })
  assert.deepEqual(inserts, [{ terminalId: 't-codex', names: ['pdf', 'jira'] }])
  assert.ok(view.find({ text: /^Typed into the agent's input, not sent/ }))
  await view.press({ text: 'Clear' })
  assert.equal(basket(), undefined)
  await view.unmount()
})

test('skills: nothing to insert into while every agent is busy', async () => {
  const busy = { agents: [{ terminalId: 't-claude', agent: 'claude' as const, kind: 'claude', title: null, state: 'working' as const, ready: false }] }
  const view = await mount(panel, { host: host({ 'agents.get': () => busy }).h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  await view.selectRows({ label: 'Skills', type: 'Table' }, ['jira'])
  assert.ok(view.find({ text: /^No agent here waits for a message/ }))
  assert.equal(view.find({ text: /^Insert into/ }), null)
  await view.unmount()
})

test('follows the focused workspace and rescans on worker news', async () => {
  const { h, inventoryCalls, usageCalls } = host()
  const view = await mount(panel, { host: h })
  const before = inventoryCalls.length
  const usageBefore = usageCalls.length
  await view.emit('workspace.changed', { context: { workspaceId: 'ws-2', branch: 'main', displayName: 'two', terminals: [] } })
  assert.deepEqual(inventoryCalls.at(-1), { workspaceId: 'ws-2', refresh: false })
  await view.post('inventory.changed', { at: 1 })
  assert.equal(inventoryCalls.length, before + 2)
  await view.post('usage.changed', { at: 2 })
  assert.equal(usageCalls.length, usageBefore + 1)
  assert.equal(inventoryCalls.length, before + 2)
  await view.unmount()
})

test('a failed scan says so and offers to retry', async () => {
  const { h } = host({
    'inventory.get': () => {
      throw hostError('action_failed', 'EACCES: permission denied')
    }
  })
  const view = await mount(panel, { host: h })
  assert.ok(view.find({ text: 'Could not read the skill folders' }) ?? view.find({ label: 'Could not read the skill folders' }))
  assert.ok(view.find({ role: 'button', text: 'Try again' }))
  await view.unmount()
})

test('Russian when Orca speaks Russian', async () => {
  const view = await mount(panel, { host: host().h, locale: 'ru-RU' })
  assert.ok(view.find({ label: 'Агенты' }))
  assert.ok(view.find({ text: 'Битая ссылка · 1' }))
  await view.unmount()
})

type Row = { key: string; cells: Record<string, unknown> }
const rowsIn = (view: Awaited<ReturnType<typeof mount>>, label: string) =>
  (view.find({ type: 'Table', label })?.props.rows ?? []) as Row[]

test('loads: skills each agent used in 30 days, the latest loads, and who sent no data', async () => {
  const view = await mount(panel, { host: host().h })
  assert.deepEqual(
    rowsIn(view, 'Agents').map((r) => [r.key, r.cells.used]),
    [
      ['claude', '2'],
      ['codex', '1'],
      ['pi', '—'],
      ['opencode', '—'],
      ['gemini', '—']
    ]
  )
  assert.equal(view.findAll({ type: 'ListItem', label: 'jira' }).length, 1)
  // Not a skill of the inventory: listed, but nothing to open.
  assert.equal(view.find({ type: 'ListItem', label: 'keybindings-help' })?.props.onPress, undefined)
  assert.ok(view.find({ text: /No tool calls seen yet from Pi, OpenCode, Gemini CLI\./ }))
  await view.press({ type: 'ListItem', label: 'jira' })
  assert.ok(view.find({ type: 'Heading', text: 'jira' }))
  await view.unmount()
})

test('skills: • marks an agent’s recent loads, and the loads filter', async () => {
  const view = await mount(panel, { host: host().h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  const graphify = rowsIn(view, 'Skills').find((r) => r.key === 'graphify')
  assert.equal(graphify?.cells.agents, "Cl• Cx²• Pi Oc Ge ≠")
  // Codex's settings turn docker off.
  assert.equal(rowsIn(view, 'Skills').find((r) => r.key === 'docker')?.cells.agents, 'Cx⊘ Pi Oc Ge')
  assert.equal(String(rowsIn(view, 'Skills').find((r) => r.key === 'pdf')?.cells.agents).includes('•'), false)
  await view.select({ label: 'Loads' }, 'used')
  assert.deepEqual(view.rowsOf({ label: 'Skills', type: 'Table' }), ['graphify', 'jira'])
  await view.select({ label: 'Agent' }, 'codex')
  assert.deepEqual(view.rowsOf({ label: 'Skills', type: 'Table' }), ['graphify'])
  await view.select({ label: 'Agent' }, 'any')
  await view.select({ label: 'Loads' }, 'unused')
  assert.equal(view.rowsOf({ label: 'Skills', type: 'Table' }).length, 7)
  await view.unmount()
})

test('overview: a bar per agent for the skills in use, and the most loaded skills', async () => {
  const view = await mount(panel, { host: host().h })
  const bars = view.findAll({ type: 'Progress' }).map((b) => [b.label, b.props.value])
  // Agents Orca heard from only; then the skills, scaled to the most loaded one.
  assert.deepEqual(bars.slice(0, 2).map((b) => String(b[0]).split(':')[0]), ['Claude Code', 'Codex'])
  assert.deepEqual(bars.slice(2), [
    ['graphify: 15 · Cl 12 · Cx 3', 100],
    ['jira: 1 · Cl 1', 7],
    ['keybindings-help: 1 · Cl 1', 7],
    ['pdf: 1 · Cx 1', 7]
  ])
  assert.ok(view.find({ text: '15 · Cl 12 · Cx 3' }))
  await view.press({ type: 'Link', text: 'graphify' })
  assert.ok(view.find({ type: 'Heading', text: 'graphify' }))
  await view.unmount()
})

test('skills: sorted by loads and by the last load, of one agent when one is chosen', async () => {
  const view = await mount(panel, { host: host().h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  const table = { label: 'Skills', type: 'Table' }
  await view.sort(table, 'loads')
  await view.sort(table, 'loads')
  assert.deepEqual(view.rowsOf(table).slice(0, 3), ['graphify', 'jira', 'pdf'])
  assert.deepEqual(rowsIn(view, 'Skills').slice(0, 2).map((r) => r.cells.loads), [15, 1])
  await view.sort(table, 'last')
  await view.sort(table, 'last')
  assert.deepEqual(view.rowsOf(table).slice(0, 3), ['graphify', 'jira', 'pdf'])
  await view.select({ label: 'Agent' }, 'codex')
  assert.equal(rowsIn(view, 'Skills').find((r) => r.key === 'graphify')?.cells.loads, 3)
  await view.unmount()
})

test('skill card: loads per agent, and a copy SkillDesk did not expect', async () => {
  const view = await mount(panel, { host: host().h })
  await view.press({ type: 'ListItem', label: 'pdf' })
  const items = (view.find({ type: 'KeyValue', label: 'Loads per agent' })?.props.items ?? []) as { label: string; value: string; tone?: string }[]
  const byAgent = Object.fromEntries(items.map((i) => [i.label, i]))
  assert.match(byAgent.Codex?.value ?? '', /^1×, last 35 d ago · read ~\/.claude\/skills\/synced\/bucket-1\/pdf · not the copy SkillDesk expected$/)
  assert.equal(byAgent.Codex?.tone, 'warning')
  assert.match(byAgent['Claude Code']?.value ?? '', /^none since \d{4}-\d{2}-\d{2}$/)
  assert.equal(byAgent.Pi?.value, 'no tool calls seen from it yet')
  await view.unmount()
})

test('the load history can be cleared', async () => {
  const { h, clears } = host()
  const view = await mount(panel, { host: h })
  await view.toggle({ label: 'Load history' })
  // Nothing is forgotten on the first press, and Cancel steps back.
  await view.press({ text: 'Clear load history' })
  assert.equal(clears.length, 0)
  await view.press({ text: 'Cancel' })
  await view.press({ text: 'Clear load history' })
  await view.press({ text: 'Yes, forget 18 loads' })
  assert.equal(clears.length, 1)
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('skill card: Back returns to the tab it was opened from, and the skill can be picked there', async () => {
  const view = await mount(panel, { host: host().h })
  const tabs = { label: 'SkillDesk views' }
  await view.press({ type: 'ListItem', label: 'old-tool' })
  await view.press({ text: '‹ Overview' })
  assert.equal(view.valueOf(tabs), 'overview')
  await view.select(tabs, 'skills')
  await view.activateRow({ label: 'Skills', type: 'Table' }, 'jira')
  await view.press({ text: 'Pick for an agent' })
  assert.ok(view.find({ text: 'Picked for an agent' }))
  // The Skills tab says how many are picked, and the table shows the row selected.
  assert.ok(view.find({ type: 'Tab', label: 'Skills · 1' }))
  await view.press({ text: '‹ Skills' })
  assert.equal(view.valueOf(tabs), 'skills')
  assert.deepEqual(view.find({ label: 'Skills', type: 'Table' })?.props.selected, ['jira'])
  await view.unmount()
})

test('skills: filters reset in one press', async () => {
  const view = await mount(panel, { host: host().h })
  await view.select({ label: 'SkillDesk views' }, 'skills')
  const table = { label: 'Skills', type: 'Table' }
  assert.equal(view.find({ text: 'Reset filters' }), null)
  await view.type({ label: 'Search skills' }, 'pdf')
  await view.select({ label: 'Agent' }, 'codex')
  assert.deepEqual(view.rowsOf(table), ['pdf'])
  await view.press({ text: 'Reset filters' })
  assert.equal(view.rowsOf(table).length, 9)
  assert.equal(view.find({ text: 'Reset filters' }), null)
  await view.unmount()
})
