// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// Type imports only: the panel runs without Node and must not load core modules that use it.
import type { AgentId, Cell, CellState, InstallStatus, ProblemKind, TurnedOff, Verification } from './core/model.ts'
import type { UsageSummary } from './core/usage.ts'

export type { LoadEvent, LoadStat, Match, UsageSummary } from './core/usage.ts'

export type Severity = 'error' | 'warning' | 'info'

export type ViewProblem = {
  /** Stable while the content it is about stays the same; what a hide is stored under. */
  key: string
  kind: ProblemKind
  severity: Severity
  skill: string | null
  agents: AgentId[]
  /** Installation paths, absolute. */
  paths: string[]
  /** Kept out of the list: hidden until its content changes, or marked intended. */
  hidden: boolean
  /** Stable while the same copies and agents are involved, whatever their content; what a mark "intended" is stored under. */
  intentKey: string
  /** Marked intended: stays hidden when the copies are updated. */
  intended: boolean
}

/** An agent open in the workspace that skills can be typed to. */
export type Target = {
  terminalId: string
  /** The agent SkillDesk knows it as, or null for another kind. */
  agent: AgentId | null
  /** What Orca calls it: the agent kind as Orca names it, and the tab's title. */
  kind: string | null
  title: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
  /** Waiting for a message, so typed text lands in its input and nowhere else. */
  ready: boolean
}

export type ViewRoot = { path: string; exists: boolean; scope: 'global' | 'project'; untrusted: boolean }

export type ViewAgent = {
  id: AgentId
  label: string
  verified: Verification
  detected: boolean
  /** Skill names the agent loads. */
  skills: number
  roots: ViewRoot[]
}

export type ViewSkill = {
  name: string
  description: string | null
  scope: 'global' | 'project' | 'both'
  versions: number
  installs: number
  /** Detected agents only. */
  cells: Partial<Record<AgentId, Cell>>
  /** The worst problem not hidden, or null. */
  severity: Severity | null
  problems: number
}

export type ViewWorkspace = {
  id: string | null
  name: string | null
  /** The folder project skills are read from; null with no workspace or a remote one. */
  path: string | null
  repoRoot: string | null
  /** On another host (SSH, a paired server): Orca gives plugins no access to its files. */
  remote: boolean
}

export type Snapshot = {
  generatedAt: string
  /** How long the scan took, in milliseconds. */
  ms: number
  home: string
  workspace: ViewWorkspace
  agents: ViewAgent[]
  skills: ViewSkill[]
  problems: ViewProblem[]
}

export type DetailInstall = {
  id: string
  root: string
  scope: 'global' | 'project'
  kind: 'dir' | 'md-file' | 'broken-link'
  status: InstallStatus
  detail: string | null
  linkChain: string[]
  realPath: string | null
  hash: string | null
  modifiedAt: string | null
  hidden: boolean
  frontmatterName: string | null
  disableModelInvocation: boolean
  codexManualOnly: boolean
  files: string[]
  filesTruncated: boolean
}

export type DetailAgent = {
  id: AgentId
  label: string
  state: CellState
  winner: string | null
  visible: string[]
  shadowed: string[]
  redundant: string[]
  contenders: string[]
  viaHidden: string[]
  manualOnly: boolean
  /** Copies the agent's settings turn off, with the settings file that does it. */
  off: TurnedOff[]
  roots: ViewRoot[]
}

export type SkillDetail = {
  name: string
  description: string | null
  home: string
  installs: DetailInstall[]
  /** Detected agents. */
  agents: DetailAgent[]
  problems: ViewProblem[]
  /** The installation whose SKILL.md is shown first: the one most agents load. */
  main: string | null
}

export type FileContent = { id: string; file: string; text: string | null; size: number; truncated: boolean; binary: boolean }

export type WorkspaceInput = { workspaceId?: string | null }

declare module 'orca' {
  interface PluginRequests {
    /** The inventory for the workspace (global skills plus its project skills). */
    'inventory.get': { input: WorkspaceInput & { refresh?: boolean }; output: Snapshot }
    'skill.detail': { input: WorkspaceInput & { name: string }; output: SkillDetail | null }
    /** A file of one installation, `file` relative to it (default `SKILL.md`). */
    'skill.file': { input: WorkspaceInput & { id: string; file?: string }; output: FileContent }
    /** Hides a problem until the content it is about changes, or shows it again. */
    'problem.hide': { input: { key: string; hidden: boolean }; output: { ok: true } }
    /** Marks a problem intended (by its `intentKey`) so updates of the copies keep it hidden, or takes the mark back. */
    'problem.intend': { input: { key: string; intended: boolean }; output: { ok: true } }
    /** The agents open in the workspace, and which of them wait for a message. */
    'agents.get': { input: { workspaceId?: string | null } | undefined; output: { agents: Target[] } }
    /**
     * Types one line naming the skills (each with the file that agent loads) into the agent's input,
     * without Enter. Refused unless the agent waits for a message.
     */
    'skills.insert': {
      input: { workspaceId?: string | null; terminalId: string; names: string[] }
      output: { text: string; skipped: string[] }
    }
    /** Skills agents in Orca tabs loaded, per skill and agent, and the latest loads. */
    'usage.get': { input: Record<string, never> | undefined; output: UsageSummary }
    /** Forgets every recorded load and starts counting again now. */
    'usage.clear': { input: Record<string, never> | undefined; output: { ok: true } }
  }
  interface PluginPanelEvents {
    /** Skill folders changed on disk or a hide changed: ask again. */
    'inventory.changed': { at: number }
    /** The load log changed. */
    'usage.changed': { at: number }
  }
}
