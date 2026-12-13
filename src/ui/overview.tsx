// Overview: the agents found, the problems, and what the codes mean.
import { Button, Callout, Collapsible, Heading, KeyValue, Link, List, ListItem, Progress, read, RelativeTime, Row, Stack, Table, Text } from 'orca'
import type { AgentId, ProblemKind } from '../core/model.ts'
import { CODES, fill, type Strings } from '../i18n.ts'
import type { Snapshot, UsageSummary, ViewProblem } from '../protocol.ts'
import { ago, dateOf, icon, labelOf, RECENT_MS, shortPath, tone, topLoaded } from './format.ts'
import { clearUsage, openSkill, showAgent, usage } from './state.ts'

/**
 * Skills of the inventory `agent` loaded in the last 30 days (built-in and plugin skills it may also
 * call are not in the Skills count beside it); `—` while Orca has reported no tool call from it.
 */
function usedSkills(log: UsageSummary, known: Set<string>, agent: AgentId, now: number): number {
  return Object.entries(log.stats).filter(([name, s]) => known.has(name) && (s[agent]?.last ?? 0) >= now - RECENT_MS).length
}

function usedCount(log: UsageSummary | null, known: Set<string>, agent: AgentId, now: number): string {
  if (log === null) return ''
  const skills = usedSkills(log, known, agent, now)
  return skills === 0 && log.seen[agent] === undefined ? '—' : String(skills)
}

const RECENT_SHOWN = 5
const TOP_SHOWN = 8

/** One bar per agent Orca has heard from: the share of its skills it loaded in 30 days. */
function Share({ snap, log, t }: { snap: Snapshot; log: UsageSummary; t: Strings }) {
  const now = Date.now()
  const known = new Set(snap.skills.map((s) => s.name))
  const agents = snap.agents.filter((a) => a.detected && a.skills > 0 && log.seen[a.id] !== undefined)
  if (agents.length === 0) return null
  return (
    <Stack gap="xs">
      <Heading level={3}>{t.shareTitle}</Heading>
      {agents.map((a) => {
        const used = usedSkills(log, known, a.id, now)
        const text = fill(t.shareOf, { used, total: a.skills })
        return (
          <Stack key={a.id} gap="xs">
            <Row justify="between" gap="sm">
              <Link onPress={() => showAgent(a.id)}>{a.label}</Link>
              <Text size="sm" muted>
                {text}
              </Text>
            </Row>
            <Progress label={`${a.label}: ${text}`} labelHidden value={Math.round((100 * used) / a.skills)} />
          </Stack>
        )
      })}
    </Stack>
  )
}

/** The skills loaded most since counting began, a bar each, scaled to the first. */
function Top({ snap, log, t }: { snap: Snapshot; log: UsageSummary; t: Strings }) {
  const known = new Set(snap.skills.map((s) => s.name))
  const top = topLoaded(log, TOP_SHOWN)
  const most = top[0]?.n ?? 0
  if (most === 0) return null
  return (
    <Stack gap="xs">
      <Heading level={3}>{fill(t.topTitle, { date: dateOf(log.since) })}</Heading>
      {top.map((e) => (
        <Stack key={e.skill} gap="xs">
          <Row justify="between" gap="sm">
            {known.has(e.skill) ? <Link onPress={() => openSkill(e.skill)}>{e.skill}</Link> : <Text size="sm">{e.skill}</Text>}
            <Text size="sm" muted>
              {`${e.n} · ${e.by}`}
            </Text>
          </Row>
          <Progress label={`${e.skill}: ${e.n}`} labelHidden value={Math.round((100 * e.n) / most)} />
        </Stack>
      ))}
    </Stack>
  )
}

function Loads({ snap, log, t }: { snap: Snapshot; log: UsageSummary; t: Strings }) {
  const now = Date.now()
  const known = new Set(snap.skills.map((s) => s.name))
  const recent = log.recent.slice(0, RECENT_SHOWN)
  const silent = snap.agents.filter((a) => a.detected && log.seen[a.id] === undefined).map((a) => a.label)
  return (
    <Stack gap="xs">
      <Heading level={3}>{t.loadsTitle}</Heading>
      {recent.length === 0 ? (
        <Text muted size="sm">
          {t.noLoads}
        </Text>
      ) : (
        <List label={t.recentLoads}>
          {recent.map((e) => (
            <ListItem
              key={`${e.at}|${e.agent}|${e.skill}`}
              icon="agent"
              title={e.skill}
              description={[labelOf(snap, e.agent), ago(e.at, now, t), e.via === 'tool' ? t.viaTool : t.viaRead].join(' · ')}
              onPress={known.has(e.skill) ? () => openSkill(e.skill) : undefined}
            />
          ))}
        </List>
      )}
      <Text muted size="xs">
        {[fill(t.loadsNote, { date: dateOf(log.since) }), silent.length > 0 ? fill(t.noDataFrom, { list: silent.join(', ') }) : ''].filter(Boolean).join(' ')}
      </Text>
      <Collapsible title={t.historyTitle}>
        <Stack gap="xs">
          <Text size="sm">{fill(t.historyBody, { count: log.loads })}</Text>
          <Row>
            <Button size="sm" variant="outline" onPress={() => clearUsage()}>
              {t.clearHistory}
            </Button>
          </Row>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

/** One problem; inside a group of its kind only the skill is named, elsewhere the kind too. */
function ProblemItem({ snap, problem, t, withKind = false }: { snap: Snapshot; problem: ViewProblem; t: Strings; withKind?: boolean }) {
  const [title] = t.problem[problem.kind]
  const agents = problem.agents.map((id) => labelOf(snap, id)).join(', ')
  const where = problem.paths[0] ? shortPath(snap.home, problem.paths[0]) : ''
  const more = problem.paths.length > 1 ? ` +${problem.paths.length - 1}` : ''
  const skill = problem.skill
  return (
    <ListItem
      key={problem.key}
      icon={icon(problem.severity)}
      title={skill ? (withKind ? `${skill} — ${title}` : skill) : title}
      description={[problem.intended ? t.intendedTag : '', agents, `${where}${more}`].filter((s) => s !== '').join(' · ')}
      onPress={skill ? () => openSkill(skill) : undefined}
    />
  )
}

/** Info problems, one folded group per kind, since one machine can have dozens of them. */
function InfoGroups({ snap, problems, t }: { snap: Snapshot; problems: ViewProblem[]; t: Strings }) {
  return (
    <Collapsible title={fill(t.infoTitle, { count: problems.length })}>
      <Stack gap="xs">
        {byKind(problems).map(([kind, list]) => {
          const perAgent = new Map<string, number>()
          for (const p of list) for (const a of p.agents) perAgent.set(a, (perAgent.get(a) ?? 0) + 1)
          const summary = [...perAgent].map(([a, n]) => `${labelOf(snap, a as ViewProblem['agents'][number])} ${n}`).join(' · ')
          return (
            <Collapsible key={kind} title={`${t.problem[kind][0]} (${list.length})`} description={summary || t.problem[kind][1]}>
              <List label={t.problem[kind][0]}>
                {list.map((p) => (
                  <ProblemItem key={p.key} snap={snap} problem={p} t={t} />
                ))}
              </List>
            </Collapsible>
          )
        })}
      </Stack>
    </Collapsible>
  )
}

function byKind(problems: ViewProblem[]): [ProblemKind, ViewProblem[]][] {
  const kinds = new Map<ProblemKind, ViewProblem[]>()
  for (const p of problems) kinds.set(p.kind, [...(kinds.get(p.kind) ?? []), p])
  return [...kinds]
}

/** Errors and warnings, one titled list per kind, worst kinds first (the worker sorts them). */
function ProblemGroups({ snap, problems, t }: { snap: Snapshot; problems: ViewProblem[]; t: Strings }) {
  return (
    <Stack gap="sm">
      {byKind(problems).map(([kind, list]) => (
        <Stack key={kind} gap="none">
          <Text size="sm" weight="semibold" tone={tone(list[0]?.severity ?? 'warning')}>
            {`${t.problem[kind][0]} · ${list.length}`}
          </Text>
          <List label={t.problem[kind][0]}>
            {list.map((p) => (
              <ProblemItem key={p.key} snap={snap} problem={p} t={t} />
            ))}
          </List>
        </Stack>
      ))}
    </Stack>
  )
}

export function Overview({ snap, t }: { snap: Snapshot; t: Strings }) {
  const detected = snap.agents.filter((a) => a.detected)
  const absent = snap.agents.filter((a) => !a.detected)
  const visible = snap.problems.filter((p) => !p.hidden)
  const main = visible.filter((p) => p.severity !== 'info')
  const info = visible.filter((p) => p.severity === 'info')
  const hidden = snap.problems.filter((p) => p.hidden)
  const log = read(usage)
  const now = Date.now()
  const known = new Set(snap.skills.map((s) => s.name))
  return (
    <Stack gap="md">
      {snap.workspace.remote ? (
        <Callout tone="warning" title={t.remoteTitle} icon="globe">
          {t.remoteBody}
        </Callout>
      ) : null}
      <Stack gap="xs">
        <Heading level={3}>{t.agentsTitle}</Heading>
        {detected.length === 0 ? (
          <Callout tone="neutral" title={t.noAgents}>
            {t.noAgentsBody}
          </Callout>
        ) : (
          <Table
            label={t.agentsTitle}
            columns={[
              { key: 'agent', label: t.agentCol, minWidth: 'sm' },
              { key: 'skills', label: t.skillsCol, align: 'end', width: 'xs' },
              ...(log ? [{ key: 'used', label: t.usedCol, align: 'end' as const, width: 'sm' as const }] : []),
              { key: 'check', label: t.checkCol, width: 'sm', hideBelow: 'sm' }
            ]}
            rows={detected.map((a) => ({
              key: a.id,
              cells: {
                agent: a.label === CODES[a.id] ? a.label : `${a.label} · ${CODES[a.id]}`,
                skills: a.skills,
                used: usedCount(log, known, a.id, now),
                check: t.verified[a.verified]
              }
            }))}
            onRowAction={({ key }) => showAgent(key)}
          />
        )}
        {log && detected.length > 0 ? (
          <Text muted size="xs">
            {[t.usedNote, log.since > now - RECENT_MS ? fill(t.usedSince, { date: dateOf(log.since) }) : ''].filter(Boolean).join(' ')}
          </Text>
        ) : null}
        {absent.length > 0 ? (
          <Text muted size="sm">
            {fill(t.notInstalled, { list: absent.map((a) => a.label).join(', ') })}
          </Text>
        ) : null}
      </Stack>
      <Stack gap="xs">
        <Heading level={3}>{t.problemsTitle}</Heading>
        {main.length === 0 ? (
          <Text muted size="sm">
            {t.noProblems}
          </Text>
        ) : (
          <ProblemGroups snap={snap} problems={main} t={t} />
        )}
        {info.length > 0 ? <InfoGroups snap={snap} problems={info} t={t} /> : null}
        {hidden.length > 0 ? (
          <Collapsible title={fill(t.hiddenTitle, { count: hidden.length })}>
            <List label={fill(t.hiddenTitle, { count: hidden.length })}>
              {hidden.map((p) => (
                <ProblemItem key={p.key} snap={snap} problem={p} t={t} withKind />
              ))}
            </List>
          </Collapsible>
        ) : null}
      </Stack>
      {log ? <Share snap={snap} log={log} t={t} /> : null}
      {log ? <Top snap={snap} log={log} t={t} /> : null}
      {log ? <Loads snap={snap} log={log} t={t} /> : null}
      <Collapsible title={t.legendTitle}>
        <Stack gap="xs">
          <Text size="sm">{t.legend}</Text>
          <KeyValue items={snap.agents.map((a) => ({ label: CODES[a.id], value: a.label }))} />
        </Stack>
      </Collapsible>
      <Text muted size="xs">
        {fill(t.scanned, { count: snap.skills.length, ms: snap.ms })} · <RelativeTime at={Date.parse(snap.generatedAt)} muted />
      </Text>
    </Stack>
  )
}
