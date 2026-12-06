/**
 * The summary at the top of a report: "at least X% declared AI use" for merged pull requests and
 * for commits, each with what it is a % of and the sample size. Only tier A/B evidence counts
 * here; patterns and tier C never change these numbers.
 */
import type { Headline, Report } from '../../engine/types';
import { formatNumber, headlineFigure, headlineSentence, spanSentence, totalSentence, type HeadlineKind } from './format';
import { SQUASHTRACE_HELP_ID, useRevealLink } from './reveal';

export function SummaryCard({ report }: { report: Report }) {
  const branch = report.repo.defaultBranch;
  return (
    <section class="summary-card" aria-labelledby="headlines-title">
      <h2 id="headlines-title">Declared AI use</h2>
      <div class="headlines">
        <HeadlineCard kind="prs" headline={report.headline.prs} branch={branch} />
        <HeadlineCard kind="commits" headline={report.headline.commits} branch={branch} />
      </div>
      <p class="headline-note">
        These numbers count only <strong>declared</strong> AI use, each backed by a link below. Everything else is
        simply where no declaration was found. That is not proof that no AI was used.
      </p>
    </section>
  );
}

function HeadlineCard({ kind, headline, branch }: { kind: HeadlineKind; headline: Headline; branch: string | null }) {
  const revealLink = useRevealLink();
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
              <a href={`#${SQUASHTRACE_HELP_ID}`} onClick={revealLink(SQUASHTRACE_HELP_ID)}>
                SquashTrace
              </a>{' '}
              (pull request data).
            </>
          )}
        </p>
      )}
    </section>
  );
}
