import { render, screen, within } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import type { Estimate } from '../../src/engine/estimate';
import { ACCURACY_HREF, RING_TICKS, VerdictCard, accuracyLine } from '../../src/web/report/verdict-card';
import { renderReady, reportReady, sampleReport, verdictCard } from './helpers';

function sampleEstimate(): Estimate {
  return structuredClone(sampleReport().estimate);
}

describe('verdict card', () => {
  it('states the verdict and the chance plainly', () => {
    render(<VerdictCard estimate={{ ...sampleEstimate(), verdict: 'partly-ai', percent: 55, chance: 0.55, basis: 'patterns' }} />);
    const card = screen.getByRole('region', { name: 'Partly AI-built' });
    expect(within(card).getByRole('heading', { level: 2, name: 'Partly AI-built' })).toBeInTheDocument();
    expect(card).toHaveTextContent('55% chance that 30% or more of this repo was built with AI.');
    expect(card.querySelector('.verdict__figure')).toHaveTextContent('55%');
  });

  it('lists "Why we think so" with each reason marked up or down', () => {
    render(<VerdictCard estimate={sampleEstimate()} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Why we think so' })).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent("Points to AI: 66% of merged pull requests carry an AI tool's signature or a declaration");
    expect(items[3]).toHaveTextContent('Points to human work: Commits keep to regular hours');
    expect(items[0]).toHaveClass('reason--up');
    expect(items[3]).toHaveClass('reason--down');
  });

  it('fills the ring to the chance', () => {
    const { container } = render(<VerdictCard estimate={{ ...sampleEstimate(), percent: 50 }} />);
    expect(container.querySelectorAll('.verdict__tick')).toHaveLength(RING_TICKS);
    expect(container.querySelectorAll('.verdict__tick--on')).toHaveLength(RING_TICKS / 2);
  });

  it('shows the tuned accuracy as a link to the method, only when it is good', () => {
    render(<VerdictCard estimate={sampleEstimate()} />);
    expect(screen.getByRole('link', { name: 'Accurate on 90% of test repos' })).toHaveAttribute('href', ACCURACY_HREF);

    const weak = { ...sampleEstimate(), model: { version: 1, accuracy: 0.7, testRepos: 25 } };
    expect(accuracyLine(weak)).toBeNull();
    expect(accuracyLine({ ...sampleEstimate(), model: { version: 0, accuracy: null, testRepos: 0 } })).toBeNull();
  });
});

describe('report page order', () => {
  it('leads with the verdict, then the proof, then the tabs', async () => {
    renderReady();
    await reportReady();
    const card = verdictCard();
    const proof = screen.getByRole('region', { name: 'Proof we found' });
    const tabs = screen.getByRole('tablist');
    expect(card.compareDocumentPosition(proof) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(proof.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(proof).getByRole('region', { name: 'Declared AI use' })).toBeInTheDocument();
  });

  it('carries no disclaimer boxes or repeated caveats', async () => {
    const { container } = renderReady();
    await reportReady();
    const text = container.textContent ?? '';
    for (const phrase of [/can.t detect/i, /invisible/i, /may be higher/i, /not proof/i, /estimate, not/i, /not counted/i, /at least/i]) {
      expect(text).not.toMatch(phrase);
    }
  });
});
