/**
 * "Where to look" (round 2): the commits and merged pull requests that read most like an AI agent's,
 * for someone who wants to check by hand. Up to LEADS_MAX of each, highest text-model score first,
 * each with a link and one plain line saying why. A lead is a place to start reading, not proof:
 * items that already carry an AI signature or declaration are left out (they are under the proof).
 * Pure; needs the text model (no model -> no leads).
 */
import { redactEmails, clip } from './detectors';
import { isWork } from './estimate';
import { commitUrl, prUrl } from './github-urls';
import { maskText, scoreText, STYLE_IDS, styleFeatures, type StyleId, type TextKind, type TextModel } from './text-model';
import type { RepoRef } from './repo';
import type { CodeSample, Evidence, GitHubUrl, ScanData } from './types';

export const LEADS_MAX = 5;
const TITLE_MAX = 100;

export interface Lead {
  kind: 'commit' | 'pr';
  /** Commit sha or PR number (as text). */
  id: string;
  /** First line of the message, or the PR title (emails redacted). */
  title: string;
  url: GitHubUrl;
  date: string | null;
  /** Text-model score, 0..1. */
  score: number;
  /** One plain line: why this one. */
  why: string;
}

export interface Leads {
  commits: Lead[];
  prs: Lead[];
}

/** Words for the style traits that push a text towards "agent" (only those with a positive weight are named). */
const STYLE_WORDS: Partial<Record<StyleId, string>> = {
  headers: 'headed sections',
  bullets: 'bullet list',
  backticks: 'code names in backticks',
  bold: 'bold labels',
  emDash: 'em-dashes',
  emoji: 'emoji',
  thisPrOpener: 'opens with "This PR…"',
  labelLines: '"Summary:"-style labels',
  checkbox: 'checklist',
  curlyQuotes: 'curly quotes',
  periodEnd: 'title ends with a full stop',
};

/** "Message reads like an AI agent's: headed sections, bullet list" (the two strongest present traits). */
/** A trait on at least this share of a repo's own texts is its house style, so it is not named as a reason. */
export const HOUSE_STYLE_SHARE = 0.5;

/** Traits that are this repo's house style (on HOUSE_STYLE_SHARE or more of the texts). */
export function houseStyle(kind: TextKind, texts: readonly string[]): Set<StyleId> {
  const counts = new Array<number>(STYLE_IDS.length).fill(0);
  for (const t of texts) styleFeatures(maskText(t, kind)).forEach((v, i) => (counts[i] = (counts[i] ?? 0) + (v >= 1 ? 1 : 0)));
  return new Set(STYLE_IDS.filter((_, i) => texts.length >= 10 && (counts[i] ?? 0) / texts.length >= HOUSE_STYLE_SHARE));
}

export function leadReason(model: TextModel, kind: TextKind, raw: string, house: ReadonlySet<StyleId> = new Set()): string {
  const style = styleFeatures(maskText(raw, kind));
  const weights = model[kind].style;
  const named = STYLE_IDS.map((id, i) => ({ id, push: (style[i] ?? 0) * (weights[i] ?? 0) }))
    .filter((x) => x.push > 0 && STYLE_WORDS[x.id] !== undefined && !house.has(x.id))
    .sort((a, b) => b.push - a.push || (a.id < b.id ? -1 : 1))
    .slice(0, 2)
    .map((x) => STYLE_WORDS[x.id] ?? '');
  const what = kind === 'commit' ? 'Message' : 'Description';
  return named.length > 0 ? `${what} reads like an AI agent's: ${named.join(', ')}` : `${what} reads like an AI agent's in its wording and layout`;
}

const PLACEHOLDER_WHY = 'Placeholder comments in added code';

/** Every work commit's text-model score (bots and merges left out), in scan order. Empty without a model. */
export interface ScoredCommit {
  sha: string;
  date: string;
  score: number;
  message: string;
}

export function scoreCommits(scan: ScanData, model: TextModel | null | undefined): ScoredCommit[] {
  if (!model) return [];
  return scan.commits.filter(isWork).map((c) => ({ sha: c.sha, date: c.authoredDate, score: scoreText(model, 'commit', c.message), message: c.message }));
}

export function whereToLook(
  scan: ScanData,
  evidence: readonly Evidence[],
  model: TextModel | null | undefined,
  scored: readonly ScoredCommit[] = scoreCommits(scan, model),
): Leads {
  if (!model) return { commits: [], prs: [] };
  const ref: RepoRef = { owner: scan.repo.owner, name: scan.repo.name };
  const signedCommits = new Set(evidence.map((e) => e.counts.commit).filter((x): x is string => x !== null));
  const signedPrs = new Set(evidence.map((e) => e.counts.pr).filter((x): x is number => x !== null));

  const commitHouse = houseStyle('commit', scored.map((c) => c.message));
  const prTexts = scan.prs.filter((p) => p !== null && p.author?.__typename !== 'Bot').map((p) => `${p.title}\n\n${p.body ?? ''}`);
  const prHouse = houseStyle('pr', prTexts);
  const commitLeads: Lead[] = [];
  for (const c of scored) {
    if (signedCommits.has(c.sha) || c.score < model.commit.threshold) continue;
    commitLeads.push({
      kind: 'commit',
      id: c.sha,
      title: clip(redactEmails((c.message.split('\n')[0] ?? '').trim()), TITLE_MAX),
      url: commitUrl(ref, c.sha),
      date: c.date,
      score: c.score,
      why: leadReason(model, 'commit', c.message, commitHouse),
    });
  }
  // Code check (Deep/Max): commits whose sampled code has placeholder comments are leads too.
  const placeholders = new Map<string, CodeSample>();
  for (const s of scan.codeSamples ?? []) if ((s.placeholders ?? 0) > 0) placeholders.set(s.sha, s);
  for (const lead of commitLeads) {
    if (placeholders.has(lead.id)) {
      lead.why = `${lead.why}; ${PLACEHOLDER_WHY.toLowerCase()}`;
      lead.score = Math.max(lead.score, 0.999);
    }
  }
  for (const [sha] of placeholders) {
    if (signedCommits.has(sha) || commitLeads.some((l) => l.id === sha)) continue;
    const c = scan.commits.find((x) => x?.sha === sha);
    if (!c) continue;
    commitLeads.push({
      kind: 'commit',
      id: sha,
      title: clip(redactEmails((c.message.split('\n')[0] ?? '').trim()), TITLE_MAX),
      url: commitUrl(ref, sha),
      date: c.authoredDate,
      score: 0.999,
      why: PLACEHOLDER_WHY,
    });
  }

  const prLeads: Lead[] = [];
  for (const p of scan.prs) {
    if (!p || p.author?.__typename === 'Bot' || signedPrs.has(p.number)) continue;
    const text = `${p.title}\n\n${p.body ?? ''}`;
    const score = scoreText(model, 'pr', text);
    if (score < model.pr.threshold) continue;
    prLeads.push({
      kind: 'pr',
      id: String(p.number),
      title: clip(redactEmails(p.title.replace(/\s+/g, ' ').trim()), TITLE_MAX),
      url: prUrl(ref, p.number),
      date: p.mergedAt,
      score,
      why: leadReason(model, 'pr', text, prHouse),
    });
  }
  const top = (xs: Lead[]) => xs.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, LEADS_MAX);
  return { commits: top(commitLeads), prs: top(prLeads) };
}
