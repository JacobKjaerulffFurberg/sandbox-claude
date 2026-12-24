// The work of the sandbox, before it is sent: which projects, which commits, every change, and where it goes. What is drawn
// here comes from the sandbox: it is only text, and the changes are drawn by the app itself.
import type { RenderElement } from 'claude-code'

import type { Item, Result, Review } from '../types'
import { ICONS, TINT, toggle } from './art'

const COMMITS = 6
const FILES = 40
const FEW = 5 // so many files of a project are there at once. The others come with one press
export const chosen = (review: Review) => review.items.filter(one => !one.problem && !review.off.includes(one.id))

// What the big button does, in words.
export function sendWords(items: Item[]) {
  const pulls = items.filter(one => one.goal.kind === 'server')
  const n = items.length
  if (pulls.length < n) return pulls.length ? `Send all ${n}` : n === 1 ? 'Save as a branch' : `Save ${n} branches`
  if (pulls.every(one => one.isUpdate)) return n === 1 ? 'Send the update' : `Send ${n} updates`
  return n === 1 ? 'Send pull request' : `Send ${n} pull requests`
}

type Tools = {
  // The elements of the surface that draws.
  ui: any
  isDesktop: boolean
  button: (key: string, label: string, words: string, onPress: () => Promise<unknown>, variant?: 'primary', autoFocus?: true) => RenderElement
  keys: string[]
  change: (part: Partial<Review>) => Promise<unknown>
  send: () => Promise<unknown>
  close: () => Promise<unknown>
}

export function drawReview(review: Review, { ui, isDesktop, button, keys, change, send, close }: Tools) {
  const { Box, Text, Button, Code, Link, Svg } = ui
  const card = (tint: string) => (isDesktop ? { borderStyle: 'round', borderColor: `${tint}80`, backgroundColor: `${tint}10`, paddingX: 1, paddingY: 0.4 } : { borderStyle: 'round', paddingX: 1 })
  const place = (one: Item) =>
    one.goal.kind === 'project' ? 'New branch in your project'
    : one.isUpdate ? 'To the pull request that is there'
    : `Pull request to ${one.goal.base}`

  if (review.results) {
    const outcome = (one: Result) => (
      <Box key={`result-${one.project}-${one.branch}`} flexDirection="column" {...card(one.problem ? TINT.ask : TINT.open)}>
        <Text weight="semibold" bold wrap="wrap">{one.project}</Text>
        {one.problem ? (
          <Box flexDirection="column">
            <Text color="error" wrap="wrap">{`Not sent. ${one.problem.what}`}</Text>
            <Text wrap="wrap">{one.problem.next}</Text>
          </Box>
        ) : one.kind === 'project' ? (
          <Text wrap="wrap">{`Saved in your project, as the branch ${one.branch}. To see it there: git switch ${one.branch}`}</Text>
        ) : (
          <Box flexDirection="column">
            <Text wrap="wrap">{one.isMade ? (one.isNew ? 'The draft pull request is open.' : 'Your pull request has the new commits.') : one.url ? 'It is on the server. Your browser has the pull request, filled in: press Create there.' : `It is on the server, as the branch ${one.branch}. Open a pull request there.`}</Text>
            {one.ghProblem && <Text color="warning" wrap="wrap">{one.ghProblem}</Text>}
            {one.url && <Link href={one.url} label="Open the pull request" />}
          </Box>
        )}
      </Box>
    )
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold size="heading">{review.results.every(one => one.problem) ? 'Nothing was sent' : 'Sent'}</Text>
        {review.results.map(outcome)}
        {review.results.some(one => one.canSignIn) && <Text dimColor size="footnote" wrap="wrap">To have pull requests opened for you from now on, sign in once in a terminal: gh auth login</Text>}
        <Box>{button('review-close', 'Done', 'Done, back to the map', close, 'primary', true)}</Box>
      </Box>
    )
  }

  const items = chosen(review)
  const first = items[0]
  // What Claude wrote about the whole change is said once, at the top. Without that, every project has its own title.
  const isOneText = review.items.every(one => one.title === review.items[0]?.title && one.text === review.items[0]?.text)
  const names = new Set(review.items.map(one => one.project))
  const draw = (one: Item) => {
    const isOff = review.off.includes(one.id)
    const canChoose = review.items.length > 1 && !one.problem
    const more = one.commits.length - COMMITS
    const isLong = one.files.length > FEW + 1 && !review.long.includes(one.id)
    const switchIt = () => change({ off: isOff ? review.off.filter(id => id !== one.id) : [...review.off, one.id] })
    if (canChoose) keys.push(`off-${one.id}`)
    return (
      <Box key={`item-${one.id}`} flexDirection="column" gap={isDesktop ? 'sm' : 0} {...card(isOff ? TINT.closed : TINT.work)}>
        <Box justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text weight="semibold" bold wrap="wrap">{one.project}</Text>
            <Text dimColor size="footnote" wrap="wrap">{isOff ? 'Stays in the sandbox for now' : `${place(one)}, ${one.commits.length} commit${one.commits.length === 1 ? '' : 's'}`}</Text>
          </Box>
          {canChoose && (
            <Box flexShrink={0}>
              {isDesktop ? (
                <Button key={`off-${one.id}`} plain label={isOff ? `Send ${one.project} too` : `Leave out ${one.project}`} onPress={switchIt}><Svg source={toggle(!isOff)} alt="" /></Button>
              ) : (
                <Button key={`off-${one.id}`} label={isOff ? `Send ${one.project} too` : `Leave out ${one.project}`} onPress={switchIt}>{isOff ? 'Send too' : 'Leave out'}</Button>
              )}
            </Box>
          )}
        </Box>
        {one.problem && <Text color="error" wrap="wrap">{`${one.problem.what} ${one.problem.next}`}</Text>}
        {!isOff && (one.about || !isOneText) && (
          <Box flexDirection="column">
            {!isOneText && <Text weight="semibold" bold wrap="wrap">{one.title}</Text>}
            {(one.about || one.text) && <Text wrap="wrap">{one.about || one.text}</Text>}
          </Box>
        )}
        {!isOff && !one.about && one.commits.length > (isOneText ? 0 : 1) && (
          <Box flexDirection="column">
            {one.commits.slice(0, COMMITS).map((commit, i) => <Text key={`c-${i}`} wrap="wrap">{`• ${commit.replace(/^\S+\s+/, '')}`}</Text>)}
            {more > 0 && <Text dimColor>{`and ${more} more`}</Text>}
          </Box>
        )}
        {!isOff && one.checks.length > 0 && (
          <Box flexDirection="column">
            <Text bold weight="semibold" color="warning">Look at these first</Text>
            {one.checks.slice(0, 12).map((check, i) => <Text key={`w-${i}`} wrap="wrap" color="warning">{`${check.file} ${check.why}`}</Text>)}
            {one.checks.length > 12 && <Text color="warning">{`and ${one.checks.length - 12} more`}</Text>}
          </Box>
        )}
        {!isOff && one.files.length > 0 && (
          <Box flexDirection="column">
            {one.files.slice(0, isLong ? FEW : FILES).map(({ file, added, removed, diff }) => {
              const id = `${one.id} ${file}`
              const isOpen = review.seen === id
              const size = added === null ? 'not text' : `+${added} −${removed}`
              keys.push(`file-${id}`)
              return (
                <Box key={`f-${id}`} flexDirection="column">
                  <Button key={`file-${id}`} plain label={`${isOpen ? 'Hide' : 'Show'} the changes in ${file}, ${size}`} onPress={() => change({ seen: isOpen ? null : id })}>
                    <Box justifyContent="space-between" gap={1} hover={{ backgroundColor: `${TINT.work}26` }}>
                      <Box alignItems="center" flexShrink={1} minWidth={0}>
                        {isDesktop && <Box flexShrink={0}><Svg source={isOpen ? ICONS.unfolded : ICONS.folded} alt="" /></Box>}
                        <Text wrap="wrap">{isDesktop ? file : `${isOpen ? '▾' : '▸'} ${file}`}</Text>
                      </Box>
                      <Text dimColor>{size}</Text>
                    </Box>
                  </Button>
                  {isOpen && (diff ? <Code source={diff} format="diff" path={file} /> : <Text dimColor wrap="wrap">{added === null ? 'It is not text, so there is nothing to show.' : `This is too long to show here. In a terminal, type: sandbox send ${review.name}  and then: diff`}</Text>)}
                </Box>
              )
            })}
            {isLong && button(`more-${one.id}`, `Show all ${one.files.length} files`, `Show all ${one.files.length} files of ${one.project}`, () => change({ long: [...review.long, one.id] }))}
            {!isLong && one.files.length > FILES && <Text dimColor>{`and ${one.files.length - FILES} more files. In a terminal: sandbox send ${review.name}`}</Text>}
          </Box>
        )}
        {!isOff && !!one.skipped?.length && <Text color="warning" wrap="wrap">{`Your own Git checks here (${one.skipped.join(' and ')}) do not run on work from a sandbox. If one of them looks for passwords, run that yourself first.`}</Text>}
        {!isOff && one.isNameless && <Text dimColor wrap="wrap">These commits are by "Claude (sandbox)", because Git did not know your name when this copy was made. Some company servers refuse that. Set user.name and user.email in Git, and use a new sandbox.</Text>}
        {!isOff && one.baseToo && <Text dimColor wrap="wrap">Your own latest commit may not be on the server yet. Then it is sent too.</Text>}
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap={1}>
      <Box justifyContent="space-between" alignItems="center" gap={1}>
        <Text bold size="heading">{`Review and send${review.items.length > 1 ? ` (${names.size} project${names.size === 1 ? '' : 's'})` : ''}`}</Text>
        {button('review-close', 'Back', 'Back to the map. Nothing is sent', close, undefined, true)}
      </Box>
      {review.items.length === 0 && <Text>There is nothing new to send.</Text>}
      {isOneText && review.items[0] && (
        <Box flexDirection="column">
          <Text weight="semibold" bold wrap="wrap">{review.items[0].title}</Text>
          {review.items[0].text && <Text wrap="wrap">{review.items[0].text}</Text>}
        </Box>
      )}
      {review.items.map(draw)}
      {review.left.length > 0 && (
        <Text color="warning" wrap="wrap">{`Not committed, so not sent: ${review.left.join(', ')}. If you want it, tell Claude: Commit everything`}</Text>
      )}
      {first && (
        <Box flexDirection="column" gap={isDesktop ? 'sm' : 0}>
          <Box>{button('review-send', sendWords(items), `${sendWords(items)}: ${items.map(one => one.project).join(', ')}`, send, 'primary')}</Box>
          {items.some(one => one.goal.kind === 'server') && <Text dimColor size="footnote" wrap="wrap">Each one gets its own branch, never main. Automatic checks (CI) on the server may start.</Text>}
        </Box>
      )}
    </Box>
  )
}
