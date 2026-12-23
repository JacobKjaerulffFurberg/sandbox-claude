// Text from the sandbox is untrusted. Terminal control characters could hide or fake output.
// Removes C0/C1 controls, line separators and bidirectional overrides.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export const clean = (value) => String(value ?? '').replace(UNSAFE, '?');

// Same, but keeps line breaks and tabs, for multi-line text such as a diff.
export const cleanBlock = (value) =>
  String(value ?? '')
    .split('\n')
    .map((line) => line.split('\t').map(clean).join('\t'))
    .join('\n');

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function wrap(text, width, indent = '') {
  const out = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      out.push(indent + line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) out.push(indent + line);
  return out.join('\n');
}

export function ago(iso, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (Number.isNaN(minutes)) return 'unknown';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${plural(hours, 'hour')} ago`;
  return `${plural(Math.round(hours / 24), 'day')} ago`;
}

// Edit distance, for "did you mean" suggestions.
export function closest(word, options) {
  const distance = (a, b) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const keep = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = keep;
      }
    }
    return row[b.length];
  };
  const best = options.map((o) => [distance(word, o), o]).sort((x, y) => x[0] - y[0])[0];
  return best && best[0] <= 2 ? best[1] : null;
}
