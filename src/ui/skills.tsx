// Skills: every skill name with the agents that load it, filtered and searched.
import { Input, read, Row, Select, set, Stack, Switch, Table, Text } from 'orca'
import { fill, type Strings } from '../i18n.ts'
import type { Snapshot, ViewSkill } from '../protocol.ts'
import type { AgentId } from '../core/model.ts'
import { agentsText, dateOf, lastLoad, loadCount, nameText, RECENT_MS, usedRecently } from './format.ts'
import { agentFilter, openSkill, problemsOnly, query, scope, selected, sort, usage, useFilter, type ScopeFilter, type UseFilter } from './state.ts'

export function filterSkills(snap: Snapshot): ViewSkill[] {
  const q = read(query).trim().toLowerCase()
  const sc = read(scope)
  const agent = read(agentFilter)
  const onlyProblems = read(problemsOnly)
  const use = read(useFilter)
  const log = read(usage)
  const now = Date.now()
  const order = read(sort)
  const list = snap.skills.filter((s) => {
    if (q && !s.name.toLowerCase().includes(q) && !(s.description ?? '').toLowerCase().includes(q)) return false
    if (sc === 'global' && s.scope === 'project') return false
    if (sc === 'project' && s.scope === 'global') return false
    if (agent !== 'any' && (s.cells[agent as keyof ViewSkill['cells']]?.state ?? 'absent') === 'absent') return false
    // Info items (a needless link, a shadowed copy) are not what this filter is for.
    if (onlyProblems && (s.severity === null || s.severity === 'info')) return false
    if (use !== 'any') {
      const used = usedRecently(log, s.name, now, agent === 'any' ? undefined : (agent as keyof ViewSkill['cells']))
      if (used !== (use === 'used')) return false
    }
    return true
  })
  const dir = order.direction === 'asc' ? 1 : -1
  const one = agent === 'any' ? undefined : (agent as AgentId)
  // Loads and the last load are of the chosen agent when one is chosen; equal rows go by name.
  const value = (s: ViewSkill): number =>
    order.column === 'loads' ? loadCount(log, s.name, one) : order.column === 'last' ? (lastLoad(log, s.name, one) ?? 0) : 0
  return [...list].sort((a, b) => dir * (value(a) - value(b)) || (order.column === 'name' ? dir : 1) * a.name.localeCompare(b.name))
}

export function Skills({ snap, t }: { snap: Snapshot; t: Strings }) {
  const rows = filterSkills(snap)
  const current = read(selected)
  const detected = snap.agents.filter((a) => a.detected)
  const log = read(usage)
  const now = Date.now()
  const counting = log !== null && read(useFilter) === 'unused' && log.since > now - RECENT_MS
  const chosen = read(agentFilter)
  const one = chosen === 'any' ? undefined : (chosen as AgentId)
  return (
    <Stack gap="sm">
      <Input
        type="search"
        label={t.search}
        labelHidden
        placeholder={t.search}
        value={read(query)}
        onChange={(value) => set(query, value)}
      />
      <Row gap="sm" wrap>
        <Select
          label={t.scopeLabel}
          labelHidden
          value={read(scope)}
          options={[
            { value: 'all', label: t.scopeAll },
            { value: 'global', label: t.scopeGlobal },
            { value: 'project', label: t.scopeProject }
          ]}
          onChange={(value) => set(scope, value as ScopeFilter)}
        />
        <Select
          label={t.agentFilter}
          labelHidden
          value={read(agentFilter)}
          options={[{ value: 'any', label: t.anyAgent }, ...detected.map((a) => ({ value: a.id, label: a.label }))]}
          onChange={(value) => set(agentFilter, value)}
        />
        <Select
          label={t.useLabel}
          labelHidden
          value={read(useFilter)}
          options={[
            { value: 'any', label: t.anyUse },
            { value: 'used', label: t.used30 },
            { value: 'unused', label: t.unused30 }
          ]}
          onChange={(value) => set(useFilter, value as UseFilter)}
        />
      </Row>
      <Switch label={t.problemsOnly} checked={read(problemsOnly)} onChange={(value) => set(problemsOnly, value)} />
      <Table
        label={t.skillsTable}
        columns={[
          { key: 'name', label: t.skillCol, minWidth: 'sm', sortable: true },
          { key: 'agents', label: t.agentsCol },
          ...(log
            ? [
                { key: 'loads', label: t.loadsCol, align: 'end' as const, width: 'xs' as const, sortable: true },
                { key: 'last', label: t.lastCol, width: 'xs' as const, sortable: true, hideBelow: 'sm' as const }
              ]
            : [])
        ]}
        rows={rows.map((s) => {
          const last = lastLoad(log, s.name, one)
          return {
            key: s.name,
            cells: {
              name: nameText(s),
              agents: agentsText(snap, s, log, now),
              loads: loadCount(log, s.name, one) || '',
              last: last ? { type: 'relative' as const, at: last, format: 'duration' as const } : ''
            }
          }
        })}
        sort={read(sort)}
        onSortChange={(value) => set(sort, value)}
        selectionMode="single"
        selected={current !== null && rows.some((s) => s.name === current) ? [current] : []}
        onSelectionChange={({ keys }) => {
          const key = keys[0]
          if (key !== undefined) openSkill(key)
        }}
        onRowAction={({ key }) => openSkill(key)}
        emptyText={t.noMatch}
        maxHeight="lg"
      />
      <Text muted size="xs">
        {fill(t.shown, { shown: rows.length, total: snap.skills.length })}
      </Text>
      {counting && log ? (
        <Text muted size="xs">
          {fill(t.unusedShort, { date: dateOf(log.since), days: Math.max(0, Math.floor((now - log.since) / 86_400_000)) })}
        </Text>
      ) : null}
    </Stack>
  )
}
