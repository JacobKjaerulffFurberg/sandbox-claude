// "ask-for-website": the command Claude runs in the sandbox when it needs a closed website. It shows up in
// the panel as a request, and waits for a person. The answer is a small file that only this computer writes.
// "ask-for-files" and "ask-for-project" do the same for a file and for another project.
// The file opens nothing: the network rules on this computer decide, and this command checks them.
import fs from 'node:fs';
import { fileKey } from './files.mjs';
import { projectsOf } from './projects.mjs';
import * as sbx from './sbx.mjs';

// The commands that Claude has in the sandbox, to ask the person for something or to show them something.
const read = (file) => fs.readFileSync(new URL(`./vm/${file}`, import.meta.url), 'utf8');
export const COMMANDS = {
  'ask-for-website': read('ask-for-website.sh'),
  'ask-for-files': read('ask-for-files.sh'),
  'ask-for-project': read('ask-for-files.sh'),
  'ask-to-send': read('ask-to-send.sh'),
  'add-files': read('add-files.sh'),
  'show-app': read('show-app.sh'),
  'keep-running': read('keep-running.sh'),
  runc: read('runc.py'), // not for Claude: Docker finds it before its own, so containers can use the allowed websites
};

const SAVE_ANSWERS = `
umask 022
mkdir -p /etc/sandbox/answers
rm -f /etc/sandbox/answers/*
while IFS=' ' read -r name answer; do printf '%s' "$answer" > "/etc/sandbox/answers/$name"; done
`;

// Writes every answer given so far, so that a request that waits in the sandbox can go on.
export const saveAnswers = (name, answers) =>
  sbx.script(name, SAVE_ANSWERS, [], { root: true, input: Object.entries(answers).map(([name, answer]) => `${name} ${answer}\n`).join('') });

export const answersFor = (box, profile) =>
  Object.fromEntries([
    ...profile.deny.map((d) => [d.host, 'no']),
    ...(box.refused || []).flatMap((host) => [[host, 'no'], [fileKey(`change:${host}`), 'no 0']]),
    ...(box.sites || []).flatMap((s) => [[s.host, 'yes'], ...(s.access === 'full' ? [[fileKey(`change:${s.host}`), 'yes']] : [])]),
    // The time makes the same file, given again, a new answer.
    ...(box.files || []).flatMap((f) => (f.asked ? [[fileKey(f.asked), `yes ${Date.parse(f.at)} ${f.to}`]] : [])),
    ...(box.adds || []).map((a) => [fileKey(a.asked), `${a.isAll ? 'yes' : 'part'} ${Date.parse(a.at)} ${a.text}`]),
    ...projectsOf(box).flatMap((p) => (p.asked ? [[fileKey(p.asked), `yes ${Date.parse(p.at)} ${p.vmPath}`]] : [])),
    // A website that is open to change things: an older "only read" doesn't count any more.
    ...(box.keptFiles || []).filter((k) => !(box.sites || []).some((s) => s.access === 'full' && k.asked === `change:${s.host}`)).map((k) => [fileKey(k.asked), `${k.isGone ? 'gone' : k.isPlain ? 'plain' : 'no'} ${Date.parse(k.at)}`]),
  ]);
