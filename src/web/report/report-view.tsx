/**
 * The finished report (analyze() output). Sections, in order:
 *   headlines -> what this can't detect -> evidence -> config files -> by tool
 *   -> patterns (chart, observations, unverified agents) -> questions to ask
 *   -> about this scan -> share.
 * Proof (tier A/B) and suspicion (patterns, tier C) never share a section or a number.
 */
import { useState } from 'preact/hooks';
import { badgePath, formatRepo, reportPath, type RepoRef } from '../../engine/repo';
import { commitUrl, isGitHubUrl } from '../../engine/github-urls';
import type { CacheStatus, Evidence, Headline, Pattern, Question, Report } from '../../engine/types';
import { CommitChart } from './chart';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  headlineFigure,
  headlineSentence,
  KIND_LABEL,
  plural,
  shortSha,
  SOURCE_LABEL,
  spanSentence,
  TIER_LABEL,
  TIER_SHORT,
  toolLabel,
  totalSentence,
  warningText,
  type HeadlineKind,
} from './format';

/** Shown even if the engine's notes are missing: undeclared AI use is invisible by design. */
export const CANNOT_DETECT_TEXT = [
  'AI use that nobody declared. If a person used an AI tool and left no trailer, footer, bot account or ticked box, nothing in GitHub shows it.',
  'Work outside the commits and pull requests checked (older history, other branches, unmerged pull requests).',
  'Which lines a tool wrote, or how much a person changed afterwards.',
];

const EVIDENCE_PAGE = 50;

export interface ReportViewProps {
  report: Report;
  /** The repo as the visitor asked for it (route). */
  requested: RepoRef;
  cache: CacheStatus | null;
  /** Site origin for share/badge links (defaults to location.origin). */
  origin?: string;
}

export function ReportView({ report, requested, cache, origin }: ReportViewProps) {
  const ref: RepoRef = { owner: report.repo.owner, name: report.repo.name };
  const siteOrigin = origin ?? location.origin;
  const branch = report.repo.defaultBranch;
  const cannotDetect = report.notes.filter((n) => n.kind === 'cannot-detect');
  const otherNotes = report.notes.filter((n) => n.kind !== 'cannot-detect');
  const warnings = report.source.limits.warnings;

  return (
    <div class="report">
      <RepoIntro report={report} requested={requested} />

      <section aria-labelledby="headlines-title">
        <h2 id="headlines-title">Declared AI use</h2>
        <div class="headlines">
          <HeadlineCard kind="commits" headline={report.headline.commits} branch={branch} />
          <HeadlineCard kind="prs" headline={report.headline.prs} branch={branch} />
        </div>
        <p class="headline-note">
          These numbers count only <strong>declared</strong> AI use, each backed by a link below. Everything else is
          simply where no declaration was found. That is not proof that no AI was used.
        </p>
      </section>

      <aside class="cannot-detect" aria-labelledby="cannot-detect-title">
        <h2 id="cannot-detect-title">What this can&apos;t detect</h2>
        <ul>
          {cannotDetect.map((n) => (
            <li key={n.id}>
              {n.text} {n.url && isGitHubUrl(n.url) && <a href={n.url}>Source</a>}
            </li>
          ))}
          {(cannotDetect.length > 0 ? CANNOT_DETECT_TEXT.slice(1) : CANNOT_DETECT_TEXT).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p>
          So the real amount of AI use may be higher than shown. <a href="/about">How Byline works</a>.
        </p>
      </aside>

      <EvidenceSection evidence={report.evidence} />

      <section aria-labelledby="files-title">
        <h2 id="files-title">AI tool config files (shown, not counted)</h2>
        {report.repoEvidence.length === 0 ? (
          <p class="muted">No AI tool config files (such as CLAUDE.md, AGENTS.md or .cursor/) were found in the repo root.</p>
        ) : (
          <>
            <p>
              These files set up AI tools for this repo. They show the project is prepared for AI tools, but they
              don&apos;t say which commits used them, so they never change a number.
            </p>
            <ul class="file-list">
              {report.repoEvidence.map((e) => (
                <li key={e.id} id={`ev-${e.id}`}>
                  <code>{e.subject.type === 'file' ? e.subject.path : e.snippet}</code> · {toolLabel(e.tool)} ·{' '}
                  <GitHubLink url={e.url} label="View file on GitHub" context={e.subject.type === 'file' ? e.subject.path : e.snippet} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {report.tools.length > 0 && (
        <section aria-labelledby="tools-title">
          <h2 id="tools-title">By tool</h2>
          <p class="muted">One commit or pull request can name more than one tool, so these rows can overlap.</p>
          <div class="table-wrap">
            <table class="tools">
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th scope="col">Tier</th>
                  <th scope="col">Commits</th>
                  <th scope="col">Merged pull requests</th>
                  <th scope="col">Config files</th>
                </tr>
              </thead>
              <tbody>
                {report.tools.map((t) => (
                  <tr key={`${t.tool}-${t.tier}`}>
                    <th scope="row">{toolLabel(t.tool)}</th>
                    <td>{t.tier}</td>
                    <td>{formatNumber(t.commits)}</td>
                    <td>{formatNumber(t.prs)}</td>
                    <td>{formatNumber(t.files)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <PatternsSection report={report} />

      <QuestionsSection report={report} />

      <section aria-labelledby="scan-title">
        <h2 id="scan-title">About this scan</h2>
        <ul class="scan-notes">
          <li>
            Data fetched from GitHub on {formatDateTime(report.source.fetchedAt)}
            {cache === 'hit' && ' (a saved copy; it is refreshed when the repo changes)'}
            {cache === 'bypass' && ' (this large repo is scanned fresh each time)'}.
          </li>
          {report.source.headSha && (
            <li>
              Latest commit checked:{' '}
              <GitHubLink
                url={commitUrl(ref, report.source.headSha)}
                label={shortSha(report.source.headSha)}
                context=""
              />
              .
            </li>
          )}
          <li>
            Limits: up to {formatNumber(report.source.limits.caps.commits)} latest commits and{' '}
            {formatNumber(report.source.limits.caps.prs)} latest merged pull requests are checked.
          </li>
          {otherNotes.map((n) => (
            <li key={n.id}>
              {n.text} {n.url && isGitHubUrl(n.url) && <a href={n.url}>Source</a>}
            </li>
          ))}
          {warnings.map((w) => (
            <li key={w} class="warning-note">
              {warningText(w)}
            </li>
          ))}
          {report.source.limits.hit.commitsPerPr.length > 0 && (
            <li class="warning-note">
              {plural(report.source.limits.hit.commitsPerPr.length, 'pull request')} had more than{' '}
              {report.source.limits.caps.commitsPerPr} commits; only the first {report.source.limits.caps.commitsPerPr}{' '}
              of each were checked.
            </li>
          )}
          {report.source.limits.hit.budget && (
            <li class="warning-note">The scan reached its limit of GitHub requests, so some data was not fetched.</li>
          )}
        </ul>
      </section>

      <ShareSection repo={ref} origin={siteOrigin} />
    </div>
  );
}

function RepoIntro({ report, requested }: { report: Report; requested: RepoRef }) {
  const r = report.repo;
  const renamed = r.renamedFrom ?? (formatRepo(requested).toLowerCase() !== r.nameWithOwner.toLowerCase() ? formatRepo(requested) : null);
  return (
    <div class="repo-intro">
      <p>
        <GitHubLink url={r.url} label={`${r.nameWithOwner} on GitHub`} context="" />
        {r.defaultBranch && (
          <>
            {' '}
            · default branch <code>{r.defaultBranch}</code>
          </>
        )}
        {r.isFork && <span class="tag">Fork</span>}
        {r.isArchived && <span class="tag">Archived</span>}
      </p>
      {renamed && (
        <p class="info-note">
          You asked for <code>{renamed}</code>. GitHub now calls this repo <code>{r.nameWithOwner}</code>, so this
          report is for <a href={reportPath({ owner: r.owner, name: r.name })}>{r.nameWithOwner}</a>.
        </p>
      )}
    </div>
  );
}

function HeadlineCard({ kind, headline, branch }: { kind: HeadlineKind; headline: Headline; branch: string | null }) {
  const { figure, rest } = headlineFigure(headline);
  const span = spanSentence(kind, headline);
  const title = kind === 'commits' ? 'Of commits' : 'Of merged pull requests';
  const id = `headline-${kind}`;
  return (
    <section class="headline-card" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <p class="headline-figure">
        <strong>{figure}</strong> {rest}
      </p>
      <p>{headlineSentence(kind, headline, branch)}</p>
      {headline.sampleSize > 0 && <p class="muted">{totalSentence(kind, headline)}</p>}
      {span && <p class="muted">{span}</p>}
      {headline.declared > 0 && (
        <p class="muted">
          {formatNumber(headline.byTier.A)} with a tool&apos;s own signature (tier A), {formatNumber(headline.byTier.B)}{' '}
          declared by a person only (tier B).
          {headline.viaSquashTrace > 0 && (
            <>
              {' '}
              {formatNumber(headline.viaSquashTrace)} found only through{' '}
              <a href="#squashtrace-help">SquashTrace</a> (pull request data).
            </>
          )}
        </p>
      )}
    </section>
  );
}

function GitHubLink({ url, label, context }: { url: string; label: string; context: string }) {
  if (!isGitHubUrl(url)) return <span class="muted">(no valid GitHub link)</span>;
  return (
    <a href={url} rel="noopener noreferrer">
      {label}
      {context && <span class="visually-hidden">: {context}</span>}
    </a>
  );
}

function subjectText(e: Evidence): string {
  const s = e.subject;
  if (s.type === 'commit') return `Commit ${shortSha(s.sha)}: ${s.title}`;
  if (s.type === 'pr') {
    const base = `Pull request #${s.number}: ${s.title}`;
    return s.commitSha ? `${base} (commit ${shortSha(s.commitSha)})` : base;
  }
  return s.path;
}

function countsText(e: Evidence): string {
  if (e.tier === 'C') return 'Not counted (cannot be verified)';
  const c = e.counts.commit !== null;
  const p = e.counts.pr !== null;
  if (c && p) return 'Counted in both numbers';
  if (c) return 'Counted in the commits number';
  if (p) return 'Counted in the pull requests number';
  return 'Not counted: outside the commits and pull requests checked';
}

function EvidenceItem({ e }: { e: Evidence }) {
  const subject = subjectText(e);
  return (
    <li id={`ev-${e.id}`} class={`evidence tier-${e.tier}`}>
      <p class="ev-head">
        <span class={`tier-badge tier-badge-${e.tier}`} title={TIER_LABEL[e.tier]}>
          {TIER_SHORT[e.tier]}
        </span>{' '}
        <strong>{toolLabel(e.tool)}</strong> · {KIND_LABEL[e.kind]}
        {e.squashTrace && <span class="tag tag-squash">SquashTrace</span>}
      </p>
      <p class="ev-subject">{subject}</p>
      <p>
        <code class="ev-snippet">{e.snippet}</code>
      </p>
      <p class="ev-meta">
        {SOURCE_LABEL[e.source]}
        {e.date && (
          <>
            {' '}
            · <time dateTime={e.date}>{formatDate(e.date)}</time>
          </>
        )}{' '}
        · {countsText(e)}
      </p>
      {e.squashTrace && (
        <p class="ev-squash">
          Found only in pull request data. The commits this pull request put on the default branch carry no AI
          declaration of their own (for example, a squash merge dropped it), so a plain history scan would miss it.
        </p>
      )}
      <p>
        <GitHubLink url={e.url} label="View on GitHub" context={subject} />
      </p>
    </li>
  );
}

function EvidenceSection({ evidence }: { evidence: Evidence[] }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? evidence : evidence.slice(0, EVIDENCE_PAGE);
  const squash = evidence.some((e) => e.squashTrace);
  return (
    <section aria-labelledby="evidence-title">
      <h2 id="evidence-title">Evidence ({formatNumber(evidence.length)})</h2>
      <p>
        Every item links to its proof on GitHub. <strong>Tier A</strong> is an AI tool&apos;s own signature (a co-author
        line, a bot account, a &quot;Generated with&quot; footer, an agent session link). <strong>Tier B</strong> is a
        person saying AI was used (for example a ticked box in a pull request).
      </p>
      {squash && (
        <p id="squashtrace-help" class="info-note">
          <strong>SquashTrace</strong> items were found only in pull requests. When a pull request is squash-merged,
          GitHub can drop the AI co-author lines from the commit that lands on the main branch. Byline also reads each
          merged pull request&apos;s own commits and description to recover them.
        </p>
      )}
      {evidence.length === 0 ? (
        <p class="muted">No declared AI use was found in the commits and pull requests checked.</p>
      ) : (
        <>
          <ol class="evidence-list">
            {shown.map((e) => (
              <EvidenceItem key={e.id} e={e} />
            ))}
          </ol>
          {evidence.length > shown.length && (
            <button type="button" class="secondary" onClick={() => setShowAll(true)}>
              Show all {formatNumber(evidence.length)} items
            </button>
          )}
        </>
      )}
    </section>
  );
}

function PatternItem({ p }: { p: Pattern }) {
  return (
    <li id={`pat-${p.id}`} class="pattern">
      <h4>{p.title}</h4>
      <p>{p.description}</p>
      {p.data.length > 0 && (
        <dl class="pattern-data">
          {p.data.map((d) => (
            <div key={d.label}>
              <dt>{d.label}</dt>
              <dd>{typeof d.value === 'number' ? formatNumber(d.value) : d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul class="pattern-links">
        {p.links.map((l) => (
          <li key={l.url}>
            <GitHubLink url={l.url} label={l.label} context="" />
          </li>
        ))}
      </ul>
    </li>
  );
}

function PatternsSection({ report }: { report: Report }) {
  return (
    <section class="patterns" aria-labelledby="patterns-title">
      <h2 id="patterns-title">Patterns (not counted)</h2>
      <p>
        These are observations that can look AI-like but are <strong>not proof</strong>. Each has ordinary
        explanations too. They never change the numbers above.
      </p>

      <h3>Commits over time</h3>
      <CommitChart series={report.series} />

      <h3>Observations</h3>
      {report.patterns.length === 0 ? (
        <p class="muted">No notable patterns.</p>
      ) : (
        <ul class="pattern-list">
          {report.patterns.map((p) => (
            <PatternItem key={p.id} p={p} />
          ))}
        </ul>
      )}

      <h3>Possible internal agents (tier C, unverified)</h3>
      {report.unverified.length === 0 ? (
        <p class="muted">None seen.</p>
      ) : (
        <>
          <p>
            Some organisations run their own AI agents under names that can&apos;t be checked from outside. These are
            listed so you can look, but they are never counted.
          </p>
          <ol class="evidence-list">
            {report.unverified.map((e) => (
              <EvidenceItem key={e.id} e={e} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function basisLinks(q: Question, report: Report) {
  const items: Array<{ href: string; label: string }> = [];
  for (const id of q.basis.evidenceIds) {
    const e = [...report.evidence, ...report.unverified, ...report.repoEvidence].find((x) => x.id === id);
    if (e) items.push({ href: `#ev-${id}`, label: subjectText(e) });
  }
  for (const id of q.basis.patternIds) {
    const p = report.patterns.find((x) => x.id === id);
    if (p) items.push({ href: `#pat-${id}`, label: p.title });
  }
  return items;
}

function QuestionsSection({ report }: { report: Report }) {
  return (
    <section class="questions" aria-labelledby="questions-title">
      <h2 id="questions-title">Questions to ask</h2>
      <p>
        For reviewers, teachers and interviewers: prompts for a conversation, not verdicts. Using AI tools is not
        wrong, and these questions assume nothing about any person.
      </p>
      {report.questions.length === 0 ? (
        <p class="muted">No specific questions for this repo. A good general one: &quot;How did you build this, and which tools helped?&quot;</p>
      ) : (
        <ul class="question-list">
          {report.questions.map((q) => {
            const links = basisLinks(q, report);
            return (
              <li key={q.id}>
                <p>{q.text}</p>
                {links.length > 0 && (
                  <p class="muted">
                    Based on:{' '}
                    {links.map((l, i) => (
                      <span key={l.href}>
                        {i > 0 && '; '}
                        <a href={l.href}>{l.label}</a>
                      </span>
                    ))}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Markdown for the number-free README badge (served by /badge, rendered by shields.io). */
export function badgeMarkdown(repo: RepoRef, origin: string): string {
  const endpoint = `${origin}${badgePath(repo)}`;
  return `[![Byline report](https://img.shields.io/endpoint?url=${encodeURIComponent(endpoint)})](${origin}${reportPath(repo)})`;
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Copied.');
    } catch {
      const el = document.getElementById(id);
      if (el instanceof HTMLInputElement) el.select();
      setStatus('Press Ctrl+C (or Cmd+C) to copy.');
    }
  };
  return (
    <div class="copy-field">
      <label for={id}>{label}</label>
      <div class="copy-row">
        <input id={id} type="text" readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" class="secondary" onClick={() => void copy()}>
          Copy <span class="visually-hidden">{label.toLowerCase()}</span>
        </button>
      </div>
      <p class="copy-status" role="status">
        {status}
      </p>
    </div>
  );
}

function ShareSection({ repo, origin }: { repo: RepoRef; origin: string }) {
  return (
    <section class="share" aria-labelledby="share-title">
      <h2 id="share-title">Share</h2>
      <CopyField id="share-link" label="Link to this report" value={`${origin}${reportPath(repo)}`} />
      <CopyField id="badge-markdown" label="README badge (Markdown)" value={badgeMarkdown(repo, origin)} />
      <p class="muted">The badge shows &quot;view report&quot; and links here. It never shows a number by itself.</p>
    </section>
  );
}
