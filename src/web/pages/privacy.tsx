import type { ComponentChildren } from 'preact';
import { Icon } from '../ui/icons';
import { Article, SOURCE_REPO_URL, type ArticleSection } from './about';

const SECTIONS: readonly ArticleSection[] = [
  { id: 'fetched', title: 'What Provably fetches from GitHub' },
  { id: 'kept', title: 'What is kept, and for how long' },
  { id: 'shown', title: 'What reports show' },
  { id: 'visitors', title: 'About you, the visitor' },
  { id: 'badge', title: 'README badges' },
  { id: 'contact', title: 'Questions or removal' },
];

/** One promise in a list of promises: a tick, then the words. */
function Check({ children }: { children: ComponentChildren }) {
  return (
    <li class="article__check">
      <span class="article__check-mark">
        <Icon name="check" size={16} />
      </span>
      <span>{children}</span>
    </li>
  );
}

/** Privacy: what is fetched, what is kept, and what is never collected. */
export function PrivacyPage() {
  return (
    <Article
      title="Privacy"
      lead={
        <>
          Provably has no accounts, no ads, no analytics and no cookies. It only looks at public GitHub data about the
          repo you ask for, and stores nothing about you.
        </>
      }
      sections={SECTIONS}
    >
      <h2 id="fetched">What Provably fetches from GitHub</h2>
      <p>When you open a report, Provably&apos;s server asks GitHub&apos;s public API for:</p>
      <ul>
        <li>basic repo details (name, default branch, when it was created and last updated);</li>
        <li>
          the latest commits on the default branch: messages, dates, and the author and committer names and email
          addresses as they appear in the public history;
        </li>
        <li>
          the latest merged pull requests: titles, descriptions, branch names, the account that opened them, and their
          own commits;
        </li>
        <li>the names of the files and folders in the repo&apos;s top folder (not their contents).</li>
      </ul>
      <p>
        All of this is already public on GitHub. Provably never reads private repos: if a repo is private, the report
        simply says it can&apos;t be found.
      </p>

      <h2 id="kept">What is kept, and for how long</h2>
      <p>
        The fetched data is saved in a cache (Cloudflare KV) for <strong>up to 3 days</strong>, so repeat visits are
        quick and Provably stays within GitHub&apos;s limits.
      </p>
      <p>
        When the repo gets a new commit, the saved copy is replaced. After 3 days it is deleted automatically. The
        short text of a README badge is kept for up to 24 hours (see <a href="#badge">README badges</a>).
      </p>
      <p>
        We keep a small anonymous summary of each public repo scanned, and any feedback you give, to improve accuracy.
        We don&apos;t store anything about you.
      </p>
      <p>
        The summary holds numbers about the repo (how many commits and pull requests carry AI signatures, the measured
        patterns and the AI likelihood), the repo&apos;s name, its latest commit id and the day of the scan. It holds no
        commit messages, names or email addresses. Feedback is the answer you picked (&quot;Yes&quot;, &quot;No, more
        AI&quot; or &quot;No, less AI&quot;) and whether you ticked &quot;I maintain this repo&quot;. The rest of the
        report is worked out in your browser and is not sent back to Provably.
      </p>

      <h2 id="shown">What reports show</h2>
      <ul class="article__checks">
        <Check>
          <strong>Human email addresses are never shown.</strong> Provably checks emails only to spot AI tools&apos; own
          addresses (like <code>noreply@anthropic.com</code>), and shows only the AI identity that matched.
        </Check>
        <Check>
          Patterns and questions describe commits and pull requests, never people, and never judge a person.
        </Check>
        <Check>Every item links to the public page on GitHub it came from.</Check>
      </ul>

      <h2 id="visitors">About you, the visitor</h2>
      <ul class="article__checks">
        <Check>No accounts or logins.</Check>
        <Check>No ads, no analytics, no tracking scripts, and no cookies.</Check>
        <Check>No third-party fonts or scripts: the site loads only its own files.</Check>
      </ul>
      <p>
        The site runs on Cloudflare, which handles each request (including your IP address) to deliver the page and
        protect against abuse. Provably may use your IP address briefly to limit how many scans one visitor can start at
        once. It is never saved in a report or in the cache.
      </p>

      <h2 id="badge">README badges</h2>
      <p>
        The optional badge is drawn by shields.io, which fetches a small file from Provably. The badge shows the
        report&apos;s AI likelihood (for example &quot;AI likelihood 72%&quot;), or &quot;view report&quot; when the repo
        is too big to work out on the server.
      </p>
      <p>
        Provably works the likelihood out itself, from the public data it saved, and keeps the badge&apos;s text for up to
        24 hours. The badge contains no personal data.
      </p>

      <h2 id="contact">Questions or removal</h2>
      <p>
        Cached scans expire on their own within 3 days. For questions, corrections or removal requests, please open an
        issue on{' '}
        <a href={SOURCE_REPO_URL} rel="noopener noreferrer">
          Provably&apos;s GitHub page
        </a>
        . See <a href="/about">how Provably works</a>.
      </p>
    </Article>
  );
}
