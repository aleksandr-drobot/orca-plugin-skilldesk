// Every agent SkillDesk knows, in the order the panel shows them.
import type { AgentAdapter } from '../model.ts'
import { antigravity } from './antigravity.ts'
import { claude } from './claude.ts'
import { codex } from './codex.ts'
import { gemini } from './gemini.ts'
import { opencode } from './opencode.ts'
import { pi } from './pi.ts'

export const AGENTS: readonly AgentAdapter[] = [claude, codex, pi, opencode, gemini, antigravity]
