import { useState, useEffect, useCallback, useRef } from 'react';
import { FIFTH_LINE_COMPANY_ID } from '@/hooks/useNaitivePipelineAccess';
import { FIFTH_LINE_NOTE_TEMPLATES } from '@/components/deal/notes/NoteTemplates';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import { isDemoEmail } from '@/lib/demoLenderContact';
import { buildDemoSeedNotes, isDemoSeedNoteId } from '@/lib/demoDealSeedContent';
import { setNoteDiscarded, type NoteVersionRef, type SaveContentResult } from '@/lib/noteSessions';

export interface DealSpaceNote {
  id: string;
  deal_id: string;
  title: string;
  content: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  is_pinned: boolean;
  folder: string | null;
  tags: string[];
  position: number;
  linked_lender_id: string | null;
  is_shared: boolean;
  template_name: string | null;
}

export interface NoteVersion {
  id: string;
  note_id: string;
  content: string;
  title: string;
  user_id: string;
  created_at: string;
}

export interface NoteComment {
  id: string;
  note_id: string;
  user_id: string;
  content: string;
  quote_text: string | null;
  resolved: boolean;
  resolved_by: string | null;
  created_at: string;
  updated_at: string;
  parent_comment_id: string | null;
  author_display_name?: string;
  author_avatar_url?: string | null;
}

export function useDealSpaceNotes(dealId: string | undefined) {
  const { user } = useAuth();
  const [notes, setNotes] = useState<DealSpaceNote[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const seededRef = useRef<Set<string>>(new Set());

  const fetchNotes = useCallback(async () => {
    if (!dealId || !user) return;
    try {
      const { data, error } = await supabase
        .from('deal_space_notes')
        .select('*')
        .eq('deal_id', dealId)
        .order('is_pinned', { ascending: false })
        .order('updated_at', { ascending: false });
      if (error) throw error;
      let rows = (data as DealSpaceNote[]) || [];
      // 5th Line: every deal starts with the Pre-Kick Off Q&A note.
      // (A database trigger seeds new 5th Line deals; this is a fallback.)
      if (!rows.some(r => r.template_name === 'pre_kickoff_qa_email') && !seededRef.current.has(dealId)) {
        seededRef.current.add(dealId);
        const { data: deal } = await supabase
          .from('deals').select('company_id').eq('id', dealId).maybeSingle();
        if ((deal as any)?.company_id === FIFTH_LINE_COMPANY_ID) {
          const tpl = FIFTH_LINE_NOTE_TEMPLATES.find(t => t.name === 'pre_kickoff_qa_email');
          if (tpl) {
            const { data: created } = await supabase
              .from('deal_space_notes')
              .insert({ deal_id: dealId, user_id: user.id, title: 'Q&A Notes', content: tpl.content, template_name: tpl.name, is_shared: true } as any)
              .select().single();
            if (created) rows = [created as DealSpaceNote, ...rows];
          }
        }
      }
      // Demo-only: when no real notes exist, render seeded synthetic
      // notes so the section never appears empty during demos. These
      // are visual placeholders only — never written to the database.
      if (rows.length === 0 && isDemoEmail(user.email)) {
        setNotes(buildDemoSeedNotes(dealId));
      } else {
        setNotes(rows);
      }
    } catch (error) {
      console.error('Error fetching notes:', error);
    } finally {
      setIsLoading(false);
    }
  }, [dealId, user]);

  useEffect(() => {
    fetchNotes();

    if (dealId) {
      const channel = supabase
        .channel(`deal-space-notes-${dealId}`)
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'deal_space_notes',
          filter: `deal_id=eq.${dealId}`,
        }, () => {
          fetchNotes();
        })
        .subscribe();

      return () => { supabase.removeChannel(channel); };
    }
  }, [fetchNotes, dealId]);

  const createNote = useCallback(async (title?: string, templateContent?: string) => {
    if (!dealId || !user) return null;
    try {
      const { data, error } = await supabase
        .from('deal_space_notes')
        .insert({
          deal_id: dealId,
          user_id: user.id,
          title: title || 'Untitled Note',
          content: templateContent || '',
        })
        .select()
        .single();
      if (error) throw error;
      const note = data as DealSpaceNote;
      // Drop seeded demo placeholders the moment a real note exists.
      setNotes(prev => [note, ...prev.filter(n => !isDemoSeedNoteId(n.id))]);
      return note;
    } catch (error) {
      console.error('Error creating note:', error);
      toast({ title: 'Failed to create note', variant: 'destructive' });
      return null;
    }
  }, [dealId, user]);

  /** True only when the database confirms the note was changed. */
  const updateNote = useCallback(async (noteId: string, updates: Partial<Pick<DealSpaceNote, 'title' | 'content' | 'is_pinned' | 'folder' | 'tags' | 'position' | 'linked_lender_id' | 'is_shared'>>): Promise<boolean> => {
    // Seeded demo notes are visual-only — mutate local state, never DB.
    if (isDemoSeedNoteId(noteId)) {
      setNotes(prev => prev.map(n => n.id === noteId ? { ...n, ...updates, updated_at: new Date().toISOString() } : n));
      return true;
    }
    try {
      const { data, error } = await supabase
        .from('deal_space_notes')
        .update(updates)
        .eq('id', noteId)
        .select('content, updated_at')
        .maybeSingle();
      if (error) throw error;
      // No row back means the database changed nothing (e.g. not your note).
      if (!data) throw new Error('Note was not saved');
      // Take text and timestamp together, so the editor never pairs old text with a new time.
      setNotes(prev => prev.map(n => n.id === noteId ? { ...n, ...updates, content: data.content, updated_at: data.updated_at } : n));
      return true;
    } catch (error) {
      console.error('Error updating note:', error);
      toast({ title: 'Failed to save note', variant: 'destructive' });
      return false;
    }
  }, []);

  /**
   * Save the editor's text. With a `base`, writes only if nobody has changed the
   * text since that version; with null, writes over whatever is there.
   */
  const saveNoteContent = useCallback(async (noteId: string, content: string, base: NoteVersionRef | null): Promise<SaveContentResult> => {
    const show = (row: { content: string; updated_at: string }) =>
      setNotes(prev => prev.map(n => n.id === noteId ? { ...n, content: row.content, updated_at: row.updated_at } : n));
    const versionOf = (row: { content: string | null; updated_at: string }): NoteVersionRef =>
      ({ content: row.content ?? '', updatedAt: row.updated_at });

    if (isDemoSeedNoteId(noteId)) {
      const row = { content, updated_at: new Date().toISOString() };
      show(row);
      return { status: 'saved', base: versionOf(row) };
    }
    try {
      let expected = base?.updatedAt ?? null;
      for (let attempt = 0; attempt < 3; attempt++) {
        let write = supabase.from('deal_space_notes').update({ content }).eq('id', noteId);
        if (expected !== null) write = write.eq('updated_at', expected);
        const { data, error } = await write.select('content, updated_at').maybeSingle();
        if (error) throw error;
        if (data) {
          show(data);
          return { status: 'saved', base: versionOf(data) };
        }

        const { data: current, error: readError } = await supabase
          .from('deal_space_notes')
          .select('content, updated_at')
          .eq('id', noteId)
          .maybeSingle();
        if (readError) throw readError;
        if (!current || !base) break;
        if ((current.content ?? '') === content) {
          show(current);
          return { status: 'saved', base: versionOf(current) };
        }
        if ((current.content ?? '') !== base.content) {
          show(current);
          return { status: 'conflict', theirs: versionOf(current) };
        }
        // Same time and same text, yet nothing was written: the database refused.
        if (current.updated_at === expected) break;
        expected = current.updated_at; // only the title, pin or folder changed
      }
      throw new Error('Note was not saved');
    } catch (error) {
      console.error('Error saving note:', error);
      toast({ title: 'Failed to save note', variant: 'destructive' });
      return { status: 'failed' };
    }
  }, []);

  const deleteNote = useCallback(async (noteId: string) => {
    if (isDemoSeedNoteId(noteId)) {
      setNotes(prev => prev.filter(n => n.id !== noteId));
      toast({ title: 'Note deleted' });
      return;
    }
    setNoteDiscarded(user?.id, noteId, true);
    try {
      const { error } = await supabase
        .from('deal_space_notes')
        .delete()
        .eq('id', noteId);
      if (error) throw error;
      setNotes(prev => prev.filter(n => n.id !== noteId));
      toast({ title: 'Note deleted' });
    } catch (error) {
      setNoteDiscarded(user?.id, noteId, false);
      console.error('Error deleting note:', error);
      toast({ title: 'Failed to delete note', variant: 'destructive' });
    }
  }, [user]);

  // Version history
  const fetchVersions = useCallback(async (noteId: string) => {
    const { data, error } = await supabase
      .from('deal_space_note_versions')
      .select('*')
      .eq('note_id', noteId)
      .order('created_at', { ascending: false });
    if (error) { console.error(error); return []; }
    return (data as NoteVersion[]) || [];
  }, []);

  const restoreVersion = useCallback(async (noteId: string, version: NoteVersion) => {
    if (await updateNote(noteId, { content: version.content, title: version.title })) {
      toast({ title: 'Version restored' });
    }
  }, [updateNote]);

  // Comments
  const fetchComments = useCallback(async (noteId: string) => {
    const { data, error } = await supabase
      .from('deal_space_note_comments')
      .select('*')
      .eq('note_id', noteId)
      .order('created_at', { ascending: true });
    if (error) { console.error(error); return []; }
    const rows = (data as any[]) || [];
    const userIds = [...new Set(rows.map(c => c.user_id))];
    let profiles: Record<string, { display_name: string; avatar_url: string | null }> = {};
    if (userIds.length) {
      const { data: pd } = await supabase
        .from('profiles')
        .select('user_id, display_name, avatar_url')
        .in('user_id', userIds);
      if (pd) profiles = Object.fromEntries(pd.map((p: any) => [p.user_id, { display_name: p.display_name || 'Unknown', avatar_url: p.avatar_url }]));
    }
    return rows.map(c => ({
      ...c,
      author_display_name: profiles[c.user_id]?.display_name || 'Unknown',
      author_avatar_url: profiles[c.user_id]?.avatar_url || null,
    })) as NoteComment[];
  }, []);

  const addComment = useCallback(async (noteId: string, content: string, quoteText?: string, parentCommentId?: string) => {
    if (!user) return null;
    const { data, error } = await supabase
      .from('deal_space_note_comments')
      .insert({ note_id: noteId, user_id: user.id, content, quote_text: quoteText || null, parent_comment_id: parentCommentId || null } as any)
      .select()
      .single();
    if (error) { console.error(error); toast({ title: 'Failed to add comment', variant: 'destructive' }); return null; }
    return data as NoteComment;
  }, [user]);

  const resolveComment = useCallback(async (commentId: string) => {
    if (!user) return;
    await supabase
      .from('deal_space_note_comments')
      .update({ resolved: true, resolved_by: user.id })
      .eq('id', commentId);
  }, [user]);

  const deleteComment = useCallback(async (commentId: string) => {
    await supabase.from('deal_space_note_comments').delete().eq('id', commentId);
  }, []);

  return {
    notes, isLoading, createNote, updateNote, saveNoteContent, deleteNote, refetch: fetchNotes,
    fetchVersions, restoreVersion,
    fetchComments, addComment, resolveComment, deleteComment,
  };
}
