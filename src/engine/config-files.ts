/**
 * AI tool config files at HEAD (CLAUDE.md, AGENTS.md, .cursor/, .cursorrules,
 * .github/copilot-instructions.md). They become Report.repoEvidence: tier A, shown with a link,
 * and NEVER counted in a percentage (a config file says a tool is set up, not which commits it
 * wrote). Pure: ES lib only.
 */
import type { ConfigHistoryEntry, Evidence, ScanData, TreeEntry } from './types';
import { commitUrl, fileUrl, treeUrl } from './github-urls';

/** Tool label for AGENTS.md: a shared format read by many agents (Codex, Jules, Amp, Cursor, ...). */
export const AGENTS_MD_TOOL = 'Coding agent';

interface ConfigFileRule {
  tool: string;
  /** Path from the repo root, as shown and linked. */
  path: string;
  /** Which listing it appears in: the repo root or `.github/`. */
  dir: 'root' | 'github';
  /** Entry name inside that listing (exact, case-sensitive like git). */
  name: string;
  type: 'blob' | 'tree';
}

/** In display order. */
export const CONFIG_FILE_RULES: readonly ConfigFileRule[] = [
  { tool: 'Claude', path: 'CLAUDE.md', dir: 'root', name: 'CLAUDE.md', type: 'blob' },
  { tool: AGENTS_MD_TOOL, path: 'AGENTS.md', dir: 'root', name: 'AGENTS.md', type: 'blob' },
  { tool: 'Cursor', path: '.cursor', dir: 'root', name: '.cursor', type: 'tree' },
  { tool: 'Cursor', path: '.cursorrules', dir: 'root', name: '.cursorrules', type: 'blob' },
  { tool: 'Claude', path: '.claude', dir: 'root', name: '.claude', type: 'tree' },
  { tool: 'Gemini', path: 'GEMINI.md', dir: 'root', name: 'GEMINI.md', type: 'blob' },
  { tool: 'Windsurf', path: '.windsurfrules', dir: 'root', name: '.windsurfrules', type: 'blob' },
  { tool: 'Junie', path: '.junie', dir: 'root', name: '.junie', type: 'tree' },
  {
    tool: 'Copilot',
    path: '.github/copilot-instructions.md',
    dir: 'github',
    name: 'copilot-instructions.md',
    type: 'blob',
  },
];

/** An HTML-id-safe id for a repo file item: "file-github-copilot-instructions-md". */
function fileId(path: string): string {
  const slug = path
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `file-${slug}`;
}

function has(entries: readonly TreeEntry[] | null | undefined, name: string, type: string): boolean {
  return (entries ?? []).some((e) => e !== null && e.name === name && e.type === type);
}

/** Paths (as in CONFIG_FILE_RULES) of the AI config files present at HEAD, in rule order. */
export function configFilePaths(scan: Pick<ScanData, 'rootFiles' | 'githubDir'>): string[] {
  return CONFIG_FILE_RULES.filter((rule) => has(rule.dir === 'root' ? scan.rootFiles : scan.githubDir, rule.name, rule.type)).map((r) => r.path);
}

/**
 * The AI adoption date: when the first AI config file was added (ISO), or null when no config
 * file was dated (files later deleted count too: they were set up then). A config file shows AI tools are set up, not how much they wrote.
 */
export function adoptionDate(scan: Pick<ScanData, 'configHistory'>): string | null {
  const dates = (scan.configHistory ?? []).map((h: ConfigHistoryEntry) => h.date).filter((d) => typeof d === 'string' && d !== '');
  return dates.length > 0 ? dates.reduce((a, b) => (b < a ? b : a)) : null;
}

/** Repo-level evidence from the root and `.github/` listings. */
export function detectConfigFiles(scan: Pick<ScanData, 'repo' | 'rootFiles' | 'githubDir' | 'configHistory' | 'gitignoreAi'>): Evidence[] {
  const { repo } = scan;
  const ref = { owner: repo.owner, name: repo.name };
  // Pin links to the scanned commit so they show what was scanned.
  const at = repo.headSha ?? repo.defaultBranch ?? 'HEAD';
  const out: Evidence[] = [];
  const firstAdded = new Map((scan.configHistory ?? []).map((h) => [h.path, h.date]));
  for (const rule of CONFIG_FILE_RULES) {
    const entries = rule.dir === 'root' ? scan.rootFiles : scan.githubDir;
    if (!has(entries, rule.name, rule.type)) continue;
    out.push({
      id: fileId(rule.path),
      tier: 'A',
      tool: rule.tool,
      kind: 'config-file',
      source: 'repo-file',
      subject: { type: 'file', path: rule.path },
      snippet: rule.type === 'tree' ? `${rule.path}/` : rule.path,
      url: rule.type === 'tree' ? treeUrl(ref, at, rule.path) : fileUrl(ref, at, rule.path),
      counts: { commit: null, pr: null },
      squashTrace: false,
      date: firstAdded.get(rule.path) ?? null,
    });
  }

  // Hidden traces (round 2): config files added and later deleted, each with its two commits.
  const fmtDay = (iso: string) => iso.slice(0, 10);
  for (const h of scan.configHistory ?? []) {
    if (!h.removed) continue;
    const rule = CONFIG_FILE_RULES.find((r) => r.path === h.path);
    const tool = rule?.tool ?? 'AI tool';
    const shown = rule?.type === 'tree' ? `${h.path}/` : h.path;
    for (const [what, c] of [
      ['added', { sha: h.sha, date: h.date }],
      ['deleted', h.removed],
    ] as const) {
      out.push({
        id: `${fileId(h.path)}-${what}`,
        tier: 'A',
        tool,
        kind: 'config-removed',
        source: 'repo-file',
        subject: { type: 'file', path: h.path },
        snippet: `${shown} ${what} on ${fmtDay(c.date)}`,
        url: commitUrl(ref, c.sha),
        counts: { commit: null, pr: null },
        squashTrace: false,
        date: c.date,
      });
    }
  }
  // .gitignore lines that hide AI tool files: one item, linked to the .gitignore at HEAD.
  const ignored = scan.gitignoreAi ?? [];
  if (ignored.length > 0) {
    out.push({
      id: 'file-gitignore-ai',
      tier: 'A',
      tool: toolOfIgnored(ignored),
      kind: 'config-ignored',
      source: 'repo-file',
      subject: { type: 'file', path: '.gitignore' },
      snippet: ignored.slice(0, 4).join(', '),
      url: fileUrl(ref, at, '.gitignore'),
      counts: { commit: null, pr: null },
      squashTrace: false,
      date: null,
    });
  }
  return out;
}

/** The tool a .gitignore line names (first match), for the item's label. */
function toolOfIgnored(lines: readonly string[]): string {
  const all = lines.join(' ').toLowerCase();
  if (/claude/.test(all)) return 'Claude';
  if (/cursor/.test(all)) return 'Cursor';
  if (/copilot/.test(all)) return 'Copilot';
  if (/windsurf/.test(all)) return 'Windsurf';
  if (/gemini/.test(all)) return 'Gemini';
  if (/junie/.test(all)) return 'Junie';
  if (/aider/.test(all)) return 'Aider';
  if (/agents\.md|codex/.test(all)) return AGENTS_MD_TOOL;
  return 'AI tool';
}
