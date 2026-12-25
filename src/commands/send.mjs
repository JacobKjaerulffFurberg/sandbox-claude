// The review of the work in a sandbox, and sending it. In a terminal it asks. The panel does the same in two steps:
// "--review" prints what is new, and "--tip" sends exactly the commits that the person saw there.
import { spawn } from 'node:child_process';
import { ui } from '../ui.mjs';
import { getTools } from '../config.mjs';
import { git } from '../git.mjs';
import { boxToOpen, chooseSandbox } from '../pick.mjs';
import { projectsOf } from '../projects.mjs';
import { DIFF, WAYS, deliver, openPages, review } from '../outbox.mjs';
import { cleanBlock, plural } from '../text.mjs';
import { Cancelled, UserError } from '../errors.mjs';
import { platform } from '../../platform/index.mjs';

async function changes(box, item) {
  const { stagingPath } = projectsOf(box).find((p) => p.as === item.as);
  return cleanBlock((await git(stagingPath, ['diff', ...DIFF, '--stat', '--patch', `${item.start}..${item.tip}`])).stdout);
}

async function showDiff(text) {
  if (process.platform === 'win32') return ui.line(text);
  await new Promise((resolve) => {
    // Long lines are wrapped, so nothing hides far to the right. LESSSECURE stops less from running commands
    // or opening other files.
    const pager = spawn('/usr/bin/less', [], { stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, LESSSECURE: '1', LESSOPEN: '', LESS: '' } });
    pager.on('error', () => resolve(ui.line(text)));
    pager.on('close', resolve);
    pager.stdin.on('error', () => {});
    pager.stdin.end(text);
  });
}

const skippedWords = (hooks) => `Your own Git checks here (${hooks.join(' and ')}) do not run on work from a sandbox.`;
const NAMELESS = 'These commits are by "Claude (sandbox)", because Git did not know your name when this copy was made. Some company servers refuse that. Set user.name and user.email in Git, and use a new sandbox.';
const placeOf = (item) => (item.goal.kind === 'server' ? item.goal.where : `Your project on this computer, ${item.goal.where}`);

function show(item) {
  ui.heading(`${item.project}: ${plural(item.commits.length, 'commit')}`);
  if (item.about) ui.para(item.about, '  ');
  item.commits.slice(0, 30).forEach((c) => ui.line(`  ${c}`));
  if (item.commits.length > 30) ui.line(`  and ${item.commits.length - 30} more`);
  ui.heading(plural(item.files.length, 'changed file'));
  item.files.slice(0, 60).forEach(({ file, added, removed }) => ui.line(`  ${file}  (${added === null ? 'not text' : `${added} added, ${removed} removed`})`));
  if (item.files.length > 60) ui.line(`  and ${item.files.length - 60} more`);
  if (item.checks.length) {
    ui.heading(`Check first: ${plural(item.checks.length, 'file')} that can run code, change settings or hold secrets`);
    item.checks.forEach(({ file, why }) => ui.line(`  ${ui.style('yellow', file)}  ${why}`));
  }
  ui.heading('Where it goes');
  ui.fields([['To', placeOf(item)], ['Branch', `${item.branch}${item.isUpdate ? ' (updates what you sent before)' : ''}`], ...(item.goal.kind === 'server' ? [['Title', item.title]] : [])]);
  if (item.goal.kind === 'project') ui.para('This project has no server such as GitHub, so the work is saved as a new branch in it. Your files do not change.', '  ');
  if (item.baseToo) ui.warn('Your own latest commit was not on the server when this copy was made. If it still isn\'t, it will be sent too.');
  if (item.skipped.length) ui.warn(`${skippedWords(item.skipped)} If one of them looks for passwords, run that yourself first.`);
  if (item.isNameless) ui.para(NAMELESS, '  ');
  if (item.problem) ui.problem(new UserError(item.problem.what, { next: item.problem.next }));
}

function report(result) {
  ui.line();
  if (result.problem) return ui.problem(new UserError(`${result.project} was not sent. Nothing was changed there.\n${result.problem.what}`, { next: result.problem.next }));
  if (result.kind === 'project') {
    ui.ok(`${result.project}: saved as the branch ${result.branch}. Your files did not change.`);
    return ui.next([['See the work, in the project', `git switch ${result.branch}`], ...(result.canPush ? [['Push it later', `git push -u origin ${result.branch}`]] : [])]);
  }
  ui.ok(`${result.project}: sent to ${result.branch}.${result.isMade ? ` ${result.isNew ? 'Draft pull request' : 'Pull request'}: ${result.url}` : ''}`);
  if (result.ghProblem) ui.warn(`The pull request could not be opened: ${result.ghProblem}`);
  if (!result.isMade) ui.next(result.url ? [['Open a pull request in your browser', result.url]] : [['Next', 'Open a pull request for that branch on your server.']]);
}

export async function send(args, options) {
  if (options.window) {
    const name = await chooseSandbox(args[0]);
    await platform.openTerminal(`${name}-send`, getTools().node, [process.argv[1], 'send', name]);
    ui.ok('The review is opening in a new terminal window.');
    return;
  }
  const isPanel = Boolean(options.review || options.tip);
  if (!ui.interactive && !isPanel) {
    throw new UserError('Sending needs a person to review the work, so it only runs in the sandbox panel or a terminal window.', { next: `Open a terminal and run: sandbox send${args[0] ? ` ${args[0]}` : ''}` });
  }
  if (options.as && !WAYS.includes(options.as)) throw new UserError(`--as can't be "${options.as}".`, { next: `Choose one of: ${WAYS.join(', ')}`, code: 2 });
  const name = await chooseSandbox(args[0], 'Send work from which sandbox?');
  const box = await boxToOpen(name);

  if (options.tip) {
    const results = await deliver(name, options.tip, options.as);
    if (!results.length) throw new UserError('The work changed since you looked at it.', { next: 'Look at it again.' });
    if (options.open) await openPages(results.filter((r) => r.url && !r.isPushed).map((r) => r.url));
    return ui.write(`${JSON.stringify({ results })}\n`);
  }
  if (!options.review) ui.line(`Fetching the work from ${name} ...`);
  const { items, left, hasSent } = await review(name, box, options);
  if (options.review) return ui.write(`${JSON.stringify({ name, items: items.map(({ target, start, list, ...item }) => item), left })}\n`);

  if (left.length) ui.warn(`Not committed, so it will NOT be sent: ${left.join(', ')}. Ask Claude to commit first if you need it.`);
  if (!items.length) return ui.line(hasSent ? 'Everything was already sent. There is nothing new.' : 'There are no new commits to send.');
  const chosen = items.length === 1 ? items : await ui.choose('Send which work?', [
    ...(options.branch ? [] : [{ label: `All ${items.length}`, detail: items.map((i) => i.project).join(', '), value: items }]),
    ...items.map((item) => ({ label: `${item.project}, ${item.from}`, detail: plural(item.commits.length, 'commit'), value: [item] })),
  ]);
  const [problem] = chosen.filter((item) => item.problem);
  if (chosen.length === 1 && problem) throw new UserError(`${problem.problem.what} It was not sent.`, { next: problem.problem.next });
  if (chosen.length > 1 && chosen.every((i) => i.title === chosen[0].title)) {
    ui.heading(`${chosen[0].title} (${chosen.length} projects)`);
    if (chosen[0].text) ui.para(chosen[0].text, '  ');
  }
  chosen.forEach(show);
  if (chosen.some((i) => i.goal.kind === 'server')) ui.para('Sending can start automatic checks (CI) that run this code.', '  ');

  const hasServer = chosen.some((i) => i.goal.kind === 'server');
  if (hasServer && !options.as) {
    ui.line();
    ui.fields([['send', 'Push the branch, and make a pull request'], ['push', 'Only push the branch'], ['save', 'Only save it as a branch in your project on this computer']]);
  }
  let way = options.as;
  for (;;) {
    const answer = (await ui.ask(`\nType send${hasServer && !options.as ? ', push or save' : ''} to send it, diff to read every change, or press Enter to cancel: `)).toLowerCase();
    if (answer === 'send') break;
    if (hasServer && !options.as && (answer === 'push' || answer === 'save')) {
      way = answer;
      break;
    }
    if (answer === 'diff') await showDiff((await Promise.all(chosen.map((item) => changes(box, item)))).join('\n'));
    else if (answer === '' || answer === 'cancel') throw new Cancelled('Cancelled. Nothing was sent.');
  }
  const results = await deliver(name, chosen.map((item) => item.tip), way);
  results.forEach(report);
  if (!results.some((r) => !r.problem)) throw new UserError('Nothing was sent.');
  const pages = results.filter((r) => r.url && !r.isMade && !r.isPushed).map((r) => r.url);
  if (results.some((r) => r.canSignIn)) ui.para('To have pull requests opened for you from now on, sign in once: gh auth login', '  ');
  if (pages.length && /^y(es)?$/i.test(await ui.ask('\nOpen it in your browser now? Type yes or no: '))) await openPages(pages);
}
