// Pieces every tab is built from, so sections and bars look and behave the same everywhere.
import { Code, Heading, Link, Progress, Row, Stack, Text, type OrcaNode, type Tone } from 'orca'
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

/** Secondary text a person reads: an empty state, a description, who is affected. */
export function Hint({ children }: { children?: OrcaNode }) {
  return (
    <Text muted size="sm">
      {children}
    </Text>
  )
}

/** The small print under a block: what a number means, a limit, the result of an action (with a tone). */
export function Note({ tone, children }: { tone?: Tone; children?: OrcaNode }) {
  return tone ? (
    <Text size="xs" tone={tone}>
      {children}
    </Text>
  ) : (
    <Text size="xs" muted>
      {children}
    </Text>
  )
}

/** A path or a line of text shown literally. */
export function CodeLine({ children }: { children?: OrcaNode }) {
  return (
    <Text size="xs">
      <Code>{children}</Code>
    </Text>
  )
}

/** The buttons of one block, in a row that wraps when the panel is narrow. */
export function Actions({ children }: { children?: OrcaNode }) {
  return (
    <Row gap={CONTROL_GAP} align="center" wrap>
      {children}
    </Row>
  )
}

/** A name, a figure and a bar for the share (0…1) it stands for; the name is a link when it leads somewhere. */
export function Bar({ name, figure, share, onPress }: { name: string; figure: string; share: number; onPress?: () => unknown }) {
  return (
    <Stack gap={ITEM_GAP}>
      <Row justify="between" gap={CONTROL_GAP}>
        {onPress ? <Link onPress={onPress}>{name}</Link> : <Text size="sm">{name}</Text>}
        <Hint>{figure}</Hint>
      </Row>
      <Progress label={`${name}: ${figure}`} labelHidden value={Math.round(100 * Math.min(1, Math.max(0, share)))} />
    </Stack>
  )
}
