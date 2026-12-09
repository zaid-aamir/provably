/**
 * Questions to ask tab: prompts for a conversation, never verdicts about a person.
 * Each question links to the evidence or pattern that prompted it; those items live in other
 * tabs, so the links reveal them (see reveal.tsx) and still work as plain #ev-... / #pat-... links.
 *
 * Each question is a calm white card. Its mark is a dashed ring: in the site's drawing language
 * a dashed outline means "not known", which is what a question is.
 */
import type { Question, Report } from '../../engine/types';
import { subjectText } from './evidence-row';
import { useRevealLink } from './reveal';

/** What a question is based on, as links to items elsewhere in the report. */
function basisLinks(q: Question, report: Report): Array<{ id: string; label: string }> {
  const items: Array<{ id: string; label: string }> = [];
  for (const id of q.basis.evidenceIds) {
    const e = [...report.evidence, ...report.unverified, ...report.repoEvidence].find((x) => x.id === id);
    if (e) items.push({ id: `ev-${id}`, label: subjectText(e) });
  }
  for (const id of q.basis.patternIds) {
    const p = report.patterns.find((x) => x.id === id);
    if (p) items.push({ id: `pat-${id}`, label: p.title });
  }
  return items;
}

export function QuestionsTab({ report }: { report: Report }) {
  const revealLink = useRevealLink();
  return (
    <section class="questions" aria-labelledby="questions-title">
      <h2 id="questions-title" class="visually-hidden">
        Questions to ask
      </h2>
      <p class="note tabnote">
        For reviewers, teachers and interviewers: <strong>prompts for a conversation</strong> about how the work was
        done.
      </p>
      {report.questions.length === 0 ? (
        <p class="muted">
          No specific questions for this repo. A good general one: &quot;How did you build this, and which tools
          helped?&quot;
        </p>
      ) : (
        <ul class="questions__list">
          {report.questions.map((q) => {
            const links = basisLinks(q, report);
            return (
              <li key={q.id} class="panel question">
                <span class="question__mark" aria-hidden="true">
                  ?
                </span>
                <div class="question__body">
                  <p class="question__text">{q.text}</p>
                  {q.link && (
                    <p class="question__basis">
                      Look at:{' '}
                      <a href={q.link.url} rel="noopener noreferrer">
                        {q.link.label}
                      </a>
                    </p>
                  )}
                  {links.length > 0 && (
                    <p class="question__basis">
                      Based on:{' '}
                      {links.map((l, i) => (
                        <span key={l.id}>
                          {i > 0 && '; '}
                          <a href={`#${l.id}`} onClick={revealLink(l.id)}>
                            {l.label}
                          </a>
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
