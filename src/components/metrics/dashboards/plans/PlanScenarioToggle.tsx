import { cn } from '@/lib/utils';
import { PLAN_SCENARIOS, planScenarioLabel, type PlanScenario } from '@/lib/planScenario';

/** Conservative | Operating | Reach segmented control. `label` names what it controls for screen readers. */
export function PlanScenarioToggle({ value, onChange, label, className }: { value: PlanScenario; onChange: (s: PlanScenario) => void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex items-center rounded-md border border-border p-0.5', className)}>
      {PLAN_SCENARIOS.map((s) => (
        <button key={s.key} type="button" role="radio" aria-checked={s.key === value} onClick={() => { if (s.key !== value) onChange(s.key); }}
          className={cn('h-7 rounded px-2.5 text-xs font-medium transition-colors', s.key === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

/** Small pill naming the plan being edited or compared against. */
export function PlanScenarioBadge({ scenario, className }: { scenario: PlanScenario; className?: string }) {
  return (
    <span data-testid="plan-scenario-badge" className={cn('inline-flex items-center rounded-full border border-current/40 px-1.5 py-px text-[10px] font-medium leading-tight opacity-90', className)}>
      {planScenarioLabel(scenario)}
    </span>
  );
}
