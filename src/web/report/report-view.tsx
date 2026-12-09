/**
 * The finished report (analyze() output): the frame only. In order:
 *   page head (repo name, "Get badge", "Share report"; the badge panel opens under it)
 *   -> the likelihood card (the AI estimate: AI likelihood, what moved it, "Is this right?")
 *   -> "Proof we found": the declared-AI numbers (summary card)
 *   -> tabs: Evidence | Patterns | Questions to ask | About this scan.
 * The declared-AI numbers count proof only (tier A/B); the estimate is shown apart from them.
 *
 * This component owns which tab is open, the address hash and "reveal": taking the visitor to
 * one item in whichever tab holds it (see reveal.tsx).
 *   #evidence  #patterns  #questions  #about-scan   open that tab
 *   #ev-<id>   #pat-<id>  #squashtrace-help         open the item's tab and go to the item
 */
import type { ComponentChildren } from 'preact';
import { depthLine, depthStoppedLine } from '../../engine/depth';
import { useCallback, useLayoutEffect, useMemo, useState } from 'preact/hooks';
import type { RepoRef } from '../../engine/repo';
import type { CacheStatus, Report } from '../../engine/types';
import { TabPanel, Tabs, type TabDef } from '../ui/tabs';
import { EvidenceTab } from './evidence-tab';
import { PatternsTab } from './patterns-tab';
import { QuestionsTab } from './questions-tab';
import { ReportHeader } from './report-header';
import {
  isReportTabId,
  rememberInAddress,
  RevealContext,
  SQUASHTRACE_HELP_ID,
  tabForElementId,
  type ReportTabId,
  type RevealApi,
} from './reveal';
import { ScanTab } from './scan-tab';
import { SummaryCard } from './summary-card';
import { Feedback } from './feedback';
import { WhereToLook } from './leads';
import { LikelihoodCard } from './likelihood-card';

export { badgeMarkdown } from './share';

export interface ReportViewProps {
  report: Report;
  /** The repo as the visitor asked for it (route). */
  requested: RepoRef;
  cache: CacheStatus | null;
  /** Site origin for share/badge links (defaults to location.origin). */
  origin?: string;
  /** The "Scan settings" control, drawn under the header (the report page passes it). */
  settingsControl?: ComponentChildren;
}

const TABS_ID_BASE = 'report';

/** How long a revealed item keeps its "is-revealed" highlight. */
const REVEAL_HIGHLIGHT_MS = 2000;

/** The part of the address after "#", decoded ("" when there is none). */
function hashId(): string {
  const raw = location.hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The tab that holds an element reveal() can go to, or null if it is not such an element. */
function tabHolding(elementId: string, report: Report): ReportTabId | null {
  return elementId === SQUASHTRACE_HELP_ID ? 'evidence' : tabForElementId(elementId, report);
}

export function ReportView({ report, requested, cache, origin, settingsControl }: ReportViewProps) {
  const siteOrigin = origin ?? location.origin;

  // First render: a deep link (#patterns, #ev-...) decides the tab and the item to go to.
  const [active, setActive] = useState<ReportTabId>(() => {
    const id = hashId();
    return isReportTabId(id) ? id : (tabHolding(id, report) ?? 'evidence');
  });
  const [target, setTarget] = useState<RevealApi['target']>(() => {
    const id = hashId();
    return tabHolding(id, report) ? { id, n: 1 } : null;
  });

  const reveal = useCallback(
    (elementId: string) => {
      const tab = tabHolding(elementId, report);
      if (!tab) return;
      setActive(tab);
      setTarget((t) => ({ id: elementId, n: (t?.n ?? 0) + 1 }));
    },
    [report],
  );

  /** The visitor picked a tab: remember it in the address, without a new history entry. */
  const pickTab = useCallback((id: string) => {
    if (!isReportTabId(id)) return;
    setActive(id);
    rememberInAddress(id);
  }, []);

  // The address hash changed (typed, pasted, back/forward): follow it.
  // (Layout effects, here and below: they run as soon as the page is updated and are undone as
  // soon as the report goes away, with no wait for the next paint.)
  useLayoutEffect(() => {
    const onHashChange = () => {
      const id = hashId();
      if (isReportTabId(id)) setActive(id);
      else reveal(id);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [reveal]);

  // After the render that opened the target's tab (and expanded its list, see evidence-tab.tsx):
  // scroll to it, focus it and highlight it for a moment. This runs after the Tabs component has
  // brought the tab itself into view, so the item is where the page ends up.
  useLayoutEffect(() => {
    if (!target) return;
    const el = document.getElementById(target.id);
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.add('is-revealed');
    const timer = setTimeout(() => el.classList.remove('is-revealed'), REVEAL_HIGHLIGHT_MS);
    return () => {
      clearTimeout(timer);
      el.classList.remove('is-revealed');
    };
  }, [target]);

  const revealApi = useMemo<RevealApi>(() => ({ reveal, target }), [reveal, target]);

  const tabs: TabDef[] = [
    { id: 'evidence', label: 'Evidence', count: report.evidence.length },
    { id: 'patterns', label: 'Patterns' },
    { id: 'questions', label: 'Questions to ask' },
    { id: 'about-scan', label: 'About this scan' },
  ];

  return (
    <RevealContext.Provider value={revealApi}>
      <div class="report">
        <ReportHeader report={report} requested={requested} origin={siteOrigin} />
        {settingsControl}
        <LikelihoodCard estimate={report.estimate} depth={depthLine(report)} depthStopped={depthStoppedLine(report.source.depth)}>
          <Feedback report={report} />
        </LikelihoodCard>
        <WhereToLook report={report} />
        <section class="proof" aria-labelledby="proof-title">
          <h2 id="proof-title" class="proof__title">
            Proof we found
          </h2>
          <p class="proof__lede">Declared AI use on the record, every item linked to GitHub.</p>
          <SummaryCard report={report} />
        </section>

        <Tabs label="Report sections" idBase={TABS_ID_BASE} tabs={tabs} active={active} onChange={pickTab} />
        <TabPanel idBase={TABS_ID_BASE} id="evidence" active={active}>
          <EvidenceTab report={report} />
        </TabPanel>
        <TabPanel idBase={TABS_ID_BASE} id="patterns" active={active}>
          <PatternsTab report={report} />
        </TabPanel>
        <TabPanel idBase={TABS_ID_BASE} id="questions" active={active}>
          <QuestionsTab report={report} />
        </TabPanel>
        <TabPanel idBase={TABS_ID_BASE} id="about-scan" active={active}>
          <ScanTab report={report} cache={cache} />
        </TabPanel>
      </div>
    </RevealContext.Provider>
  );
}
