/**
 * The home page drawing: the labelled branch line (docs/design.md, "Home").
 *
 * It uses the site's drawing language: a solid slate line is the main branch, a solid slate dot
 * is a commit with a credit on the main branch, a hollow ring is a squash merge that carries no
 * credit, and the dashed side branch leads to the blush dot: the credit SquashTrace recovered
 * from the pull request.
 *
 * It is an illustration, not data: everything drawn is aria-hidden and one hidden sentence says
 * the same thing in words. The labels are real text, so they wrap on narrow screens.
 * It draws itself once on load, with CSS only (styles/home.css). Three soft discs drift slowly
 * behind it; each one is placed where no label can ever be (see home.css).
 */
export function HomeHero() {
  return (
    <figure class="hero__figure">
      <span class="hero__disc hero__disc--a" aria-hidden="true" />

      <div class="hero__graph" aria-hidden="true">
        <span class="hero__disc hero__disc--c" />
        <span class="hero__line" />
        <span class="tag tag--mist hero__ref">main</span>

        <div class="hero__row hero__row--main">
          <span class="hero__dot" />
          <p class="hero__label">
            <span class="hero__name">Commit 505a73f</span>
            <span class="hero__note">AI co-author line on the main branch</span>
          </p>
        </div>

        <div class="hero__row hero__row--squash">
          <p class="hero__label">
            <span class="hero__name">Squash merge #13567</span>
            <span class="hero__note">No AI credit on the main branch</span>
          </p>
        </div>

        <div class="hero__side">
          <span class="hero__disc hero__disc--b" />
          <span class="hero__branch" />
          <span class="hero__ring" />
          <span class="hero__credit" />
          <p class="hero__label">
            <span class="hero__name">Commit ba588a7</span>
            <span class="hero__note">AI co-author line in the pull request</span>
            <span class="tag hero__tag">Found by SquashTrace</span>
          </p>
        </div>
      </div>

      <figcaption class="visually-hidden">
        An example of what Provably finds. On a repo&apos;s main branch, one commit carries an AI co-author line. Below
        it, a squash merge shows no AI credit on the main branch, but a commit inside its pull request carries an AI
        co-author line. SquashTrace finds that one.
      </figcaption>
    </figure>
  );
}
