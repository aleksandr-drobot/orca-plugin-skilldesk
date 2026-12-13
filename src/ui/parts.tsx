// Pieces every tab is built from, so sections and bars look and behave the same everywhere.
import { Heading, Link, Progress, Row, Stack, Text, type OrcaNode } from 'orca'
import { CONTROL_GAP, ITEM_GAP } from './metrics.ts'

/** A titled block of a tab. */
export function Section({ title, children }: { title: string; children?: OrcaNode }) {
  return (
    <Stack gap={ITEM_GAP}>
      <Heading level={3}>{title}</Heading>
      {children}
    </Stack>
  )
}

/** A name, a figure and a bar for the share (0…1) it stands for; the name is a link when it leads somewhere. */
export function Bar({ name, figure, share, onPress }: { name: string; figure: string; share: number; onPress?: () => unknown }) {
  return (
    <Stack gap={ITEM_GAP}>
      <Row justify="between" gap={CONTROL_GAP}>
        {onPress ? <Link onPress={onPress}>{name}</Link> : <Text size="sm">{name}</Text>}
        <Text size="sm" muted>
          {figure}
        </Text>
      </Row>
      <Progress label={`${name}: ${figure}`} labelHidden value={Math.round(100 * Math.min(1, Math.max(0, share)))} />
    </Stack>
  )
}
