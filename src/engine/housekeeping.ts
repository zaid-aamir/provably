/**
 * Housekeeping commits: dependency bumps, lockfile updates, regenerated / vendored / built files.
 * Their size says nothing about how the code was written (a lockfile update can change 10,000
 * lines), so size signals leave them out (round 2). GitHub's commit history gives only a commit's
 * TOTAL additions and deletions, not per file (per-file sizes cost one REST call per commit, far
 * over the scan budget), so they are spotted by their message. Pure.
 */
const HOUSEKEEPING = new RegExp(
  [
    String.raw`^(chore|build|fix|ci)\((deps|deps-dev|dependencies|lock|lockfile|vendor)\)`,
    String.raw`^bump\s+\S+(\s+and\s+\S+)?\s+(from|to)\s`,
    String.raw`^(update|upgrade|bump|pin|lock)\s+(all\s+)?(dependencies|deps|dependency|packages|lock\s?files?|lockfile)\b`,
    String.raw`\b(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|poetry\.lock|go\.sum|gemfile\.lock|composer\.lock|uv\.lock|bun\.lockb?)\b`,
    String.raw`^(regenerate|re-generate|rebuild|update generated|update vendored|vendor|update dist|build dist|update snapshots?)\b`,
    String.raw`^(npm|yarn|pnpm|cargo|go mod|poetry|uv)\s+(install|update|upgrade|tidy|lock)\b`,
    String.raw`^(merge|sync)\s+(upstream|.*\s+into\s+)`,
  ].join('|'),
  'im',
);

export function isHousekeeping(message: string): boolean {
  const subject = (message.split('\n')[0] ?? '').trim();
  return HOUSEKEEPING.test(subject);
}
