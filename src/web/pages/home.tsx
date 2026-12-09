import { useState } from 'preact/hooks';
import { MODEL } from '../../engine/estimate';
import { reportPath } from '../../engine/repo';
import { ACCURACY_HREF, ACCURACY_TO_SHOW } from '../report/verdict-card';
import { EXAMPLE_REPOS } from '../site';
import { stagger } from '../ui/motion';
import { loadSettings, saveSettings, type ScanSettings } from '../scan-settings';
import { RepoSearch } from '../ui/repo-search';
import { ScanSettingsControl } from '../ui/scan-settings';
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
    title: 'We read the patterns',
    text: 'Provably reads up to 500 commits and 200 merged pull requests: their timing, bursts, sizes, message style and pull request templates.',
  },
  {
    title: 'Get a verdict, with proof',
    text: 'A clear verdict and the reasons behind it, plus every AI signature found, each linked to GitHub.',
  },
] as const;

/**
 * Home page: the headline, one search box, example repos, the branch drawing and "How it works".
 * The pieces rise in one after another on load (class "rise" with a stagger index).
 */
/** The estimate's held-out accuracy as a whole percent, when it is worth showing. */
const accuracy = MODEL.accuracy !== null && MODEL.accuracy >= ACCURACY_TO_SHOW ? Math.round(MODEL.accuracy * 100) : null;

/** The home page's "Scan settings": remembered on this device; the report page reads them. */
function HomeSettings() {
  const [settings, setSettings] = useState<ScanSettings>(() => loadSettings());
  return (
    <ScanSettingsControl
      value={settings}
      idBase="home-settings"
      onChange={(s) => {
        setSettings(s);
        saveSettings(s);
      }}
    />
  );
}

export function HomePage() {
  return (
    <section class="home">
      <div class="hero wrap">
        <div class="hero__copy">
          <h1 class="hero__title rise" style={stagger(0)}>
            How much of this repo was built with AI?
          </h1>
          <p class="hero__lead lead rise" style={stagger(1)}>
            Paste a public GitHub repo. Get a verdict on how much was built with AI, from patterns across hundreds of
            commits and pull requests, plus every piece of proof.
          </p>

          <div class="hero__search rise" style={stagger(2)}>
            <RepoSearch variant="hero" />
            <HomeSettings />
          </div>

          {/* Plain links to example reports. */}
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
          {accuracy !== null && (
            <>
              <a href={ACCURACY_HREF}>Accurate on {accuracy}% of test repos</a>
              <span aria-hidden="true"> · </span>
            </>
          )}
          <a href="/about">More about how Provably works</a>
        </p>
      </div>
    </section>
  );
}
