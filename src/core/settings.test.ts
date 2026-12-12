import { assert, test } from 'orca/testing'
import type { Installation } from './model.ts'
import { codexOff, codexSwitches, mergeDeep, parseJsonc, permissionRules, skillAction, stripJsonc, wildcard } from './settings.ts'

const env = { home: '/home/u', vars: {} }
const inst = (id: string, name: string) => ({ id, name }) as Installation

test('settings: Codex [[skills.config]] entries', () => {
  const switches = codexSwitches(
    [
      '# top',
      'model = "gpt"',
      '[skills]',
      'path = "/not/an/entry"',
      '[[ skills.config ]]',
      'path = "/a/\\u0062/SKILL.md" # escaped b',
      'enabled = false',
      '[[skills.config]]',
      "name = 'tool'",
      'enabled = true',
      '[mcp_servers.x]',
      'enabled = false'
    ].join('\n')
  )
  assert.deepEqual(switches, [
    { path: '/a/b/SKILL.md', name: null, enabled: false },
    { path: null, name: 'tool', enabled: true }
  ])
  assert.deepEqual(codexSwitches('[[skills.config]]\npath = """multi"""\nenabled = "no"'), [{ path: null, name: null, enabled: null }])
})

test('settings: which Codex switch turns a copy off', () => {
  const off = (entries: string, i: Installation) => codexOff(codexSwitches(entries), i, '/home/u/.codex', env)
  const a = inst('/home/u/.agents/skills/a', 'a')
  assert.equal(off('[[skills.config]]\npath = "~/.agents/skills/a/SKILL.md"\nenabled = false', a), true)
  assert.equal(off('[[skills.config]]\npath = "/home/u/.agents/skills/a"\nenabled = false', a), true)
  assert.equal(off('[[skills.config]]\npath = "../.agents/skills/a/SKILL.md"\nenabled = false', a), true)
  assert.equal(off('[[skills.config]]\nname = "a"\nenabled = false', a), true)
  assert.equal(off('[[skills.config]]\nname = "a"\nenabled = false\n[[skills.config]]\npath = "/home/u/.agents/skills/a/SKILL.md"\nenabled = true', a), false)
  // Both selectors, neither, an empty name or no `enabled`: Codex ignores the entry.
  assert.equal(off('[[skills.config]]\nname = "a"\npath = "/home/u/.agents/skills/a"\nenabled = false', a), false)
  assert.equal(off('[[skills.config]]\nenabled = false', a), false)
  assert.equal(off('[[skills.config]]\nname = " "\nenabled = false', a), false)
  assert.equal(off('[[skills.config]]\nname = "a"', a), false)
  assert.equal(off('[[skills.config]]\npath = "/home/u/.agents/skills/b/SKILL.md"\nenabled = false', a), false)
})

test('settings: OpenCode JSONC and permission rules', () => {
  assert.deepEqual(JSON.parse(stripJsonc('{ "a": "x // y", /* c */ "b": [1, 2,], // d\n "c": "a,}" , "d": "q\\"/*" , }')), { a: 'x // y', b: [1, 2], c: 'a,}', d: 'q"/*' })
  assert.deepEqual(parseJsonc('{ "a": 1, }'), { a: 1 })
  assert.equal(parseJsonc('{ broken'), null)
  assert.equal(wildcard('internal-x', 'internal-*'), true)
  assert.equal(wildcard('a.b', 'a?b'), true)
  assert.equal(wildcard('axb', 'a.b'), false)

  const merged = mergeDeep(mergeDeep(undefined, { skill: { '*': 'allow', x: 'deny' } }), { skill: { '*': 'deny', y: 'allow' } })
  // A later file keeps the key's place: `*` stays first, so x (deny) and y (allow) still decide for themselves.
  const rules = permissionRules(merged)
  assert.deepEqual(rules.map((r) => `${r.pattern}=${r.action}`), ['*=deny', 'x=deny', 'y=allow'])
  assert.equal(skillAction(rules, 'y'), 'allow')
  assert.equal(skillAction(rules, 'z'), 'deny')
  assert.equal(skillAction(permissionRules({ bash: 'deny' }), 'z'), 'ask')
  assert.equal(skillAction(permissionRules('deny'), 'z'), 'deny')
  assert.equal(skillAction(permissionRules({ '*': 'deny', skill: { a: 'allow' } }), 'a'), 'allow')
})
