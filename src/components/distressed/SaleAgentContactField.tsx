import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { ContactPickerField } from '@/components/contacts/ContactPickerField';

interface Props {
  contactId?: string | null;
  onChange: (contactId: string | null) => void;
  id?: string;
}

/** Sale Agent Contact (Distressed Debt): one workspace contact, stored by id. */
export function SaleAgentContactField({ contactId, onChange, id }: Props) {
  const { data: contact } = useQuery({
    queryKey: ['sale-agent-contact', contactId],
    enabled: !!contactId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, first_name, last_name, full_name, email')
        .eq('id', contactId as string)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const name = contact
    ? [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || contact.full_name || contact.email || 'Contact'
    : contactId ? 'Loading…' : '';

  return (
    <div className="flex w-full min-w-0 items-center gap-1">
      <ContactPickerField
        id={id}
        value={contactId ? { id: contactId, name, email: contact?.email || '' } : null}
        onChange={(c) => { if (c.id) onChange(c.id); }}
        placeholder="Select a contact…"
        className="h-8 min-w-0 flex-1 text-sm"
      />
      {contactId && (
        <button
          type="button"
          aria-label="Clear Sale Agent Contact"
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => onChange(null)}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
