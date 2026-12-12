import { assert, test } from 'orca/testing'
import { listFiles, readSkillFile } from './files.ts'
import { buildInventory } from './inventory.ts'
import { demoHome, tempTree } from './testkit.ts'
import { buildDetail, buildSnapshot } from './view.ts'

const codeOf = (e: unknown): string => String((e as { code?: unknown }).code)

const ws = { id: 'w', name: 'app', path: null, repoRoot: null, remote: false }

test('snapshot: one row per name, worst problem per skill, hides by key', async () => {
  const t = await tempTree()
  try {
    const { project } = await demoHome(t)
    const inv = await buildInventory({ env: t.env(), project })
    const snap = buildSnapshot(inv, { ...ws, path: project }, 5)
    assert.deepEqual(
      snap.skills.map((s) => s.name),
      ['deploy', 'desk-computer-use', 'docker', 'emulator', 'graphify', 'jira', 'old-tool', 'pdf', 'review']
    )
    const graphify = snap.skills.find((s) => s.name === 'graphify')
    assert.deepEqual([graphify?.severity, graphify?.versions, graphify?.installs], ['warning', 4, 4])
    assert.equal(snap.skills.find((s) => s.name === 'old-tool')?.severity, 'error')
    assert.equal(snap.skills.find((s) => s.name === 'review')?.cells.codex?.manualOnly, true)
    assert.equal(snap.skills.find((s) => s.name === 'review')?.cells.opencode?.manualOnly, false)

    // Hiding every graphify problem leaves the skill with none.
    const keys = snap.problems.filter((p) => p.skill === 'graphify').map((p) => p.key)
    const hidden = Object.fromEntries(keys.map((k) => [k, 1]))
    const after = buildSnapshot(inv, ws, 5, { hidden, intended: {} })
    assert.equal(after.skills.find((s) => s.name === 'graphify')?.severity, null)
    assert.equal(after.problems.filter((p) => p.hidden).length, keys.length)
  } finally {
    await t.cleanup()
  }
})

test('snapshot: a hide lapses when the content it is about changes', async () => {
  const t = await tempTree()
  try {
    await demoHome(t)
    const first = buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1)
    const key = first.problems.find((p) => p.kind === 'agents-disagree' && p.skill === 'pdf')?.key as string
    assert.equal(buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1, { hidden: { [key]: 1 }, intended: {} }).problems.find((p) => p.key === key)?.hidden, true)
    await t.file('home/.agents/skills/synced/bucket-1/pdf/extra.md', 'new file')
    const changed = buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1, { hidden: { [key]: 1 }, intended: {} })
    const pdf = changed.problems.find((p) => p.kind === 'agents-disagree' && p.skill === 'pdf')
    assert.notEqual(pdf?.key, key)
    assert.equal(pdf?.hidden, false)
  } finally {
    await t.cleanup()
  }
})

test('snapshot: a mark "intended" survives new content, not a new copy', async () => {
  const t = await tempTree()
  try {
    await demoHome(t)
    const disagree = (snap: ReturnType<typeof buildSnapshot>) => snap.problems.find((p) => p.kind === 'agents-disagree' && p.skill === 'pdf')
    const first = disagree(buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1))
    assert.ok(first)
    const marks = { hidden: {}, intended: { [first.intentKey]: 1 } }
    const marked = disagree(buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1, marks))
    assert.deepEqual([marked?.hidden, marked?.intended], [true, true])
    // New content in a copy: a hide would lapse, the mark stays.
    await t.file('home/.agents/skills/synced/bucket-1/pdf/extra.md', 'new file')
    const updated = disagree(buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1, marks))
    assert.notEqual(updated?.key, first.key)
    assert.deepEqual([updated?.intentKey, updated?.hidden, updated?.intended], [first.intentKey, true, true])
    // A new copy that OpenCode loads first: the problem is about other copies now and shows again.
    await t.skill('home/.config/opencode/skills/pdf', { description: 'Reads and fills PDF files.', body: '# pdf\n\nThird copy.' })
    const grown = disagree(buildSnapshot(await buildInventory({ env: t.env(), project: null }), ws, 1, marks))
    assert.notEqual(grown?.intentKey, first.intentKey)
    assert.deepEqual([grown?.hidden, grown?.intended], [false, false])
  } finally {
    await t.cleanup()
  }
})

test('detail: what each agent loads, the copy most agents load, the files', async () => {
  const t = await tempTree()
  try {
    await demoHome(t)
    const inv = await buildInventory({ env: t.env(), project: null })
    const d = await buildDetail(inv, 'graphify')
    assert.ok(d)
    assert.equal(d.main, t.path('home/.agents/skills/graphify'))
    assert.deepEqual(
      d.agents.map((a) => [a.id, a.state, a.visible.length]),
      [
        ['claude', 'loaded', 1],
        ['codex', 'loaded', 2],
        ['pi', 'loaded', 1],
        ['opencode', 'loaded', 1],
        ['gemini', 'loaded', 1]
      ]
    )
    assert.deepEqual(d.installs.find((i) => i.id === d.main)?.files, ['SKILL.md', 'references/notes.md', 'scripts/run.py'])
    const broken = await buildDetail(inv, 'old-tool')
    assert.deepEqual([broken?.installs[0]?.status, broken?.main], ['broken-link', null])
    assert.equal(await buildDetail(inv, 'nothing'), null)
  } finally {
    await t.cleanup()
  }
})

test('files: inside the skill only, binary and long files marked', async () => {
  const t = await tempTree()
  try {
    const dir = await t.skill('s/one', { files: { 'big.txt': 'x'.repeat(70 * 1024), 'bin.dat': 'a\0b' } })
    await t.file('s/secret.txt', 'secret')
    await t.link('s/one/out.txt', 's/secret.txt')
    const md = await readSkillFile(dir, 'SKILL.md')
    assert.equal(md.text?.startsWith('---'), true)
    const big = await readSkillFile(dir, 'big.txt')
    assert.deepEqual([big.truncated, big.text?.length], [true, 60 * 1024])
    assert.deepEqual([(await readSkillFile(dir, 'bin.dat')).binary, (await readSkillFile(dir, 'bin.dat')).text], [true, null])
    for (const escape of ['../secret.txt', 'out.txt', '/etc/hostname']) {
      await assert.rejects(readSkillFile(dir, escape), (e) => ['invalid_params', 'ENOENT'].includes(codeOf(e)))
    }
    assert.deepEqual((await listFiles(dir)).files, ['SKILL.md', 'big.txt', 'bin.dat', 'out.txt'])
  } finally {
    await t.cleanup()
  }
})
