// The drawings of the panel in Claude Desktop: plain SVG text. "currentColor" is the text colour of the app, so they
// fit light and dark. They never carry a meaning alone: the words beside them say the same.
export const TINT = { ask: '#e8a33d', open: '#35b37e', closed: '#8b919c', claude: '#d97757', work: '#7a86f0' } as const
export type Kind = keyof typeof TINT

const svg = (width: number, height: number, body: string, more = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" fill="none"${more}>${body}</svg>`

// Movement stops for people who asked their computer for less of it.
const MOVES = '<style>@media (prefers-reduced-motion:no-preference){.flow{animation:f 1.6s linear infinite}.glow{animation:g 3.2s ease-in-out infinite}@keyframes f{to{stroke-dashoffset:-32}}@keyframes g{50%{opacity:.45}}}</style>'

const line = (d: string, more = '') => `<path d="${d}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"${more}/>`
const icon = (body: string) => svg(24, 24, body)
export const ICONS = {
  chat: icon(line('M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.2 3.6V16h-.3A2.5 2.5 0 0 1 4 13.5z') + line('M8.5 8.5h7M8.5 11.7h4.5')),
  send: icon(line('M12 14.5V4M7.8 8L12 3.8 16.2 8') + line('M4 13.5v4A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5v-4')),
  file: icon(line('M7 3.8h6.5L18 8.3v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.8a2 2 0 0 1 2-2z') + line('M13.2 4v4.6h4.6M8.5 12.5h6M8.5 15.8h4')),
  project: icon(line('M4 7.2A2.2 2.2 0 0 1 6.2 5h3.6l2 2.4h6A2.2 2.2 0 0 1 20 9.6v7.2a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 16.8z') + line('M10 12l-2 1.8 2 1.8M14 12l2 1.8-2 1.8')),
  folded: icon(line('M10 8l4 4-4 4')),
  unfolded: icon(line('M8 10l4 4 4-4')),
  app: icon('<rect x="3.8" y="5" width="16.4" height="14" rx="2.4" stroke="currentColor" stroke-width="1.6"/>' + line('M4 9.2h16M6.8 7.1h.01M9.2 7.1h.01')),
  boxes: icon('<rect x="4" y="4" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13" y="4" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="4" y="13" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13" y="13" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/>'),
  lock: icon('<rect x="5" y="10.5" width="14" height="9.5" rx="2.2" stroke="currentColor" stroke-width="1.6"/>' + line('M8 10.5V8a4 4 0 0 1 8 0v2.5')),
}

// A box of glass with something bright in it. Grey and dark when the sandbox is not running.
export function cube(isRunning: boolean, size: number) {
  const [top, left, right] = isRunning ? ['#f0b79c', '#d97757', '#a94f33'] : ['#a3a8b1', '#7d838d', '#5d626b']
  return svg(
    96,
    96,
    `${MOVES}<defs><radialGradient id="g"><stop stop-color="${isRunning ? TINT.claude : '#8b919c'}" stop-opacity=".55"/><stop offset="1" stop-color="${isRunning ? TINT.claude : '#8b919c'}" stop-opacity="0"/></radialGradient></defs>` +
      `<circle ${isRunning ? 'class="glow" ' : ''}cx="48" cy="50" r="46" fill="url(#g)"/>` +
      `<path d="M48 14l30 17v34L48 82 18 65V31z" fill="${left}" fill-opacity=".10"/>` +
      `<path d="M48 14l30 17-30 17-30-17z" fill="${top}" fill-opacity=".50"/><path d="M18 31l30 17v34L18 65z" fill="${left}" fill-opacity=".55"/><path d="M78 31L48 48v34l30-17z" fill="${right}" fill-opacity=".60"/>` +
      `<path d="M48 14l30 17v34L48 82 18 65V31zM18 31l30 17 30-17M48 48v34" stroke="${top}" stroke-width="1.5" stroke-linejoin="round"/>` +
      `<g ${isRunning ? '' : 'opacity=".35" '}stroke="#fff" stroke-width="3.2" stroke-linecap="round"><path d="M48 36v24M37.6 42l20.8 12M58.4 42L37.6 54"/></g>`,
  ).replace('width="96" height="96"', `width="${size}" height="${size}"`)
}

// The same, for something that waits for the person: white, with a ring that grows and fades.
export const beat = (size: number) =>
  svg(32, 32, `<style>@media (prefers-reduced-motion:no-preference){.ring{animation:r 1.8s ease-out infinite;transform-origin:16px 16px}@keyframes r{from{r:10px;opacity:.9}to{r:15.5px;opacity:0}}}</style><circle class="ring" cx="16" cy="16" r="13" stroke="#fff" stroke-width="1.6" opacity=".6"/><circle cx="16" cy="16" r="10" fill="#fff"/><path d="M11.6 16.4l3 3 5.9-6.3" stroke="#17734a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`).replace('width="32" height="32" fill', `width="${size}" height="${size}" fill`)
// A green circle with a check in it.
export const done = (size: number) =>
  svg(24, 24, `<circle cx="12" cy="12" r="11" fill="${TINT.open}"/><path d="M7.2 12.4l3.2 3.2 6.4-6.8" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`).replace('width="24" height="24" fill', `width="${size}" height="${size}" fill`)

// The first letter of a website, on a colour of its own. No picture is fetched from anywhere.
export function badge(host: string, size: number) {
  const parts = host.split('.')
  const name = parts.at(-2) || host
  let turn = 0
  for (const letter of name) turn = (turn * 31 + letter.charCodeAt(0)) % 360
  const letter = /[a-z0-9]/i.exec(name)?.[0]?.toUpperCase() ?? '?'
  return svg(size, size, `<rect width="${size}" height="${size}" rx="${size * 0.28}" fill="hsl(${turn} 42% 40%)"/><text x="50%" y="50%" dy=".35em" text-anchor="middle" font-weight="600" font-size="${size * 0.56}" fill="#fff">${letter}</text>`)
}
export const spark = (size: number) =>
  svg(24, 24, `<rect width="24" height="24" rx="6.7" fill="${TINT.claude}"/><path d="M12 6v12M6.8 9l10.4 6M17.2 9L6.8 15" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>`).replace('width="24" height="24" fill', `width="${size}" height="${size}" fill`)

export const toggle = (isOn: boolean) =>
  svg(34, 20, `<rect width="34" height="20" rx="10" fill="${isOn ? TINT.open : TINT.closed}" fill-opacity="${isOn ? 1 : 0.45}"/><circle cx="${isOn ? 24 : 10}" cy="10" r="7.5" fill="#fff"/>`)

// A ring that fills up. "part" is from 0 to 1.
export function dial(part: number, tint: string, size: number) {
  const round = 2 * Math.PI * 24
  const full = Math.min(1, Math.max(part > 0 ? 0.015 : 0, part)) * round
  return svg(60, 60, `<circle cx="30" cy="30" r="24" stroke="${tint}" stroke-opacity=".18" stroke-width="7"/>` + (full ? `<circle cx="30" cy="30" r="24" stroke="${tint}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${full.toFixed(1)} ${round.toFixed(1)}" transform="rotate(-90 30 30)"/>` : '') +
    `<text x="30" y="30" dy=".35em" text-anchor="middle" font-weight="600" font-size="13" fill="currentColor">${part > 0 && part < 0.01 ? '&lt;1' : Math.round(part * 100)}%</text>`).replace('width="60" height="60"', `width="${size}" height="${size}"`)
}

export type Wire = { kind: Kind; y: number }
// The lines from the sandbox to every place, in a drawing that is stretched to the height of the list beside it.
// "y" and "height" count rows of text. "from" is where the lines start; without it they hang from a trunk at the left.
// Nothing moves while the sandbox is stopped.
export function wires(all: Wire[], height: number, isRunning: boolean, from?: number) {
  const u = 20
  const w = 100
  const flow = isRunning ? 'class="flow" ' : ''
  const body = all.map(({ kind, y }) => {
    const [a, b] = [(from ?? 0) * u, y * u]
    const isShut = kind === 'closed'
    const d = from === undefined ? `M24 0V${b - 12}Q24 ${b} 60 ${b}H${isShut ? 74 : w}` : isShut ? `M0 ${a}C${w * 0.5} ${a} ${w * 0.3} ${b} ${w * 0.76} ${b}` : `M0 ${a}C${w * 0.6} ${a} ${w * 0.4} ${b} ${w} ${b}`
    const path = (more: string) => `<path d="${d}" stroke="${TINT[kind]}" vector-effect="non-scaling-stroke" stroke-linecap="round" ${more}/>`
    if (isShut) return `${path('stroke-width="1.5" stroke-opacity=".45" stroke-dasharray="2 5"')}<path d="M${w * 0.76} ${b - 5}v10" stroke="${TINT.closed}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`
    if (kind === 'ask') return path(flow + 'stroke-width="2.2" stroke-dasharray="7 9"')
    return `${path('stroke-width="5" stroke-opacity=".16"')}${path('stroke-width="1.8" stroke-opacity=".75"')}${isRunning ? path(flow + 'stroke-width="3.2" stroke-dasharray=".1 31.9"') : ''}`
  })
  // The shut ones first, so that the others lie on top.
  const order = all.map((one, i) => ({ one, part: body[i] })).sort((p, q) => Number(q.one.kind === 'closed') - Number(p.one.kind === 'closed'))
  return svg(w, height * u, MOVES + order.map(o => o.part).join(''), ' preserveAspectRatio="none"').replace(`width="${w}" height="${height * u}" fill`, `width="${w}" height="2" fill`)
}
