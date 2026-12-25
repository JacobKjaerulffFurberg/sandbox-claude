// What is inside a sandbox that has not been sent yet.
import * as sbx from './sbx.mjs';
import { basesOf, projectsOf } from './projects.mjs';

const PROBE = `
set -e
cd "$1"
base="$2"; shift 2
dirty=$(git status --porcelain --untracked-files=normal | wc -l)
stash=$(git stash list | wc -l)
known="$base"
for c in "$@"; do if git cat-file -e "$c^{commit}" 2>/dev/null; then known="$known $c"; fi; done
ahead=$(git rev-list --count --branches HEAD --not $known)
printf '{"ahead":%d,"dirty":%d,"stash":%d}\\n' "$ahead" "$dirty" "$stash"
`;

// For every project in the sandbox, and all together. Throws if it can't be checked. Callers must treat that as "there may
// be unsent work".
export async function unsentWork(name, box, timeout = 60000) {
  const projects = await Promise.all(projectsOf(box).map(async (project) => {
    const { as, repoName, vmPath, baseCommit, sentCommits } = project;
    const result = await sbx.script(name, PROBE, [vmPath, baseCommit, ...basesOf(project), ...(sentCommits || [])], { timeout });
    const { ahead, dirty, stash } = JSON.parse(result.stdout.trim().split('\n').at(-1));
    if (![ahead, dirty, stash].every(Number.isInteger)) throw new Error('Unexpected answer from the sandbox.');
    return { as, repoName, ahead, dirty, stash };
  }));
  const sum = (key) => projects.reduce((total, p) => total + p[key], 0);
  const [ahead, dirty, stash] = ['ahead', 'dirty', 'stash'].map(sum);
  return { ahead, dirty, stash, any: ahead + dirty + stash > 0, projects };
}
