/**
 * The proof card, under "Proof we found": one slate card with two readings, "X% declared AI
 * use" for merged pull requests and for commits (rounded down), each with what it is a % of,
 * the sample size and the dates covered. Only tier A/B evidence counts here. Under a rule: the
 * tools found, how much only SquashTrace found, and the AI tool config files.
 *
 * The meter is blush up to the figure; the rest is a dashed line.
 * The full sentences behind each number are in the "About this scan" tab (scan-tab.tsx).
 */
import type { Evidence, Headline, Report } from '../../engine/types';
import { CountUp } from '../ui/count-up';
import { stagger } from '../ui/motion';
import { GitHubLink } from './evidence-row';
import { formatNumber, headlineFigure, readingSentence, sampleText, spanRange, toolLabel, type HeadlineKind } from './format';
import { SQUASHTRACE_HELP_ID, useRevealLink } from './reveal';

/** Tool chips start to pop in once the card has risen (a number of 90ms stagger steps). */
const TOOLS_START_STEP = 4;

/** The narrowest blush mark a meter shows when something was found but the figure rounds down to 0. */
const METER_MIN = 0.015;

export function SummaryCard({ report }: { report: Report }) {
  // Tools that appear in the evidence, in the report's own order. A tool known only from a
  // config file is not "found" in the history: it is listed under "Also in the repo".
  const inEvidence = new Set(report.evidence.map((e) => e.tool));
  const tools = report.tools.filter((t) => inEvidence.has(t.tool));
  const viaSquashTrace = report.evidence.filter((e) => e.squashTrace).length;
  return (
    <section class="summary on-slate rise" aria-labelledby="summary-title">
      <h3 id="summary-title" class="visually-hidden">
        Declared AI use
      </h3>
      <div class="summary__readings">
        <Reading kind="prs" headline={report.headline.prs} />
        <Reading kind="commits" headline={report.headline.commits} />
      </div>
      <dl class="credits">
        <div class="credits__row">
          <dt>Tools found</dt>
          {tools.length === 0 ? (
            <dd>None</dd>
          ) : (
            <dd class="credits__tools">
              {tools.map((t, i) => (
                <span key={`${t.tool}-${t.tier}`} class="tool pop-in" style={stagger(i + TOOLS_START_STEP)}>
                  {toolLabel(t.tool)}
                </span>
              ))}
            </dd>
          )}
        </div>
        <div class="credits__row">
          <dt>Found by SquashTrace</dt>
          <dd>
            <SquashTraceCredit count={viaSquashTrace} />
          </dd>
        </div>
        {report.repoEvidence.length > 0 && (
          <div class="credits__row">
            <dt>Also in the repo</dt>
            <dd>
              <ConfigFilesCredit files={report.repoEvidence} />
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** One of the two numbers: the figure, what it is a % of, the sample, the dates and the meter. */
function Reading({ kind, headline }: { kind: HeadlineKind; headline: Headline }) {
  const id = `headline-${kind}`;
  const percent = headline.percentFloor ?? 0;
  const empty = headline.percentFloor === null || headline.sampleSize === 0;
  // "31%" counts up; "Under 1%", "None" and "No data" are words, never "0%".
  const counted = !empty && headline.declared > 0 && percent > 0;
  const range = spanRange(headline);
  return (
    <section class="reading" aria-labelledby={id}>
      <h4 id={id} class="visually-hidden">
        {kind === 'commits' ? 'Of commits' : 'Of merged pull requests'}
      </h4>
      <p class={counted ? 'reading__figure' : 'reading__figure reading__figure--words'}>
        {counted ? (
          <>
            <span class="reading__num">
              <CountUp value={percent} delayMs={kind === 'prs' ? 260 : 400} />
              <span class="reading__unit">%</span>
            </span>
          </>
        ) : (
          <span class="reading__num reading__num--words">{headlineFigure(headline).figure}</span>
        )}
      </p>
      <p class="reading__what">{readingSentence(kind, headline)}</p>
      {!empty && (
        <>
          <p class="reading__sample nums">
            <span>{sampleText(headline)}</span>
            {range && (
              <>
                {' '}
                <span aria-hidden="true">·</span> <span>{range}</span>
              </>
            )}
          </p>
          <Meter headline={headline} />
        </>
      )}
    </section>
  );
}

/** A track whose blush part is as wide as the figure (--v, from 0 to 1); the rest is dashed. */
function Meter({ headline }: { headline: Headline }) {
  const floor = (headline.percentFloor ?? 0) / 100;
  const v = headline.declared > 0 ? Math.min(1, Math.max(floor, METER_MIN)) : 0;
  const hasRest = headline.declared < headline.sampleSize;
  return (
    <div class="meter" style={{ '--v': v }}>
      <div class="meter__track" aria-hidden="true">
        {v > 0 && (
          <span class="meter__known">
            <span class="meter__fill" />
          </span>
        )}
        {hasRest && <span class="meter__dash" />}
      </div>
    </div>
  );
}

function SquashTraceCredit({ count }: { count: number }) {
  const revealLink = useRevealLink();
  if (count === 0) return <>Nothing that only pull request data showed.</>;
  return (
    <>
      <strong>{count === 1 ? '1 item' : `${formatNumber(count)} items`}</strong> {count === 1 ? 'was' : 'were'} only in
      pull request data. Squash merges can drop the AI credit from the main branch.{' '}
      <a href={`#${SQUASHTRACE_HELP_ID}`} onClick={revealLink(SQUASHTRACE_HELP_ID)}>
        What is SquashTrace?
      </a>
    </>
  );
}

/** The AI tool config files, each a link to the file on GitHub. They never change a number. */
function ConfigFilesCredit({ files }: { files: Evidence[] }) {
  return (
    <>
      {files.map((e, i) => {
        // Config files at HEAD show their path; hidden traces show what was found ("CLAUDE.md deleted on …").
        const label = e.kind === 'config-file' && e.subject.type === 'file' ? e.subject.path : e.kind === 'config-ignored' ? `.gitignore hides ${e.snippet}` : e.snippet;
        return (
          <span key={e.id}>
            {i > 0 && ', '}
            <GitHubLink url={e.url} label={label} context="" />
          </span>
        );
      })}
      .
    </>
  );
}
