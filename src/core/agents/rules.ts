// Walk rules shared by the agent adapters.
import type { WalkRule } from '../model.ts'

export const FLAT: WalkRule = { kind: 'flat' }
export const FLAT_SYNCED: WalkRule = { kind: 'flat+synced' }
/** OpenCode: six levels down, hidden folders included (observed: a skill under `.trash/` loads). */
export const DEEP_ALL: WalkRule = { kind: 'deep', maxDepth: 6, skipHidden: false }
/** Pi: recursive, hidden folders and node_modules skipped. */
export const DEEP_VISIBLE: WalkRule = { kind: 'deep', maxDepth: 6, skipHidden: true }
/** Pi's own skill folders also take `.md` files at their top level. */
export const DEEP_VISIBLE_MD: WalkRule = { kind: 'deep', maxDepth: 6, skipHidden: true, rootMarkdown: true }
