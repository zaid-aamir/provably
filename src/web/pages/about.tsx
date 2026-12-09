import type { ComponentChildren } from 'preact';
import { ESTIMATE_SHARE, LOW_PROOF, MODEL, VERDICT_THRESHOLDS } from '../../engine/estimate';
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
  { id: 'estimate', title: 'The AI estimate' },
  { id: 'estimate-accuracy', title: 'How it was tuned' },
  { id: 'what-counts', title: 'The proof' },
  { id: 'squashtrace', title: 'SquashTrace' },
  { id: 'scan', title: 'What a scan reads' },
  { id: 'questions', title: 'Questions to ask' },
  { id: 'source', title: 'Open source' },
];

/** Where the full tuning results live (docs/estimate-validation.md on GitHub). */
export const VALIDATION_URL = `${SOURCE_REPO_URL}/blob/main/docs/estimate-validation.md`;

const pct = (x: number) => `${String(Math.round(x * 100))}%`;

/** About: how Provably works, how the estimate is made and tuned, and what counts as proof. */
export function AboutPage() {
  const tuned = MODEL.accuracy !== null && MODEL.testRepos > 0;
  return (
    <Article
      title="About Provably"
      lead={
        <>
          Provably tells you how much of a public GitHub repo was <strong>built with AI</strong>, and shows every piece of
          proof it found.
        </>
      }
      sections={SECTIONS}
    >
      <p>
        Every report leads with a verdict: Likely AI-built, Partly AI-built, No clear signs of AI or Can&apos;t tell,
        with the chance behind it, the estimated share of AI work with its range, and the signals that moved it most. Under the verdict is the proof: each AI signature or declaration
        found, linked to the commit, pull request or file on GitHub.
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
          </div>
        </li>
        <li class="article__step">
          <span class="article__step-num" aria-hidden="true">
            3
          </span>
          <div class="article__step-body">
            <h3>Your browser works out the verdict</h3>
            <p>
              The estimate and the detection rules run in your browser and build the report you see. They are open
              source, so anyone can read them.
            </p>
          </div>
        </li>
      </ol>

      <h2 id="estimate">The AI estimate</h2>
      <p>
        The big number on a report is the chance that <strong>{pct(ESTIMATE_SHARE)} or more</strong> of the repo was
        built with AI. It sets the verdict:
      </p>
      <ul>
        <li>
          <strong>Likely AI-built</strong>: a chance of {pct(VERDICT_THRESHOLDS.likelyAi)} or more.
        </li>
        <li>
          <strong>Partly AI-built</strong>: {pct(VERDICT_THRESHOLDS.partlyAi)} to {pct(VERDICT_THRESHOLDS.likelyAi)}.
        </li>
        <li>
          <strong>No clear signs of AI</strong>: under {pct(VERDICT_THRESHOLDS.partlyAi)}. Finding no signs is not proof
          that a person wrote it, so we do not say &ldquo;human-built&rdquo;.
        </li>
        <li>
          <strong>Can&apos;t tell</strong>: too little history (under 30 commits), or the estimated share of AI work could be
          well under or well over 30%. The report lists what makes the repo hard to judge: squashed pull requests, too
          little history, AI from the first commit, templated messages, few pull request descriptions, or signals that
          disagree.
        </li>
      </ul>
      <p>It combines two kinds of signal.</p>
      <h3>Patterns in how the code arrived</h3>
      <p>Provably measures how the repo&apos;s commits and pull requests look, across hundreds of them:</p>
      <ul>
        <li>
          timing, for each author: commits minutes apart, long bursts of commits, commits at every hour of the day;
        </li>
        <li>size: very large commits, a huge first commit, most of the code arriving at once;</li>
        <li>
          commit messages: detailed bullet-point bodies, uniform titles, the &quot;feat: / fix:&quot; style, words AI
          agents like to use;
        </li>
        <li>pull requests: &quot;Summary / Test plan&quot; layouts, long bullet-list descriptions.</li>
      </ul>
      <p>
        A simple model (logistic regression) weighs these signals. It learned its weights from real repos with every AI
        signature hidden, so the patterns alone had to tell AI-heavy repos apart. Busy modern projects with little
        declared AI were part of its lessons, so a big team&apos;s style does not read as AI, and signals that turned out
        to measure team size or project age are switched off.
      </p>
      <h3>Signatures and declarations</h3>
      <p>
        When {pct(ESTIMATE_SHARE)} or more of the commits or merged pull requests carry an AI tool&apos;s signature or a
        declaration, the verdict is <strong>Likely AI-built</strong> straight away. Smaller amounts of declared AI use,
        internal agents and pull requests from agent-named branches (like <code>claude/…</code> or <code>codex/…</code>)
        raise the chance by set amounts. AI tool config files such as <code>CLAUDE.md</code> add only a little: most big
        projects have one now, and it shows AI tools are allowed, not how much they are used.
      </p>
      {MODEL.lowProofCap && (
        <p>
          When under {pct(LOW_PROOF.share)} of the commits and pull requests carry AI signatures, a verdict from
          patterns alone stops at <strong>Partly AI-built</strong>.
        </p>
      )}
      <p>
        Under the verdict, &quot;Why we think so&quot; lists the 3 to 5 signals that moved it most, each marked up
        (towards AI) or down (towards human work). The same repo always gets the same result.
      </p>

      <h2 id="estimate-accuracy">How it was tuned</h2>
      {tuned ? (
        <>
          <p>
            The model was tuned on {MODEL.trainRepos + MODEL.testRepos} real GitHub repos: well-known projects from before
            AI coding tools, active modern projects with little declared AI use, recent repos where much of the work
            carries AI signatures, and repos in between. A quarter of them were set aside, together with 50 big,
            well-known repos, and never used for tuning.
          </p>
          <p class="article__stat">
            On those {MODEL.testRepos} test repos, the patterns alone were right{' '}
            <strong>{pct(MODEL.accuracy ?? 0)}</strong> of the time.
          </p>
          <p>
            The full results, the calibration table and every repo used are in{' '}
            <a href={VALIDATION_URL} rel="noopener noreferrer">
              the tuning report
            </a>
            .
          </p>
        </>
      ) : (
        <p>The model is tuned on real GitHub repos; the results are published in the tuning report.</p>
      )}

      <h2 id="what-counts">The proof</h2>
      <p>Every piece of proof gets a tier. Tiers A and B make up the declared-AI numbers.</p>
      <dl class="tiers">
        <div class="tiers__item">
          <dt class="tiers__term">
            <span class="tiers__node">
              <RailNode kind="main" />
            </span>
            <span class="tiers__label">
              <span class="tiers__name">Tier A: the tool&apos;s own signature</span> <span class="tag">Counted</span>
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
              whole company&apos;s email domain, so a developer called Claude is never mistaken for the tool.
            </p>
          </dd>
        </div>
        <div class="tiers__item">
          <dt class="tiers__term">
            <span class="tiers__node">
              <RailNode kind="main" />
            </span>
            <span class="tiers__label">
              <span class="tiers__name">Tier B: a person declared it</span> <span class="tag">Counted</span>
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
              <span class="tiers__name">Tier C: internal agents</span> <span class="tag tag--mist">In the estimate</span>
            </span>
          </dt>
          <dd class="tiers__text">
            <p>
              Names that some organisations use for their own internal agents. They are listed under Patterns and raise
              the estimate.
            </p>
          </dd>
        </div>
      </dl>
      <p>
        AI tool config files such as <code>CLAUDE.md</code>, <code>AGENTS.md</code>, <code>.cursor/</code>,{' '}
        <code>.cursorrules</code> or <code>.github/copilot-instructions.md</code> are listed with the proof and raise the
        estimate. AI code review bots (which write summaries into pull requests) are review, not authorship, so their
        text is ignored.
      </p>
      <p>
        The two declared-AI numbers are the share of <strong>commits</strong> and the share of{' '}
        <strong>merged pull requests</strong> that carry an AI signature or declaration, each with how many items were
        checked.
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
        <a href={SQUASHTRACE_REPORT_URL} rel="noopener noreferrer">
          Read the SquashTrace research report
        </a>
        .
      </p>

      <h2 id="scan">What a scan reads</h2>
      <ul>
        <li>
          The latest {SCAN_CAPS.commits} commits on the default branch and the latest {SCAN_CAPS.prs} merged pull
          requests (by creation date).
        </li>
        <li>Up to {SCAN_CAPS.commitsPerPr} of each pull request&apos;s own commits.</li>
        <li>Public repos on GitHub.</li>
        <li>Results are saved for up to 3 days so repeat visits are fast; a new commit triggers a fresh scan.</li>
      </ul>

      <h2 id="questions">Questions to ask</h2>
      <p>
        Provably describes commits and pull requests, never people. For reviewers, teachers and interviewers, each
        report offers <strong>questions to ask</strong>: prompts for a conversation about how the work was done.
      </p>

      <h2 id="source">Open source</h2>
      <p>
        Provably&apos;s code, including the estimate and every detection rule, is on{' '}
        <a href={SOURCE_REPO_URL} rel="noopener noreferrer">
          GitHub
        </a>
        . Found a mistake? Please open an issue there with a link to the report. See also the{' '}
        <a href="/privacy">privacy page</a>.
      </p>
    </Article>
  );
}
