import { assert, test } from 'orca/testing'
import { DEEP_ALL, DEEP_VISIBLE, DEEP_VISIBLE_MD, FLAT, FLAT_SYNCED } from './agents/rules.ts'
import type { Found, Installation } from './model.ts'
import { resolveAgent, type Candidate } from './resolve.ts'
import { accepts, linkChain, readInstallation, scanRoot } from './scan.ts'
import { tempTree } from './testkit.ts'

const key = (f: Found): string => `${f.kind}:${f.segments.join('/')}`

test('scan: finds skills at any depth, stops inside a skill, skips node_modules', async () => {
  const t = await tempTree()
  try {
    await t.skill('r/top', { files: { 'nested/SKILL.md': '---\nname: inner\n---\n' } })
    await t.skill('r/synced/bucket/s1')
    await t.skill('r/.trash/123/old')
    await t.skill('r/a/b/c/d/e/deep6')
    await t.skill('r/a/b/c/d/e/f/deep7')
    await t.skill('r/node_modules/pkg')
    await t.file('r/notes.md', '---\nname: notes\ndescription: d\n---\n')
    await t.file('r/README.txt', 'x')
    await t.link('r/gone', 'nowhere')
    const scan = await scanRoot(t.path('r'))
    assert.equal(scan.exists, true)
    assert.deepEqual(scan.found.map(key).sort(), [
      'broken-link:gone',
      'dir:.trash/123/old',
      'dir:a/b/c/d/e/deep6',
      'dir:synced/bucket/s1',
      'dir:top',
      'md-file:notes.md'
    ])
    assert.equal(scan.found.find((f) => f.segments[0] === '.trash')?.hidden, true)
    assert.equal((await scanRoot(t.path('missing'))).exists, false)
  } finally {
    await t.cleanup()
  }
})

test('scan: a link cycle ends, a link to a skill folder counts as a skill', async () => {
  const t = await tempTree()
  try {
    await t.skill('store/linked')
    await t.link('r/linked', 'store/linked')
    await t.link('r/loop/back', 'r')
    const scan = await scanRoot(t.path('r'))
    assert.deepEqual(scan.found.map(key).sort(), ['dir:linked'])
    assert.deepEqual(await linkChain(t.path('r/linked')), [t.path('r/linked'), t.path('store/linked')])
  } finally {
    await t.cleanup()
  }
})

test('walk rules: each agent keeps only what it reads', () => {
  const f = (path: string, kind: Found['kind'] = 'dir'): Found => {
    const segments = path.split('/')
    return { segments, kind, hidden: segments.some((s) => s.startsWith('.')) }
  }
  const cases: [string, Found][] = [
    ['top', f('top')],
    ['synced', f('synced/b/s')],
    ['other bucket', f('team/b/s')],
    ['hidden', f('.trash/1/s')],
    ['root md', f('notes.md', 'md-file')],
    ['broken', f('gone', 'broken-link')]
  ]
  const table = (rule: Parameters<typeof accepts>[0]): string[] => cases.filter(([, found]) => accepts(rule, found)).map(([label]) => label)
  assert.deepEqual(table(FLAT), ['top', 'broken'])
  assert.deepEqual(table(FLAT_SYNCED), ['top', 'synced', 'broken'])
  assert.deepEqual(table(DEEP_ALL), ['top', 'synced', 'other bucket', 'hidden', 'broken'])
  assert.deepEqual(table(DEEP_VISIBLE), ['top', 'synced', 'other bucket', 'broken'])
  assert.deepEqual(table(DEEP_VISIBLE_MD), ['top', 'synced', 'other bucket', 'root md', 'broken'])
})

test('installation: name from front matter, problems kept as status', async () => {
  const t = await tempTree()
  try {
    await t.skill('r/folder', { name: 'other-name' })
    await t.skill('r/no-desc', { description: null })
    await t.file('r/bare/SKILL.md', '# no front matter')
    await t.link('r/gone', 'nowhere')
    await t.skill('r/manual', { extra: 'disable-model-invocation: true', files: { 'agents/openai.yaml': 'policy:\n  allow_implicit_invocation: false\n' } })
    const scan = await scanRoot(t.path('r'))
    const hashes = new Map<string, Promise<string>>()
    const read = async (name: string): Promise<Installation> =>
      readInstallation(scan.path, scan.found.find((f) => f.segments[0] === name) as Found, hashes)
    const renamed = await read('folder')
    assert.deepEqual([renamed.name, renamed.folderName, renamed.status], ['other-name', 'folder', 'ok'])
    assert.deepEqual([(await read('no-desc')).status, (await read('no-desc')).detail], ['invalid', 'no description'])
    assert.deepEqual([(await read('bare')).status, (await read('bare')).name], ['invalid', 'bare'])
    const gone = await read('gone')
    assert.deepEqual([gone.status, gone.detail], ['broken-link', t.path('nowhere')])
    const manual = await read('manual')
    assert.deepEqual([manual.frontmatter.disableModelInvocation, manual.codexManualOnly], [true, true])
  } finally {
    await t.cleanup()
  }
})

function inst(id: string, name: string, hash: string, extra: Partial<Installation> = {}): Installation {
  return {
    id,
    root: id.split('/').slice(0, -1).join('/'),
    segments: [id.split('/').pop() as string],
    name,
    folderName: name,
    description: 'd',
    kind: 'dir',
    linkChain: [id],
    realPath: id,
    hidden: false,
    hash,
    modifiedAt: null,
    status: 'ok',
    detail: null,
    frontmatter: { name, disableModelInvocation: false },
    codexManualOnly: false,
    ...extra
  }
}

test('resolve: first wins, same files count once, broken never loads', () => {
  const installs = {
    '/u/a': inst('/u/a', 'a', 'h1'),
    '/p/a': inst('/p/a', 'a', 'h2'),
    '/l/a': inst('/l/a', 'a', 'h1', { realPath: '/u/a', linkChain: ['/l/a', '/u/a'] }),
    '/u/b': inst('/u/b', 'b', '', { status: 'broken-link', hash: null, realPath: null })
  }
  const c = (id: string, root: string): Candidate => ({ id, root, hidden: false })
  const skills = resolveAgent('first-wins', [c('/u/a', '/u'), c('/l/a', '/l'), c('/p/a', '/p'), c('/u/b', '/u')], installs)
  assert.deepEqual(Object.keys(skills), ['a'])
  assert.deepEqual([skills.a?.winner, skills.a?.redundant, skills.a?.shadowed], ['/u/a', ['/l/a'], ['/p/a']])
  const all = resolveAgent('all-visible', [c('/p/a', '/p'), c('/u/a', '/u'), c('/l/a', '/l')], installs)
  assert.deepEqual([all.a?.visible, all.a?.redundant], [['/p/a', '/u/a'], ['/l/a']])
})

test('resolve: a random root order makes other content in the winner root a contender', () => {
  const installs = {
    '/r/x1': inst('/r/x1', 'x', 'h1'),
    '/r/x2': inst('/r/x2', 'x', 'h2'),
    '/r/x3': inst('/r/x3', 'x', 'h1', { realPath: '/r/x3' }),
    '/s/x': inst('/s/x', 'x', 'h3')
  }
  const cands: Candidate[] = ['/r/x1', '/r/x2', '/r/x3', '/s/x'].map((id) => ({ id, root: id.slice(0, 2), hidden: false }))
  const random = resolveAgent('first-wins', cands, installs, { sameRootOrder: 'random' })
  assert.deepEqual(random.x?.contenders, ['/r/x2'])
  assert.deepEqual(resolveAgent('first-wins', cands, installs).x?.contenders, [])
})

test('resolve: manual-only is per agent', () => {
  const installs = { '/u/m': inst('/u/m', 'm', 'h', { frontmatter: { name: 'm', disableModelInvocation: true } }) }
  const cand: Candidate[] = [{ id: '/u/m', root: '/u', hidden: false }]
  assert.deepEqual(resolveAgent('first-wins', cand, installs, { manualOnly: (i) => i.frontmatter.disableModelInvocation }).m?.manualOnly, ['/u/m'])
  assert.deepEqual(resolveAgent('first-wins', cand, installs).m?.manualOnly, [])
})
