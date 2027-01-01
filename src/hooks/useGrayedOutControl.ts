import { useNaitivePipelineAccess } from '@/hooks/useNaitivePipelineAccess';
import { GRAYED_OUT_CONTROLS, type GrayedOutControlName } from '@/lib/grayedOutControls';

/** True only when the current company is 5th Line and that control's flag is on. */
export function useGrayedOutControl(control: GrayedOutControlName): boolean {
  const { hasAccess } = useNaitivePipelineAccess();
  return hasAccess && GRAYED_OUT_CONTROLS[control];
}
