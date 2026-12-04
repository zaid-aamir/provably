import { SCAN_CAPS } from '../../engine/types';

export const SOURCE_REPO_URL = 'https://github.com/zaid-aamir/byline';
export const SQUASHTRACE_REPORT_URL = 'https://github.com/zaid-aamir/byline/blob/main/reference/squashtrace-report.md';

/** About: how Byline works, what counts, and what it cannot see. */
export function AboutPage() {
  return (
    <article class="prose">
      <h1>About Byline</h1>
      <p class="lede">
        Byline shows how much of a public GitHub repo is <strong>declared</strong> AI work, and links every claim to
        its proof.
      </p>
      <p>
        It does not guess from coding style, and it never gives one blended &quot;AI score&quot;. It only counts places
        where AI use was written down: by the AI tool itself, or by a person.
      </p>

      <h2 id="how-it-works">How it works</h2>
      <ol>
        <li>
          <strong>You enter a public repo.</strong> For example <code>facebook/react</code> or a github.com link.
        </li>
        <li>
          <strong>Byline&apos;s server fetches public data from GitHub.</strong> A small Cloudflare Worker asks
          GitHub&apos;s API for the repo&apos;s latest commits on the default branch, its latest merged pull requests
          (with their descriptions and their own commits), and the names of the files in the repo&apos;s top folder.
          The server only fetches and saves this data; it does not judge it.
        </li>
        <li>
          <strong>Your browser does the detection.</strong> The detection rules run in your browser and build the
          report you see. The same rules are open source, so anyone can check them.
        </li>
      </ol>

      <h2 id="what-counts">What counts, and what doesn&apos;t</h2>
      <p>Every finding gets a tier. Only tiers A and B count towards the numbers.</p>
      <dl class="tiers">
        <dt>Tier A: the tool&apos;s own signature (counted)</dt>
        <dd>
          Marks that AI tools add themselves: a <code>Co-authored-by</code> line with a tool&apos;s no-reply address
          (for example Claude&apos;s <code>noreply@anthropic.com</code>), a commit made by an AI agent&apos;s account, a
          &quot;Generated with Claude Code&quot; footer, a link to an agent session, or a pull request opened by an AI
          bot account. Byline matches the tools&apos; bot and no-reply identities only, never a person&apos;s first
          name or a whole company&apos;s email domain, so a developer called Claude, or someone who works at an AI
          company, is not counted.
        </dd>
        <dt>Tier B: a person declared it (counted)</dt>
        <dd>
          A person wrote that AI was used, for example by ticking &quot;AI assistance was used&quot; in a pull request
          template, or writing &quot;Made with AI&quot;. Unticked boxes and template text don&apos;t count.
        </dd>
        <dt>Tier C: unverified agents (not counted)</dt>
        <dd>
          Names that some organisations use for their own internal agents. They can&apos;t be checked from outside, so
          they are listed under Patterns and never counted.
        </dd>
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
          sit in their own section with a commits-over-time chart.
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
        the AI co-author lines that were on the pull request&apos;s own commits, so the main history looks clean. Byline
        also reads each merged pull request&apos;s own commits and description to recover that evidence, and labels it
        &quot;SquashTrace&quot; in the report. In our research, about a quarter of the pull requests with AI evidence
        showed it only this way. Rebased and normal merges keep the commits on the main branch, so they are never
        labelled as hidden.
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
          Byline checks the latest {SCAN_CAPS.commits} commits on the default branch and the latest {SCAN_CAPS.prs}{' '}
          merged pull requests (by creation date). Older history is not checked, and the report says so.
        </li>
        <li>For each pull request, up to {SCAN_CAPS.commitsPerPr} of its own commits are read.</li>
        <li>Only public repos on GitHub. Private repos are never scanned.</li>
        <li>
          Results are saved for up to 3 days so repeat visits are fast; a repo is scanned again as soon as it has a new
          commit.
        </li>
      </ul>

      <h2 id="cannot-detect">What Byline can&apos;t detect</h2>
      <ul>
        <li>
          <strong>Undeclared AI use.</strong> If someone used an AI tool and left no trace (no co-author line, footer,
          bot account or declaration), nothing in GitHub shows it. This is invisible by design, and Byline says so on
          every report.
        </li>
        <li>Which lines a tool wrote, or how much a person changed afterwards.</li>
        <li>Work on other branches, in unmerged pull requests, or older than the history checked.</li>
        <li>People who remove AI signatures on purpose.</li>
      </ul>

      <h2 id="not-a-verdict">Not a verdict</h2>
      <p>
        Byline describes commits and pull requests, never people. Using AI tools is not wrong. For reviewers,
        teachers and interviewers, each report offers <strong>questions to ask</strong>: prompts for a conversation,
        not accusations.
      </p>

      <h2 id="source">Open source</h2>
      <p>
        Byline&apos;s code, including every detection rule, is on{' '}
        <a href={SOURCE_REPO_URL} rel="noopener noreferrer">
          GitHub
        </a>
        . Found a mistake? Please open an issue there with a link to the report. See also the{' '}
        <a href="/privacy">privacy page</a>.
      </p>
    </article>
  );
}
