import { assert, test } from 'orca/testing'
import { buildInventory } from './inventory.ts'
import { demoHome, tempTree } from './testkit.ts'
import { absolutePath, classify, emptyLog, matchRead, noteSeen, parseLog, recordLoad, REPEAT_MS, shellReads, summarize, type LoadEvent } from './usage.ts'

const bash = (command: unknown, output?: unknown) => ({ agent: 'codex', tool: 'Bash', input: { command }, output })

test('usage: each agent loads its own way, and only that way counts', () => {
  assert.deepEqual(classify({ agent: 'claude', tool: 'Skill', input: { skill: 'graphify' } }), { via: 'tool', skill: 'graphify' })
  assert.deepEqual(classify({ agent: 'opencode', tool: 'skill', input: { name: 'pdf' } }), { via: 'tool', skill: 'pdf' })
  assert.deepEqual(classify({ agent: 'gemini', tool: 'activate_skill', input: { name: 'jira' } }), { via: 'tool', skill: 'jira' })
  assert.deepEqual(classify(bash('cat /home/u/.agents/skills/pdf/SKILL.md')), { via: 'read', paths: ['/home/u/.agents/skills/pdf/SKILL.md'] })
  assert.deepEqual(classify({ agent: 'pi', tool: 'read', input: { path: '~/.pi/agent/skills/notes.md' } }), { via: 'read', paths: ['~/.pi/agent/skills/notes.md'] })
  // Claude and OpenCode load by name; reading the file is someone working on the skill.
  assert.equal(classify({ agent: 'claude', tool: 'Read', input: { file_path: '/home/u/.claude/skills/pdf/SKILL.md' } }), null)
  assert.equal(classify({ agent: 'claude', tool: 'Bash', input: { command: 'cat x/SKILL.md' } }), null)
  assert.equal(classify({ agent: 'opencode', tool: 'read', input: { filePath: 'x/SKILL.md' } }), null)
  // Codex has no skill tool, and an agent Orca names but SkillDesk does not know is ignored.
  assert.equal(classify({ agent: 'codex', tool: 'Skill', input: { skill: 'pdf' } }), null)
  assert.equal(classify({ agent: 'cursor', tool: 'Skill', input: { skill: 'pdf' } }), null)
  assert.equal(classify(bash('ls ~/.agents/skills')), null)
})

test('usage: a shell command counts only when it prints SKILL.md', () => {
  const reads = (cmd: string) => shellReads(cmd)
  assert.deepEqual(reads("sed -n '1,200p' ~/.codex/skills/graphify/SKILL.md"), ['~/.codex/skills/graphify/SKILL.md'])
  assert.deepEqual(reads('cd /w && head -n 80 .agents/skills/deploy/SKILL.md | less'), ['.agents/skills/deploy/SKILL.md'])
  assert.deepEqual(reads(`bash -lc "cat '/home/u/my skills/a/SKILL.md' 2>&1"`), ['/home/u/my skills/a/SKILL.md'])
  assert.deepEqual(reads('cat a/SKILL.md > /tmp/copy.md'), ['a/SKILL.md'])
  assert.deepEqual(reads('cat < a/SKILL.md'), ['a/SKILL.md'])
  assert.deepEqual(reads('FOO=1 sudo /bin/cat a/SKILL.md'), ['a/SKILL.md'])
  // Writes, edits and searches are not loads.
  assert.deepEqual(reads("mkdir -p s/x && cat > s/x/SKILL.md <<'EOF'\n---\nname: x\n---\ncat other/SKILL.md\nEOF\necho done"), [])
  assert.deepEqual(reads('cat header.md >> b/SKILL.md'), [])
  assert.deepEqual(reads("sed -i 's/a/b/' a/SKILL.md"), [])
  assert.deepEqual(reads('grep -n name a/SKILL.md'), [])
  assert.deepEqual(reads('cp a/SKILL.md b/SKILL.md'), [])
  assert.deepEqual(reads('cat <<< a/SKILL.md'), [])
  assert.deepEqual(reads('cat a/README.md'), [])
  // An argv array as some agents send it.
  assert.deepEqual(classify(bash(['bash', '-lc', 'cat a/SKILL.md'])), { via: 'read', paths: ['a/SKILL.md'] })
})

test('usage: a call that failed loads nothing', () => {
  assert.equal(classify(bash('cat a/SKILL.md', 'cat: a/SKILL.md: No such file or directory')), null)
  assert.equal(classify(bash('cat a/SKILL.md', { exit_code: 1, output: '' })), null)
  assert.equal(classify({ agent: 'claude', tool: 'Skill', input: { skill: 'nope' }, output: 'Unknown skill: nope' }), null)
  // A skill that talks about missing files is still loaded.
  assert.deepEqual(classify(bash('cat a/SKILL.md', '---\nname: a\n---\n' + 'x'.repeat(400) + ' No such file or directory')), {
    via: 'read',
    paths: ['a/SKILL.md']
  })
})

test('usage: a read is matched to the copy, and to what the inventory expected', async () => {
  const t = await tempTree()
  try {
    const { project } = await demoHome(t)
    const inv = await buildInventory({ env: t.env(), project })
    const home = t.path('home')
    const at = (p: string) => absolutePath(p, home, project) as string
    // Codex lists both graphify copies; Claude loads its own.
    assert.deepEqual(matchRead(inv, 'codex', at('~/.codex/skills/graphify/SKILL.md'))?.inst.id, t.path('home/.codex/skills/graphify'))
    assert.ok(['winner', 'visible'].includes(matchRead(inv, 'codex', at('~/.codex/skills/graphify/SKILL.md'))?.match as string))
    assert.equal(matchRead(inv, 'codex', at('~/.claude/skills/graphify/SKILL.md'))?.match, 'other')
    // A project skill through a relative path; jira through its real folder counts as the linked copy.
    assert.equal(matchRead(inv, 'codex', at('.agents/skills/deploy/SKILL.md'))?.inst.name, 'deploy')
    assert.equal(matchRead(inv, 'codex', at('~/.config/tools/skills/jira/SKILL.md'))?.match, 'winner')
    // Not a skill the inventory knows.
    assert.equal(matchRead(inv, 'codex', at('docs/SKILL.md')), null)
    assert.equal(absolutePath('a/SKILL.md', home, null), null)
  } finally {
    await t.cleanup()
  }
})

test('usage: the log counts loads, folds quick repeats, and survives a bad stored value', () => {
  const e = (at: number, extra: Partial<LoadEvent> = {}): LoadEvent => ({
    at,
    agent: 'claude',
    skill: 'pdf',
    via: 'tool',
    path: null,
    project: null,
    match: null,
    ...extra
  })
  let log = emptyLog(0)
  log = recordLoad(log, e(1000))
  log = recordLoad(log, e(1000 + REPEAT_MS / 2))
  log = recordLoad(log, e(1000 + REPEAT_MS * 3))
  log = recordLoad(log, e(1000 + REPEAT_MS * 3, { agent: 'codex', via: 'read', path: '/s/pdf', match: 'winner' }))
  assert.deepEqual([log.stats.pdf?.claude?.n, log.stats.pdf?.claude?.first, log.stats.pdf?.codex?.match], [2, 1000, 'winner'])
  assert.equal(log.recent.length, 3)
  const summary = summarize(log, 2)
  assert.deepEqual([summary.loads, summary.recent.length, summary.recent[0]?.agent], [3, 2, 'codex'])
  // Seen at most once an hour, so ordinary tool calls do not write storage.
  const seen = noteSeen(log, 'pi', 10)
  assert.equal(noteSeen(seen, 'pi', 20), seen)
  assert.deepEqual(parseLog({ v: 2 }, 5), emptyLog(5))
  assert.deepEqual(parseLog(JSON.parse(JSON.stringify(log)), 5), log)
})
