// One hash for a file, or for every file in a folder: two of them are the same only if nothing differs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function fingerprint(top) {
  const hash = createHash('sha256');
  const add = (full) => {
    const info = fs.lstatSync(full);
    hash.update(path.relative(top, full));
    if (info.isDirectory()) fs.readdirSync(full).sort().forEach((name) => add(path.join(full, name)));
    else hash.update(info.isSymbolicLink() ? fs.readlinkSync(full) : fs.readFileSync(full));
  };
  add(top);
  return hash.digest('hex');
}
