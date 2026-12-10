import { render, screen, within } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import type { Estimate } from '../../src/engine/estimate';
import { claimLine, LikelihoodCard, RING_ACCENT_AT, RING_TICKS } from '../../src/web/report/likelihood-card';
import { likelihoodCard, renderReady, reportReady, sampleReport } from './helpers';

function sampleEstimate(): Estimate {
  return structuredClone(sampleReport().estimate);
}

describe('likelihood card', () => {
  it('shows one number: "AI likelihood: X%"', () => {
    render(<LikelihoodCard estimate={{ ...sampleEstimate(), percent: 55, chance: 0.55, basis: 'patterns' }} />);
    const card = screen.getByRole('region', { name: 'AI likelihood: 55%' });
    expect(within(card).getByRole('heading', { level: 2, name: 'AI likelihood: 55%' })).toBeInTheDocument();
    expect(card).toHaveTextContent(claimLine({ ...sampleEstimate(), basis: 'patterns' }));
    expect(card.querySelector('.likelihood__figure')).toHaveTextContent('55%');
  });

  it('has no verdict labels, AI-share range or "X% of the code" figure', () => {
    const { container } = render(<LikelihoodCard estimate={{ ...sampleEstimate(), percent: 72, chance: 0.72, basis: 'patterns' }} />);
    const text = container.textContent ?? '';
    for (const phrase of [/likely ai-built/i, /partly ai-built/i, /no clear signs/i, /can.t tell/i, /of the code is/i, /AI share/i]) {
      expect(text).not.toMatch(phrase);
    }
  });

  it('lists "What moved it" with each reason marked up or down', () => {
    render(<LikelihoodCard estimate={sampleEstimate()} />);
    expect(screen.getByRole('heading', { level: 3, name: 'What moved it' })).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent("Points to AI: 66% of merged pull requests carry an AI tool's signature or a declaration");
    expect(items[3]).toHaveTextContent('Points to human work: Authors keep to regular hours');
    expect(items[0]).toHaveClass('reason--up');
    expect(items[3]).toHaveClass('reason--down');
  });

  it('shows thin data as one short line, not a verdict', () => {
    const thin = 'Too little history to judge well: only 12 commits to read.';
    render(<LikelihoodCard estimate={{ ...sampleEstimate(), basis: 'patterns', percent: 40, chance: 0.4, thin }} />);
    expect(screen.getByText(thin)).toHaveClass('likelihood__thin');
    expect(screen.getByRole('heading', { level: 2, name: 'AI likelihood: 40%' })).toBeInTheDocument();
  });

  it('fills the ring to the likelihood and turns blush from the 50% point', () => {
    const { container } = render(<LikelihoodCard estimate={{ ...sampleEstimate(), percent: 50 }} />);
    expect(container.querySelectorAll('.likelihood__tick')).toHaveLength(RING_TICKS);
    expect(container.querySelectorAll('.likelihood__tick--on')).toHaveLength(RING_TICKS / 2);
    expect(container.querySelector('.likelihood')).toHaveClass('likelihood--high');
    const low = render(<LikelihoodCard estimate={{ ...sampleEstimate(), percent: RING_ACCENT_AT - 1 }} />);
    expect(low.container.querySelector('.likelihood')).not.toHaveClass('likelihood--high');
  });
});

describe('report page order', () => {
  it('leads with the likelihood, then the proof, then the tabs', async () => {
    renderReady();
    await reportReady();
    const card = likelihoodCard();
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
