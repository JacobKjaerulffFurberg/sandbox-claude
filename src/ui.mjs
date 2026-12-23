// Output rules, so it works for everyone:
//  - Every status has a WORD. Colour only repeats what the word says.
//  - No spinners, cursor movement or boxes: they are noise in a screen reader and in logs.
//  - Colours come from the terminal's own 16-colour theme, so the user's contrast settings apply.
//  - NO_COLOR, --plain, TERM=dumb and piped output all turn colour off.
import readline from 'node:readline/promises';
import { wrap } from './text.mjs';
import { Cancelled } from './errors.mjs';
import { withRealName } from './self.mjs';

const CODES = { bold: '1', red: '31', green: '32', yellow: '33', cyan: '36' };

class UI {
  stream = process.stdout;
  plain = false;

  get colour() {
    if (this.plain || process.env.NO_COLOR || process.env.TERM === 'dumb') return false;
    return Boolean(this.stream.isTTY);
  }

  get width() {
    return Math.min(this.stream.columns || 80, 88);
  }

  get interactive() {
    return Boolean(process.stdin.isTTY && this.stream.isTTY);
  }

  style(name, text) {
    return this.colour ? `\u001b[${CODES[name]}m${text}\u001b[0m` : text;
  }

  bold = (t) => this.style('bold', t);
  cmd = (t) => this.style('cyan', t);

  // For a program that reads stdout, everything that is for people goes to stderr.
  useStderr() {
    this.stream = process.stderr;
  }

  write(text) {
    this.stream.write(text);
  }

  line(text = '') {
    this.write(`${withRealName(text)}\n`);
  }

  para(text, indent = '') {
    this.line(wrap(text, this.width, indent));
  }

  heading(text) {
    this.line();
    this.line(this.bold(text));
  }

  labelled(word, colour, text) {
    const body = wrap(text, this.width, ' '.repeat(word.length + 2)).trimStart();
    this.line(`${this.style(colour, `${word}:`)} ${body}`);
  }

  ok = (t) => this.labelled('Done', 'green', t);
  note = (t) => this.labelled('Note', 'cyan', t);
  warn = (t) => this.labelled('Warning', 'yellow', t);
  error = (t) => this.labelled('Error', 'red', t);

  // Aligned "Label   value" rows. Reads naturally line by line.
  fields(rows, indent = '  ') {
    const pad = Math.max(...rows.map(([k]) => k.length)) + 2;
    const under = ' '.repeat(indent.length + pad);
    for (const [key, value] of rows) this.line(`${indent}${key.padEnd(pad)}${wrap(value, this.width, under).trimStart()}`);
  }

  // An error in plain words, with what to do about it. Cancelling is not an error.
  problem(error) {
    if ([130, 3].includes(error.exitCode)) this.line(error.message);
    else this.error(error.message);
    for (const step of error.next || []) this.line(`  ${step}`);
  }

  next(commands) {
    if (!commands.length) return;
    this.heading('What to do next');
    for (const [what, command] of commands) {
      this.line(`  ${what}`);
      this.line(`    ${this.cmd(command)}`);
    }
  }

  // Numbered steps, one line each. The name is printed first, so slow steps are never silent.
  steps(total) {
    let current = 0;
    return async (label, work) => {
      current += 1;
      const started = Date.now();
      this.write(`  ${current} of ${total}  ${label} ... `);
      try {
        const result = await work();
        this.line(`${this.style('green', 'done')} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
        return result;
      } catch (error) {
        this.line(this.style('red', 'failed'));
        throw error;
      }
    };
  }

  async ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: this.stream });
    const closed = new Promise((_, reject) => rl.once('close', () => reject(new Cancelled())));
    closed.catch(() => {});
    rl.on('SIGINT', () => rl.close());
    try {
      return (await Promise.race([rl.question(question), closed])).trim();
    } finally {
      rl.close();
    }
  }

  // A numbered list instead of an arrow-key menu: works in every terminal and screen reader.
  async choose(title, options, { fallback = null, back = null } = {}) {
    this.heading(title);
    options.forEach((o, i) => {
      this.line(`  ${i + 1}  ${o.label}`);
      if (o.detail) this.para(o.detail, '     ');
    });
    const hint = back ? `Type a number, or press Enter to ${back}: ` : fallback === null ? 'Type a number, or q to quit: ' : `Type a number, or press Enter for ${fallback + 1}: `;
    for (;;) {
      const answer = (await this.ask(`\n${hint}`)).toLowerCase();
      if (back && ['', 'q', 'quit', 'exit'].includes(answer)) return null;
      if (answer === '' && fallback !== null) return options[fallback].value;
      if (['q', 'quit', 'exit'].includes(answer)) throw new Cancelled('Closed. Nothing was changed.');
      const index = Number(answer) - 1;
      if (Number.isInteger(index) && options[index]) return options[index].value;
      this.line(`Please type a number from 1 to ${options.length}.`);
    }
  }
}

export const ui = new UI();
