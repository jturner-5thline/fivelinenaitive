/**
 * Asks for a closing date inside a save dialog when the closing-date rule would
 * otherwise refuse the save (for example, taking a deal off Off Track).
 */
import { Label } from '@/components/ui/label';
import { NaitiveDatePicker } from '@/components/ui/naitive-date-picker';

export function ClosingDatePrompt({
  message,
  value,
  onChange,
}: {
  message: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <div className="space-y-1.5" data-testid="closing-date-prompt">
      <Label className="text-xs text-muted-foreground">Closing date (required)</Label>
      <NaitiveDatePicker
        value={value}
        onChange={onChange}
        placeholder="Set close date"
        className="w-full"
        buttonClassName="h-9 flex-1 rounded-lg"
      />
      <p className="text-xs text-amber-400">{message}</p>
    </div>
  );
}
