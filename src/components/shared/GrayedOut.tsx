import { cloneElement, type ReactElement, type SyntheticEvent } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { GRAYED_OUT_TOOLTIP } from '@/lib/grayedOutControls';
import { cn } from '@/lib/utils';

interface Props {
  /** When false the child is rendered exactly as written. */
  when: boolean;
  children: ReactElement<Record<string, unknown>>;
  /** Layout classes for the wrapping span, so the control keeps its size and place. */
  className?: string;
  /** Let clicks reach the parent, e.g. a table cell that still shows read-only details. */
  passClicks?: boolean;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * The single inactive look for a grayed-out control: real `disabled`, no handler,
 * muted (styles in index.css, `.grayed-out-control`) and a "Not in use" tooltip.
 * The span receives the pointer, so a click never opens or drags a parent card.
 */
export function GrayedOut({ when, children, className, passClicks }: Props) {
  if (!when) return children;

  const control = cloneElement(children, {
    disabled: true,
    'aria-disabled': true,
    onClick: undefined,
    title: undefined,
    className: cn(children.props.className as string | undefined, 'grayed-out-control'),
  });

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className={cn('grayed-out-wrap inline-flex', className)}
            onClick={passClicks ? undefined : (e) => { e.preventDefault(); e.stopPropagation(); }}
            onPointerDown={passClicks ? undefined : stop}
            onMouseDown={passClicks ? undefined : stop}
            onTouchStart={passClicks ? undefined : stop}
          >
            {control}
          </span>
        </TooltipTrigger>
        <TooltipContent>{GRAYED_OUT_TOOLTIP}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
