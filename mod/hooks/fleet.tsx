// All sandboxes on this computer: which are on, and what each takes of its memory and disk.
import type { RenderElement } from 'claude-code'

import type { Doing, Fleet, FleetBox } from '../types'
import { cube, dial, ICONS, TINT } from './art'

const SHOWN = 30
const WORTH_IT = 1000 ** 3 // less than this is not worth a line about cleaning up

// Computers count memory in steps of 1024, and disks in steps of 1000.
export function sizeWords(bytes: number, step = 1000) {
  const mb = bytes / step ** 2
  if (mb < 1) return bytes ? 'under 1 MB' : '0 MB'
  return mb < step ? `${Math.round(mb)} MB` : `${(mb / step).toFixed(mb / step < 100 ? 1 : 0)} GB`
}
const memoryWords = (bytes: number) => sizeWords(bytes, 1024)
export const nameOf = (one: FleetBox) => (one.projects[0] ? `${one.projects[0]}${one.projects.length > 1 ? ` + ${one.projects.length - 1} more` : ''}` : one.name)

type Tools = {
  // The elements of the surface that draws.
  ui: any
  isDesktop: boolean
  button: (key: string, label: string, words: string, onPress: () => Promise<unknown>, variant?: 'primary', autoFocus?: true) => RenderElement
  here: string | null // the sandbox that this panel shows
  doing: Doing | null
  ask: (name: string | null) => Promise<unknown>
  act: (kind: 'stop' | 'remove' | 'clean', name: string) => Promise<unknown>
  close: () => Promise<unknown>
}

export function drawFleet(fleet: Fleet | null, { ui, isDesktop, button, here, doing, ask, act, close }: Tools) {
  const { Box, Text, Svg, Progress } = ui
  const top = (words: string) => (
    <Box justifyContent="space-between" alignItems="center" gap={1}>
      <Box flexDirection="column" flexShrink={1}>
        <Text bold size="heading">All sandboxes</Text>
        <Text dimColor size="footnote">{words}</Text>
      </Box>
      <Box flexShrink={0}>{button('fleet-close', 'Back', 'Back to this sandbox', close, undefined, true)}</Box>
    </Box>
  )
  if (!fleet) return <Box flexDirection="column" gap={1}>{top('On this computer')}<Progress label="Measuring memory and disk" /></Box>

  const { memory, disk, old, shared } = fleet
  // This one first, then the ones that are on, then the biggest.
  const boxes = [...fleet.boxes].sort((a, b) => Number(b.name === here) - Number(a.name === here) || Number(b.isOn) - Number(a.isOn) || b.disk - a.disk)
  const on = boxes.filter(one => one.isOn).length
  const card = (tint: string, isBright: boolean) =>
    isDesktop ? { borderStyle: 'round', borderColor: isBright ? `${tint}80` : 'promptBorder', backgroundColor: isBright ? `${tint}10` : undefined, paddingX: 1, paddingY: 0.5 } : { borderStyle: 'round', paddingX: 1 }

  const gauge = (title: string, used: string, rest: string, part: number, tint: string) => (
    <Box alignItems="center" gap={1} width="50%" minWidth={0}>
      {isDesktop && <Box flexShrink={0}><Svg source={dial(part, tint, 58)} alt="" /></Box>}
      <Box flexDirection="column" flexShrink={1} minWidth={0}>
        <Text dimColor size="footnote">{title}</Text>
        <Text bold size="heading">{used}</Text>
        <Text dimColor size="footnote" wrap="wrap">{rest}</Text>
      </Box>
    </Box>
  )
  const bar = (title: string, words: string, part: number, tint: string) => (
    <Box flexDirection="column" width="50%" minWidth={0} gap={isDesktop ? 'xs' : 0}>
      <Box justifyContent="space-between" gap={1}>
        <Text dimColor size="footnote">{title}</Text>
        <Text size="footnote">{words}</Text>
      </Box>
      {isDesktop && (
        <Box height={0.3} backgroundColor="promptBorder">
          <Box height={0.3} width={`${Math.min(100, Math.max(part > 0 ? 2 : 0, Math.round(part * 100)))}%`} backgroundColor={tint} />
        </Box>
      )}
    </Box>
  )
  const most = Math.max(1, ...boxes.map(one => one.disk))
  const draw = (one: FleetBox) => {
    const mine = doing?.name === one.name ? doing.kind : null
    const about = [one.title ? `${one.title} sandbox ${one.name.slice(-4)}` : 'Not made with /sandbox', one.name === here ? 'open here' : one.made ? `made ${one.made}` : ''].filter(Boolean).join(', ')
    return (
      <Box key={`box-${one.name}`} flexDirection="column" gap={isDesktop ? 'sm' : 0} {...card(TINT.claude, one.isOn)}>
        <Box justifyContent="space-between" alignItems="center" gap={1}>
          <Box alignItems="center" gap={1} flexShrink={1} minWidth={0}>
            {isDesktop && <Box flexShrink={0}><Svg source={cube(one.isOn, 40)} alt="" /></Box>}
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text bold weight="semibold" wrap="wrap">{nameOf(one)}</Text>
              <Text dimColor size="footnote" wrap="wrap">{about}</Text>
            </Box>
          </Box>
          <Box flexShrink={0}><Text color={one.isOn ? 'success' : undefined} dimColor={!one.isOn}>{one.isOn ? '● On' : '○ Off'}</Text></Box>
        </Box>
        <Box gap={2}>
          {bar('Memory', one.memory === null ? 'unknown' : one.isOn ? memoryWords(one.memory) : 'none', (one.memory ?? 0) / memory.total, TINT.claude)}
          {bar('Disk', sizeWords(one.disk), one.disk / most, TINT.work)}
        </Box>
        {mine === 'ask' ? (
          <Box flexDirection="column" gap={isDesktop ? 'sm' : 0}>
            <Text wrap="wrap">Delete it, with its chat? Your own projects do not change. If it has work that you did not send, it stays.</Text>
            <Box gap={1} justifyContent="flex-end">
              {button(`keep-${one.name}`, 'Keep it', `Keep it: ${nameOf(one)}`, () => ask(null), undefined, true)}
              {button(`sure-${one.name}`, 'Delete', `Delete ${nameOf(one)}, ${one.name}`, () => act('remove', one.name), 'primary')}
            </Box>
          </Box>
        ) : mine ? (
          <Progress label={mine === 'stop' ? 'Turning it off' : 'Deleting it'} />
        ) : one.title && !one.isMaking && !doing && (one.isOn || one.name !== here) ? (
          <Box gap={1} justifyContent="flex-end">
            {one.isOn && button(`stop-${one.name}`, 'Turn off', `Turn off ${nameOf(one)}, ${one.name}`, () => act('stop', one.name))}
            {one.name !== here && button(`remove-${one.name}`, 'Delete', `Delete ${nameOf(one)}, ${one.name}`, () => ask(one.name))}
          </Box>
        ) : null}
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap={1}>
      {top(boxes.length ? `${on} of ${boxes.length} on. They turn off by themselves when nobody uses them` : 'There are none yet')}
      <Box gap={1} {...(isDesktop ? { borderStyle: 'round', borderColor: 'promptBorder', backgroundColor: 'userMessageBackground', paddingX: 1, paddingY: 0.7 } : {})}>
        {gauge('Memory now', memoryWords(memory.used), `of ${memoryWords(memory.total)}`, memory.used / memory.total, TINT.claude)}
        {gauge('Disk', sizeWords(disk.used), `${sizeWords(disk.free)} still free`, disk.used / (disk.used + disk.free), TINT.work)}
      </Box>
      {boxes.slice(0, SHOWN).map(draw)}
      {boxes.length > SHOWN && <Text>{`And ${boxes.length - SHOWN} more. To see all, type in a terminal: sandbox list`}</Text>}
      {old.size > WORTH_IT && (
        <Box flexDirection="column" gap={isDesktop ? 'sm' : 0} {...card(TINT.ask, true)}>
          <Box alignItems="center" gap={1}>
            {isDesktop && <Box flexShrink={0}><Svg source={ICONS.sweep} alt="" /></Box>}
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text bold weight="semibold">{`${sizeWords(old.size)} can go`}</Text>
              <Text dimColor size="footnote" wrap="wrap">Old versions of the Linux that sandboxes start from. No sandbox uses them.</Text>
            </Box>
          </Box>
          {doing?.kind === 'clean' ? <Progress label="Cleaning up" /> : !doing && <Box justifyContent="flex-end">{button('clean', 'Clean up', `Clean up ${sizeWords(old.size)}`, () => act('clean', ''), 'primary')}</Box>}
        </Box>
      )}
      {shared > 0 && <Text dimColor size="footnote" wrap="wrap">{`All sandboxes share the ${sizeWords(shared)} that they start from. It is part of the disk number at the top.`}</Text>}
    </Box>
  )
}
