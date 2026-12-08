import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ClubStep = 'you' | 'club' | 'email';
const labels: Record<ClubStep, string> = { you: 'You', club: 'Your club', email: 'Confirm email' };

/** Where someone is in setting up a club. Confirming the email shows only when it is needed. */
export function ClubSteps({ current, withEmail }: { current: ClubStep; withEmail: boolean }) {
  const steps: ClubStep[] = withEmail ? ['you', 'club', 'email'] : ['you', 'club'];
  const at = steps.indexOf(current);
  return <ol aria-label="Setting up your club" className="mb-8 grid gap-3" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
    {steps.map((step, index) => {
      const done = index < at; const now = index === at;
      return <li key={step} aria-current={now ? 'step' : undefined} className="min-w-0">
        <span aria-hidden className={cn('block h-1.5 rounded-full', index <= at ? 'bg-brand' : 'bg-line')} />
        <span className={cn('mt-2 flex items-start gap-1.5 text-sm font-semibold wrap-anywhere', now ? 'text-ink' : 'text-muted')}>
          {done && <Check size={16} strokeWidth={3} aria-hidden className="mt-0.5 shrink-0 text-brand" />}
          <span><span className="sr-only">Step {index + 1}: </span>{labels[step]}{done && <span className="sr-only"> (done)</span>}</span>
        </span>
      </li>;
    })}
  </ol>;
}
