// The permissions of one sandbox as a table, for a Claude chat that can't show the panel.
import { plural } from './text.mjs';

// What Claude can do with a file or folder.
export const fileWords = (f) => (f.canAdd ? 'Can add files, not change any' : f.isAway ? 'Not there now. Is the drive or VPN off?' : 'Can read, not change');

export function table(r) {
  const rows = [
    ...r.blocked.map((b) => ['Waiting for you', b.host, b.change ? 'Claude wants to send data there' : `Closed, tried ${plural(b.count, 'time')}`]),
    ...r.askedFiles.map((f) => ['Waiting for you', f.shown.replaceAll('|', '/'), `${{ file: 'To read', add: 'To add files', project: 'To work in a copy', app: 'To show you' }[f.kind]}. ${f.about}${f.warning ? `. ${f.warning}` : ''}`]),
    ['Open', 'Claude', 'Always, or it could not answer'],
    ...r.projects.map((p) => ['Open', p.name.replaceAll('|', '/'), `Its own copy, from ${p.branch.replaceAll('|', '/')}`]),
    ...r.apps.map((a) => ['Open', `localhost:${a.ports[0]}`, 'An app in your browser']),
    ...r.open.map((s) => ['Open', s.host, s.access === 'full' ? 'Downloads and uploads' : 'Downloads only']),
    ...r.files.map((f) => ['Open', f.shown.replaceAll('|', '/'), fileWords(f)]),
    ...r.closedOnPurpose.map((what) => ['Closed', what, 'On purpose']),
    ...r.refused.map((host) => ['Closed', host, 'You said no']),
    ['Closed', 'Every other website', 'Unless you open it'],
  ];
  return ['| | Website or file | |', '|---|---|---|', ...rows.map(([state, what, how]) => `| **${state}** | ${what} | ${how} |`)].join('\n');
}
