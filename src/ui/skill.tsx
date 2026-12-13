// Skill: one skill's problems, what each agent loads and why, its copies on disk and their files.
import {
  Badge,
  Button,
  Callout,
  Code,
  CodeView,
  EmptyState,
  Heading,
  Input,
  KeyValue,
  type KeyValueItem,
  Markdown,
  read,
  Row,
  Skeleton,
  Stack,
  Text,
  Tree,
  type TreeItem
} from 'orca'
import { languageOf, shortHash, stripFrontmatter, tildify } from '../core/text.ts'
import { fill, type Strings } from '../i18n.ts'
import type { DetailAgent, DetailInstall, SkillDetail, UsageSummary, ViewProblem } from '../protocol.ts'
import { ago, dateOf, day, labelOf, tone } from './format.ts'
import { CONTROL_GAP, FILE_HEIGHT, FILE_LIMIT_KB, ITEM_GAP, MAX_PATHS, SECTION_GAP, TREE_HEIGHT } from './metrics.ts'
import { Section } from './parts.tsx'
import { back, cameFrom, detail, detailLoading, fileView, hideProblem, intendProblem, loadFile, picked, selected, togglePicked, usage } from './state.ts'

/** One line per agent that sees the skill or loaded it: how often, when last, and which copy it read. */
function loadItems(d: SkillDetail, log: UsageSummary, t: Strings): KeyValueItem[] {
  const now = Date.now()
  const stats = log.stats[d.name] ?? {}
  return d.agents
    .filter((a) => a.state !== 'absent' || stats[a.id] !== undefined)
    .map((a) => {
      const stat = stats[a.id]
      if (!stat) {
        return { label: a.label, value: log.seen[a.id] === undefined ? t.loadNoData : fill(t.loadNever, { date: dateOf(log.since) }) }
      }
      const how = stat.via === 'tool' ? t.viaTool : stat.path ? fill(t.readCopy, { path: tildify(d.home, stat.path) }) : t.viaRead
      const parts = [fill(t.loadTimes, { count: stat.n, ago: ago(stat.last, now, t) }), how]
      if (stat.match === 'other') parts.push(t.unexpectedCopy)
      return { label: a.label, value: parts.join(' · '), ...(stat.match === 'other' ? { tone: 'warning' as const } : {}) }
    })
}

function agentState(agent: DetailAgent, t: Strings): string {
  if (agent.state === 'broken') return t.broken
  if (agent.state === 'absent') return agent.off.length > 0 ? t.turnedOff : t.absent
  return agent.manualOnly ? `${t.loads}, ${t.manual}` : t.loads
}

function agentItems(d: SkillDetail, t: Strings): TreeItem[] {
  const p = (path: string): string => tildify(d.home, path)
  return d.agents.map((a) => {
    // Role and path in one label: a long path is cut at its end and the role stays readable.
    const list = (kind: string, role: string, paths: string[]): TreeItem[] =>
      paths.map((path, i) => ({ key: `a|${a.id}|${kind}|${i}`, label: `${role}: ${p(path)}` }))
    const children: TreeItem[] = [
      ...list('w', t.winner, a.winner ? [a.winner] : []),
      ...list('v', t.alsoLists, a.visible.filter((id) => id !== a.winner)),
      ...list('c', t.mayLoad, a.contenders),
      ...list('s', t.shadows, a.shadowed.filter((id) => !a.contenders.includes(id))),
      ...list('r', t.sameFiles, a.redundant),
      ...list('h', t.fromHidden, a.viaHidden),
      ...a.off.map((o, i) => ({ key: `a|${a.id}|o|${i}`, label: `${t.offCopy}: ${p(o.id)}`, description: `${t.offBy} ${p(o.by)}` })),
      {
        key: `a|${a.id}|roots`,
        label: t.reads,
        icon: 'folder',
        children: a.roots.map((r, i) => ({
          key: `a|${a.id}|root|${i}`,
          label: p(r.path),
          description: r.untrusted ? t.rootUntrusted : r.exists ? undefined : t.rootMissing,
          disabled: !r.exists || r.untrusted
        }))
      }
    ]
    return {
      key: `a|${a.id}`,
      label: `${a.label} — ${agentState(a, t)}`,
      icon: a.state === 'broken' ? 'error' : 'agent',
      children
    }
  })
}

function installItems(d: SkillDetail, t: Strings): TreeItem[] {
  return d.installs.map((inst: DetailInstall) => {
    const icon = inst.status === 'broken-link' ? 'error' : inst.linkChain.length > 1 ? 'link' : 'folder'
    const hops: TreeItem[] = inst.linkChain.slice(1).map((hop, i) => ({
      key: `i|${inst.id}|l|${i}`,
      label: fill(t.linkTo, { path: tildify(d.home, hop) }),
      icon: 'link'
    }))
    const files: TreeItem[] = inst.files.map((file) => ({ key: `f|${inst.id}|${file}`, label: file, icon: 'file' }))
    const more: TreeItem[] = inst.filesTruncated ? [{ key: `i|${inst.id}|more`, label: '…', disabled: true }] : []
    return {
      key: `i|${inst.id}`,
      label: tildify(d.home, inst.id),
      description: [t.status[inst.status], shortHash(inst.hash), day(inst.modifiedAt)].join(' · '),
      icon,
      children: [...hops, ...files, ...more]
    }
  })
}


function ProblemCallout({ d, problem, t }: { d: SkillDetail; problem: ViewProblem; t: Strings }) {
  const [title, explain] = t.problem[problem.kind]
  return (
    <Callout tone={problem.hidden ? 'neutral' : tone(problem.severity)} title={title}>
      <Stack gap={ITEM_GAP}>
        <Text size="sm">{explain}</Text>
        {problem.agents.length > 0 ? (
          <Text size="sm" muted>
            {problem.agents.map((id) => labelOf(d, id)).join(', ')}
          </Text>
        ) : null}
        {problem.paths.slice(0, MAX_PATHS).map((path) => (
          <Text key={path} size="xs">
            <Code>{tildify(d.home, path)}</Code>
          </Text>
        ))}
        {problem.paths.length > MAX_PATHS ? (
          <Text size="xs" muted>
            {fill(t.morePaths, { count: problem.paths.length - MAX_PATHS })}
          </Text>
        ) : null}
        {problem.intended ? (
          <Text size="xs" muted>
            {t.intendedNote}
          </Text>
        ) : null}
        <Row>
          {problem.intended ? (
            <Button size="xs" variant="ghost" onPress={() => intendProblem(problem.intentKey, false)}>
              {t.unintend}
            </Button>
          ) : null}
          {problem.intended ? null : (
            <Button size="xs" variant="ghost" onPress={() => hideProblem(problem.key, !problem.hidden)}>
              {problem.hidden ? t.unhide : t.hide}
            </Button>
          )}
          {/* A broken link or an unreadable skill is never "intended": it only hides until fixed. */}
          {problem.intended || problem.severity === 'error' ? null : (
            <Button size="xs" variant="ghost" onPress={() => intendProblem(problem.intentKey, true)}>
              {t.intend}
            </Button>
          )}
        </Row>
      </Stack>
    </Callout>
  )
}

function FileBody({ d, t }: { d: SkillDetail; t: Strings }) {
  const view = read(fileView)
  if (view === null) return null
  const inst = d.installs.find((i) => i.id === view.id)
  const name = view.content?.file ?? view.file ?? 'SKILL.md'
  const base = inst?.kind === 'dir' ? (inst.realPath ?? inst.id) : (inst?.realPath ?? view.id).replace(/\/[^/]*$/, '')
  const path = inst?.kind === 'dir' ? `${base}/${name}` : (inst?.realPath ?? view.id)
  return (
    <Stack gap={ITEM_GAP}>
      <Heading level={3}>{name}</Heading>
      <Input label={t.pathLabel} labelHidden value={tildify(d.home, path)} />
      {view.loading ? <Skeleton shape="text" lines={6} label={name} /> : null}
      {view.error ? (
        <Callout tone="danger" title={name}>
          {view.error}
        </Callout>
      ) : null}
      {view.content?.binary ? (
        <Text muted size="sm">
          {t.noFileText}
        </Text>
      ) : null}
      {view.content?.truncated ? (
        <Text muted size="xs">
          {fill(t.truncated, { kb: FILE_LIMIT_KB, size: Math.ceil(view.content.size / 1024) })}
        </Text>
      ) : null}
      {view.content?.text != null ? (
        languageOf(name) === 'markdown' ? (
          <Markdown content={name === 'SKILL.md' ? stripFrontmatter(view.content.text) : view.content.text} />
        ) : (
          <CodeView code={view.content.text} language={languageOf(name)} label={name} maxHeight={FILE_HEIGHT} />
        )
      ) : null}
    </Stack>
  )
}

export function SkillView({ t }: { t: Strings }) {
  const name = read(selected)
  const d = read(detail)
  if (name === null) return <EmptyState title={t.noSelection} description={t.noSelectionBody} icon="search" />
  if (d === null) {
    return read(detailLoading) ? (
      <Skeleton shape="text" lines={8} label={name} />
    ) : (
      <Callout tone="neutral" title={name}>
        {t.skillGone}
      </Callout>
    )
  }
  const versions = new Set(d.installs.map((i) => i.hash).filter((h) => h !== null)).size
  const scopes = new Set(d.installs.map((i) => i.scope))
  const scopeKey = scopes.size > 1 ? 'both' : scopes.has('project') ? 'project' : 'global'
  const issueAgents = d.agents
    .filter((a) => a.shadowed.length + a.redundant.length + a.contenders.length + a.viaHidden.length > 0 || a.visible.length > 1)
    .map((a) => `a|${a.id}`)
  const open = read(fileView)
  const log = read(usage)
  const loads = log ? loadItems(d, log, t) : []
  const isPicked = read(picked).includes(d.name)
  return (
    <Stack gap={SECTION_GAP}>
      <Stack gap={ITEM_GAP}>
        {/* Back goes to the tab the skill was opened from; picking works here as in the table. */}
        <Row gap={CONTROL_GAP} justify="between" wrap>
          <Button size="xs" variant="ghost" onPress={() => back()}>
            {read(cameFrom) === 'overview' ? t.backOverview : t.backSkills}
          </Button>
          <Button size="xs" variant={isPicked ? 'solid' : 'outline'} icon={isPicked ? 'check' : 'add'} onPress={() => togglePicked(d.name)}>
            {isPicked ? t.pickedOne : t.pickOne}
          </Button>
        </Row>
        <Heading level={2}>{d.name}</Heading>
        {d.description ? (
          <Text muted size="sm">
            {d.description}
          </Text>
        ) : null}
        <Row gap="xs" wrap>
          <Badge>{t.scopeBadge[scopeKey]}</Badge>
          <Badge>{d.installs.length === 1 ? t.installsOne : fill(t.installsCount, { count: d.installs.length })}</Badge>
          {versions > 1 ? <Badge tone="warning">{fill(t.versions, { count: versions })}</Badge> : null}
        </Row>
      </Stack>
      {d.problems.length > 0 ? (
        <Stack gap={ITEM_GAP}>
          {d.problems.map((p) => (
            <ProblemCallout key={p.key} d={d} problem={p} t={t} />
          ))}
        </Stack>
      ) : null}
      {loads.length > 0 ? (
        <Section title={t.loadsSection}>
          <KeyValue label={t.loadsList} items={loads} />
        </Section>
      ) : null}
      <Section title={t.agentsSection}>
        <Tree label={t.agentsTree} items={agentItems(d, t)} defaultExpanded={issueAgents} maxHeight={TREE_HEIGHT} />
      </Section>
      <Section title={t.installsSection}>
        <Tree
          label={t.installsTree}
          items={installItems(d, t)}
          selected={open ? `f|${open.id}|${open.content?.file ?? open.file ?? 'SKILL.md'}` : undefined}
          defaultExpanded={d.main ? [`i|${d.main}`] : []}
          maxHeight={TREE_HEIGHT}
          onSelect={({ key }) => {
            if (!key.startsWith('f|')) return
            const rest = key.slice(2)
            const inst = d.installs.find((i) => rest.startsWith(`${i.id}|`))
            if (inst) void loadFile(inst.id, rest.slice(inst.id.length + 1))
          }}
        />
      </Section>
      <FileBody d={d} t={t} />
    </Stack>
  )
}
