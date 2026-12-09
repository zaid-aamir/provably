import type { ComponentChildren } from 'preact';
import { ESTIMATE_SHARE, LOW_PROOF, MODEL } from '../../engine/model';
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
  { id: 'estimate', title: 'The AI likelihood' },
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
          Provably tells you how likely it is that a public GitHub repo was <strong>built with AI</strong>, and shows every
          piece of proof it found.
        </>
      }
      sections={SECTIONS}
    >
      <p>
        Every report leads with one number, the AI likelihood, and the signals that moved it most. Under it is the
        proof: each AI signature or declaration found, linked to the commit, pull request or file on GitHub.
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
            <h3>Your browser works out the AI likelihood</h3>
            <p>
              The estimate and the detection rules run in your browser and build the report you see. They are open
              source, so anyone can read them.
            </p>
          </div>
        </li>
      </ol>

      <h2 id="estimate">The AI likelihood</h2>
      <p>
        The big number on a report is the <strong>AI likelihood</strong>: how likely it is that the repo was built with
        substantial help from AI. It is a chance, not a share of the code: 72% means that out of many repos that look
        like this one, about 72 in 100 were built with a lot of AI help. It is checked against real repos (see
        &quot;How it was tuned&quot;), so the number means what it says.
      </p>
      <p>
        Under it, &quot;What moved it&quot; lists the 3 to 5 signals that moved it most, each marked up (towards AI) or
        down (towards human work). When a repo has very little history (under 30 commits), one line says so: the
        number is still shown, but there was not much to read. A low likelihood does not show that a person wrote the
        code; it means the patterns did not point to AI.
      </p>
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
        declaration, the likelihood is <strong>99%</strong> straight away. Smaller amounts of declared AI use,
        internal agents and pull requests from agent-named branches (like <code>claude/…</code> or <code>codex/…</code>)
        raise the chance by set amounts. AI tool config files such as <code>CLAUDE.md</code> add only a little: most big
        projects have one now, and it shows AI tools are allowed, not how much they are used. The same small push
        comes from such a file that was added and later deleted, or a <code>.gitignore</code> line that keeps AI tool
        files out of git.
      </p>
      <p>
        One signal pushes the other way: a repo started from a template or starter kit (GitHub&apos;s &quot;Use this
        template&quot;, or a first commit such as &quot;Initial commit from Create Next App&quot;). Its first code is
        tidy generated boilerplate, which can look machine-made without any AI tool involved.
      </p>
      {MODEL.lowProofCap && (
        <p>
          When under {pct(LOW_PROOF.share)} of the commits and pull requests carry AI signatures, a likelihood from
          patterns alone stops at <strong>{pct(LOW_PROOF.chance)}</strong>.
        </p>
      )}
      <p>The same repo always gets the same result, whatever scan depth you choose.</p>

      <h2 id="estimate-accuracy">How it was tuned</h2>
      {tuned ? (
        <>
          <p>
            The model was tuned on {MODEL.trainRepos + MODEL.testRepos} real GitHub repos: well-known projects from before
            AI coding tools, active modern projects with little declared AI use, recent repos where much of the work
            carries AI signatures, and repos in between. A quarter of them were set aside, together with 50 big,
            well-known repos, and never used for tuning.
          </p>
          {MODEL.heldOut ? (
            <>
              <p class="article__stat">
                On those {MODEL.testRepos} test repos, judged on patterns alone, an AI likelihood of 50% or more caught{' '}
                <strong>{pct(MODEL.heldOut.aiCaught)}</strong> of the repos built mostly with AI.
              </p>
              <p>
                The cost: it also reached 50% for {pct(MODEL.heldOut.modernFlagged)} of active modern projects with little
                declared AI use, and for {pct(MODEL.heldOut.mixedFlagged)} of repos with some. It never did for projects
                from before AI coding tools. That is why the reasons and the proof sit under the number: read them
                together.
              </p>
            </>
          ) : (
            <p class="article__stat">
              On those {MODEL.testRepos} test repos, the patterns alone were right <strong>{pct(MODEL.accuracy ?? 0)}</strong>{' '}
              of the time.
            </p>
          )}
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
