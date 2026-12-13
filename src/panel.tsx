// SkillDesk panel: which skills each coding agent loads, and what is wrong with them. It changes no file.
import { Button, Callout, env, IconButton, on, plugin, read, Row, set, Skeleton, Stack, Tab, Tabs, Text, type PanelContext } from 'orca'
import { fill, strings } from './i18n.ts'
import { Overview } from './ui/overview.tsx'
import { SkillView } from './ui/skill.tsx'
import { Skills } from './ui/skills.tsx'
import { CONTROL_GAP, ITEM_GAP, PANEL_GAP, SKELETON_LINES } from './ui/metrics.ts'
import { Actions } from './ui/parts.tsx'
import { load, loadError, loading, loadUsage, picked, selected, snapshot, tab, usage, workspaceId, type Tab as TabId } from './ui/state.ts'

export function setup(ctx: PanelContext): void {
  // Orca sends the current workspace to each new subscriber, then every change.
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      set(workspaceId, context?.workspaceId ?? null)
      void load()
    }),
    plugin.on('inventory.changed', () => void load()),
    plugin.on('usage.changed', () => void loadUsage())
  )
  if (read(snapshot) === null) void load()
  if (read(usage) === null) void loadUsage()
}

export default function Panel() {
  const t = strings(env.locale)
  const snap = read(snapshot)
  const error = read(loadError)
  const busy = read(loading)
  const ws = snap?.workspace
  const scopeText = ws?.name && ws.path ? fill(t.scopeWithProject, { name: ws.name }) : t.scopeGlobalOnly
  return (
    <Stack gap={PANEL_GAP}>
      <Row justify="between" align="center" gap={CONTROL_GAP}>
        <Text muted size="sm" truncate>
          {scopeText}
        </Text>
        <IconButton icon="refresh" label={t.refresh} variant="ghost" size="sm" disabled={busy} onPress={() => load(true)} />
      </Row>
      {error && snap === null ? (
        <Callout tone="danger" title={t.loadFailed}>
          <Stack gap={ITEM_GAP}>
            <Text size="sm">{error}</Text>
            <Actions>
              <Button size="sm" onPress={() => load(true)}>
                {t.retry}
              </Button>
            </Actions>
          </Stack>
        </Callout>
      ) : null}
      {snap === null ? (
        error ? null : <Skeleton shape="text" lines={SKELETON_LINES.panel} label={t.loading} />
      ) : (
        <Tabs label={t.tabsLabel} value={read(tab)} onChange={(value) => set(tab, value as TabId)}>
          <Tab value="overview" label={t.tabOverview}>
            <Overview snap={snap} t={t} />
          </Tab>
          <Tab value="skills" label={read(picked).length > 0 ? `${t.tabSkills} · ${read(picked).length}` : t.tabSkills}>
            <Skills snap={snap} t={t} />
          </Tab>
          <Tab value="skill" label={t.tabSkill} disabled={read(selected) === null}>
            <SkillView t={t} />
          </Tab>
        </Tabs>
      )}
    </Stack>
  )
}
