// The panel's layout decisions in one place: how much each list shows, how tall scrolling boxes
// are, and the spacing rhythm. Orca owns colours, type and the gap scale; these name our choices.

/** Between the sections of a tab. */
export const SECTION_GAP = 'md' as const
/** Between a section's heading and its parts, and between the parts. */
export const ITEM_GAP = 'xs' as const
/** Between controls in one row. */
export const CONTROL_GAP = 'sm' as const

/** Between the panel's header line and its tabs, and between the controls of the Skills tab. */
export const PANEL_GAP = 'sm' as const
/** Between the titled lists of one section. */
export const GROUP_GAP = 'sm' as const
/** A list's own title sits right on the list. */
export const TITLE_GAP = 'none' as const

/**
 * Column sizes of the two tables. A name takes the room the fixed columns leave, so it is cut last;
 * `last` goes first when the panel is narrow, since `loads` already tells used from unused.
 */
export const SKILL_COLUMNS = {
  name: { minWidth: 'md' },
  agents: { width: 'md' },
  loads: { width: 'sm', align: 'end' },
  last: { width: 'xs', hideBelow: 'md' }
} as const
export const AGENT_COLUMNS = {
  agent: { minWidth: 'sm' },
  skills: { width: 'xs', align: 'end' },
  used: { width: 'sm', align: 'end' },
  check: { width: 'sm', hideBelow: 'sm' }
} as const

/** Lines of the placeholder drawn while each part loads. */
export const SKELETON_LINES = { panel: 10, skill: 8, file: 6 } as const

/** The skills table, the tallest box of the panel. */
export const TABLE_HEIGHT = 'lg' as const
/** Trees and file text inside the skill card. */
export const TREE_HEIGHT = 'md' as const
export const FILE_HEIGHT = 'lg' as const

/** Latest loads listed in Overview. */
export const RECENT_SHOWN = 5
/** Most loaded skills listed in Overview. */
export const TOP_SHOWN = 8
/** Paths a problem callout names; every copy is in the tree below it. */
export const MAX_PATHS = 4
/** More picked skills than this and their texts crowd the agent's context. */
export const MANY_PICKED = 4
/** The worker sends at most this much of a file, in KB. */
export const FILE_LIMIT_KB = 60
