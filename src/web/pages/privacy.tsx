import { SOURCE_REPO_URL } from './about';

/** Privacy: what is fetched, what is kept, and what is never collected. */
export function PrivacyPage() {
  return (
    <article class="prose">
      <h1>Privacy</h1>
      <p class="lede">
        Byline has no accounts, no ads, no analytics and no cookies. It only looks at public GitHub data about the
        repo you ask for.
      </p>

      <h2 id="fetched">What Byline fetches from GitHub</h2>
      <p>When you open a report, Byline&apos;s server asks GitHub&apos;s public API for:</p>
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
        All of this is already public on GitHub. Byline never reads private repos: if a repo is private, the report
        simply says it can&apos;t be found.
      </p>

      <h2 id="kept">What is kept, and for how long</h2>
      <p>
        The fetched data is saved in a cache (Cloudflare KV) for <strong>up to 3 days</strong>, so repeat visits are
        quick and Byline stays within GitHub&apos;s limits. When the repo gets a new commit, the saved copy is replaced.
        After 3 days it is deleted automatically. Nothing else is stored.
      </p>
      <p>The report itself is worked out in your browser and is not sent back to Byline.</p>

      <h2 id="shown">What reports show</h2>
      <ul>
        <li>
          <strong>Human email addresses are never shown.</strong> Byline checks emails only to spot AI tools&apos;
          own addresses (like <code>noreply@anthropic.com</code>), and shows only the AI identity that matched.
        </li>
        <li>Patterns and questions describe commits and pull requests, never people, and never give a verdict.</li>
        <li>Every item links to the public page on GitHub it came from.</li>
      </ul>

      <h2 id="visitors">About you, the visitor</h2>
      <ul>
        <li>No accounts or logins.</li>
        <li>No ads, no analytics, no tracking scripts, and no cookies.</li>
        <li>No third-party fonts or scripts: the site loads only its own files.</li>
        <li>
          The site runs on Cloudflare, which handles each request (including your IP address) to deliver the page and
          protect against abuse. Byline may use your IP address briefly to limit how many scans one visitor can start
          at once. It is never saved in a report or in the cache.
        </li>
      </ul>

      <h2 id="badge">README badges</h2>
      <p>
        The optional badge is drawn by shields.io, which fetches a small file from Byline. The badge shows no number
        and contains no personal data.
      </p>

      <h2 id="contact">Questions or removal</h2>
      <p>
        Saved data expires on its own within 3 days. For questions, corrections or removal requests, please open an
        issue on{' '}
        <a href={SOURCE_REPO_URL} rel="noopener noreferrer">
          Byline&apos;s GitHub page
        </a>
        . See <a href="/about">how Byline works</a>.
      </p>
    </article>
  );
}
