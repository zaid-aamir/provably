/**
 * The head of every report page (scanning, error, finished report): the way back to the search,
 * then the repo's name as the page heading, with a line of facts under it and room for actions
 * (buttons) on the right. Styles: ".back-link" and ".repohead" in styles/shell.css.
 */
import type { ComponentChildren } from 'preact';
import { Icon } from '../ui/icons';

export interface PageHeadProps {
  owner: string;
  name: string;
  /** The line under the name, e.g. "Scanned 2 hours ago" and "View on GitHub". */
  sub?: ComponentChildren;
  /** Buttons at the right (under the name on phones), e.g. "Get badge" and "Share report". */
  actions?: ComponentChildren;
}

export function PageHead({ owner, name, sub, actions }: PageHeadProps) {
  return (
    <div class="page-head">
      <a class="back-link" href="/">
        <Icon name="arrow-left" />
        New search
      </a>
      <header class="repohead">
        <div class="repohead__main">
          {/* The heading's text is exactly "owner/name": the owner part light, the name bold. */}
          <h1 class="repohead__name">
            <span class="repohead__owner">{owner}/</span>
            {name}
          </h1>
          {sub !== undefined && sub !== null && sub !== false && <div class="repohead__meta">{sub}</div>}
        </div>
        {actions !== undefined && actions !== null && actions !== false && <div class="repohead__actions">{actions}</div>}
      </header>
    </div>
  );
}
