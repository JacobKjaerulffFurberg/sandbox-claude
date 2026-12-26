import { parseArgs } from 'node:util';
import { ui } from './ui.mjs';
import { closest } from './text.mjs';
import { UserError } from './errors.mjs';
import { isStopping } from './stop.mjs';
import { readJson } from './config.mjs';
import { create } from './commands/create.mjs';
import { terminal } from './commands/terminal.mjs';
import { join, talk } from './commands/talk.mjs';
import { watch } from './commands/watch.mjs';
import { images } from './images.mjs';
import { cleanUp, list, stop } from './commands/list.mjs';
import { send } from './commands/send.mjs';
import { allow, block, give, permissions } from './commands/permissions.mjs';
import { remove } from './commands/remove.mjs';
import { doctor } from './commands/doctor.mjs';
import { install, uninstall } from './commands/install.mjs';
import { setup } from './commands/setup.mjs';
import { home } from './commands/home.mjs';

const PROFILE = { profile: { type: 'string' } };
const JSON_FLAG = { json: { type: 'boolean' } };

// "profile" is the default for that command.
const COMMANDS = {
  terminal: {
    run: terminal, profile: 'web', max: 1, usage: '[project or sandbox]',
    about: 'Open Claude in a sandbox, in this terminal.',
    options: { ...PROFILE, new: { type: 'boolean' }, window: { type: 'boolean' } },
    help: ['--profile NAME  web (default) or strict', '--new           Make a new sandbox even if this project has one', '--window        Open in a new terminal window'],
    examples: ['sandbox terminal', 'sandbox terminal ~/code/my-app --profile strict'],
  },
  create: {
    run: create, profile: 'web', max: 1, usage: '[project]',
    about: 'Make a sandbox without opening it.',
    options: { ...PROFILE, ...JSON_FLAG },
    help: ['--profile NAME  web (default) or strict', '--json          Print the details as JSON'],
    examples: ['sandbox create ~/code/my-app'],
  },
  list: { run: list, max: 0, usage: '', about: 'Show your sandboxes, any work that is not sent, and what they take of your memory and disk.', options: { ...JSON_FLAG, panel: { type: 'boolean' } }, help: ['--json          Print as JSON'], examples: ['sandbox list'] },
  send: {
    run: send, max: 1, usage: '[sandbox]',
    about: 'Review the work of all projects in it, push it to its own branch, and open pull requests.',
    options: { branch: { type: 'string' }, window: { type: 'boolean' }, review: { type: 'boolean' }, tip: { type: 'string', multiple: true }, as: { type: 'string' }, open: { type: 'boolean' } },
    help: ['--branch NAME   Use another branch name', '--as push       Only push the branch, without a pull request', '--as save       Only save it as a branch in your project on this computer', '--window        Open the review in a new terminal window'],
    examples: ['sandbox send', 'sandbox send my-app-k3fz --branch fix-login'],
  },
  permissions: {
    run: permissions, max: 1, usage: '[sandbox]',
    about: 'See what a sandbox can reach, and open or close websites.',
    options: JSON_FLAG, help: ['--json          Print as JSON. Changes nothing'], examples: ['sandbox permissions', 'sandbox permissions my-app-k3fz'],
  },
  allow: {
    run: allow, max: 2, usage: '<sandbox> <website>',
    about: 'Let one sandbox download from one more website.',
    options: { upload: { type: 'boolean' }, inside: { type: 'boolean' } },
    help: ['--upload        Also let it send data to that website', '--inside        Yes, it is a server inside my own network or VPN'],
    examples: ['sandbox allow my-app-k3fz pypi.org', 'sandbox allow my-app-k3fz api.mycompany.com --inside --upload'],
  },
  block: { run: block, max: 2, usage: '<sandbox> <website>', about: 'Close a website that you opened before.', options: {}, help: [], examples: ['sandbox block my-app-k3fz pypi.org'] },
  give: {
    run: give, max: 2, usage: '[sandbox] [file or folder]',
    about: 'Let a sandbox read one of your files or folders, or work in a copy of another project. Yours never change.',
    options: { project: { type: 'boolean' }, answer: { type: 'string' }, pick: { type: 'string' }, no: { type: 'boolean' }, back: { type: 'string' } },
    help: ['--project       It is a Git project: Claude gets its own copy to work in', '--pick file     Choose it in a window. Also: --pick folder', '--answer PATH   It is the answer to what Claude asked for', '--no            With --answer: keep it to yourself', '--back NAME     Take back what you gave'],
    examples: ['sandbox give my-app-k3fz ~/Desktop/plan.png', 'sandbox give my-app-k3fz ~/code/my-api --project'],
  },
  remove: { run: remove, max: 1, usage: '<sandbox>', about: 'Delete a sandbox. Stops if there is work you have not sent.', options: { anyway: { type: 'boolean' } }, help: ['--anyway        Delete it without asking, also with work you have not sent'], examples: ['sandbox remove my-app-k3fz'] },
  stop: { run: stop, max: 1, usage: '<sandbox>', about: 'Turn a sandbox off now, to free its memory. Nothing in it is lost.', options: {}, help: [], examples: ['sandbox stop my-app-k3fz'] },
  clean: { run: cleanUp, max: 0, usage: '', about: "Remove old versions of Docker's Linux for Claude, that no sandbox uses. This also happens by itself.", options: { images: { type: 'boolean' } }, help: ['--images        Also the Docker images that were kept for your next sandboxes'], examples: ['sandbox clean'] },
  doctor: { run: doctor, max: 0, usage: '', about: 'Test that the isolation works on this computer.', options: { quick: { type: 'boolean' }, details: { type: 'boolean' } }, help: ['--quick         Check the setup only, without making sandboxes', '--details       Show the evidence for every test'], examples: ['sandbox doctor'] },
  setup: {
    run: setup, max: 0, usage: '',
    about: 'Get this computer ready. Shows every change and asks first.',
    options: { check: { type: 'boolean' }, yes: { type: 'boolean' }, 'no-test': { type: 'boolean' }, 'no-shortcuts': { type: 'boolean' } },
    help: ['--check         Only show what is missing. Changes nothing', '--yes           Do not ask. Only use it after reading the list', '--no-shortcuts  Leave out /sandboxed and the terminal command', '--no-test       Skip the isolation tests at the end'],
    examples: ['sandbox setup --check', 'sandbox setup'],
  },
  install: {
    run: install, max: 0, usage: '',
    about: 'Add /sandboxed to Claude, and sandbox to the terminal. Part of setup.',
    options: { 'no-shortcuts': { type: 'boolean' } },
    help: ['--no-shortcuts  Only the button. Leaves out /sandboxed and the terminal command'],
    examples: ['sandbox install'],
  },
  watch: {
    run: watch, max: 1, usage: '[project]', hidden: true,
    about: 'Used by the panel in Claude: prints what the sandbox of a project can reach, each time it changes.',
    options: { ...JSON_FLAG, once: { type: 'boolean' }, chat: { type: 'string' } }, help: ['--once          Print it one time, and stop', '--chat ID       Show the sandbox of this chat first'], examples: ['sandbox watch --once'],
  },
  talk: {
    run: talk, profile: 'web', max: 1, usage: '[project]', hidden: true,
    about: 'Used by the panel in Claude: gives one message to Claude in the sandbox, and prints what it says and does.',
    options: { ...PROFILE, chat: { type: 'string' }, with: { type: 'string', multiple: true }, open: { type: 'string', multiple: true }, drop: { type: 'string', multiple: true }, model: { type: 'string' }, effort: { type: 'string' } },
    help: ['--chat ID       The chat on this computer that the message comes from', '--with FOLDER   Another project for a new sandbox. Can be there several times', '--open WEBSITE  One of last time, to open again in a new sandbox', '--drop WEBSITE  One of last time, to forget'], examples: ['sandbox talk --chat ID'],
  },
  images: {
    run: images, max: 1, usage: '<sandbox>', hidden: true,
    about: 'Used by sandbox itself: keeps the Docker images of a sandbox for the next one.',
    options: { give: { type: 'boolean' } }, help: ['--give          Give a new sandbox what was kept'], examples: ['sandbox images my-app-k3fz'],
  },
  join: {
    run: join, max: 1, usage: '[sandbox]', hidden: true,
    about: 'Used by the panel in Claude: says which sandbox a new chat gets, or chooses one.',
    options: { chat: { type: 'string' }, new: { type: 'boolean' }, kind: { type: 'string' }, any: { type: 'boolean' } }, help: ['--chat ID       The chat on this computer', '--new           A new sandbox', '--kind NAME     One of this kind: strict or web', '--any           Forget what this chat asked for before'], examples: ['sandbox join my-app-k3fz --chat ID'],
  },
  uninstall: { run: uninstall, max: 0, usage: '', about: 'Remove this tool. Keeps your sandboxes.', options: {}, help: [], examples: ['sandbox uninstall'] },
};
const ALIASES = { safe: 'terminal', open: 'terminal', new: 'create', ls: 'list', rm: 'remove', delete: 'remove', status: 'list', check: 'doctor', access: 'permissions', close: 'block' };
const GLOBAL = { help: { type: 'boolean', short: 'h' }, plain: { type: 'boolean' }, version: { type: 'boolean', short: 'v' } };

function helpAll() {
  ui.line(ui.bold('Sandbox'));
  ui.para('Runs Claude Code in a sealed-off Linux machine, with a copy of one project. Claude can work freely there, because it cannot touch your real files.');
  ui.heading('Commands');
  for (const [name, c] of Object.entries(COMMANDS)) {
    if (c.hidden) continue;
    ui.line(`  ${ui.cmd(`${name} ${c.usage}`.trim())}`);
    ui.para(c.about, '      ');
  }
  ui.heading('Everywhere');
  ui.fields([['--help', 'Explain a command'], ['--plain', 'No colour. NO_COLOR=1 does the same']]);
  ui.next([['Start here, from a project folder', 'sandbox terminal']]);
}

function helpOne(name) {
  const c = COMMANDS[name];
  ui.line(ui.bold(`sandbox ${name} ${c.usage}`.trim()));
  ui.para(c.about);
  if (c.help.length) {
    ui.heading('Options');
    c.help.forEach((h) => ui.line(`  ${h}`));
  }
  ui.heading('Examples');
  c.examples.forEach((e) => ui.line(`  ${ui.cmd(e)}`));
}

async function dispatch(argv) {
  // --plain also works before the command.
  const [first, ...rest] = argv[0] === '--plain' && argv.length > 1 ? [...argv.slice(1), '--plain'] : argv;
  if (first === undefined || first === '--plain') {
    ui.plain = first === '--plain';
    return ui.interactive ? home([], { profile: 'web' }) : helpAll();
  }
  if (['help', '--help', '-h'].includes(first)) {
    const topic = ALIASES[rest[0]] || rest[0];
    return COMMANDS[topic] ? helpOne(topic) : helpAll();
  }
  if (['--version', '-v', 'version'].includes(first)) return ui.line(`sandbox ${readJson(new URL('../package.json', import.meta.url)).version}`);

  const name = ALIASES[first] || first;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) {
    const guess = closest(first, [...Object.keys(COMMANDS), ...Object.keys(ALIASES)]);
    throw new UserError(`There is no command called "${first}".`, { next: guess ? `Did you mean: sandbox ${guess}` : 'See all commands: sandbox help', code: 2 });
  }
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: { ...GLOBAL, ...command.options }, allowPositionals: true });
  } catch (error) {
    throw new UserError(error.message.split('. ')[0], { next: `See the options: sandbox ${name} --help`, code: 2 });
  }
  const { values, positionals } = parsed;
  ui.plain = Boolean(values.plain);
  if (values.help) return helpOne(name);
  if (positionals.length > command.max) throw new UserError(`"${name}" was given too many names.`, { next: `See how it works: sandbox ${name} --help`, code: 2 });
  return command.run(positionals, { ...values, profileGiven: values.profile !== undefined, profile: values.profile ?? command.profile });
}

export async function main(argv) {
  try {
    await dispatch(argv);
    return 0;
  } catch (error) {
    if (isStopping()) return 130; // Ctrl-C broke off a step. The clean-up still runs, and says so.
    ui.stream = process.stderr;
    ui.line();
    if (error instanceof UserError) {
      // 130: the person cancelled. 3: waiting for a person. Neither is an error.
      ui.problem(error);
      return error.exitCode;
    }
    const [first, ...detail] = String(error.message).split('\n');
    ui.error(first);
    detail.forEach((l) => ui.line(`  ${l}`));
    if (process.env.SANDBOX_DEBUG) ui.line(error.stack);
    else ui.line('  Check your setup: sandbox doctor --quick');
    return 1;
  }
}
