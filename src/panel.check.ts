// `orca plugin check` renders the panel once per scenario, against these stubbed worker answers.
import { defineCheck, hostError } from 'orca/testing'
import { demo } from './fixtures/demo.ts'
import { demoUsage } from './fixtures/usage.ts'
import type { Snapshot, UsageSummary } from './protocol.ts'

const noLoads: UsageSummary = { since: Date.now(), seen: {}, stats: {}, recent: [], loads: 0 }

const requests = {
  'skill.detail': (input: { name: string }) => demo.details[input.name] ?? null,
  'problem.hide': { ok: true as const },
  'agents.get': { agents: [] },
  'problem.intend': { ok: true as const },
  'usage.get': () => demoUsage(),
  'usage.clear': { ok: true as const }
}

const remote: Snapshot = {
  ...demo.snapshot,
  workspace: { id: 'ws-remote', name: 'server', path: null, repoRoot: null, remote: true },
  skills: demo.snapshot.skills.filter((s) => s.scope !== 'project')
}

const noAgents: Snapshot = {
  ...demo.snapshot,
  agents: demo.snapshot.agents.map((a) => ({ ...a, detected: false, skills: 0 })),
  skills: [],
  problems: []
}

const template = demo.snapshot.skills.find((s) => s.name === 'docker')
const large: Snapshot = {
  ...demo.snapshot,
  skills: Array.from({ length: 800 }, (_, i) => ({ ...(template as Snapshot['skills'][number]), name: `skill-${String(i).padStart(3, '0')}` }))
}

export default defineCheck({
  demo: { requests: { ...requests, 'inventory.get': demo.snapshot } },
  'remote workspace': { requests: { ...requests, 'inventory.get': remote } },
  'no agents': { requests: { ...requests, 'inventory.get': noAgents } },
  'scan failed': {
    requests: {
      ...requests,
      'inventory.get': () => {
        throw hostError('action_failed', 'EACCES: permission denied, scandir ~/.agents/skills')
      }
    }
  },
  '800 skills': { requests: { ...requests, 'inventory.get': large } },
  'no loads yet': { requests: { ...requests, 'inventory.get': demo.snapshot, 'usage.get': noLoads } }
})
