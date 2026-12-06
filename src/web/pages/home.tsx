import { reportPath } from '../../engine/repo';
import { EXAMPLE_REPOS } from '../site';
import { stagger } from '../ui/motion';
import { RepoSearch } from '../ui/repo-search';
import { HomeHero } from './home-hero';

// Tests and older code import the message from this page.
export { INVALID_INPUT_MESSAGE } from '../ui/repo-search';

/** "How it works": three commits on one line, each above a plain card. No controls inside. */
const STEPS = [
  {
    title: 'Paste a repo',
    text: "Any public GitHub repo works. Type owner/name or paste the full link. You don't need an account.",
  },
  {
    title: 'We read the history',
    text: 'Provably reads the latest 500 commits and 200 merged pull requests, including AI credits that squash merges dropped.',
  },
  {
    title: 'Every claim has proof',
    text: 'Each item links to the commit, pull request or file on GitHub, so you can check it yourself.',
  },
] as const;

/**
 * Home page: the headline, one search box, example repos, the branch drawing and "How it works".
 * The pieces rise in one after another on load (class "rise" with a stagger index).
 */
export function HomePage() {
  return (
    <section class="home">
      <div class="hero wrap">
        <div class="hero__copy">
          <h1 class="hero__title rise" style={stagger(0)}>
            How much of a repo is declared AI work?
          </h1>
          <p class="hero__lead lead rise" style={stagger(1)}>
            Paste a public GitHub repo. Provably reads its history and shows at least how much AI use was declared, with
            a link to the proof for every claim.
          </p>

          <div class="hero__search rise" style={stagger(2)}>
            <RepoSearch variant="hero" />
          </div>

          {/* Plain links: Provably makes no claim about these repos until they are scanned. */}
          <p class="examples rise" style={stagger(3)}>
            <span class="examples__label">Or try one</span>
            {EXAMPLE_REPOS.map((repo) => {
              const [owner = '', name = ''] = repo.split('/');
              return (
                <a key={repo} class="chip" href={reportPath({ owner, name })}>
                  <span class="chip__owner">{owner}/</span>
                  {name}
                </a>
              );
            })}
          </p>
        </div>

        <HomeHero />
      </div>

      <div class="steps wrap">
        <h2 id="how-it-works" class="steps__title rise" style={stagger(4)}>
          How it works
        </h2>
        <ol class="steps__list">
          {STEPS.map((step, i) => (
            <li key={step.title} class="steps__step rise" style={stagger(5 + i)}>
              <span class="steps__num" aria-hidden="true">
                {i + 1}
              </span>
              <div class="steps__card">
                <h3>{step.title}</h3>
                <p class="steps__text">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p class="steps__limit rise" style={stagger(5 + STEPS.length)}>
          Provably can&apos;t see AI use that nobody declared, so the real amount may be higher than a report shows.
          Things that only look AI-like are shown separately and never change the number.{' '}
          <a href="/about">More about how Provably works</a>
        </p>
      </div>
    </section>
  );
}
