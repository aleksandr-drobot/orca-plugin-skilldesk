// A load log to go with demo.ts, its times relative to `now` so "the last 30 days" holds whenever
// the tests run. Paths are those of the demo home.
import type { LoadEvent, UsageSummary } from '../protocol.ts'

const DAY = 86_400_000

export function demoUsage(now = Date.now()): UsageSummary {
  const recent: LoadEvent[] = [
    // A built-in Claude Code skill: shown among the loads, not counted against the inventory.
    { at: now - 60_000, agent: 'claude', skill: 'keybindings-help', via: 'tool', path: null, project: null, match: null },
    { at: now - 2 * 3_600_000, agent: 'claude', skill: 'graphify', via: 'tool', path: null, project: '/home/u/work/app', match: null },
    { at: now - 2 * DAY, agent: 'codex', skill: 'graphify', via: 'read', path: '/home/u/.codex/skills/graphify', project: '/home/u/work/app', match: 'winner' },
    { at: now - 5 * DAY, agent: 'claude', skill: 'jira', via: 'tool', path: null, project: null, match: null },
    { at: now - 35 * DAY, agent: 'codex', skill: 'pdf', via: 'read', path: '/home/u/.claude/skills/synced/bucket-1/pdf', project: null, match: 'other' }
  ]
  return {
    since: now - 40 * DAY,
    seen: { claude: now - 3_600_000, codex: now - 2 * DAY },
    stats: {
      graphify: {
        claude: { n: 12, first: now - 30 * DAY, last: now - 2 * 3_600_000, via: 'tool', path: null, project: '/home/u/work/app', match: null },
        codex: { n: 3, first: now - 20 * DAY, last: now - 2 * DAY, via: 'read', path: '/home/u/.codex/skills/graphify', project: '/home/u/work/app', match: 'winner' }
      },
      'keybindings-help': {
        claude: { n: 1, first: now - 60_000, last: now - 60_000, via: 'tool', path: null, project: null, match: null }
      },
      jira: {
        claude: { n: 1, first: now - 5 * DAY, last: now - 5 * DAY, via: 'tool', path: null, project: null, match: null }
      },
      pdf: {
        codex: { n: 1, first: now - 35 * DAY, last: now - 35 * DAY, via: 'read', path: '/home/u/.claude/skills/synced/bucket-1/pdf', project: null, match: 'other' }
      }
    },
    recent,
    loads: 18
  }
}
