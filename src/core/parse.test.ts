import { assert, test } from 'orca/testing'
import { parseFrontmatter } from './frontmatter.ts'
import { hashDir } from './hash.ts'
import { tempTree } from './testkit.ts'

test('front matter: inline, quoted and block values', () => {
  const fm = parseFrontmatter('﻿---\nname: "graphify"\ndescription: >\n  Builds a graph\n\n  of the code.\nother: x\n---\nbody')
  assert.deepEqual([fm.present, fm.name, fm.description], [true, 'graphify', 'Builds a graph of the code.'])
  const literal = parseFrontmatter("---\nname: 'a'\ndescription: |\n  line one\n  line two\n---\n")
  assert.equal(literal.description, 'line one\nline two')
})

test('front matter: missing block, missing end, empty values', () => {
  assert.equal(parseFrontmatter('# no front matter').present, false)
  assert.equal(parseFrontmatter('---\nname: a\n').present, false)
  const empty = parseFrontmatter('---\nname:\ndescription: ""\n---\n')
  assert.deepEqual([empty.present, empty.name, empty.description], [true, null, null])
})

test('front matter: disable-model-invocation counts only as a YAML boolean', () => {
  assert.equal(parseFrontmatter('---\nname: a\ndisable-model-invocation: true\n---\n').disableModelInvocation, true)
  assert.equal(parseFrontmatter('---\nname: a\ndisable-model-invocation: "true"\n---\n').disableModelInvocation, false)
  assert.equal(parseFrontmatter('---\nname: a\n---\n').disableModelInvocation, false)
})

test('hash: copies match, any byte or file name changes it, .DS_Store does not', async () => {
  const t = await tempTree()
  try {
    const a = await t.skill('a/s', { files: { 'ref/x.md': 'x' } })
    const b = await t.skill('b/s', { files: { 'ref/x.md': 'x', '.DS_Store': 'junk' } })
    const c = await t.skill('c/s', { files: { 'ref/x.md': 'y' } })
    const d = await t.skill('d/s', { files: { 'ref/z.md': 'x' } })
    const [ha, hb, hc, hd] = await Promise.all([a, b, c, d].map((dir) => hashDir(dir)))
    assert.equal(ha, hb)
    assert.notEqual(ha, hc)
    assert.notEqual(ha, hd)
  } finally {
    await t.cleanup()
  }
})

test('hash: a link inside the skill counts as its file, a link outside is left out', async () => {
  const t = await tempTree()
  try {
    const plain = await t.skill('plain/s', { files: { 'a.md': 'A', 'b.md': 'A' } })
    const linked = await t.skill('linked/s', { files: { 'a.md': 'A' } })
    await t.link('linked/s/b.md', 'linked/s/a.md')
    await t.file('outside.md', 'secret')
    await t.link('linked/s/out.md', 'outside.md')
    assert.equal(await hashDir(plain), await hashDir(linked))
    // The skill reached through a link to its folder hashes like the folder itself.
    await t.link('via-link', 'plain/s')
    assert.equal(await hashDir(t.path('via-link')), await hashDir(plain))
  } finally {
    await t.cleanup()
  }
})
