// SkillDesk's core data model. The core never imports Orca and never asks the OS for the home
// folder: the caller passes an Env, so tests run on fixture folders and a CLI can reuse it.

export type AgentId = 'claude' | 'codex' | 'pi' | 'opencode' | 'gemini' | 'antigravity'

/** The environment an agent starts with: its home, and the variables that move its folders. */
export type Env = {
  home: string
  vars: Readonly<Record<string, string | undefined>>
}

export type ScanContext = {
  env: Env
  /** The workspace folder an agent would start in, absolute; null for global skills only. */
  project: string | null
}

/** How an agent finds skills under one root. */
export type WalkRule =
  /** Only `<root>/<skill>/SKILL.md`. */
  | { kind: 'flat' }
  /** `<root>/<skill>/SKILL.md` plus the sync buckets `<root>/synced/<bucket>/<skill>/SKILL.md`. */
  | { kind: 'flat+synced' }
  /** Any folder holding SKILL.md, `maxDepth` levels down; a skill folder is not searched further. */
  | { kind: 'deep'; maxDepth: number; skipHidden: boolean; rootMarkdown?: boolean }

export type RootRole = 'user' | 'project' | 'system' | 'shared'

/** One folder an agent reads skills from, in that agent's priority order. */
export type Root = {
  path: string
  scope: 'global' | 'project'
  role: RootRole
  rule: WalkRule
  /** Set when the agent reads this root only for a trusted project (Pi). */
  needsTrust?: boolean
}

export type Resolution =
  /** The first root that has a name wins; later ones are shadowed. */
  | 'first-wins'
  /** Every distinct skill is listed, even with the same name (Codex). */
  | 'all-visible'

export type Verification = 'run' | 'code' | 'docs'

export type AgentAdapter = {
  id: AgentId
  label: string
  verified: Verification
  resolution: Resolution
  /** The agent warns when two different skills share a name (Pi). */
  warnsOnCollision: boolean
  /**
   * Which of two same-name skills in one root wins: `sorted` (by path, the default) or `random`
   * (OpenCode reads a root in parallel, so the winner changes between starts).
   */
  sameRootOrder?: 'sorted' | 'random'
  /** Folders whose existence shows the agent is installed for this user. */
  signals(env: Env): string[]
  /** Roots in priority order: the first one wins under `first-wins`. */
  roots(ctx: ScanContext, project: ProjectInfo | null): Root[]
  /** Whether the agent reads this project's trust-gated roots. Default: yes. */
  trusted?(ctx: ScanContext, project: ProjectInfo): Promise<boolean>
  /** The agent keeps this skill out of the model's list: only an explicit call loads it. Default: never. */
  manualOnly?(inst: Installation): boolean
  /** Skill switches from the agent's own settings files. Default: none. */
  settings?(ctx: ScanContext, project: ProjectInfo | null): Promise<AgentSettings>
}

/** What an agent's settings say about its skills. */
export type AgentSettings = {
  /** The settings files read (and the files they link to), to watch; they may not exist. */
  files: string[]
  /** The settings file that turns this installation off for the agent, or null when none does. */
  off(inst: Installation): string | null
}

/** An installation an agent's roots list but its settings turn off, and the file that does it. */
export type TurnedOff = { id: string; by: string }

export type ProjectInfo = {
  path: string
  /** The nearest folder at or above `path` that holds `.git`, or null outside a repository. */
  repoRoot: string | null
}

/** One thing found on disk under a root. */
export type Found = {
  /** Path segments from the root to the skill folder (or to the `.md` file for root markdown). */
  segments: string[]
  kind: 'dir' | 'md-file' | 'broken-link'
  /** A segment starts with a dot (`.trash`, `.system`). */
  hidden: boolean
}

export type InstallStatus = 'ok' | 'broken-link' | 'invalid' | 'unreadable'

/** One skill folder on disk, as reached through one root. */
export type Installation = {
  /** The path as an agent sees it; also the id. */
  id: string
  root: string
  segments: string[]
  name: string
  folderName: string
  description: string | null
  kind: 'dir' | 'md-file' | 'broken-link'
  /** Each link hop of the entry itself, the first being `id`; one item when it is not a link. */
  linkChain: string[]
  realPath: string | null
  hidden: boolean
  hash: string | null
  modifiedAt: string | null
  status: InstallStatus
  /** Why the status is not `ok`. */
  detail: string | null
  frontmatter: { name: string | null; disableModelInvocation: boolean }
  /** `agents/openai.yaml` sets `policy.allow_implicit_invocation: false` (Codex). */
  codexManualOnly: boolean
}

/** What one agent ends up with for one skill name. */
export type AgentSkill = {
  /** The installation the agent loads; under `all-visible` the first of `visible`. */
  winner: string
  /** Every distinct skill the agent lists under this name (more than one only under `all-visible`). */
  visible: string[]
  /** Installations with other content that lose to the winner. */
  shadowed: string[]
  /** Other paths to the same files as a visible installation, skipped by the agent. */
  redundant: string[]
  /** Visible installations the agent reached through a hidden folder (`.trash/…`). */
  viaHidden: string[]
  /** Visible installations the agent keeps out of the model's list (explicit call only). */
  manualOnly: string[]
  /** Other content in the winner's root under this name that may win instead on the next start. */
  contenders: string[]
}

export type RootView = Root & { exists: boolean; skipped: 'untrusted' | null }

export type AgentView = {
  id: AgentId
  label: string
  verified: Verification
  resolution: Resolution
  warnsOnCollision: boolean
  sameRootOrder: 'sorted' | 'random'
  detected: boolean
  signal: string | null
  roots: RootView[]
  skills: Record<string, AgentSkill>
  /** Settings files the agent reads skill switches from, to watch; they may not exist. */
  settingsFiles: string[]
  /** By skill name, the installations the agent would list but its settings turn off. */
  disabled: Record<string, TurnedOff[]>
}

export type CellState = 'loaded' | 'absent' | 'broken'

export type Cell = {
  state: CellState
  winner: string | null
  /** The winner is reached through a link. */
  viaLink: boolean
  /** The agent lists more than one skill under this name. */
  multiple: boolean
  /** The agent loads it only when called by name. */
  manualOnly: boolean
  /** The agent picks one of several versions at random on each start. */
  unstable: boolean
  shadowing: boolean
  redundant: boolean
  /** Another agent loads different content under the same name. */
  diverged: boolean
  /** The agent loads nothing under this name because its settings turn every copy off. */
  off: boolean
}

export type SkillRow = {
  name: string
  description: string | null
  scope: 'global' | 'project' | 'both'
  installations: string[]
  /** Distinct content hashes among the installations. */
  versions: number
  cells: Partial<Record<AgentId, Cell>>
}

export type ProblemKind =
  | 'broken-link'
  | 'invalid-skill'
  | 'name-mismatch'
  | 'agents-disagree'
  | 'duplicate-visible'
  | 'collision'
  | 'redundant-path'
  | 'hidden-loaded'
  | 'unstable-winner'
  | 'unread'
  | 'untrusted-project'

export type Problem = {
  kind: ProblemKind
  severity: 'error' | 'warning' | 'info'
  skill: string | null
  agents: AgentId[]
  installations: string[]
}

export type Inventory = {
  generatedAt: string
  home: string
  project: ProjectInfo | null
  agents: AgentView[]
  installations: Record<string, Installation>
  skills: SkillRow[]
  problems: Problem[]
}
