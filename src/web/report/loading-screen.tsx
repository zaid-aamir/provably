/**
 * Shown while a report loads: first while the Worker reads the repo from GitHub ("fetching"),
 * then while the browser works out the report from that data ("analysing").
 */
import { useEffect, useState } from 'preact/hooks';
import { formatRepo, type RepoRef } from '../../engine/repo';

export interface LoadingScreenProps {
  repo: RepoRef;
  phase: 'fetching' | 'analysing';
}

export function LoadingScreen({ repo, phase }: LoadingScreenProps) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="loading">
      <p role="status">
        {phase === 'fetching'
          ? `Reading ${formatRepo(repo)} from GitHub…`
          : 'Data received. Working out the report in your browser…'}
      </p>
      <div class="progress" aria-hidden="true">
        <div class="progress-bar" />
      </div>
      <p class="muted">
        A first scan usually takes 10 to 30 seconds; big repos can take longer. After that, results are saved for a
        while, so the next visit is quick.
      </p>
      {seconds >= 3 && <p class="muted elapsed">{seconds} seconds so far.</p>}
    </div>
  );
}
