/**
 * "Where to look": under the likelihood card, the commits and merged pull requests that read most
 * like an AI agent's (src/engine/leads.ts), each linked to GitHub with one plain line saying why.
 * A starting point for someone who wants to check by hand, not proof (items with AI signatures
 * are under "Proof we found"). Hidden when there are none.
 */
import type { Lead } from '../../engine/leads';
import type { Report } from '../../engine/types';
import { GitHubLink } from './evidence-row';
import { formatDate, shortSha } from './format';

function LeadItem({ lead }: { lead: Lead }) {
  const ref = lead.kind === 'commit' ? `Commit ${shortSha(lead.id)}` : `Pull request #${lead.id}`;
  return (
    <li class="leads__item">
      <p class="leads__subject">
        <GitHubLink url={lead.url} label={ref} context={lead.title} class="link leads__ref" />
        <span class="leads__title">{lead.title}</span>
      </p>
      <p class="leads__why">
        {lead.why}
        {lead.date && <span class="leads__date nums"> · {formatDate(lead.date)}</span>}
      </p>
    </li>
  );
}

export function WhereToLook({ report }: { report: Report }) {
  const leads = report.leads ?? { commits: [], prs: [] }; // absent in reports made before round 2
  if (leads.commits.length === 0 && leads.prs.length === 0) return null;
  return (
    <section class="leads" aria-labelledby="leads-title">
      <h2 id="leads-title" class="leads__title-main">
        Where to look
      </h2>
      <p class="leads__lede">
        Start here if you want to check: the work that reads most like an AI agent&apos;s, with no AI signature on it.
      </p>
      <div class="leads__lists">
        {leads.prs.length > 0 && (
          <div class="leads__group">
            <h3 class="leads__heading">Pull requests</h3>
            <ul class="leads__list">
              {leads.prs.map((l) => (
                <LeadItem key={`pr-${l.id}`} lead={l} />
              ))}
            </ul>
          </div>
        )}
        {leads.commits.length > 0 && (
          <div class="leads__group">
            <h3 class="leads__heading">Commits</h3>
            <ul class="leads__list">
              {leads.commits.map((l) => (
                <LeadItem key={`c-${l.id}`} lead={l} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
