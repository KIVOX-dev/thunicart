import { Icon } from './Icon';

const STEPS = ['Bag', 'Address', 'Payment'] as const;

/** Bag, Address, Payment: a line with a tick for each step done, a ring for the current one and a dot for the ones to come. */
export function CheckoutSteps({ step }: { step: 0 | 1 | 2 }) {
  return (
    <ol aria-label="Checkout steps" className="flex items-center gap-1 bg-white px-4 py-3 shadow-soft md:justify-center md:px-6">
      {STEPS.map((s, n) => {
        const done = n < step; const now = n === step;
        return (
          <li key={s} aria-current={now ? 'step' : undefined} className="flex flex-1 items-center gap-1.5 text-xs font-semibold md:max-w-56">
            <span aria-hidden className={`h-0.5 flex-1 rounded-full ${n <= step ? 'bg-teal' : 'bg-line'}`} />
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done ? 'bg-teal text-white' : now ? 'border-2 border-teal bg-white' : 'bg-line'}`}>{done ? <Icon name="check" size={12} /> : now ? <span className="h-2 w-2 rounded-full bg-teal" /> : null}</span>
            <span className={now || done ? 'text-navy' : 'text-muted'}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}
