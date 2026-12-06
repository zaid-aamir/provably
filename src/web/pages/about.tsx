import type { ComponentChildren } from 'preact';
import { SCAN_CAPS } from '../../engine/types';
import { SOURCE_REPO_URL, SQUASHTRACE_REPORT_URL } from '../site';
import { RailNode } from '../ui/graph';

// Tests and the privacy page import these from here.
export { SOURCE_REPO_URL, SQUASHTRACE_REPORT_URL };

/** One section of a text page: the id of its <h2> and the heading's words. */
export interface ArticleSection {
  id: string;
  title: string;
}

export interface ArticleProps {
  title: string;
  lead: ComponentChildren;
  /** The page's <h2> sections, in order. Each id must be the id of an <h2> in the children. */
  sections: readonly ArticleSection[];
  children: ComponentChildren;
}

/**
 * The frame the two text pages (About, Privacy) share: the page header, the "On this page"
 * list of section links (beside the text on desktop, a compact list under the lead on phones)
 * and the text column. The links are plain in-page anchors; the router leaves those alone.
 */
export function Article({ title, lead, sections, children }: ArticleProps) {
  return (
    <article class="article page-frame">
      <header class="article__head">
        <h1>{title}</h1>
        <p class="lead">{lead}</p>
      </header>
      <div class="article__layout">
        <nav class="toc" aria-label="On this page">
          {/* The nav's label already says this to screen readers. */}
          <p class="toc__title" aria-hidden="true">
            On this page
          </p>
          <ul class="toc__list">
            {sections.map((section) => (
              <li key={section.id}>
                <a class="toc__link" href={`#${section.id}`}>
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div class="article__body flow">{children}</div>
      </div>
    </article>
  );
}

const SECTIONS: readonly ArticleSection[] = [
  { id: 'how-it-works', title: 'How it works' },
  { id: 'what-counts', title: "What counts, and what doesn't" },
  { id: 'numbers', title: 'Reading the numbers' },
  { id: 'squashtrace', title: 'SquashTrace' },
  { id: 'limits', title: 'Limits' },
  { id: 'cannot-detect', title: "What Provably can't detect" },
  { id: 'not-a-verdict', title: 'Not a verdict' },
  { id: 'source', title: 'Open source' },
];

/** About: how Provably works, what counts, and what it cannot see. */
export function AboutPage() {
  return (
    <Article
      title="About Provably"
      lead={
        <>
          Provably shows how much of a public GitHub repo is <strong>declared</strong> AI work, and links every claim to
          its proof.
        </>
      }
      sections={SECTIONS}
    >
      <p>
        It does not guess from coding style, and it never gives one blended &quot;AI score&quot;. It only counts places
        where AI use was written down: by the AI tool itself, or by a person.
      </p>

      <h2 id="how-it-works">How it works</h2>
      <ol class="article__steps">
        <li class="article__step">
          <span class="article__step-num" aria-hidden="true">
            1
          </span>
          <div class="article__step-body">
            <h3>You enter a public repo</h3>
            <p>
              For example <code>facebook/react</code> or a github.com link.
            </p>
          </div>
        </li>
        <li class="article__step">
          <span class="article__step-num" aria-hidden="true">
            2
          </span>
          <div class="article__step-body">
            <h3>Provably&apos;s server fetches public data from GitHub</h3>
            <p>A small server function on Cloudflare Pages asks GitHub&apos;s API for:</p>
            <ul>
              <li>the repo&apos;s latest commits on the default branch;</li>
              <li>its latest merged pull requests (with their descriptions and their own commits);</li>
              <li>the names of the files in the repo&apos;s top folder.</li>
            </ul>
            <p>The server only fetches and saves this data; it does not judge it.</p>
          </div>
        </li>
        <li class="article__step">
          <span class="article__step-num" aria-hidden="true">
            3
          </span>
          <div class="article__step-body">
            <h3>Your browser does the detection</h3>
            <p>
              The detection rules run in your browser and build the report you see. The same rules are open source, so
              anyone can check them.
            </p>
          </div>
        </li>
      </ol>

      <h2 id="what-counts">What counts, and what doesn&apos;t</h2>
      <p>Every finding gets a tier. Only tiers A and B count towards the numbers.</p>
      <dl class="tiers">
        <div class="tiers__item">
          <dt class="tiers__term">
            <span class="tiers__node">
              <RailNode kind="main" />
            </span>
            <span class="tiers__label">
              <span class="tiers__name">Tier A: the tool&apos;s own signature</span>{' '}
              <span class="tag">Counted</span>
            </span>
          </dt>
          <dd class="tiers__text">
            <p>Marks that AI tools add themselves:</p>
            <ul>
              <li>
                a <code>Co-authored-by</code> line with a tool&apos;s no-reply address (for example Claude&apos;s{' '}
                <code>noreply@anthropic.com</code>);
              </li>
              <li>a commit made by an AI agent&apos;s account;</li>
              <li>a &quot;Generated with Claude Code&quot; footer;</li>
              <li>a link to an agent session;</li>
              <li>a pull request opened by an AI bot account.</li>
            </ul>
            <p>
              Provably matches the tools&apos; bot and no-reply identities only, never a person&apos;s first name or a
              whole company&apos;s email domain, so a developer called Claude, or someone who works at an AI company, is
              not counted.
            </p>
          </dd>
        </div>
        <div class="tiers__item">
          <dt class="tiers__term">
            <span class="tiers__node">
              <RailNode kind="main" />
            </span>
            <span class="tiers__label">
              <span class="tiers__name">Tier B: a person declared it</span>{' '}
              <span class="tag">Counted</span>
            </span>
          </dt>
          <dd class="tiers__text">
            <p>
              A person wrote that AI was used, for example by ticking &quot;AI assistance was used&quot; in a pull
              request template, or writing &quot;Made with AI&quot;. Unticked boxes and template text don&apos;t count.
            </p>
          </dd>
        </div>
        <div class="tiers__item tiers__item--unverified">
          <dt class="tiers__term">
            <span class="tiers__node">
              <RailNode kind="empty" />
            </span>
            <span class="tiers__label">
              <span class="tiers__name">Tier C: unverified agents</span>{' '}
              <span class="tag tag--mist">Not counted</span>
            </span>
          </dt>
          <dd class="tiers__text">
            <p>
              Names that some organisations use for their own internal agents. They can&apos;t be checked from outside,
              so they are listed under Patterns and never counted.
            </p>
          </dd>
        </div>
      </dl>
      <p>Two more things are shown but never counted:</p>
      <ul>
        <li>
          <strong>AI tool config files</strong> such as <code>CLAUDE.md</code>, <code>AGENTS.md</code>,{' '}
          <code>.cursor/</code>, <code>.cursorrules</code> or <code>.github/copilot-instructions.md</code>. They show a
          project is set up for AI tools, not which commits used them.
        </li>
        <li>
          <strong>Patterns</strong>, such as many commits in a few hours, a whole project arriving in one commit, or
          branches named like agent branches. They can look AI-like, but they have ordinary explanations too, so they
          sit in their own tab of the report with a commits-over-time chart.
        </li>
      </ul>
      <p>
        AI code review bots (which write summaries into pull requests) are review, not authorship, so their text is
        ignored.
      </p>

      <h2 id="numbers">Reading the numbers</h2>
      <p>
        A report shows two numbers: the share of <strong>commits</strong> and the share of{' '}
        <strong>merged pull requests</strong> that carry declared AI use. Each says what it is a share of and how many
        items were checked. The number is rounded down, so &quot;at least 33%&quot; is always true.
      </p>
      <p>
        &quot;At least&quot; matters: everything else is only where no declaration was found. It is not proof that no
        AI was used.
      </p>

      <h2 id="squashtrace">SquashTrace</h2>
      <p>
        Many projects &quot;squash&quot; a pull request into a single commit when they merge it. That often throws away
        the AI co-author lines that were on the pull request&apos;s own commits, so the main history looks clean.
      </p>
      <figure class="article__drawing">
        <div class="article__drawing-art">
          <RailNode kind="squash" />
        </div>
        <figcaption class="article__drawing-key">
          <p class="article__drawing-title">How to read the drawing</p>
          <ul>
            <li>The hollow commit on the main branch has no credit.</li>
            <li>The dashed side branch is the pull request.</li>
            <li>The pink dot on it is the credit Provably recovered.</li>
          </ul>
        </figcaption>
      </figure>
      <p>
        Provably also reads each merged pull request&apos;s own commits and description to recover that evidence, and
        labels it &quot;SquashTrace&quot; in the report. In our research, about a quarter of the pull requests with AI
        evidence showed it only this way.
      </p>
      <p>
        Rebased and normal merges keep the commits on the main branch, so they are never labelled as hidden.
      </p>
      <p>
        <a href={SQUASHTRACE_REPORT_URL} rel="noopener noreferrer">
          Read the SquashTrace research report
        </a>
        .
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          Provably checks the latest {SCAN_CAPS.commits} commits on the default branch and the latest {SCAN_CAPS.prs}{' '}
          merged pull requests (by creation date). Older history is not checked, and the report says so.
        </li>
        <li>For each pull request, up to {SCAN_CAPS.commitsPerPr} of its own commits are read.</li>
        <li>Only public repos on GitHub. Private repos are never scanned.</li>
        <li>
          Results are saved for up to 3 days so repeat visits are fast; a repo is scanned again as soon as it has a new
          commit.
        </li>
      </ul>

      <h2 id="cannot-detect">What Provably can&apos;t detect</h2>
      <div class="note article__note">
        <ul>
          <li>
            <strong>Undeclared AI use.</strong> If someone used an AI tool and left no trace (no co-author line,
            footer, bot account or declaration), nothing in GitHub shows it. This is invisible by design, and Provably
            says so on every report.
          </li>
          <li>Which lines a tool wrote, or how much a person changed afterwards.</li>
          <li>Work on other branches, in unmerged pull requests, or older than the history checked.</li>
          <li>People who remove AI signatures on purpose.</li>
        </ul>
      </div>

      <h2 id="not-a-verdict">Not a verdict</h2>
      <p>
        Provably describes commits and pull requests, never people. Using AI tools is not wrong. For reviewers,
        teachers and interviewers, each report offers <strong>questions to ask</strong>: prompts for a conversation,
        not accusations.
      </p>

      <h2 id="source">Open source</h2>
      <p>
        Provably&apos;s code, including every detection rule, is on{' '}
        <a href={SOURCE_REPO_URL} rel="noopener noreferrer">
          GitHub
        </a>
        . Found a mistake? Please open an issue there with a link to the report. See also the{' '}
        <a href="/privacy">privacy page</a>.
      </p>
    </Article>
  );
}
