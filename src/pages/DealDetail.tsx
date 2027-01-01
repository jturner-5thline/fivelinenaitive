import { passReasonCategories, legacyOtherPassText, extractOtherPassNote, buildPassReasonValue, composePassNote, isOtherPassReason } from '@/lib/passReasons';
import { Fragment, type ReactNode } from "react";
import { openItemCompletionUpdates, moveOpenItem } from '@/lib/openItemActions';
import { EngagementSelect } from '@/components/deal/EngagementSelect';
import { HiddenScrollArea } from '@/components/deal/HiddenScrollArea';
import { useState, useCallback, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useParams, Link, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowLeft, User, FileText, Clock, Undo2, Building2, Plus, X, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Paperclip, File, Trash2, Upload, Download, Save, MessageSquare, Maximize2, Minimize2, History, LayoutGrid, AlertCircle, Search, Loader2, Flag, Archive, RotateCcw, Check, UserPlus, ArrowRight, CheckCircle, Send, FileSignature, Megaphone, Mail, Settings2, Folder, Pencil, ArrowDownUp, ArrowUp, ArrowDown, Filter, TrendingUp, CalendarIcon, GitBranch, ListChecks, Video, Activity, GripVertical } from 'lucide-react';
import { NaitiveIcon as Sparkles } from '@/components/NaitiveIcon';
import { useNaitivePipelineAccess } from '@/hooks/useNaitivePipelineAccess';
import { HubSpotDealBadge } from '@/components/integrations/hubspot/HubSpotDealBadge';
import { LenderFlagIndicator, LenderNotesPopover } from '@/components/lenders/LenderNotesPopover';
import { LenderCommsTimeline } from '@/components/lenders/LenderCommsTimeline';
import { DealLenderContactPicker } from '@/components/deal/DealLenderContactPicker';
import { LenderTermSheetSection, LenderTermSummary } from '@/components/deal/LenderTermSheetSection';
import { LenderHistoryHint } from '@/components/deal/LenderHistoryHint';
import { FundingSourceMixPie } from '@/components/deal/FundingSourceMixPie';
import { useRequestStatusChange } from '@/components/deal/StatusChangeGate';
import { StaleStatusNudge } from '@/components/deal/StaleStatusNudge';
import { LenderNotesField } from '@/components/deal/LenderNotesField';
import { LenderNoteTimestamp } from '@/components/deal/LenderNoteTimestamp';
import { LenderHistoryDrawer } from '@/components/deal/LenderHistoryDrawer';
import { AddHoursButton } from '@/components/deal/DealHoursEntriesEditor';
import { useLenderHistoryWarnings } from '@/hooks/useLenderHistoryWarning';
import { supabase } from '@/integrations/supabase/client';
import { useCompanyFeatures } from '@/hooks/useCompanyFeatures';
import { useCompanyFeesVisibility, formatComputedTotal } from '@/hooks/useCompanyFeesVisibility';
import { agreementTotalFee } from '@/lib/agreementTerms';
import { distressedExpectedFee } from '@/lib/fees';
import {
  loadPersistedDealOrigin,
  persistDealOrigin,
  clearPersistedDealOrigin,
  pushPendingReopen,
  type DealOrigin,
  type DealOriginLocationState,
  type DealOriginReturnState,
} from '@/lib/dealOriginContext';
import { getIndustryOptions, useIndustryOptionsList } from '@/lib/industryOptions';
import { useBusinessModelOptions } from '@/hooks/useBusinessModelOptions';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, DragEndEvent, DragStartEvent, DragOverEvent, pointerWithin, rectIntersection } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, rectSortingStrategy } from '@dnd-kit/sortable';
import { SortableLenderItem } from '@/components/deal/SortableLenderItem';
import { DealMilestones } from '@/components/deals/DealMilestones';
import { DealContextRail } from '@/components/deal/DealContextRail';
import { EditableDealStatusTag } from '@/components/deal/EditableDealStatusTag';
import { StatusHistoryPopover } from '@/components/deal/StatusHistoryPopover';
import { DraftAiStatusButton } from '@/components/deal/DraftAiStatusButton';
import { EditableDealStageTag } from '@/components/deal/EditableDealStageTag';
import { DealAskAiQuickBar } from '@/components/deal/DealAskAiQuickBar';
import { DealActivityTimelineChart } from '@/components/deal/DealActivityTimelineChart';
import { NaitiveStageMilestonesSection } from '@/components/naitive-pipeline/NaitiveStageMilestonesSection';
import { NaitiveDealInformation } from '@/components/naitive-pipeline/NaitiveDealInformation';
import { differenceInMinutes, differenceInHours, differenceInDays, differenceInWeeks, format } from 'date-fns';
import { useStatusNotes } from '@/hooks/useStatusNotes';
import { useTeamMembers } from '@/hooks/useTeamMembers';
import { FlagNoteDialog } from '@/components/deals/FlagNoteDialog';
import { useDealAttachments, DealAttachmentCategory, DEAL_ATTACHMENT_CATEGORIES, UploadProgress } from '@/hooks/useDealAttachments';
import { UploadProgressOverlay } from '@/components/deal/UploadProgressOverlay';
import { DraftEmailToClientContactButton } from '@/components/deal/DraftEmailToClientContactButton';
import { FlexVisibilityBadge } from '@/components/deal/FlexVisibilityBadge';
import { useDealMilestones } from '@/hooks/useDealMilestones';
import { Button } from '@/components/ui/button';
import { canUse5thLineProprietaryActions } from '@/lib/proprietaryAccess';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NaitiveDatePicker } from '@/components/ui/naitive-date-picker';
import { Textarea } from '@/components/ui/textarea';
import { DebouncedTextarea } from '@/components/ui/debounced-textarea';
import { DebouncedInput } from '@/components/ui/debounced-input';
import { PipelineSpecificFields, PipelineFieldRow, PipelineFullFieldRow } from '@/components/deal/PipelineSpecificFields';
import { CurrentLenderPicker } from '@/components/distressed/CurrentLenderPicker';
import { RelatedPartiesField } from '@/components/distressed/RelatedPartiesField';
import { allowedMoveTargets, DISTRESSED_ON_HOLD_STAGE_ID, genericStageId } from '@/lib/distressedDebtPipeline';
import { mapDistressedFieldsFromRow, DISTRESSED_DEAL_SIZE_LABEL } from '@/config/pipelineFieldSchemas';
import { Checkbox } from '@/components/ui/checkbox';
import { useDealsContext } from '@/contexts/DealsContext';
import { useAuth } from '@/contexts/AuthContext';
import { useRecordDealOpened } from '@/hooks/useRecentDeals';
import { usePrimaryDealContact } from '@/hooks/usePrimaryDealContact';
import { useCompany } from '@/hooks/useCompany';
import { useProfile } from '@/hooks/useProfile';
import { resolveDealClientContact } from '@/lib/dealClientContact';
import { DealClientContactField } from '@/components/deal/DealClientContactField';
import { DealAffiliatedContactsField } from '@/components/deal/DealAffiliatedContactsField';
import { CompanyUrlPicker, CompanyRecordLink } from '@/components/deal/CompanyUrlPicker';
import { Deal, DealStatus, DealStage, EngagementType, ExclusivityType, LenderStatus, LenderStage, LenderSubstage, LenderTrackingStatus, DealLender, DealMilestone, Referrer, STAGE_CONFIG, STATUS_CONFIG, ENGAGEMENT_TYPE_CONFIG, EXCLUSIVITY_CONFIG, LENDER_STATUS_CONFIG, LENDER_STAGE_CONFIG } from '@/types/deal';
import { useLenders } from '@/contexts/LendersContext';
import { useMasterLenders } from '@/hooks/useMasterLenders';
import { useLenderStages, StageGroup } from '@/contexts/LenderStagesContext';
import { useDealTypes } from '@/contexts/DealTypesContext';
import { useDealStages } from '@/contexts/DealStagesContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { ActivityTimeline, ActivityItem, activityLogToItem } from '@/components/deals/ActivityTimeline';
import { useActivityLog } from '@/hooks/useActivityLog';
import { useFlexActivityNotifications } from '@/hooks/useFlexActivityNotifications';
import { InlineEditField } from '@/components/ui/inline-edit-field';
import { formatUSD, formatFinServUSD } from '@/lib/formatters/currency';
import { RichTextInlineEdit } from '@/components/ui/rich-text-inline-edit';
import { MentionTextarea } from '@/components/ui/mention-textarea';
import { ReferralSourceInput } from '@/components/ui/referral-source-input';
import { ReferralSourceContactInput } from '@/components/ui/referral-source-contact-input';
import { CreateTaskForMentionDialog, extractMentionsFromHtml, MentionedUser } from '@/components/deals/CreateTaskForMentionDialog';
import { OutstandingItems } from '@/components/deal/OutstandingItems';
import { CalendarPanel } from '@/components/pipeline/memo/CalendarPanel';
import { DealQualifiersPanel } from '@/components/deal/DealQualifiersPanel';
import { FinServProjectsCard } from '@/components/deal/FinServProjectsCard';
import { useFinservProjects } from '@/hooks/useFinservProjects';
import { FinServMrrField } from '@/components/deal/FinServMrrField';
import { FlexInfoNotificationsPanel } from '@/components/deal/FlexInfoNotificationsPanel';
import { useFlexInfoNotifications } from '@/hooks/useFlexInfoNotifications';
import { useOutstandingItems, OutstandingItem } from '@/hooks/useOutstandingItems';
import { useLenderAttachmentsSummary } from '@/hooks/useLenderAttachmentsSummary';
const loadLendersKanban = lazyRetry(() => import('@/components/deal/LendersKanban').then(m => ({ default: m.LendersKanban })));
const LendersKanban = lazy(loadLendersKanban);
import { getLenderStatusTheme } from '@/components/deal/lenderStatusTheme';
import { LenderSuggestionsPanel } from '@/components/deal/LenderSuggestionsPanel';
import { AiRecommendedLendersSection } from '@/components/deal/AiRecommendedLendersSection';
import { useFeatureAccess, usePageAccessFlags } from '@/hooks/useFeatureFlags';
import { useDemoCapabilities } from '@/hooks/useDemoCapabilities';
import { LenderSearchInput } from '@/components/deal/LenderSearchInput';
import { lazyRetry } from '@/lib/lazyRetry';
const loadLenderDirectoryDialog = lazyRetry(() =>
  import('@/components/deal/LenderDirectoryDialog').then(m => ({
    default: m.LenderDirectoryDialog,
  })),
);
const LenderDirectoryDialog = lazy(loadLenderDirectoryDialog);
import { RequestedItemsSummary } from '@/components/deal/RequestedItemsSummary';
import { RequestedItemsPanel } from '@/components/deal/RequestedItemsPanel';
import { DealWriteUp, DealWriteUpData, DealDataForWriteUp, getEmptyDealWriteUpData } from '@/components/deal/DealWriteUp';
import { DealActivityTab } from '@/components/deal/DealActivityTab';
import { ACTIVITY_FILTER_OPTIONS } from '@/components/deal/DealAuditLogPanel';
import { DealTasksPanel } from '@/components/deal/DealTasksPanel';
import { DealHoursFeesCard } from '@/components/deal/DealHoursFeesCard';
import { InfoRequestsPanel } from '@/components/deal/InfoRequestsPanel';
const loadDealManagementTab = lazyRetry(() => import('@/components/deal/DealManagementTab').then(m => ({ default: m.DealManagementTab })));
const DealManagementTab = lazy(loadDealManagementTab);
import { CreateTaskButton } from '@/components/deal/CreateTaskButton';
import { DealCompanyDetailsButton } from '@/components/deal/DealCompanyDetailsButton';
import { CreateLenderTaskButton } from '@/components/deal/CreateLenderTaskButton';
import { LenderFollowUpPopover } from '@/components/deal/LenderFollowUpPopover';
import { LogLenderActivityPopover } from '@/components/deal/LogLenderActivityPopover';
import { DealWeeklyHoursChart } from '@/components/deal/DealWeeklyHoursChart';
import { SortableAttachmentTile } from '@/components/deal/SortableAttachmentTile';
import { DroppableAttachmentFolder } from '@/components/deal/DroppableAttachmentFolder';
import { AttachmentDragOverlay } from '@/components/deal/AttachmentDragOverlay';

import { DataRoomBulkActions } from '@/components/deal/DataRoomBulkActions';
import { useDealWriteup } from '@/hooks/useDealWriteup';
import { useDealMatchingCriteria } from '@/hooks/useDealMatchingCriteria';
const DealResearchPanel = lazy(lazyRetry(() => import('@/components/deal/DealResearchPanel').then(m => ({ default: m.DealResearchPanel }))));
import { DealPulseDashboard } from '@/components/deal/DealPulseDashboard';
import { ProactiveAlertBar } from '@/components/deal/ProactiveAlertBar';
const DealCommandPalette = lazy(lazyRetry(() => import('@/components/deal/DealCommandPalette').then(m => ({ default: m.DealCommandPalette }))));
const UnifiedTimeline = lazy(lazyRetry(() => import('@/components/deal/UnifiedTimeline').then(m => ({ default: m.UnifiedTimeline }))));
import { DealFlagLog } from '@/components/deal/DealFlagLog';
const DealBenchmarkPanel = lazy(lazyRetry(() => import('@/components/deal/DealBenchmarkPanel').then(m => ({ default: m.DealBenchmarkPanel }))));
const DealAssistantPanel = lazy(lazyRetry(() => import('@/components/deal/DealAssistantPanel').then(m => ({ default: m.DealAssistantPanel }))));
import { ActivitySummaryPanel } from '@/components/deal/ActivitySummaryPanel';
import { ContextualSuggestionsPanel } from '@/components/deal/ContextualSuggestionsPanel';
const DealEmailsTab = lazy(lazyRetry(() => import('@/components/deal/DealEmailsTab').then(m => ({ default: m.DealEmailsTab }))));
const FloatingDealAssistant = lazy(lazyRetry(() => import('@/components/deals/FloatingDealAssistant').then(m => ({ default: m.FloatingDealAssistant }))));
import { DealDetailSideNavigation } from '@/components/deal/DealDetailSideNavigation';

const SaaSModelTab = lazy(lazyRetry(() => import('@/components/deal/saas-model/SaaSModelTab').then(m => ({ default: m.SaaSModelTab }))));
const DealPanelReorderDialog = lazy(lazyRetry(() => import('@/components/deal/DealPanelReorderDialog').then(m => ({ default: m.DealPanelReorderDialog }))));
const DealMemoDialog = lazy(lazyRetry(() => import('@/components/deal/DealMemoDialog').then(m => ({ default: m.DealMemoDialog }))));
import { EmailPromptCenterButton } from '@/components/deal/EmailPromptCenter';
import { HintTooltip } from '@/components/ui/hint-tooltip';
import { useFirstTimeHints } from '@/hooks/useFirstTimeHints';
import { DataRoomChecklistPanel } from '@/components/deal/DataRoomChecklistPanel';
const loadDataRoomV2 = lazyRetry(() => import('@/components/deal/DataRoomV2').then(m => ({ default: m.DataRoomV2 })));
const DataRoomV2 = lazy(loadDataRoomV2);
import { VdrErrorBoundary } from '@/components/vdr/VdrErrorBoundary';
const loadVdrShell = lazyRetry(() => import('@/components/vdr/VdrShell').then(m => ({ default: m.VdrShell })));
const VdrShell = lazy(loadVdrShell);
const loadDealActivityLogTab = lazyRetry(() => import('@/components/deal/DealActivityLogTab').then(m => ({ default: m.DealActivityLogTab })));
const DealActivityLogTab = lazy(loadDealActivityLogTab);
const loadDealCommunicationsTab = lazyRetry(() => import('@/components/deal/DealCommunicationsTab').then(m => ({ default: m.DealCommunicationsTab })));
const DealCommunicationsTab = lazy(loadDealCommunicationsTab);
import DealCrmSearch from '@/components/deals/DealCrmSearch';
import { useIsDemoAccount } from '@/hooks/useIsDemoAccount';
import { ClaapRecordingsPanel } from '@/components/deal/ClaapRecordingsPanel';
const ClaapMeetingsTab = lazy(lazyRetry(() => import('@/components/deal/ClaapMeetingsTab').then(m => ({ default: m.ClaapMeetingsTab }))));
import { ChecklistLinkDialog } from '@/components/deal/ChecklistLinkDialog';
import { DealUpdatesUnified } from '@/components/deal/DealUpdatesUnified';
import { useDataRoomChecklist, useDealChecklistStatus } from '@/hooks/useDataRoomChecklist';
import { useLenderScoreConfig, getScoreStyles } from '@/hooks/useLenderScoreConfig';
import { useDealChecklistItems } from '@/hooks/useDealChecklistItems';
import { useChecklistCategories } from '@/hooks/useChecklistCategories';

import { useDealClaapRecordings } from '@/hooks/useDealClaapRecordings';
import { useAutoSave } from '@/hooks/useAutoSave';
import { useUserEditedFields } from '@/hooks/useUserEditedFields';
import { usePipelineStageConfig } from '@/hooks/usePipelineStageConfig';
import { usePipelineContext } from '@/contexts/PipelineContext';
import { closingDateBlockMessage } from '@/lib/closingDateRule';
import { useSaveOperation } from '@/hooks/useSaveOperation';
import { useDealPanelOrder, DealPanelId } from '@/hooks/useDealPanelOrder';
import { useDealInfoFieldOrder, DealInfoFieldId, DEAL_INFO_FIELD_DEFINITIONS } from '@/hooks/useDealInfoFieldOrder';
import { useDealSourcedViaOptions } from '@/hooks/useDealSourcedViaOptions';
import { SaveIndicator, GlobalSaveBar } from '@/components/ui/save-indicator';
import { useSidebar } from '@/components/ui/sidebar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import { StickyNote } from 'lucide-react';
import { DealSpaceNotesTab } from '@/components/deal/DealSpaceNotesTab';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useDealWidgetVisibility, DEAL_WIDGET_LABELS } from '@/hooks/useDealWidgetVisibility';
import { DealWidgetOrderList } from '@/components/deal/DealWidgetOrderList';
import { Switch as WidgetSwitch } from '@/components/ui/switch';
import { Settings as GearIcon } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from '@/hooks/use-toast';
import { applyDefaultChecklistToOutstandingItems } from '@/utils/applyDefaultChecklist';
import { useChecklistPhaseControls } from '@/hooks/useChecklistPhaseControls';
import { getDealInactiveReason, inactiveReasonLabel } from '@/utils/dealLifecycle';
import { exportDealToCSV, exportDealToPDF, exportDealToWord, exportStatusReportToPDF, exportStatusReportToWord, buildStatusReportPdfFile } from '@/utils/dealExport';
import type { StatusReportEditableContent } from '@/utils/dealExport';
import { StatusReportPreviewModal } from '@/components/deal/StatusReportPreviewModal';
import { GrayedOut } from '@/components/shared/GrayedOut';
import { useGrayedOutControl } from '@/hooks/useGrayedOutControl';
import { LenderPipelineSnapshot } from '@/components/deal/LenderPipelineSnapshot';
import { LenderRowBoundary } from '@/components/deal/LenderRowBoundary';
import { DraftAndSendDialog, type DraftAndSendInitial } from '@/components/deal/DraftAndSendDialog';
import { StatusEmailFlowPicker, type StatusEmailFlowSelection } from '@/components/deal/StatusEmailFlowPicker';
import { formatCurrencyInputValue, parseCurrencyInputValue, formatAmountWithCommas } from '@/utils/currencyFormat';
import { useAdminRole } from '@/hooks/useAdminRole';
import { isPostSubmissionDealStage } from '@/utils/dealStageUtils';
import { buildStatusTimeline, formatFullTimestamp, formatShortDate, getPrimaryStatusDate } from '@/utils/lenderStatusDate';
import { Label } from '@/components/ui/label';
import { useLenderLabelResolver } from '@/hooks/useLenderLabelResolver';
import { syncFinServValuePatch, warnIfFinServValueMismatch } from '@/lib/finservValue';
import { DealChannelPartnerField, CountedAsReferralField } from '@/components/partners/ChannelPartnerSelect';

// Editable deal tile for lender "About" tab - extracted to avoid hooks-in-map
function EditableLenderDealTile({ 
  dealInfo, 
  configuredStages, 
  updateLenderInDb,
  trackingStatusConfig,
}: { 
  dealInfo: { dealId: string; dealName: string; company: string; lenderInfo?: DealLender };
  configuredStages: { id: string; label: string; group: string }[];
  updateLenderInDb: (lenderId: string, updates: Partial<DealLender>) => Promise<void>;
  trackingStatusConfig: Record<string, { label: string; color: string }>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editStage, setEditStage] = useState(dealInfo.lenderInfo?.stage || '');
  const [editNotes, setEditNotes] = useState(dealInfo.lenderInfo?.notes || '');
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    if (!dealInfo.lenderInfo) return;
    setIsSaving(true);
    try {
      const updates: Partial<DealLender> = {};
      if (editStage !== dealInfo.lenderInfo.stage) {
        updates.stage = editStage as LenderStage;
        const newStageConfig = configuredStages.find(s => s.id === editStage);
        if (newStageConfig) {
          updates.trackingStatus = newStageConfig.group as LenderTrackingStatus;
        }
      }
      if (editNotes !== (dealInfo.lenderInfo.notes || '')) {
        updates.notes = editNotes;
      }
      if (Object.keys(updates).length > 0) {
        await updateLenderInDb(dealInfo.lenderInfo.id, updates);
        toast({ title: "Lender updated", description: "Changes saved successfully." });
      }
      setIsEditing(false);
    } catch {
      toast({ title: "Error", description: "Failed to update lender.", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  if (isEditing && dealInfo.lenderInfo) {
    return (
      <div className="p-3 bg-muted/50 rounded-lg text-sm space-y-2 border border-primary/30" onClick={(e) => e.stopPropagation()}>
        <p className="font-medium">{dealInfo.company}</p>
        <div>
          <Label className="text-xs text-muted-foreground">Stage</Label>
          <Select value={editStage} onValueChange={setEditStage}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="">
              {configuredStages.map((s) => (
                <SelectItem key={s.id} value={s.id} className="text-xs">{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs text-muted-foreground">Notes</Label>
          <Textarea
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            placeholder="Add notes..."
            rows={2}
            className="text-xs resize-none"
          />
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" className="h-7 text-xs flex-1" onClick={handleSave} disabled={isSaving}>
            {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Save'}
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => {
            setIsEditing(false);
            setEditStage(dealInfo.lenderInfo?.stage || '');
            setEditNotes(dealInfo.lenderInfo?.notes || '');
          }} disabled={isSaving}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between p-2 bg-muted/50 rounded-lg text-sm group hover:bg-muted transition-colors">
      <div>
        <p className="font-medium">{dealInfo.company}</p>
        <p className="text-xs text-muted-foreground">{dealInfo.dealName}</p>
        {dealInfo.lenderInfo?.notes && (
          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{dealInfo.lenderInfo.notes}</p>
        )}
      </div>
      <div className="flex items-center gap-2">
        {dealInfo.lenderInfo && (
          <>
            <Badge variant="outline" className="text-xs">
              {configuredStages.find(s => s.id === dealInfo.lenderInfo!.stage)?.label || dealInfo.lenderInfo.stage}
            </Badge>
            <Badge variant="secondary" className="text-xs">
              {trackingStatusConfig[dealInfo.lenderInfo.trackingStatus]?.label || dealInfo.lenderInfo.trackingStatus}
            </Badge>
            <button
              className="p-1 rounded hover:bg-background/80 text-muted-foreground hover:text-foreground opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
              title="Edit stage & notes"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// Helper to calculate business days between two dates
const getBusinessDaysDiff = (date: Date) => {
  const now = new Date();
  let count = 0;
  const current = new Date(date);
  
  while (current < now) {
    const dayOfWeek = current.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      count++;
    }
    current.setDate(current.getDate() + 1);
  }
  return count;
};

// Helper to get relative time string and highlight class for lender
const getLenderTimeInfo = (updatedAt?: string) => {
  if (!updatedAt) return { text: '', highlightClass: '' };
  
  const date = new Date(updatedAt);
  const now = new Date();
  
  const minutes = differenceInMinutes(now, date);
  const hours = differenceInHours(now, date);
  const days = differenceInDays(now, date);
  const weeks = differenceInWeeks(now, date);
  const businessDays = getBusinessDaysDiff(date);
  
  let text: string;
  if (minutes < 60) {
    text = `${minutes} min. ago`;
  } else if (hours < 24) {
    text = `${hours} hr${hours > 1 ? 's' : ''} ago`;
  } else if (days < 7) {
    text = `${days} day${days > 1 ? 's' : ''} ago`;
  } else {
    text = `${weeks} wk${weeks > 1 ? 's' : ''} ago`;
  }
  
  // Note: highlight classes are applied; stage-gating happens at the call site via isLenderStale
  let highlightClass = '';
  if (businessDays >= 5) {
    highlightClass = 'bg-destructive/20 text-destructive px-1.5 py-0.5 rounded';
  } else if (businessDays > 3) {
    highlightClass = 'bg-amber-500/20 text-amber-700 dark:text-amber-400 px-1.5 py-0.5 rounded';
  }
  
  return { text, highlightClass };
};

const renderLenderStatusDate = (lender: DealLender) => {
  const statusDate = getPrimaryStatusDate(lender);
  if (!statusDate.iso) return null;

  const prefix = statusDate.approximate ? '~' : '';
  const shortDate = formatShortDate(statusDate.iso);
  if (!shortDate) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground w-fit cursor-default">
          <span>{statusDate.label}</span>
          <span aria-hidden>•</span>
          <span>{`${prefix}${shortDate}`}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        <div className="space-y-1">
          <div>{formatFullTimestamp(statusDate.iso)}</div>
          {statusDate.approximate && <div className="text-muted-foreground">approximate</div>}
        </div>
      </TooltipContent>
    </Tooltip>
  );
};

interface EditHistory {
  deal: Deal;
  field: string;
  timestamp: Date;
}

interface FlagNoteHistoryItem {
  id: string;
  note: string;
  created_at: string;
}

// Component to handle flag notes with local state to prevent freezing
function FlagNotesInput({ 
  value, 
  onSave, 
  onClose,
  history,
  onDeleteHistoryItem,
  onChangeValue,
}: { 
  value: string; 
  onSave: (value: string) => void; 
  onClose?: () => void;
  history: FlagNoteHistoryItem[];
  onDeleteHistoryItem: (id: string) => void;
  onChangeValue?: (value: string) => void;
}) {
  const [localValue, setLocalValue] = useState(value);
  const [hasChanges, setHasChanges] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  
  useEffect(() => {
    setLocalValue(value);
    setHasChanges(false);
  }, [value]);

  // Auto-focus the textarea when mounted
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setLocalValue(e.target.value);
    onChangeValue?.(e.target.value);
    setHasChanges(e.target.value !== value);
  };

  const handleSave = () => {
    if (localValue !== value) {
      onSave(localValue);
      setHasChanges(false);
    }
    onClose?.();
  };
  
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSave();
    }
  };
  
  return (
    <div className="space-y-2">
      <label className="text-sm text-muted-foreground">Flag Notes</label>
      <Textarea
        ref={textareaRef}
        value={localValue}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        placeholder="Why is this deal flagged for discussion?"
        className="min-h-[80px] resize-none"
        maxLength={500}
      />
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {localValue.length}/500 · Press Enter to save
        </p>
        <Button
          size="sm"
          onClick={handleSave}
          className="h-7 text-xs"
        >
          <Save className="h-3 w-3 mr-1" />
          Save
        </Button>
      </div>
      
      {history.length > 0 && (
        <div className="border-t border-border pt-2 mt-2">
          <button
            onClick={() => setShowHistory(!showHistory)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <History className="h-3 w-3" />
            {showHistory ? 'Hide' : 'Show'} history ({history.length})
            {showHistory ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {showHistory && (
            <div className="mt-2 space-y-2 max-h-[150px] overflow-y-auto">
              {history.map((item) => (
                <div key={item.id} className="text-xs p-2 bg-muted/50 rounded group relative">
                  <p className="text-muted-foreground pr-5 break-words">{item.note}</p>
                  <p className="text-muted-foreground/70 mt-1">
                    {format(new Date(item.created_at), 'MMM d, yyyy h:mm a')}
                  </p>
                  <button
                    onClick={() => onDeleteHistoryItem(item.id)}
                    className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function DealDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [narrativeExpanded, setNarrativeExpanded] = useState(false);
  // When rendered inside the deal overlay modal, suppress app-shell chrome
  // (DealsHeader/sidebar trigger/brand) so the modal body stays clean and
  // the modal's own scroll container is the only scroll region.
  const isEmbedded = searchParams.get('embedded') === '1';
  const feesVisibility = useCompanyFeesVisibility();

  // ── Smart back-navigation: resolve origin from location.state, falling
  //    back to sessionStorage so a hard refresh on /deal/:id keeps the
  //    "Back to {drilldown}" button intact.
  const dealOrigin: DealOrigin | null = useMemo(() => {
    const fromState = (location.state as DealOriginLocationState | null)?.dealOrigin;
    if (fromState) return fromState;
    if (id) return loadPersistedDealOrigin(id);
    return null;
  }, [location.state, id]);

  // Persist origin so refreshes don't lose it.
  useEffect(() => {
    if (!id || !dealOrigin) return;
    persistDealOrigin(id, dealOrigin);
  }, [id, dealOrigin]);

  const handleSmartBack = useCallback(() => {
    if (!dealOrigin) return;
    if (id) clearPersistedDealOrigin(id);
    if (dealOrigin.reopen) pushPendingReopen(dealOrigin.reopen);
    navigate(dealOrigin.returnTo, {
      state: { reopenDrilldown: dealOrigin.reopen } satisfies DealOriginReturnState,
    });
  }, [dealOrigin, id, navigate]);
  const { state: sidebarState, isHovering } = useSidebar();
  const isEffectivelyExpanded = sidebarState === 'expanded' || isHovering;
  const highlightStale = searchParams.get('highlight') === 'stale';
  const deleteAction = searchParams.get('action') === 'delete';
  const isEmbeddedEarly = searchParams.get('embedded') === '1';
  // Every fresh open of the Deal Details popup must land on Deal Info by
  // default. Only an explicit `?tab=` deep-link in the URL may override
  // that. We intentionally do NOT persist the previously-selected tab
  // across popup opens or across sibling-deal navigation — each open is
  // a clean start on Deal Info.
  const EMBEDDED_TAB_KEY = 'naitive:deal-overlay-active-tab';
  if (typeof window !== 'undefined') {
    try { window.sessionStorage.removeItem(EMBEDDED_TAB_KEY); } catch {}
  }
  const initialTab = (isEmbeddedEarly ? null : searchParams.get('tab')) as
    | 'deal-info' | 'lenders' | 'analysis' | 'deal-management' | 'deal-writeup' | 'data-room' | 'deal-space' | 'communication' | null;
  const { getLenderNames, getLenderDetails } = useLenders();
  const { lenders: masterLenders, loading: masterLendersLoading, loadingMore: masterLendersLoadingMore } = useMasterLenders({ eagerAll: true });
  const { stages: configuredStages, substages: configuredSubstages, substagesEnabled, passReasons, getTrackingStatusConfig, stageGroups } = useLenderStages();
  const { resolveLenderActivityLabel } = useLenderLabelResolver();
  const { dealTypes: availableDealTypes } = useDealTypes();
  const { stages: dealStages, getStageConfig } = useDealStages();
  const dynamicStageConfig = getStageConfig();
  const { getStageConfigForDeal } = usePipelineStageConfig();
  const { pipelines } = usePipelineContext();
  const { hasAccess: hasLenderMatchingAccess } = useFeatureAccess('lender_matching');
  const { is5thLineUser } = useFeatureAccess('deal_status_stage_mirror');
  // Human-in-the-loop sync between Deal Status (on-hold) and Deal Stage (on-hold).
  // Restricted to 5th Line tenant only. The mirrored update only happens after
  // explicit user confirmation, and is marked as user-confirmed in the audit log.
  const [pendingMirror, setPendingMirror] = useState<null | { direction: 'status->stage' | 'stage->status' }>(null);
  const { hasPageAccess } = usePageAccessFlags();
  // Company override wins; otherwise global flag; unset defaults to 5th Line only.
  const hasWriteUpTabAccessFlag = hasPageAccess('deal_writeup', 'staging');
  const hasDealSpaceAccess = hasPageAccess('deal_space');
  // Unset flag keeps today's behavior (visible to everyone with Deal Space).
  const { hasAccess: canAccessDealAskAi } = useFeatureAccess('deal_ask_ai', 'deployed');
  const hasDealManagementAccess = hasPageAccess('deal_management');
  const { canPushFlex: demoCanPushFlex } = useDemoCapabilities();
  const canPushToFlex = hasPageAccess('flex_push') && demoCanPushFlex;
  const { formatCurrencyValue, preferences } = usePreferences();
  const { getDealById, updateDeal: updateDealInDb, addLenderToDeal, updateLender: updateLenderInDb, deleteLender: deleteLenderInDb, deleteLenderNoteHistory, deleteDeal, deals, isLoading: isDealsLoading, refreshDeals } = useDealsContext();
  const isDemoAccount = useIsDemoAccount();
  const { activities: activityLogs, logActivity, isLoading: isLoadingActivities } = useActivityLog(id);
  
  // Real-time FLEx activity notifications
  useFlexActivityNotifications(id);
  const { actionRequiredCount: infoRequestActionCount, markAllAsRead: markInfoRequestsAsRead, pendingCount: infoRequestPendingCount } = useFlexInfoNotifications(id);
  const { statusNotes, addStatusNote, deleteStatusNote, isLoading: isLoadingStatusNotes } = useStatusNotes(id);
  const [isFlagDialogOpen, setIsFlagDialogOpen] = useState(false);
  const [activeFlagCount, setActiveFlagCount] = useState(0);
  // Measure the left context rail so the header widget (status note +
  // milestones) always matches its height regardless of note length.
  const [railHeight, setRailHeight] = useState<number | null>(null);
  const railMeasureRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) {
      setRailHeight(null);
      return;
    }
    const ro = new ResizeObserver(() => setRailHeight(node.offsetHeight));
    ro.observe(node);
    setRailHeight(node.offsetHeight);
    (node as any).__railRo?.disconnect?.();
    (node as any).__railRo = ro;
  }, []);
  const [fsRailHeight, setFsRailHeight] = useState<number | null>(null);
  const fsRailRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || typeof ResizeObserver === 'undefined') { setFsRailHeight(null); return; }
    const ro = new ResizeObserver(() => setFsRailHeight(node.offsetHeight));
    ro.observe(node);
    setFsRailHeight(node.offsetHeight);
    (node as any).__fsRo?.disconnect?.();
    (node as any).__fsRo = ro;
  }, []);
  const { milestones: dbMilestones, addMilestone: addMilestoneToDb, updateMilestone: updateMilestoneInDb, deleteMilestone: deleteMilestoneFromDb, reorderMilestones, pendingClosingDateSync, dismissClosingDateSync } = useDealMilestones(id);
  const { user } = useAuth();
  // 5th Line-only surfaces (Analysis tab).
  const canSeeAnalysisTabBase = canUse5thLineProprietaryActions(user);
  const { company, members, isAdmin: isCompanyAdmin, isLoading: isCompanyLoading } = useCompany();
  const { visibility: widgetVis, setWidgetVisible, order: widgetOrder, setOrder: setWidgetOrder, orderIndex: wOrd } = useDealWidgetVisibility();
  const { features: companyFeatures } = useCompanyFeatures();
  const requestStatusChange = useRequestStatusChange();
  const { scoreConfig } = useLenderScoreConfig();
  const teamMembers = useTeamMembers();
  const mentionUsers = useMemo(() => teamMembers, [teamMembers]);
  const [mentionTaskUsers, setMentionTaskUsers] = useState<MentionedUser[]>([]);
  const [mentionNoteContext, setMentionNoteContext] = useState('');
  const [isTaskDialogOpen, setIsTaskDialogOpen] = useState(false);
  const [showStatusReportPreview, setShowStatusReportPreview] = useState(false);
  /** Holds the generated PDF + flow-picker state while the user chooses
   *  between replying into an existing thread or starting a new email. */
  const [statusEmailFlow, setStatusEmailFlow] = useState<
    | {
        content: StatusReportEditableContent;
        attachment: File;
        greetingHtml: string;
        defaultSubject: string;
        defaultRecipients: string[];
        contactDisplayName: string;
      }
    | null
  >(null);
  /** Once the picker resolves, this drives `DraftAndSendDialog`. */
  const [statusEmailDraftInitial, setStatusEmailDraftInitial] =
    useState<DraftAndSendInitial | null>(null);
  const { profile } = useProfile();
  const statusReportGrayed = useGrayedOutControl('statusReport');
  const openStatusReport = useCallback(() => {
    if (!statusReportGrayed) setShowStatusReportPreview(true);
  }, [statusReportGrayed]);

  // Allow other deal-scoped components (e.g. the Deal Space Ask AI tab) to
  // open the Status Report Preview modal via a window event. This avoids
  // prop-drilling through DealSpaceTab → DealSpaceAskAITab.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ dealId?: string }>).detail;
      if (!detail?.dealId || detail.dealId === id) {
        openStatusReport();
      }
    };
    window.addEventListener('naitive:open-status-report', handler as EventListener);
    return () => window.removeEventListener('naitive:open-status-report', handler as EventListener);
  }, [id, openStatusReport]);

  // Deep-link support: `?dealAction=status-report` (used by the deals list
  // quick actions) opens the Status Report Preview right after mount.
  // Waits until the company is known, so a grayed-out report never opens early.
  useEffect(() => {
    if (searchParams.get('dealAction') !== 'status-report') return;
    if (!company && isCompanyLoading) return;
    openStatusReport();
    const next = new URLSearchParams(searchParams);
    next.delete('dealAction');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, openStatusReport, company, isCompanyLoading]);

  // Prefetch every tab's chunk on idle after DealDetail mounts. Tab switches
  // then render from the in-memory module cache instead of blocking on a
  // network round-trip for the JS bundle. Fire-and-forget; individual chunk
  // failures fall back to the on-click lazyRetry path.
  useEffect(() => {
    const prefetch = () => {
      void loadLendersKanban();
      void loadDealManagementTab();
      void loadDataRoomV2();
      void loadVdrShell();
      void loadDealActivityLogTab();
      void loadDealCommunicationsTab();
      void loadLenderDirectoryDialog();
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const handle = w.requestIdleCallback(prefetch, { timeout: 2500 });
      return () => {
        try { w.cancelIdleCallback?.(handle); } catch { /* ignore */ }
      };
    }
    const t = window.setTimeout(prefetch, 1200);
    return () => window.clearTimeout(t);
  }, []);
  const { isAdmin } = useAdminRole();
  const { getLenderSummary } = useLenderAttachmentsSummary();
  const { linkedRecordings: claapLinkedRecordings } = useDealClaapRecordings(id || '');
  const lenderNames = useMemo(() => {
    // Use master lenders database as primary source
    const masterLenderNames = masterLenders.map(l => l.name);
    // Fall back to static lender names if master lenders is empty
    const staticNames = getLenderNames();
    const names = masterLenderNames.length > 0 ? masterLenderNames : staticNames;
    // De-dupe to avoid React key collisions + confusing dropdown results
    return Array.from(new Set(names.filter((n) => typeof n === 'string' && n.trim().length > 0)));
  }, [masterLenders, getLenderNames]);
  
  // Get member options for manager/owner dropdowns - show all company team members
  const memberOptions = useMemo(() => {
    const options = members.map(member => {
      const label = member.display_name || member.email || 'Team Member';
      return {
        value: label,
        label: label,
      };
    });
    
    // If current user is not in the list, add them
    const currentUserLabel = profile?.display_name || user?.email || 'Me';
    if (user && !options.some(opt => opt.value === currentUserLabel)) {
      options.unshift({
        value: currentUserLabel,
        label: currentUserLabel,
      });
    }
    
    return options;
  }, [members, user, profile]);
  
  // Get deal from context
  const contextDeal = getDealById(id || '');
  const [deal, setDeal] = useState<Deal | undefined>(contextDeal);

  // Track that this user opened this deal so the Deals sidebar dropdown can
  // surface the 5 most recently opened deals (per user, most recent first).
  const recordDealOpened = useRecordDealOpened();
  useEffect(() => {
    if (id) recordDealOpened(id);
  }, [id, recordDealOpened]);

  // Primary contact linked via contact_deals (role='primary'). When
  // present, this drives the Client Contact display in place of the
  // legacy free-text `deal.contact` field. Falls back to the free-text
  // field for tenants that haven't migrated to contact links yet.
  const { data: primaryDealContact } = usePrimaryDealContact(id || null);
  const resolvedClientContact = useMemo(
    () => deal ? resolveDealClientContact(deal, primaryDealContact) : null,
    [deal, primaryDealContact],
  );

  const formatRenderedLenderStage = useCallback(
    (value: string | null | undefined) => resolveLenderActivityLabel(value, 'stage'),
    [resolveLenderActivityLabel],
  );
  const formatRenderedLenderMilestone = useCallback(
    (value: string | null | undefined) => resolveLenderActivityLabel(value, 'milestone'),
    [resolveLenderActivityLabel],
  );
  const [naitiveFallbackLoading, setNaitiveFallbackLoading] = useState(false);
  const { hasAccess: hasNaitivePipelineAccess } = useNaitivePipelineAccess();
  // Analysis & Write Up are 5th Line account-only: hidden entirely elsewhere.
  const canSeeAnalysisTab = canSeeAnalysisTabBase && hasNaitivePipelineAccess;
  const hasWriteUpTabAccess = hasWriteUpTabAccessFlag && hasNaitivePipelineAccess;
  const analysisGrayed = useGrayedOutControl('analysisTab');

  // Fallback: if deal not in DealsContext and user is 5th Line member, fetch directly
  useEffect(() => {
    if (contextDeal || !id || !hasNaitivePipelineAccess || isDealsLoading) return;
    // Don't re-fetch if we already have it
    if (deal) return;

    let cancelled = false;
    setNaitiveFallbackLoading(true);

    (async () => {
      try {
        const [dealRes, lendersRes] = await Promise.all([
          supabase.from('deals').select('*').eq('id', id).maybeSingle(),
          supabase.from('deal_lenders').select('*').eq('deal_id', id),
        ]);

        if (cancelled || !dealRes.data) {
          setNaitiveFallbackLoading(false);
          return;
        }

        const dbDeal = dealRes.data;
        const dbLenders = (lendersRes.data || []) as any[];
        // Defensive dedupe: collapse rows that share the same id or the same
        // natural key (master_lender_id || lower(name)) so a single funding
        // source can never render twice on a deal.
        const seenIds = new Set<string>();
        const seenKeys = new Set<string>();
        const uniqueRows = dbLenders.filter((r: any) => {
          if (seenIds.has(r.id)) return false;
          seenIds.add(r.id);
          const key = r.master_lender_id
            ? `ml:${r.master_lender_id}`
            : r.name
              ? `name:${String(r.name).trim().toLowerCase()}`
              : null;
          if (key) {
            if (seenKeys.has(key)) return false;
            seenKeys.add(key);
          }
          return true;
        });
        const dealLenders: DealLender[] = uniqueRows.map((l: any) => ({
          id: l.id,
          name: l.name,
          status: 'in-review' as const,
          stage: l.stage,
          substage: l.substage || undefined,
          trackingStatus: (l.tracking_status || 'active') as LenderTrackingStatus,
          notes: l.notes || undefined,
          passReason: l.pass_reason || undefined,
          score: l.score ?? null,
          updatedAt: l.updated_at,
          createdAt: l.created_at,
          submittedAt: l.submitted_at ?? null,
          approvedAt: l.approved_at ?? null,
          passedAt: l.passed_at ?? null,
          declinedAt: l.declined_at ?? null,
          excludedAt: l.excluded_at ?? null,
          onHoldAt: l.on_hold_at ?? null,
          onDeckAt: l.on_deck_at ?? null,
          lastStatusChangeAt: l.last_status_change_at ?? null,
          notesHistory: [],
        }));

        const toReferrer = (name: string | null): Referrer | undefined => {
          if (!name) return undefined;
          return { id: `ref-${name.toLowerCase().replace(/\s+/g, '-')}`, name };
        };

        const parseDealTypes = (dealType: string | null): string[] | undefined => {
          if (!dealType) return undefined;
          try {
            const parsed = JSON.parse(dealType);
            return Array.isArray(parsed) ? parsed : [parsed];
          } catch { return [dealType]; }
        };

        const mapped: Deal = {
          id: dbDeal.id,
          name: dbDeal.company,
          company: dbDeal.company,
          stage: dbDeal.stage as DealStage,
          status: dbDeal.status as DealStatus,
          engagementType: (dbDeal.engagement_type || 'advisory') as EngagementType,
          exclusivity: (dbDeal.exclusivity || undefined) as ExclusivityType | undefined,
          dealTypes: parseDealTypes(dbDeal.deal_type),
          manager: dbDeal.manager || '',
          dealOwner: dbDeal.deal_owner || undefined,
          analyst: (dbDeal as any).analyst || undefined,
          isFlagged: dbDeal.is_flagged || false,
          flagNotes: dbDeal.flag_notes || undefined,
          referredBy: toReferrer(dbDeal.referred_by),
          referralSourceContactId: dbDeal.referral_source_contact_id || dbDeal.referred_by_contact_id || null,
          lender: dealLenders[0]?.name || '',
          value: Number(dbDeal.value),
          totalFee: Number(dbDeal.total_fee || 0),
          retainerFee: Number(dbDeal.retainer_fee || 0),
          milestoneFee: Number(dbDeal.milestone_fee || 0),
          successFeePercent: Number(dbDeal.success_fee_percent || 0),
          successFeeMinimum: dbDeal.success_fee_minimum,
          preSigningHours: Number(dbDeal.pre_signing_hours || 0),
          postSigningHours: Number(dbDeal.post_signing_hours || 0),
          notes: dbDeal.notes || undefined,
          notesUpdatedAt: dbDeal.notes_updated_at || undefined,
          narrative: dbDeal.narrative || undefined,
          contact: dbDeal.contact || '',
          contactInfo: dbDeal.contact_info || undefined,
          companyUrl: (dbDeal as any).company_url || undefined,
          businessModel: (dbDeal as any).business_model || undefined,
          sourcedVia: (dbDeal as any).sourced_via || undefined,
          createdAt: dbDeal.created_at,
          updatedAt: dbDeal.updated_at,
          lenders: dealLenders,
          migratedFromPersonal: dbDeal.migrated_from_personal || false,
          pipelineId: dbDeal.pipeline_id || undefined,
          closingDate: (dbDeal as any).closing_date || null,
          dealClass: ((dbDeal as any).deal_class || 'standard') as 'standard' | 'naitive' | 'finserv' | 'distressed',
          currentLenderId: (dbDeal as any).current_lender_id || undefined,
          ...mapDistressedFieldsFromRow(dbDeal as any),
          currentLenderName: (dbDeal as any).current_lender_name || undefined,
          onHold: (dbDeal as any).on_hold === true,
          contactEmail: (dbDeal as any).contact_email || undefined,
          leadSource: (dbDeal as any).lead_source || undefined,
          referralSource: (dbDeal as any).referral_source || undefined,
          opportunityType: (dbDeal as any).opportunity_type || undefined,
          clientType: (dbDeal as any).client_type || undefined,
          servicesOffered: Array.isArray((dbDeal as any).services_offered) ? (dbDeal as any).services_offered : undefined,
          feeType: (dbDeal as any).fee_type || undefined,
          mrr: (dbDeal as any).mrr ?? null,
          mrrMode: ((dbDeal as any).mrr_mode === 'calculated' ? 'calculated' : 'manual') as 'manual' | 'calculated',
          oneTimeRevenue: (dbDeal as any).one_time_revenue ?? null,
          projectedCloseDate: (dbDeal as any).projected_close_date || null,
          contractStartDate: (dbDeal as any).contract_start_date || null,
          contractEndDate: (dbDeal as any).contract_end_date || null,
          // ── Naitive sales-pipeline extras ──
          icpCategory: (dbDeal as any).icp_category || undefined,
          ownedBy: (dbDeal as any).owned_by || undefined,
          contactTitle: (dbDeal as any).contact_title || undefined,
          nextStep: (dbDeal as any).next_step || undefined,
          nextStepDate: (dbDeal as any).next_step_date || undefined,
          prospectType: (dbDeal as any).prospect_type || undefined,
          outcome: (dbDeal as any).outcome || undefined,
          painPointsConfirmed: (dbDeal as any).pain_points_confirmed || undefined,
          objectionsRaised: (dbDeal as any).objections_raised || undefined,
          competitorsMentioned: (dbDeal as any).competitors_mentioned || undefined,
          keySignal: (dbDeal as any).key_signal || undefined,
          productGapFlagged: (dbDeal as any).product_gap_flagged || undefined,
          dmPresent: (dbDeal as any).dm_present || undefined,
          ...(((dbDeal as any).dm_name) ? { dmName: (dbDeal as any).dm_name } as any : {}),
          whyNotMovingForward: (dbDeal as any).why_not_moving_forward || undefined,
        };

        warnIfFinServValueMismatch(mapped, 'DealDetail.fallback-load');
        if (!cancelled) setDeal(mapped);
      } catch (err) {
        console.error('Failed to fetch naitive pipeline deal:', err);
      } finally {
        if (!cancelled) setNaitiveFallbackLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [contextDeal, id, hasNaitivePipelineAccess, isDealsLoading, deal]);
  
  // Update local deal state when context deal changes
  // Use the context (database) as source of truth, only preserve local order
  useEffect(() => {
    if (contextDeal) {
      setDeal(prev => {
        if (!prev) return contextDeal;
        
        // Preserve lender order from local state while taking data from context (DB)
        let mergedLenders = contextDeal.lenders;
        if (prev.lenders && contextDeal.lenders) {
          // Create a map of context lenders for quick lookup
          const contextLenderMap = new Map(contextDeal.lenders.map(l => [l.id, l]));
          const prevLenderIds = new Set(prev.lenders.map(l => l.id));
          
          // Keep local order but use context data (DB is source of truth)
          mergedLenders = prev.lenders
            .filter(l => contextLenderMap.has(l.id))
            .map(localLender => {
              // Use context lender data (from DB) as source of truth
              return contextLenderMap.get(localLender.id)!;
            });
          
          // Add any new lenders from context that aren't in local state
          contextDeal.lenders.forEach(cl => {
            if (!prevLenderIds.has(cl.id)) {
              mergedLenders = [...(mergedLenders || []), cl];
            }
          });
        }

        // Final dedupe: collapse by id and by natural key (master_lender_id || lower(name))
        // to guarantee a single funding source never renders twice, even if local
        // optimistic state and a realtime refetch raced.
        if (mergedLenders && mergedLenders.length > 1) {
          const seenIds = new Set<string>();
          const seenKeys = new Set<string>();
          mergedLenders = mergedLenders.filter((l) => {
            if (!l) return false;
            if (seenIds.has(l.id)) return false;
            seenIds.add(l.id);
            const key = l.name ? `name:${l.name.trim().toLowerCase()}` : null;
            if (key) {
              if (seenKeys.has(key)) return false;
              seenKeys.add(key);
            }
            return true;
          });
        }

        // Merge context changes with local state, preserving local edits for fee fields only
        return {
          ...contextDeal,
          lenders: mergedLenders,
          // Preserve local fee values that may not have been saved yet
          retainerFee: prev.retainerFee,
          milestoneFee: prev.milestoneFee,
          successFeePercent: prev.successFeePercent,
          successFeeMinimum: prev.successFeeMinimum,
          totalFee: prev.totalFee,
          // Hours are written through the AddHours dialog which triggers
          // refreshDeals(); always take the DB value so new entries show up
          // without needing a manual reload.
        };
      });
    }
  }, [contextDeal]);
  
  // Determine if this is a naitive pipeline deal
  const isNaitiveDeal = deal?.dealClass === 'naitive';
  const isFinServDeal = deal?.dealClass === 'finserv';
  const isDistressedDeal = deal?.dealClass === 'distressed';
  // FinServ deals use same simplified detail view as naitive deals
  const isSimplifiedDeal = isNaitiveDeal || isFinServDeal;

  /**
   * Context-rail layout — redesigned deal detail (left context rail +
   * content column). Now rolled out to every deal for every user — the
   * previous 5th Line / "TEST DEAL 123" pilot gating has been removed.
   */
  const useContextRailLayout = Boolean(deal);

  // Slot element in the left rail where the Deal Information panel is
  // portaled when the context-rail layout is active.
  const [railPanelSlot, setRailPanelSlot] = useState<HTMLDivElement | null>(null);
  // Deal Actions widget mirrors the Deal Milestones widget height.
  const [actionsWidgetHeight, setActionsWidgetHeight] = useState<number | null>(null);
  useEffect(() => {
    // The milestones card unmounts when switching tabs, so poll for the
    // current node and re-attach whenever it changes; ignore 0 heights
    // from detached/hidden nodes.
    let ro: ResizeObserver | null = null;
    let observed: HTMLElement | null = null;
    const sync = () => {
      const el = document.querySelector('.deal-milestones-widget') as HTMLElement | null;
      if (el === observed) return;
      ro?.disconnect();
      ro = null;
      observed = el;
      if (!el) return;
      ro = new ResizeObserver(() => {
        const h = Math.round(el.getBoundingClientRect().height);
        if (h > 0) setActionsWidgetHeight(h);
      });
      ro.observe(el);
    };
    sync();
    const interval = window.setInterval(sync, 250);
    return () => { window.clearInterval(interval); ro?.disconnect(); };
  }, [id]);
  const [notesDialogOpen, setNotesDialogOpen] = useState(false);
  const [activityPopupOpen, setActivityPopupOpen] = useState(false);

  // Projects pipeline (currently Blount Capital only) is a fully siloed
  // pipeline: only Deal Info + Data Room tabs are visible/functional, no
  // outstanding items widget, no dollar value, and pipeline moves are
  // blocked in both directions.
  const dealPipelineName = (deal?.pipelineName || '').trim().toLowerCase();
  const isProjectsDeal = dealPipelineName === 'projects';

  const [editHistory, setEditHistory] = useState<EditHistory[]>([]);
  
  // Memoize existing lender names to pass to the search component
  const existingLenderNames = useMemo(() => 
    deal?.lenders?.map(l => l.name) || [], 
    [deal?.lenders]
  );
  const [lenderSort, setLenderSort] = useState<'none' | 'name-asc' | 'name-desc' | 'updated-desc' | 'updated-asc' | 'stage-furthest' | 'stage-slowest' | 'submitted-desc' | 'status-changed-desc'>('none');
  const [lenderDropdownOpen, setLenderDropdownOpen] = useState(false);
  const pendingReorderTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stableLenderSnapshot, setStableLenderSnapshot] = useState<DealLender[] | null>(null);

  // Compute the "real" sorted order from current data
  const computedSortedLenders = useMemo(() => {
    const lenders = deal?.lenders ? [...deal.lenders] : [];
    if (lenders.length === 0) return lenders;
    if (lenderSort === 'none') return lenders;
    
    switch (lenderSort) {
      case 'name-asc':
        return lenders.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
      case 'name-desc':
        return lenders.sort((a, b) => (b.name || '').localeCompare(a.name || '', undefined, { sensitivity: 'base' }));
      case 'updated-desc':
        return lenders.sort((a, b) => {
          const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return bTime - aTime;
        });
      case 'updated-asc':
        return lenders.sort((a, b) => {
          const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return aTime - bTime;
        });
      case 'stage-furthest': {
        const stageOrder: Record<string, number> = {};
        configuredStages.forEach((s, i) => { stageOrder[s.id] = i; });
        return lenders.sort((a, b) => (stageOrder[b.stage] ?? -1) - (stageOrder[a.stage] ?? -1));
      }
      case 'stage-slowest': {
        const stageOrder: Record<string, number> = {};
        configuredStages.forEach((s, i) => { stageOrder[s.id] = i; });
        return lenders.sort((a, b) => (stageOrder[a.stage] ?? 999) - (stageOrder[b.stage] ?? 999));
      }
      case 'submitted-desc':
        return lenders.sort((a, b) => {
          const aT = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
          const bT = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
          return bT - aT;
        });
      case 'status-changed-desc':
        return lenders.sort((a, b) => {
          const aT = a.lastStatusChangeAt ? new Date(a.lastStatusChangeAt).getTime() : (a.updatedAt ? new Date(a.updatedAt).getTime() : 0);
          const bT = b.lastStatusChangeAt ? new Date(b.lastStatusChangeAt).getTime() : (b.updatedAt ? new Date(b.updatedAt).getTime() : 0);
          return bT - aT;
        });
      default:
        return lenders;
    }
  }, [deal?.lenders, lenderSort, configuredStages]);

  // Delayed reorder: use a stable snapshot that updates after 4s delay
  // If a dropdown is open, defer until it closes + 4s
  const prevLenderSortRef = useRef(lenderSort);
  useEffect(() => {
    // Clear any pending timer
    if (pendingReorderTimer.current) {
      clearTimeout(pendingReorderTimer.current);
      pendingReorderTimer.current = null;
    }

    // If no snapshot yet, set immediately (initial load)
    if (!stableLenderSnapshot) {
      setStableLenderSnapshot(computedSortedLenders);
      prevLenderSortRef.current = lenderSort;
      return;
    }

    // If sort option changed, apply immediately
    if (prevLenderSortRef.current !== lenderSort) {
      setStableLenderSnapshot(computedSortedLenders);
      prevLenderSortRef.current = lenderSort;
      return;
    }

    // If dropdown is open, don't schedule — wait for close
    if (lenderDropdownOpen) return;

    // Schedule a delayed update
    pendingReorderTimer.current = setTimeout(() => {
      setStableLenderSnapshot(computedSortedLenders);
      pendingReorderTimer.current = null;
    }, 4000);

    return () => {
      if (pendingReorderTimer.current) {
        clearTimeout(pendingReorderTimer.current);
      }
    };
  }, [computedSortedLenders, lenderDropdownOpen, lenderSort]);

  // Use the stable snapshot but update data (not order) from computed
  const sortedLenders = useMemo(() => {
    if (!stableLenderSnapshot) return computedSortedLenders;
    // Use the order from the snapshot, but the data from computedSortedLenders
    const dataMap = new Map(computedSortedLenders.map(l => [l.id, l]));
    const result = stableLenderSnapshot
      .filter(l => dataMap.has(l.id))
      .map(l => dataMap.get(l.id)!);
    // Add any new lenders not in snapshot
    computedSortedLenders.forEach(l => {
      if (!stableLenderSnapshot.some(s => s.id === l.id)) {
        result.push(l);
      }
    });
    return result;
  }, [stableLenderSnapshot, computedSortedLenders]);


  const [selectedLenderName, setSelectedLenderName] = useState<string | null>(null);
  const [directFetchedLender, setDirectFetchedLender] = useState<import('@/hooks/useMasterLenders').MasterLender | null>(null);
  const [lenderDialogTab, setLenderDialogTab] = useState<'overview' | 'workflow' | 'funding-source'>('workflow');
  const [lenderWorkflowFilter, setLenderWorkflowFilter] = useState<'all' | 'comms' | 'requested' | 'completed'>('all');
  useEffect(() => {
    if (selectedLenderName) {
      setLenderDialogTab('workflow');
      setLenderWorkflowFilter('all');
    }
  }, [selectedLenderName]);

  // Allow nested components (e.g. Ask AI tab markdown links) to open the
  // funding-source modal without prop-drilling.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ name?: string }>).detail;
      if (detail?.name) setSelectedLenderName(detail.name);
    };
    window.addEventListener('naitive:open-lender', handler as EventListener);
    return () => window.removeEventListener('naitive:open-lender', handler as EventListener);
  }, []);

  // When a funding source popup opens, if the funding source isn't in the cached masterLenders list yet
  // (background load still in progress), do a targeted single-row fetch so contacts show instantly.
  useEffect(() => {
    if (!selectedLenderName) {
      setDirectFetchedLender(null);
      return;
    }
    const alreadyCached = masterLenders.find(ml => ml.name === selectedLenderName);
    if (alreadyCached) {
      setDirectFetchedLender(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('master_lenders')
        .select('*')
        .ilike('name', selectedLenderName)
        .limit(1)
        .maybeSingle();
      if (!cancelled && data) {
        setDirectFetchedLender(data as import('@/hooks/useMasterLenders').MasterLender);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedLenderName, masterLenders]);

  const [removedLenders, setRemovedLenders] = useState<{ lender: DealLender; timestamp: string; id: string }[]>([]);
  const [expandedLenderNotes, setExpandedLenderNotes] = useState<Set<string>>(new Set());
  const [requestedItemsDrawerLender, setRequestedItemsDrawerLender] = useState<string | null>(null);
  const [expandedLenderHistory, setExpandedLenderHistory] = useState<Set<string>>(new Set());
  const [selectedReferrer, setSelectedReferrer] = useState<Referrer | null>(null);
  const [isLendersKanbanOpen, setIsLendersKanbanOpen] = useState(false);
  const [dealInfoTab, setDealInfoTab] = useState<'deal-info' | 'lenders' | 'analysis' | 'deal-management' | 'deal-writeup' | 'data-room' | 'deal-space' | 'communication' | 'activity-log'>(initialTab === 'deal-space' ? 'deal-info' : (initialTab || 'deal-info'));
  // Activity tab now hosts both the audit/activity log and communications.
  const [activityView, setActivityView] = useState<'activity' | 'communications'>('activity');
  const [activityFilter, setActivityFilter] = useState('all');
  const [commsAttachmentsOnly, setCommsAttachmentsOnly] = useState(false);
  const [isActivityDialogOpen, setIsActivityDialogOpen] = useState(false);
  const prevTabRef = useRef<typeof dealInfoTab>(dealInfoTab);

  // Projects deals only expose Deal Info + Data Room. If the persisted/URL
  // tab is anything else, snap back to Deal Info so the modal never renders
  // an empty pane after a hidden tab is auto-selected.
  useEffect(() => {
    if (!isProjectsDeal) return;
    if (dealInfoTab !== 'deal-info' && dealInfoTab !== 'data-room') {
      setDealInfoTab('deal-info');
    }
  }, [isProjectsDeal, dealInfoTab]);

  // The Analysis tab is a 5th Line proprietary surface. Never expose it to
  // other company accounts, and snap back if a URL/persisted tab lands there.
  useEffect(() => {
    if (dealInfoTab === 'analysis' && (!canSeeAnalysisTab || analysisGrayed)) setDealInfoTab('deal-info');
    if (dealInfoTab === 'deal-writeup' && !hasWriteUpTabAccess) setDealInfoTab('deal-info');
  }, [canSeeAnalysisTab, analysisGrayed, hasWriteUpTabAccess, dealInfoTab]);
  const [tabDirection, setTabDirection] = useState<'left' | 'right' | 'none'>('none');
  const { isHintVisible, dismissHint } = useFirstTimeHints();
  
  // Track tab direction for swipe animation
  const DEAL_TABS = ['deal-info', 'lenders', 'analysis', 'deal-management', 'deal-writeup', 'data-room', 'deal-space', 'communication', 'activity-log'] as const;
  
  const handleTabChange = useCallback((newTab: typeof dealInfoTab) => {
    const prevIndex = DEAL_TABS.indexOf(prevTabRef.current);
    const newIndex = DEAL_TABS.indexOf(newTab);
    
    if (prevIndex !== newIndex) {
      setTabDirection(newIndex > prevIndex ? 'right' : 'left');
    }
    
    prevTabRef.current = newTab;
    setDealInfoTab(newTab);
    // Switching tabs must bring the deal header (status + milestones) back
    // into view — otherwise the shared scroll region keeps the offset from
    // the previous tab and the header looks like it only exists on Deal Info.
    requestAnimationFrame(() => {
      const region = document.querySelector<HTMLElement>('[data-deal-modal-scroll-region="true"]');
      if (region) region.scrollTo({ top: 0, behavior: 'auto' });
      else window.scrollTo({ top: 0, behavior: 'auto' });
    });
    // Persist active tab to URL so refresh / shared links land on the
    // same panel (especially Deal Space, which is access-gated and
    // would otherwise fall back to Deal Info on reload).
    //
    // EMBEDDED MODE: the overlay renders this component inside a
    // synthetic <Routes> with a fake pathname (`/deals/__overlay/<id>`)
    // that does not exist in the real router. Calling setSearchParams
    // here would navigate the parent URL to that fake pathname and
    // produce a 404. Skip URL sync entirely when embedded — tabs are
    // pure local state inside the popup.
    if (!isEmbedded) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', newTab);
          return next;
        },
        { replace: true },
      );
    }
    // Embedded mode: intentionally do NOT persist the tab choice — the
    // next open of the Deal Details popup (including prev/next sibling
    // navigation) always starts on Deal Info.
  }, [setSearchParams, isEmbedded]);

  // When access flags finish loading after mount, reconcile the active
  // tab with the URL `?tab=` param. The initial useState ran before
  // `hasDealSpaceAccess` resolved, so a refresh on `?tab=deal-space`
  // would otherwise be stuck on Deal Info even after access is granted.
  useEffect(() => {
    // In embedded (overlay) mode the local dealInfoTab is the source of
    // truth — the parent URL's `?tab=` param belongs to whatever page is
    // hosting the overlay and must not override the user's tab clicks.
    // Without this guard, every tab click was instantly reverted back to
    // the parent URL's tab value (typically 'deal-info'), breaking all
    // tab navigation inside the deal popup.
    if (isEmbedded) return;
    const urlTab = searchParams.get('tab');
    if (!urlTab) return;
    if (urlTab === dealInfoTab) return;
    if (urlTab === 'deal-space') return;
    const allowed: string[] = [...DEAL_TABS];
    if (urlTab === 'communications' || urlTab === 'activity-log') {
      setActivityView(urlTab === 'communications' ? 'communications' : 'activity');
      prevTabRef.current = 'activity-log';
      setDealInfoTab('activity-log');
      return;
    }
    if (!allowed.includes(urlTab)) return;
    prevTabRef.current = urlTab as typeof dealInfoTab;
    setDealInfoTab(urlTab as typeof dealInfoTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDealSpaceAccess, searchParams, isEmbedded]);

  // Auto-scroll to first stale lender when navigating from a notification
  useEffect(() => {
    if (!highlightStale || dealInfoTab !== 'lenders') return;
    const timer = setTimeout(() => {
      const staleLenderEl = document.querySelector('[data-lender-stale="true"]');
      if (staleLenderEl) {
        staleLenderEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [highlightStale, dealInfoTab]);
  const [dealWriteUpData, setDealWriteUpData] = useState<DealWriteUpData>(() => getEmptyDealWriteUpData());
  const { criteria: savedMatchingCriteria } = useDealMatchingCriteria(id);
  const [isUpdatesWidgetOpen, setIsUpdatesWidgetOpen] = useState(false);
  const [contactPopoverOpen, setContactPopoverOpen] = useState(false);
  const [historyDrawerLender, setHistoryDrawerLender] = useState<string | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  // Lender history warnings - build deal context for matching
  const lenderHistoryDealContext = useMemo(() => {
    if (!deal || !id) return null;
    return {
      dealId: id,
      industry: savedMatchingCriteria?.industry || dealWriteUpData?.industries?.join(', ') || undefined,
      dealSize: deal.value || undefined,
      geography: dealWriteUpData?.location || undefined,
      dealTypes: deal.dealTypes || dealWriteUpData?.dealTypes || undefined,
    };
  }, [id, deal?.value, deal?.dealTypes, savedMatchingCriteria?.industry, dealWriteUpData?.industries, dealWriteUpData?.location, dealWriteUpData?.dealTypes]);

  const lenderNamesForWarnings = useMemo(() => 
    (deal?.lenders || []).map(l => l.name),
    [deal?.lenders]
  );

  const { data: lenderWarningsMap } = useLenderHistoryWarnings(
    lenderNamesForWarnings,
    lenderHistoryDealContext
  );
  
  // AI panel collapsed states with localStorage persistence
  const [isResearchPanelOpen, setIsResearchPanelOpen] = useState(() => {
    const saved = localStorage.getItem('deal-research-panel-open');
    return saved !== null ? saved === 'true' : true;
  });
  const [isAssistantPanelOpen, setIsAssistantPanelOpen] = useState(() => {
    const saved = localStorage.getItem('deal-assistant-panel-open');
    return saved !== null ? saved === 'true' : true;
  });
  const [isActivitySummaryOpen, setIsActivitySummaryOpen] = useState(() => {
    const saved = localStorage.getItem('deal-activity-summary-open');
    return saved !== null ? saved === 'true' : true;
  });
  const [isSuggestionsPanelOpen, setIsSuggestionsPanelOpen] = useState(() => {
    const saved = localStorage.getItem('deal-suggestions-panel-open');
    return saved !== null ? saved === 'true' : true;
  });
  
  // Persist AI panel states
  useEffect(() => {
    localStorage.setItem('deal-research-panel-open', String(isResearchPanelOpen));
  }, [isResearchPanelOpen]);
  useEffect(() => {
    localStorage.setItem('deal-assistant-panel-open', String(isAssistantPanelOpen));
  }, [isAssistantPanelOpen]);
  useEffect(() => {
    localStorage.setItem('deal-activity-summary-open', String(isActivitySummaryOpen));
  }, [isActivitySummaryOpen]);
  useEffect(() => {
    localStorage.setItem('deal-suggestions-panel-open', String(isSuggestionsPanelOpen));
  }, [isSuggestionsPanelOpen]);
  
  // Panel reorder functionality
  const { panelOrder, panelVisibility, visiblePanels, reorderPanels, togglePanelVisibility, isPanelVisible, resetToDefault } = useDealPanelOrder();
  const { fieldOrder: dealInfoFieldOrder, isFieldVisible: baseIsDealInfoFieldVisible } = useDealInfoFieldOrder();
  // 5th Line does not use the Analyst field — hide it from Deal Info.
  const isDealInfoFieldVisible = (fieldId: DealInfoFieldId) =>
    fieldId === 'analyst' && company?.id === '44556c46-9127-4b12-b14e-d6fee784afcf'
      ? false
      : baseIsDealInfoFieldVisible(fieldId);
  const { options: businessModelOptions } = useBusinessModelOptions();
  const { options: sourcedViaOptions } = useDealSourcedViaOptions();
  const [isPanelReorderDialogOpen, setIsPanelReorderDialogOpen] = useState(false);
  
  // Mark info requests as read when Deal Management tab is viewed
  useEffect(() => {
    if (dealInfoTab === 'deal-management' && infoRequestPendingCount > 0) {
      markInfoRequestsAsRead();
    }
  }, [dealInfoTab, infoRequestPendingCount, markInfoRequestsAsRead]);

  // Listen for AI-driven lender updates dispatched from the email modal
  // (useThreadWorkflowAnalysis). When the broadcast targets THIS deal,
  // refresh the DealsContext so the Lenders tab reflects the change
  // immediately without requiring a full page reload.
  useEffect(() => {
    if (!id) return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      if (detail.dealId && detail.dealId === id) {
        // eslint-disable-next-line no-console
        console.debug('[DealDetail] received deal:lender-updated, refreshing', detail);
        refreshDeals();
      }
    };
    window.addEventListener('deal:lender-updated', handler);
    return () => window.removeEventListener('deal:lender-updated', handler);
  }, [id, refreshDeals]);

  // Scroll to hash element after tab change
  useEffect(() => {
    if (location.hash) {
      // Small delay to ensure the tab content is rendered
      const timeoutId = setTimeout(() => {
        const element = document.querySelector(location.hash);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 100);
      return () => clearTimeout(timeoutId);
    }
  }, [location.hash, dealInfoTab]);
  
  // Deal writeup persistence hook
  const { writeupData: savedWriteupData, isLoading: isLoadingWriteup, isSaving: isSavingWriteup, saveWriteup } = useDealWriteup(id);
  
  // Auto-save for deal writeup — guard against stale dealId saves during navigation
  const currentDealIdRef = useRef(id);
  currentDealIdRef.current = id;
  const guardedSaveWriteup = useCallback(async (data: DealWriteUpData): Promise<boolean> => {
    // Prevent saving if the deal has changed since the save was scheduled
    if (currentDealIdRef.current !== id) return false;
    return saveWriteup(data);
  }, [id, saveWriteup]);
  const { status: autoSaveStatus, saveNow: saveWriteupNow } = useAutoSave({
    data: dealWriteUpData,
    onSave: guardedSaveWriteup,
    delay: 1500,
    enabled: dealInfoTab === 'deal-writeup' && !isLoadingWriteup,
  });
  
  // Track per-field user edits for write protection
  const { markFieldEdited, isFieldEdited, editedCount, editedFieldKeys, resetAllFlags: resetAllEditFlags } = useUserEditedFields(id);

  // Track if writeup has been initialized to prevent overwriting user edits
  const writeupInitializedRef = useRef<string | null>(null);

  // Reset writeup state immediately when deal ID changes to prevent cross-deal data bleed
  useEffect(() => {
    if (writeupInitializedRef.current && writeupInitializedRef.current !== id) {
      setDealWriteUpData(getEmptyDealWriteUpData());
      writeupInitializedRef.current = null;
    }
  }, [id]);
  
  // Initialize deal write-up data from saved writeup or existing deal data - only once per deal
  useEffect(() => {
    // Only initialize if this is a different deal than what we've already initialized
    if (writeupInitializedRef.current === id) {
      return;
    }
    
    // Wait until loading is complete before initializing
    if (isLoadingWriteup) {
      return;
    }
    
    if (savedWriteupData) {
      // Use saved writeup data, but merge deal type from deal record if writeup has none
      const mergedData = { ...savedWriteupData };
      if ((!mergedData.dealTypes || mergedData.dealTypes.length === 0) && deal?.dealTypes && deal.dealTypes.length > 0) {
        mergedData.dealTypes = deal.dealTypes;
      }
      setDealWriteUpData(mergedData);
      writeupInitializedRef.current = id || null;
    } else if (deal) {
      // Otherwise, pre-populate from deal data
      const dealData: DealDataForWriteUp = {
        company: deal.company,
        dealTypes: deal.dealTypes,
        value: deal.value,
        narrative: deal.narrative,
        status: deal.status,
      };
      setDealWriteUpData(getEmptyDealWriteUpData(dealData));
      writeupInitializedRef.current = id || null;
    }
  }, [savedWriteupData, deal?.id, id, isLoadingWriteup]); // Re-initialize only when deal ID changes
  
  // Save operation tracking for loading indicators
  const { isSaving, withSavingAsync, isAnySaving } = useSaveOperation();
  
  // Outstanding items persistence
  const { items: outstandingItems, addItem: addOutstandingItemDb, updateItem: updateOutstandingItemDb, deleteItem: deleteOutstandingItemDb, bulkAddItems: bulkAddOutstandingItemsDb, reorderItems: reorderOutstandingItemsDb, refreshItems: refreshOutstandingItems, isLoading: isLoadingOutstandingItems } = useOutstandingItems(id);
  const [openItemsCollapsed, setOpenItemsCollapsed] = useState(true);

  // FinServ Projects — only loaded for FinServ deals. The DB trigger keeps
  // deals.one_time_revenue = SUM(projects.value); we mirror that locally
  // so the Deal Information card reflects edits immediately without refetch.
  const {
    projects: finservProjects,
    total: finservProjectsTotal,
    loading: finservProjectsLoading,
    addProject: addFinservProject,
    updateProject: updateFinservProject,
    deleteProject: deleteFinservProject,
  } = useFinservProjects(
    isFinServDeal ? id : undefined,
    (total) => setDeal((prev) => (prev ? { ...prev, oneTimeRevenue: total } : prev)),
  );

  // Phase-aware checklist controls (Add Phase 2/3 + retroactive archive banner)
  const checklistPhaseControls = useChecklistPhaseControls(
    id,
    company?.id,
    user?.id,
    deal?.createdAt as string | undefined,
    deal?.dealTypes,
    refreshOutstandingItems,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleLenderDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setDeal(prev => {
        if (!prev || !prev.lenders) return prev;
        const oldIndex = prev.lenders.findIndex(l => l.id === active.id);
        const newIndex = prev.lenders.findIndex(l => l.id === over.id);
        const newLenders = arrayMove(prev.lenders, oldIndex, newIndex);
        return { ...prev, lenders: newLenders, updatedAt: new Date().toISOString() };
      });
    }
  }, []);

  // Helper to check if a funding source is stale based on preferences
  const isLenderStale = useCallback((lender: DealLender) => {
    if (!isPostSubmissionDealStage(deal?.stage)) return { isStale: false, isUrgent: false };
    if (!lender.updatedAt || lender.trackingStatus !== 'active') return { isStale: false, isUrgent: false };
    const daysSinceUpdate = differenceInDays(new Date(), new Date(lender.updatedAt));
    const isUrgent = daysSinceUpdate >= preferences.lenderUpdateRedDays;
    const isStale = daysSinceUpdate >= preferences.lenderUpdateYellowDays;
    return { isStale, isUrgent };
  }, [preferences.lenderUpdateYellowDays, preferences.lenderUpdateRedDays, deal?.stage]);

  // View preferences - load from localStorage
  const savedViewPrefs = useMemo(() => {
    const saved = localStorage.getItem('dealDetailViewPrefs');
    return saved ? JSON.parse(saved) : null;
  }, []);
  
  const [isLendersExpanded, setIsLendersExpanded] = useState<boolean>(
    savedViewPrefs?.isLendersExpanded ?? true
  );
  const [lenderGroupFilters, setLenderGroupFilters] = useState<Set<StageGroup>>(() => {
    const saved = savedViewPrefs?.lenderGroupFilter;
    if (saved && saved !== 'all') return new Set([saved as StageGroup]);
    if (Array.isArray(savedViewPrefs?.lenderGroupFilters)) return new Set(savedViewPrefs.lenderGroupFilters as StageGroup[]);
    return new Set<StageGroup>();
  });
  const [lenderStageFilters, setLenderStageFilters] = useState<Set<string>>(() => {
    if (Array.isArray(savedViewPrefs?.lenderStageFilters)) return new Set(savedViewPrefs.lenderStageFilters as string[]);
    return new Set<string>();
  });
  // Live text filter driven by the funding-source search input in the
  // Funding Sources card header. Typing narrows the visible list to
  // matching sources already attached to the deal.
  const [lenderSearchQuery, setLenderSearchQuery] = useState('');

  // Lender type / category filter (derived from the master lender directory)
  const [lenderTypeFilters, setLenderTypeFilters] = useState<Set<string>>(new Set());

  /** name (lowercased) -> list of lender types/categories */
  const lenderTypesByName = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const ml of masterLenders) {
      const name = typeof ml?.name === 'string' ? ml.name.toLowerCase().trim() : '';
      if (!name) continue;
      const raw = (ml as Record<string, unknown>).lender_type;
      if (typeof raw !== 'string' || !raw.trim()) continue;
      map.set(
        name,
        raw.split(',').map(t => t.trim()).filter(Boolean),
      );
    }
    return map;
  }, [masterLenders]);

  /** Distinct types present on this deal's funding sources. */
  const availableLenderTypes = useMemo(() => {
    const set = new Set<string>();
    for (const l of deal?.lenders || []) {
      for (const t of lenderTypesByName.get((l.name || '').toLowerCase().trim()) || []) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [deal?.lenders, lenderTypesByName]);

  // Apply individual stage filters + typed search to sorted lenders
  const filteredSortedLenders = useMemo(() => {
    let out = sortedLenders;
    if (lenderStageFilters.size > 0) {
      out = out.filter(l => lenderStageFilters.has(l.stage));
    }
    if (lenderTypeFilters.size > 0) {
      out = out.filter(l =>
        (lenderTypesByName.get((l.name || '').toLowerCase().trim()) || []).some(t => lenderTypeFilters.has(t)),
      );
    }
    const q = lenderSearchQuery.trim().toLowerCase();
    if (q.length > 0) {
      out = out.filter(l => (l.name || '').toLowerCase().includes(q));
    }
    return out;
  }, [sortedLenders, lenderStageFilters, lenderTypeFilters, lenderTypesByName, lenderSearchQuery]);

  const [attachmentFilter, setAttachmentFilter] = useState<'all' | 'materials' | 'financials' | 'agreements' | 'other'>(
    savedViewPrefs?.attachmentFilter ?? 'all'
  );
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['materials', 'financials', 'agreements', 'other']));
  
  // Track if view has been modified from saved state
  const [viewModified, setViewModified] = useState(false);
  
  // Check if current view differs from saved preferences
  useEffect(() => {
    const currentFilters = Array.from(lenderGroupFilters);
    const savedFilters = savedViewPrefs?.lenderGroupFilters || 
      (savedViewPrefs?.lenderGroupFilter && savedViewPrefs.lenderGroupFilter !== 'all' ? [savedViewPrefs.lenderGroupFilter] : []);
    const currentStageFilters = Array.from(lenderStageFilters);
    const savedStageFilters = savedViewPrefs?.lenderStageFilters || [];
    
    const hasChanged = 
      isLendersExpanded !== (savedViewPrefs?.isLendersExpanded ?? true) ||
      currentFilters.length !== savedFilters.length ||
      currentFilters.some(f => !savedFilters.includes(f)) ||
      currentStageFilters.length !== savedStageFilters.length ||
      currentStageFilters.some(f => !savedStageFilters.includes(f)) ||
      attachmentFilter !== (savedViewPrefs?.attachmentFilter ?? 'all');
    
    setViewModified(hasChanged);
  }, [isLendersExpanded, lenderGroupFilters, lenderStageFilters, attachmentFilter, savedViewPrefs]);
  
  const saveViewPreferences = useCallback(() => {
    const prefs = {
      isLendersExpanded,
      lenderGroupFilters: Array.from(lenderGroupFilters),
      lenderStageFilters: Array.from(lenderStageFilters),
      attachmentFilter,
    };
    localStorage.setItem('dealDetailViewPrefs', JSON.stringify(prefs));
    setViewModified(false);
    toast({
      title: "View saved",
      description: "Your view preferences have been saved as the default.",
    });
  }, [isLendersExpanded, lenderGroupFilters, attachmentFilter]);
  
  // Pass reason dialog state
  const [passReasonDialogOpen, setPassReasonDialogOpen] = useState(false);
  const [pendingPassStageChange, setPendingPassStageChange] = useState<{
    lenderId: string;
    newStageId: string;
    isEditing?: boolean;
  } | null>(null);
  const [selectedPassReasons, setSelectedPassReasons] = useState<string[]>([]);
  const [passReasonSearch, setPassReasonSearch] = useState('');
  const [otherPassReasonText, setOtherPassReasonText] = useState('');
  const [passReasonNote, setPassReasonNote] = useState('');
  const hydratePassReasonSelection = useCallback((passReason: string, notes?: string) => {
    const knownLabels = passReasons.map(r => r.label);
    const ids: string[] = [];
    passReasonCategories(passReason, knownLabels).forEach(category => {
      const match = passReasons.find(pr => pr.label.toLowerCase() === category.toLowerCase())?.id;
      if (match && !ids.includes(match)) ids.push(match);
    });
    setSelectedPassReasons(ids);
    // The "Other" note lives in the funding source notes; older records kept it inline as "Other: text".
    setOtherPassReasonText(extractOtherPassNote(notes) || legacyOtherPassText(passReason, knownLabels));
  }, [passReasons]);

  // Required status note dialog on stage changes (non-passed)
  const [pendingStageNoteChange, setPendingStageNoteChange] = useState<{
    lenderId: string;
    lenderName: string;
    fromLabel: string;
    toLabel: string;
    apply: (statusNote: string) => void;
  } | null>(null);
  const [pendingStageNoteText, setPendingStageNoteText] = useState('');

  useEffect(() => {
    setPendingStageNoteText('');
  }, [pendingStageNoteChange?.lenderId, pendingStageNoteChange?.toLabel]);
  
  // Term Sheet milestone confirmation dialog state
  const [termSheetMilestoneDialogOpen, setTermSheetMilestoneDialogOpen] = useState(false);
  const [pendingTermSheetMilestone, setPendingTermSheetMilestone] = useState<{
    milestoneId: string;
    milestoneTitle: string;
    lenderName: string;
  } | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(deleteAction);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isPermanentDeleteOpen, setIsPermanentDeleteOpen] = useState(false);
  const [isPushingDataRoom, setIsPushingDataRoom] = useState(false);
  
  // Failed saves tracking for retry functionality
  const [failedLenderSaves, setFailedLenderSaves] = useState<Set<string>>(new Set());
  
  // Undo state for lender stage changes
  const [lastLenderChange, setLastLenderChange] = useState<{
    lenderId: string;
    previousStage: string;
    previousTrackingStatus: string;
    previousPassReason?: string;
    lenderName: string;
  } | null>(null);

  // Handle delete action from query param
  useEffect(() => {
    if (deleteAction) {
      setIsDeleteDialogOpen(true);
      // Clear the action param from URL — but skip in embedded mode for
      // the same reason as handleTabChange above (synthetic pathname).
      if (!isEmbedded) {
        const newParams = new URLSearchParams(searchParams);
        newParams.delete('action');
        setSearchParams(newParams, { replace: true });
      }
    }
  }, [deleteAction, searchParams, setSearchParams, isEmbedded]);

  // NOTE: View tracking removed - only log actual changes (updates, additions, deletions)

  const handleDeleteDeal = async () => {
    if (!deal) return;
    setIsDeleting(true);
    try {
      await deleteDeal(deal.id);
      toast({
        title: "Deal deleted",
        description: `${deal.company} has been permanently deleted.`,
      });
      navigate(isFinServDeal ? '/finserv' : isNaitiveDeal ? '/naitive-pipeline' : '/deals');
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to delete deal. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
      setIsDeleteDialogOpen(false);
    }
  };

  const handleArchiveDeal = async () => {
    if (!deal) return;
    try {
      await updateDealInDb(deal.id, { status: 'archived' as any });
      setDeal(prev => prev ? { ...prev, status: 'archived' as any } : prev);
      toast({
        title: "Deal archived",
        description: `${deal.company} has been archived. You can find it in the archived filter.`,
      });
      setIsDeleteDialogOpen(false);
      navigate('/deals');
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to archive deal. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleRestoreFromArchive = async () => {
    if (!deal) return;
    try {
      await updateDealInDb(deal.id, { status: 'active' as any });
      setDeal(prev => prev ? { ...prev, status: 'active' as any } : prev);
      toast({
        title: "Deal restored",
        description: `${deal.company} has been restored from archive.`,
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to restore deal. Please try again.",
        variant: "destructive",
      });
    }
  };

  // Deal attachments
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadCategory, setUploadCategory] = useState<DealAttachmentCategory>('materials');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress[]>([]);
  const [showUploadProgress, setShowUploadProgress] = useState(false);
  const [activeAttachment, setActiveAttachment] = useState<typeof attachments[0] | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);
  const [selectedAttachments, setSelectedAttachments] = useState<Set<string>>(new Set());
  const selectionMode = selectedAttachments.size > 0;
  const { 
    attachments, 
    isLoading: isLoadingAttachments, 
    uploadMultipleAttachments, 
    deleteAttachment,
    updateAttachmentCategory,
    renameAttachment,
    reorderAttachments,
    formatFileSize 
  } = useDealAttachments(id || null);

  // Checklist for file upload linking
  const { items: templateChecklistItems } = useDataRoomChecklist();
  const { items: dealChecklistItems } = useDealChecklistItems(id);
  const { linkAttachment: linkChecklistAttachment } = useDealChecklistStatus(id);
  const { categories: checklistCategories } = useChecklistCategories();
  const [pendingUpload, setPendingUpload] = useState<{
    category: DealAttachmentCategory;
    files: File[];
  } | null>(null);

  // Combine template and deal-specific checklist items with deduplication
  // Deal-specific items override global template items matched by name
  const allChecklistItems = useMemo(() => {
    const dealSpecific = dealChecklistItems.map(item => ({
      id: item.id,
      name: item.name,
      category: item.category,
      is_required: item.is_required,
    }));
    if (dealSpecific.length > 0) {
      const dealItemNames = new Set(dealSpecific.map(i => i.name.toLowerCase().trim()));
      const nonOverlapping = templateChecklistItems
        .filter(item => !dealItemNames.has(item.name.toLowerCase().trim()))
        .map(item => ({
          id: item.id,
          name: item.name,
          category: item.category,
          is_required: item.is_required,
        }));
      return [...nonOverlapping, ...dealSpecific];
    }
    return templateChecklistItems.map(item => ({
      id: item.id,
      name: item.name,
      category: item.category,
      is_required: item.is_required,
    }));
  }, [templateChecklistItems, dealChecklistItems]);
  
  const filteredAttachments = attachmentFilter === 'all' 
    ? attachments 
    : attachments.filter(a => a.category === attachmentFilter);

  const handleFileDrop = useCallback(async (
    files: File[], 
    category?: DealAttachmentCategory, 
    assignments?: Map<number, string | null>
  ) => {
    if (files.length === 0) return;
    setIsUploading(true);
    setShowUploadProgress(true);
    try {
      const uploadedAttachments = await uploadMultipleAttachments(files, category || uploadCategory, (progress) => {
        setUploadProgress(progress);
      });
      
      // Link each uploaded attachment to its assigned checklist item
      if (assignments && uploadedAttachments && uploadedAttachments.length > 0) {
        for (let i = 0; i < uploadedAttachments.length; i++) {
          const checklistItemIds = assignments.get(i);
          if (checklistItemIds) {
            // Multiple checklist items may be comma-separated
            const ids = checklistItemIds.split(',').map(id => id.trim()).filter(Boolean);
            for (const itemId of ids) {
              await linkChecklistAttachment(itemId, uploadedAttachments[i].id);
            }
          }
        }
      }
    } finally {
      setIsUploading(false);
    }
  }, [uploadMultipleAttachments, uploadCategory, linkChecklistAttachment]);

  const handleFileDropToCategory = useCallback(async (
    category: DealAttachmentCategory, 
    files: File[], 
    assignments?: Map<number, string | null>
  ) => {
    if (assignments !== undefined) {
      // If assignments are provided, proceed with upload
      await handleFileDrop(files, category, assignments);
    } else if (allChecklistItems.length > 0) {
      // Show checklist dialog if there are checklist items
      setPendingUpload({ category, files });
    } else {
      // No checklist items, proceed directly
      await handleFileDrop(files, category);
    }
  }, [handleFileDrop, allChecklistItems.length]);

  const handleChecklistDialogConfirm = useCallback(async (assignments: Map<number, string | null>) => {
    if (pendingUpload) {
      await handleFileDrop(pendingUpload.files, pendingUpload.category, assignments);
      setPendingUpload(null);
    }
  }, [handleFileDrop, pendingUpload]);

  const handleChecklistDialogCancel = useCallback(() => {
    setPendingUpload(null);
  }, []);

  // Handle attachment drag between categories and reordering within
  const handleAttachmentDragStart = useCallback((event: DragStartEvent) => {
    const attachmentId = event.active.id as string;
    const attachment = attachments.find(a => a.id === attachmentId);
    if (attachment) {
      setActiveAttachment(attachment);
    }
  }, [attachments]);

  const handleAttachmentDragOver = useCallback((event: DragOverEvent) => {
    const { over, active } = event;
    if (over) {
      // Check if over a category folder or another attachment
      const overData = over.data.current;
      const targetCategory = overData?.category || 
        (overData?.type === 'attachment' ? overData.attachment?.category : null) ||
        (DEAL_ATTACHMENT_CATEGORIES.some(c => c.value === over.id) ? over.id : null);
      
      if (targetCategory && DEAL_ATTACHMENT_CATEGORIES.some(c => c.value === targetCategory)) {
        setDragOverCategory(targetCategory as string);
      }
    } else {
      setDragOverCategory(null);
    }
  }, []);

  const handleAttachmentDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    
    setActiveAttachment(null);
    setDragOverCategory(null);
    
    if (!over) return;
    
    const attachmentId = active.id as string;
    const attachment = attachments.find(a => a.id === attachmentId);
    
    if (!attachment) return;
    
    const overData = over.data.current;
    
    // Determine if dropping on a category or another attachment
    let targetCategory: string | null = null;
    let isReordering = false;
    let overAttachment: typeof attachment | null = null;
    
    if (overData?.type === 'attachment') {
      overAttachment = overData.attachment;
      // Dropping on another attachment - check if same category for reordering
      if (overAttachment?.category === attachment.category && over.id !== active.id) {
        isReordering = true;
      } else if (overAttachment?.category !== attachment.category) {
        targetCategory = overAttachment?.category;
      }
    } else if (overData?.category) {
      targetCategory = overData.category;
    } else if (DEAL_ATTACHMENT_CATEGORIES.some(c => c.value === over.id)) {
      targetCategory = over.id as string;
    }
    
    // Handle reordering within the same category
    if (isReordering && overAttachment) {
      const categoryAttachments = attachments
        .filter(a => a.category === attachment.category)
        .sort((a, b) => a.position - b.position);
      
      const oldIndex = categoryAttachments.findIndex(a => a.id === attachmentId);
      const newIndex = categoryAttachments.findIndex(a => a.id === over.id);
      
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        const reordered = arrayMove(categoryAttachments, oldIndex, newIndex);
        await reorderAttachments(reordered.map(a => a.id), attachment.category);
      }
    }
    // Handle category change
    else if (targetCategory && attachment.category !== targetCategory) {
      const categoryLabel = DEAL_ATTACHMENT_CATEGORIES.find(c => c.value === targetCategory)?.label || targetCategory;
      // Get the max position in the target category
      const targetCategoryAttachments = attachments.filter(a => a.category === targetCategory);
      const maxPosition = targetCategoryAttachments.length > 0 
        ? Math.max(...targetCategoryAttachments.map(a => a.position)) + 1 
        : 0;
      await updateAttachmentCategory(attachmentId, targetCategory as DealAttachmentCategory, maxPosition);
      toast({ title: `Moved "${attachment.name}" to ${categoryLabel}` });
    }
  }, [attachments, updateAttachmentCategory, reorderAttachments]);

  // Bulk selection handlers for Data Room
  const toggleAttachmentSelection = useCallback((attachmentId: string) => {
    setSelectedAttachments(prev => {
      const next = new Set(prev);
      if (next.has(attachmentId)) {
        next.delete(attachmentId);
      } else {
        next.add(attachmentId);
      }
      return next;
    });
  }, []);

  const clearAttachmentSelection = useCallback(() => {
    setSelectedAttachments(new Set());
  }, []);

  const selectAllAttachments = useCallback(() => {
    setSelectedAttachments(new Set(attachments.map(a => a.id)));
  }, [attachments]);

  const handleBulkDelete = useCallback(async () => {
    const selectedIds = Array.from(selectedAttachments);
    const count = selectedIds.length;
    
    for (const id of selectedIds) {
      const attachment = attachments.find(a => a.id === id);
      if (attachment) {
        await deleteAttachment(attachment);
      }
    }
    
    setSelectedAttachments(new Set());
    toast({ title: `Deleted ${count} file${count !== 1 ? 's' : ''}` });
  }, [selectedAttachments, attachments, deleteAttachment]);

  const handleBulkMove = useCallback(async (targetCategory: DealAttachmentCategory) => {
    const selectedIds = Array.from(selectedAttachments);
    const count = selectedIds.length;
    const categoryLabel = DEAL_ATTACHMENT_CATEGORIES.find(c => c.value === targetCategory)?.label || targetCategory;
    
    for (const id of selectedIds) {
      const attachment = attachments.find(a => a.id === id);
      if (attachment && attachment.category !== targetCategory) {
        const targetCategoryAttachments = attachments.filter(a => a.category === targetCategory);
        const maxPosition = targetCategoryAttachments.length > 0 
          ? Math.max(...targetCategoryAttachments.map(a => a.position)) + 1 
          : 0;
        await updateAttachmentCategory(id, targetCategory, maxPosition);
      }
    }
    
    setSelectedAttachments(new Set());
    toast({ title: `Moved ${count} file${count !== 1 ? 's' : ''} to ${categoryLabel}` });
  }, [selectedAttachments, attachments, updateAttachmentCategory]);

  // State for Data Room push confirmation dialog
  const [showDataRoomPushConfirm, setShowDataRoomPushConfirm] = useState(false);
  const [selectedFilesForPush, setSelectedFilesForPush] = useState<Set<string>>(new Set());

  // Initialize selected files when dialog opens
  const handleOpenPushDialog = useCallback(() => {
    setSelectedFilesForPush(new Set(attachments.map(a => a.id)));
    setShowDataRoomPushConfirm(true);
  }, [attachments]);

  // Toggle file selection
  const toggleFileSelection = useCallback((fileId: string) => {
    setSelectedFilesForPush(prev => {
      const next = new Set(prev);
      if (next.has(fileId)) {
        next.delete(fileId);
      } else {
        next.add(fileId);
      }
      return next;
    });
  }, []);

  // Toggle all files in a category
  const toggleCategorySelection = useCallback((categoryFiles: typeof attachments) => {
    const allSelected = categoryFiles.every(f => selectedFilesForPush.has(f.id));
    setSelectedFilesForPush(prev => {
      const next = new Set(prev);
      categoryFiles.forEach(f => {
        if (allSelected) {
          next.delete(f.id);
        } else {
          next.add(f.id);
        }
      });
      return next;
    });
  }, [selectedFilesForPush]);

  // Select/deselect all files
  const toggleAllFiles = useCallback(() => {
    const allSelected = attachments.every(a => selectedFilesForPush.has(a.id));
    if (allSelected) {
      setSelectedFilesForPush(new Set());
    } else {
      setSelectedFilesForPush(new Set(attachments.map(a => a.id)));
    }
  }, [attachments, selectedFilesForPush]);

  // Push Data Room to FLEx
  const handlePushDataRoomToFlex = useCallback(async () => {
    const filesToPush = attachments.filter(a => selectedFilesForPush.has(a.id));
    
    if (!id || !deal) {
      toast({
        title: "Error",
        description: "Deal information is missing.",
        variant: "destructive",
      });
      return;
    }
    
    setShowDataRoomPushConfirm(false);
    setIsPushingDataRoom(true);
    try {
      // Get signed URLs for selected attachments
      const attachmentData = await Promise.all(
        filesToPush.map(async (att) => {
          const { data: signedData } = await supabase.storage
            .from('deal-attachments')
            .createSignedUrl(att.file_path, 3600); // 1 hour expiry
          
          return {
            name: att.name,
            category: att.category,
            url: signedData?.signedUrl || null,
            size_bytes: att.size_bytes,
            content_type: att.content_type,
          };
        })
      );
      
      // Call the push-to-flex edge function with data room files
      const { data, error } = await supabase.functions.invoke('push-to-flex', {
        body: {
          dealId: id,
          action: 'sync_data_room',
          dataRoomFiles: attachmentData.filter(a => a.url !== null),
        },
      });
      
      const serverError = (data as any)?.error || (data as any)?.details;
      if (error || serverError) throw new Error(serverError || (error as any)?.message || 'Failed to push to FLEx');
      
      toast({
        title: "Data Room pushed to FLEx",
        description: filesToPush.length > 0 ? `${filesToPush.length} file(s) synced successfully.` : 'Data room cleared on FLEx.',
      });
      
      logActivity('flex_data_room_push', `Data room pushed to FLEx (${filesToPush.length} files)`, {
        file_count: filesToPush.length,
      });
    } catch (error) {
      console.error('Error pushing data room to FLEx:', error);
      toast({
        title: "Failed to push to FLEx",
        description: error instanceof Error ? error.message : "An error occurred",
        variant: "destructive",
      });
    } finally {
      setIsPushingDataRoom(false);
    }
  }, [id, deal, attachments, selectedFilesForPush, logActivity]);

  // Group attachments by category for the confirmation preview
  const attachmentsByCategory = useMemo(() => {
    const grouped: Record<string, typeof attachments> = {};
    attachments.forEach(att => {
      if (!grouped[att.category]) {
        grouped[att.category] = [];
      }
      grouped[att.category].push(att);
    });
    return grouped;
  }, [attachments]);

  // Convert activity logs to ActivityItem format and combine with local undo actions
  const activities: ActivityItem[] = useMemo(() => {
    const dbActivities = activityLogs.map(activityLogToItem);
    const localActivities = removedLenders.map(item => ({
      id: item.id,
      type: 'lender_removed' as const,
      description: `Removed lender ${item.lender.name}`,
      user: 'You',
      timestamp: item.timestamp,
      metadata: { lenderName: item.lender.name, lenderData: item.lender },
      onUndo: async () => {
        if (!deal) return;
        
        // Re-add the funding source to the database
        const restoredLender = await addLenderToDeal(deal.id, {
          name: item.lender.name,
          stage: item.lender.stage,
          substage: item.lender.substage,
          notes: item.lender.notes,
          passReason: item.lender.passReason,
        });
        
        if (restoredLender) {
          // Update local state with the new lender (with new ID from database)
          setDeal(prev => {
            if (!prev) return prev;
            return { ...prev, lenders: [...(prev.lenders || []), restoredLender], updatedAt: new Date().toISOString() };
          });
          // Remove from removed lenders list
          setRemovedLenders(prev => prev.filter(r => r.id !== item.id));
          toast({
            title: "Lender restored",
            description: `${item.lender.name} has been restored to the deal.`,
          });
        } else {
          toast({
            title: "Error",
            description: "Failed to restore lender. Please try again.",
            variant: "destructive",
          });
        }
      },
    }));
    const createdActivity: ActivityItem[] = deal?.createdAt
      ? [{
          id: `deal-created-${deal.id}`,
          type: 'deal_created' as ActivityItem['type'],
          description: `Deal created`,
          user: (deal as any).createdByName || 'System',
          timestamp: deal.createdAt,
        }]
      : [];
    // Avoid duplicate if a deal_created log already exists in DB
    const hasDbCreated = dbActivities.some(a => a.type === ('deal_created' as ActivityItem['type']));
    return [...localActivities, ...dbActivities, ...(hasDbCreated ? [] : createdActivity)].sort((a, b) =>
      new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [activityLogs, removedLenders, deal, addLenderToDeal]);

  // Get all deals where selected lender appears
  const getLenderDeals = useCallback((lenderName: string) => {
    return deals
      .filter(d => d.lenders?.some(l => l.name === lenderName))
      .map(d => ({
        dealId: d.id,
        dealName: d.name,
        company: d.company,
        lenderInfo: d.lenders?.find(l => l.name === lenderName),
      }));
  }, [deals]);

  // Get all deals referred by a specific referrer
  const getReferrerDeals = useCallback((referrerId: string) => {
    return deals
      .filter(d => d.referredBy?.id === referrerId)
      .map(d => ({
        dealId: d.id,
        dealName: d.name,
        company: d.company,
        stage: d.stage,
        status: d.status,
      }));
  }, [deals]);

  const addLender = useCallback(async (lenderName: string) => {
    if (!deal || !lenderName.trim()) return;
    
    // Add to database
    const newLender = await addLenderToDeal(deal.id, {
      name: lenderName.trim(),
      stage: preferences.defaultLenderStage,
      trackingStatus: 'active',
    });
    
    if (newLender) {
      // Update local state
      setDeal(prev => {
        if (!prev) return prev;
        setEditHistory(history => [...history, { deal: prev, field: 'lenders', timestamp: new Date() }]);
        return { ...prev, lenders: [...(prev.lenders || []), newLender], updatedAt: new Date().toISOString() };
      });
      
      // Log activity
      logActivity('lender_added', `Added lender ${lenderName}`, { lender_name: lenderName });
      
      toast({
        title: "Lender added",
        description: `${lenderName} has been added to the deal.`,
      });
    }
  }, [deal, addLenderToDeal, logActivity, preferences.defaultLenderStage]);

  const addLenderWithStage = useCallback(async (lenderName: string, stageId: string) => {
    if (!deal || !lenderName.trim()) return;
    const newLender = await addLenderToDeal(deal.id, {
      name: lenderName.trim(),
      stage: stageId || preferences.defaultLenderStage,
      trackingStatus: 'active',
    });
    if (newLender) {
      setDeal(prev => {
        if (!prev) return prev;
        setEditHistory(history => [...history, { deal: prev, field: 'lenders', timestamp: new Date() }]);
        return { ...prev, lenders: [...(prev.lenders || []), newLender], updatedAt: new Date().toISOString() };
      });
      logActivity('lender_added', `Added lender ${lenderName} (AI recommended)`, { lender_name: lenderName, source: 'ai_recommendation' });
      toast({ title: '✓ Added', description: `${lenderName} added to the deal.` });
    }
  }, [deal, addLenderToDeal, logActivity, preferences.defaultLenderStage]);

  const removeLenderFromDeal = useCallback(async (lenderId: string, reason?: string) => {
    if (!deal) return;
    const lender = deal.lenders?.find(l => l.id === lenderId);
    if (!lender) return;

    const updatedLenders = deal.lenders?.filter(l => l.id !== lenderId);
    setDeal(prev => {
      if (!prev) return prev;
      setEditHistory(history => [...history, { deal: prev, field: 'lenders', timestamp: new Date() }]);
      return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
    });
    await deleteLenderInDb(lenderId);
    setRemovedLenders(prev => [...prev, {
      lender,
      timestamp: new Date().toISOString(),
      id: `removed-${Date.now()}`,
    }]);
    const desc = reason
      ? `Removed lender ${lender.name} — ${reason}`
      : `Removed lender ${lender.name}`;
    logActivity('lender_removed', desc, { lender_name: lender.name, reason });
    toast({
      title: "Lender removed",
      description: `${lender.name} has been removed from the deal.${reason ? ` Reason: ${reason}` : ''}`,
    });
  }, [deal, deleteLenderInDb, logActivity]);

  // Track which lender just had notes saved for visual feedback
  const [savedNotesFlash, setSavedNotesFlash] = useState<Set<string>>(new Set());

  // Track which lender notes fields are focused to defer refetches
  const focusedNotesRef = useRef<Set<string>>(new Set());
  const handleNotesFocusChange = useCallback((lenderId: string, focused: boolean) => {
    if (focused) {
      focusedNotesRef.current.add(lenderId);
    } else {
      focusedNotesRef.current.delete(lenderId);
    }
  }, []);

  const commitLenderNotes = useCallback((lenderId: string, notes: string) => {
    const lender = deal?.lenders?.find(l => l.id === lenderId);
    const previousNote = lender?.notes?.trim() || '';
    
    // Don't save if nothing changed
    if (notes === previousNote) return;
    
    // Move previous note to history if it existed
    if (previousNote) {
      setDeal(prev => {
        if (!prev) return prev;
        const updatedLenders = prev.lenders?.map(l => {
          if (l.id !== lenderId) return l;
          const newHistory = [...(l.notesHistory || [])];
          newHistory.unshift({ text: previousNote, updatedAt: new Date().toISOString() });
          return { ...l, notes, notesHistory: newHistory };
        });
        return { ...prev, lenders: updatedLenders };
      });
    } else {
      setDeal(prev => {
        if (!prev) return prev;
        const updatedLenders = prev.lenders?.map(l => l.id === lenderId ? { ...l, notes } : l);
        return { ...prev, lenders: updatedLenders };
      });
    }
    
    // Persist to database with loading indicator
    withSavingAsync(`lender-notes-${lenderId}`, async () => {
      await updateLenderInDb(lenderId, { notes });
    });
    
    // Trigger visual feedback
    setSavedNotesFlash(prev => new Set(prev).add(lenderId));
    setTimeout(() => {
      setSavedNotesFlash(prev => {
        const next = new Set(prev);
        next.delete(lenderId);
        return next;
      });
    }, 1500);
    
    // Log activity for lender notes update (fire-and-forget)
    logActivity('lender_notes_updated', `${lender?.name} notes updated`, {
      lender_name: lender?.name,
    });
    
    toast({
      title: "Note saved",
      description: "Your note has been saved successfully.",
    });
  }, [deal?.lenders, updateLenderInDb, logActivity, withSavingAsync]);

  /** One-click approval of an AI-drafted pass: saves the note AND moves the funding source to Passed. */
  const approveAiPass = useCallback(async (lenderId: string, notes: string, passReasonLabels: string[] = []) => {
    const lender = deal?.lenders?.find(l => l.id === lenderId);
    const passedStage = configuredStages.find(s => s.id === 'passed') || configuredStages.find(s => s.group === 'passed');
    if (!lender || !passedStage) throw new Error('No Passed stage configured');
    const oldStage = configuredStages.find(s => s.id === lender.stage);
    setLastLenderChange({ lenderId, previousStage: lender.stage, previousTrackingStatus: lender.trackingStatus || 'active', previousPassReason: lender.passReason, lenderName: lender.name });
    const passReasonStr = passReasonLabels.join(', ');
    await updateLenderInDb(lenderId, { stage: passedStage.id, trackingStatus: 'passed', passReason: passReasonStr || null, notes });
    setDeal(prev => prev ? { ...prev, lenders: prev.lenders?.map(l => l.id === lenderId ? { ...l, stage: passedStage.id as any, trackingStatus: 'passed' as DealLender['trackingStatus'], passReason: passReasonStr || undefined, notes, updatedAt: new Date().toISOString() } : l) } : prev);
    logActivity('lender_stage_change', `${lender.name} stage changed`, { lender_id: lender.id, lender_name: lender.name, from: oldStage?.label || lender.stage, to: passedStage.label, status_note: notes, pass_reason: passReasonStr || null, source: 'ai_draft_approval' });
    toast({
      title: 'Marked as Passed',
      description: `${lender.name} moved to ${passedStage.label}${passReasonStr ? ` — ${passReasonStr}` : ''}`,
      action: (<Button variant="outline" size="sm" onClick={() => undoLenderChange(lenderId, lender.stage, lender.trackingStatus || 'active', lender.passReason)}>Undo</Button>),
    });
  }, [deal?.lenders, configuredStages, updateLenderInDb, logActivity]);

  const updateLenderGroup = useCallback((lenderId: string, newGroup: StageGroup, passReason?: string, passNote?: string) => {
    // Find the first stage in the target group (may not exist for groups like 'excluded')
    const targetStage = configuredStages.find(s => s.group === newGroup);
    
    // Get lender info for activity log and undo
    const lender = deal?.lenders?.find(l => l.id === lenderId);
    const oldStage = lender?.stage ? configuredStages.find(s => s.id === lender.stage) : undefined;
    
    // Store previous state for undo
    if (lender) {
      setLastLenderChange({
        lenderId,
        previousStage: lender.stage,
        previousTrackingStatus: lender.trackingStatus || 'active',
        previousPassReason: lender.passReason,
        lenderName: lender.name,
      });
    }
    
    // Clear from failed saves if retrying
    setFailedLenderSaves(prev => {
      const next = new Set(prev);
      next.delete(lenderId);
      return next;
    });
    
    // Build auto-note for passed/not-a-fit lenders
    const autoNote = newGroup === 'passed' && passReason
      ? composePassNote({ labels: [passReason], otherNote: passNote })
      : undefined;

    // Require a status note on all non-passed stage changes.
    // 'passed' already collects a reason via its own dialog and generates autoNote.
    if (newGroup !== 'passed' && lender) {
      setPendingStageNoteChange({
        lenderId,
        lenderName: lender.name,
        fromLabel: oldStage?.label || lender.stage || '—',
        toLabel: targetStage?.label || newGroup,
        apply: (statusNote: string) => {
          const notesToSave = statusNote.trim();
          withSavingAsync(`lender-stage-${lenderId}`, async () => {
            try {
              await updateLenderInDb(lenderId, {
                ...(targetStage ? { stage: targetStage.id } : {}),
                trackingStatus: newGroup,
                passReason: null,
                notes: notesToSave,
              });
            } catch (err) {
              setFailedLenderSaves(prev => new Set(prev).add(lenderId));
              throw err;
            }
          });
          logActivity('lender_stage_change', `${lender.name} stage changed`, {
            lender_id: lender.id,
            lender_name: lender.name,
            from: oldStage?.label || lender.stage,
            to: targetStage?.label || newGroup,
            status_note: notesToSave,
          });
          setDeal(prev => {
            if (!prev) return prev;
            const updatedLenders = prev.lenders?.map(l =>
              l.id === lenderId
                ? { ...l, ...(targetStage ? { stage: targetStage.id as any } : {}), trackingStatus: newGroup, passReason: undefined, notes: notesToSave, updatedAt: new Date().toISOString() }
                : l,
            );
            return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
          });
          toast({
            title: 'Stage updated',
            description: `${lender.name} moved to ${targetStage?.label || newGroup}`,
            action: (
              <Button
                variant="outline"
                size="sm"
                onClick={() => undoLenderChange(lenderId, lender.stage, lender.trackingStatus || 'active', lender.passReason)}
              >
                Undo
              </Button>
            ),
          });
        },
      });
      return;
    }

    // Persist to database with loading indicator
    withSavingAsync(`lender-stage-${lenderId}`, async () => {
      try {
        await updateLenderInDb(lenderId, { 
          ...(targetStage ? { stage: targetStage.id } : {}),
          trackingStatus: newGroup,
          passReason: newGroup === 'passed' ? (passReason || null) : null,
          ...(autoNote ? { notes: autoNote } : {}),
        });
      } catch (err) {
        // Mark as failed for retry UI
        setFailedLenderSaves(prev => new Set(prev).add(lenderId));
        throw err;
      }
    });
    
    // Log activity (fire-and-forget)
    if (lender) {
      logActivity('lender_stage_change', `${lender.name} stage changed`, {
        lender_id: lender.id,
        lender_name: lender.name,
        from: oldStage?.label || lender.stage,
        to: targetStage?.label || newGroup,
      });
    }
    
    // Optimistically update local state
    setDeal(prev => {
      if (!prev) return prev;
      const updatedLenders = prev.lenders?.map(l => 
        l.id === lenderId 
          ? { ...l, ...(targetStage ? { stage: targetStage.id as any } : {}), trackingStatus: newGroup, passReason: newGroup === 'passed' ? passReason : undefined, updatedAt: new Date().toISOString() } 
          : l
      );
      return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
    });
    
    // Show undo toast for non-passed changes (passed has its own dialog)
    if (lender && newGroup !== 'passed') {
      toast({
        title: "Stage updated",
        description: `${lender.name} moved to ${targetStage.label}`,
        action: (
          <Button
            variant="outline"
            size="sm"
            onClick={() => undoLenderChange(lenderId, lender.stage, lender.trackingStatus || 'active', lender.passReason)}
          >
            Undo
          </Button>
        ),
      });
    }
  }, [configuredStages, updateLenderInDb, deal?.lenders, logActivity, withSavingAsync]);

  /**
   * Move a lender to a *specific* stage (not just "first stage in group").
   * Used by the Lenders Kanban which groups columns by stage. We derive the
   * tracking-status group from the target stage so the existing group-based
   * UI and filters stay in sync.
   */
  const updateLenderStageDirect = useCallback((lenderId: string, newStageId: string, passReason?: string, passNote?: string) => {
    const targetStage = configuredStages.find(s => s.id === newStageId);
    if (!targetStage) return;
    const lender = deal?.lenders?.find(l => l.id === lenderId);
    const oldStage = lender?.stage ? configuredStages.find(s => s.id === lender.stage) : undefined;
    const newGroup = targetStage.group as StageGroup;

    if (lender) {
      setLastLenderChange({
        lenderId,
        previousStage: lender.stage,
        previousTrackingStatus: lender.trackingStatus || 'active',
        previousPassReason: lender.passReason,
        lenderName: lender.name,
      });
    }

    setFailedLenderSaves(prev => {
      const next = new Set(prev);
      next.delete(lenderId);
      return next;
    });

    const autoNote = newGroup === 'passed' && passReason
      ? composePassNote({ labels: [passReason], otherNote: passNote })
      : undefined;

    // No-op if stage hasn't actually changed
    if (lender && lender.stage === newStageId) return;

    // Require a status note on non-passed stage transitions
    if (newGroup !== 'passed' && lender) {
      setPendingStageNoteChange({
        lenderId,
        lenderName: lender.name,
        fromLabel: oldStage?.label || lender.stage || '—',
        toLabel: targetStage.label,
        apply: (statusNote: string) => {
          const notesToSave = statusNote.trim();
          withSavingAsync(`lender-stage-${lenderId}`, async () => {
            try {
              await updateLenderInDb(lenderId, {
                stage: targetStage.id,
                trackingStatus: newGroup,
                passReason: null,
                notes: notesToSave,
              });
            } catch (err) {
              setFailedLenderSaves(prev => new Set(prev).add(lenderId));
              throw err;
            }
          });
          logActivity('lender_stage_change', `${lender.name} stage changed`, {
            lender_id: lender.id,
            lender_name: lender.name,
            from: oldStage?.label || lender.stage,
            to: targetStage.label,
            status_note: notesToSave,
          });
          setDeal(prev => {
            if (!prev) return prev;
            const updatedLenders = prev.lenders?.map(l =>
              l.id === lenderId
                ? { ...l, stage: targetStage.id as any, trackingStatus: newGroup, passReason: undefined, notes: notesToSave, updatedAt: new Date().toISOString() }
                : l,
            );
            return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
          });
          toast({
            title: 'Stage updated',
            description: `${lender.name} moved to ${targetStage.label}`,
            action: (
              <Button
                variant="outline"
                size="sm"
                onClick={() => undoLenderChange(lenderId, lender.stage, lender.trackingStatus || 'active', lender.passReason)}
              >
                Undo
              </Button>
            ),
          });
        },
      });
      return;
    }

    withSavingAsync(`lender-stage-${lenderId}`, async () => {
      try {
        await updateLenderInDb(lenderId, {
          stage: targetStage.id,
          trackingStatus: newGroup,
          passReason: newGroup === 'passed' ? (passReason || null) : null,
          ...(autoNote ? { notes: autoNote } : {}),
        });
      } catch (err) {
        setFailedLenderSaves(prev => new Set(prev).add(lenderId));
        throw err;
      }
    });

    if (lender) {
      logActivity('lender_stage_change', `${lender.name} stage changed`, {
        lender_id: lender.id,
        lender_name: lender.name,
        from: oldStage?.label || lender.stage,
        to: targetStage.label,
      });
    }

    setDeal(prev => {
      if (!prev) return prev;
      const updatedLenders = prev.lenders?.map(l =>
        l.id === lenderId
          ? { ...l, stage: targetStage.id as any, trackingStatus: newGroup, passReason: newGroup === 'passed' ? passReason : undefined, updatedAt: new Date().toISOString() }
          : l,
      );
      return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
    });

    if (lender && newGroup !== 'passed') {
      toast({
        title: 'Stage updated',
        description: `${lender.name} moved to ${targetStage.label}`,
        action: (
          <Button
            variant="outline"
            size="sm"
            onClick={() => undoLenderChange(lenderId, lender.stage, lender.trackingStatus || 'active', lender.passReason)}
          >
            Undo
          </Button>
        ),
      });
    }
  }, [configuredStages, updateLenderInDb, deal?.lenders, logActivity, withSavingAsync]);

  const undoLenderChange = useCallback((lenderId: string, previousStage: string, previousTrackingStatus: string, previousPassReason?: string) => {
    // Persist undo to database
    withSavingAsync(`lender-stage-${lenderId}`, async () => {
      await updateLenderInDb(lenderId, { 
        stage: previousStage, 
        trackingStatus: previousTrackingStatus as StageGroup,
        passReason: previousPassReason || null 
      });
    });
    
    // Update local state
    setDeal(prev => {
      if (!prev) return prev;
      const updatedLenders = prev.lenders?.map(l => 
        l.id === lenderId 
          ? { ...l, stage: previousStage as any, trackingStatus: previousTrackingStatus as any, passReason: previousPassReason, updatedAt: new Date().toISOString() } 
          : l
      );
      return { ...prev, lenders: updatedLenders, updatedAt: new Date().toISOString() };
    });
    
    setLastLenderChange(null);
    
    toast({
      title: "Change undone",
      description: "Lender stage has been reverted.",
    });
  }, [updateLenderInDb, withSavingAsync]);

  const retryLenderSave = useCallback((lenderId: string) => {
    const lender = deal?.lenders?.find(l => l.id === lenderId);
    if (!lender) return;
    
    // Retry the current state
    setFailedLenderSaves(prev => {
      const next = new Set(prev);
      next.delete(lenderId);
      return next;
    });
    
    withSavingAsync(`lender-stage-${lenderId}`, async () => {
      try {
        await updateLenderInDb(lenderId, { 
          stage: lender.stage, 
          trackingStatus: lender.trackingStatus,
          passReason: lender.passReason || null 
        });
      } catch (err) {
        setFailedLenderSaves(prev => new Set(prev).add(lenderId));
        throw err;
      }
    });
  }, [deal?.lenders, updateLenderInDb, withSavingAsync]);

  const addMilestone = useCallback(async (milestone: Omit<DealMilestone, 'id'>) => {
    if (!deal) return;
    const newMilestone = await addMilestoneToDb(milestone);
    if (newMilestone) {
      toast({
        title: "Milestone added",
        description: `"${milestone.title}" has been added.`,
      });
    }
  }, [deal, addMilestoneToDb]);

  const updateMilestone = useCallback(async (id: string, updates: Partial<DealMilestone>) => {
    await updateMilestoneInDb(id, updates);
  }, [updateMilestoneInDb]);

  // Helper to check if Term Sheet Received milestone should be prompted for completion
  const checkTermSheetMilestone = useCallback((lenderName: string) => {
    // Find "Term Sheet Received" milestone that's not completed
    const termSheetMilestone = dbMilestones.find(
      m => m.title.toLowerCase().includes('term sheet') && 
           m.title.toLowerCase().includes('received') && 
           !m.completed
    );
    
    if (termSheetMilestone) {
      setPendingTermSheetMilestone({
        milestoneId: termSheetMilestone.id,
        milestoneTitle: termSheetMilestone.title,
        lenderName,
      });
      setTermSheetMilestoneDialogOpen(true);
    }
  }, [dbMilestones]);

  const deleteMilestone = useCallback(async (id: string) => {
    const success = await deleteMilestoneFromDb(id);
    if (success) {
      toast({
        title: "Milestone deleted",
      });
    }
  }, [deleteMilestoneFromDb]);

  const addOutstandingItem = useCallback(async (text: string, requestedBy: string[]) => {
    await addOutstandingItemDb(text, requestedBy);
    
    // Log activity for adding requested item
    logActivity('requested_item_added', `Requested item added: "${text}"`, {
      item_text: text,
      requested_by: requestedBy.join(', ') || 'None',
    });
    
    toast({
      title: "Item added",
    });
  }, [logActivity, addOutstandingItemDb]);

  const updateOutstandingItem = useCallback(async (id: string, updates: Partial<OutstandingItem>) => {
    // Get the original item for activity logging before updating
    const originalItem = outstandingItems.find(item => item.id === id);
    
    // Log activity for significant status changes
    if (originalItem) {
      if (updates.received !== undefined && updates.received !== originalItem.received) {
        logActivity('requested_item_updated', `Requested item "${originalItem.text}" marked as ${updates.received ? 'received' : 'not received'}`, {
          item_text: originalItem.text,
          status: updates.received ? 'received' : 'not received',
        });
      }
      if (updates.approved !== undefined && updates.approved !== originalItem.approved) {
        logActivity('requested_item_updated', `Requested item "${originalItem.text}" marked as ${updates.approved ? 'approved' : 'not approved'}`, {
          item_text: originalItem.text,
          status: updates.approved ? 'approved' : 'not approved',
        });
      }
      if (updates.deliveredToLenders !== undefined && JSON.stringify(updates.deliveredToLenders) !== JSON.stringify(originalItem.deliveredToLenders)) {
        const newDeliveries = updates.deliveredToLenders.filter(l => !originalItem.deliveredToLenders.includes(l));
        if (newDeliveries.length > 0) {
          logActivity('requested_item_updated', `Requested item "${originalItem.text}" delivered to ${newDeliveries.join(', ')}`, {
            item_text: originalItem.text,
            delivered_to: newDeliveries.join(', '),
          });
        }
      }
      if (updates.text !== undefined && updates.text !== originalItem.text) {
        logActivity('requested_item_updated', `Requested item updated: "${updates.text}"`, {
          old_text: originalItem.text,
          new_text: updates.text,
        });
      }
    }
    
    await updateOutstandingItemDb(id, updates);
  }, [logActivity, outstandingItems, updateOutstandingItemDb]);

  const deleteOutstandingItem = useCallback(async (id: string) => {
    await deleteOutstandingItemDb(id);
    toast({
      title: "Item removed",
    });
  }, [deleteOutstandingItemDb]);

  const getTimeAgoData = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    
    const minutes = differenceInMinutes(now, date);
    const hours = differenceInHours(now, date);
    const days = differenceInDays(now, date);
    const weeks = differenceInWeeks(now, date);
    
    let text: string;
    let highlightClass = '';
    
    if (minutes < 60) {
      text = `${minutes} Min. Ago`;
    } else if (hours < 24) {
      text = `${hours} Hours Ago`;
    } else if (days < 7) {
      text = `${days} Days Ago`;
      if (days > 3) {
        highlightClass = 'bg-warning/20 px-1.5 py-0.5 rounded';
      }
    } else if (days <= 30) {
      text = `${weeks} Weeks Ago`;
      highlightClass = 'bg-destructive/20 px-1.5 py-0.5 rounded';
    } else {
      text = 'Over 30 Days';
      highlightClass = 'bg-destructive/20 px-1.5 py-0.5 rounded';
    }
    
    return { text, highlightClass };
  };

  // Prefer the status-note timestamp so the header's "X Min. Ago" reflects
  // when the note was last edited, not the deal's generic updated_at.
  const timeAgoData = deal
    ? getTimeAgoData(deal.notesUpdatedAt || deal.updatedAt)
    : { text: '', highlightClass: '' };

  // Calculate stale lenders for notification banner
  const staleLendersInfo = useMemo(() => {
    if (!deal?.lenders) return null;
    if (!isPostSubmissionDealStage(deal.stage)) return null;
    const yellowThreshold = preferences.lenderUpdateYellowDays;
    const now = new Date();
    let staleLenderCount = 0;
    let maxDays = 0;
    
    deal.lenders.forEach(lender => {
      if (lender.trackingStatus === 'active' && lender.updatedAt) {
        const daysSinceUpdate = differenceInDays(now, new Date(lender.updatedAt));
        if (daysSinceUpdate >= yellowThreshold) {
          staleLenderCount++;
          maxDays = Math.max(maxDays, daysSinceUpdate);
        }
      }
    });
    
    if (staleLenderCount === 0) return null;
    return { count: staleLenderCount, maxDays };
  }, [deal?.lenders, preferences.lenderUpdateYellowDays]);

  // Check if notification is dismissed for this deal
  const [isDealNotificationDismissed, setIsDealNotificationDismissed] = useState(() => {
    if (!deal) return false;
    try {
      const stored = localStorage.getItem('dismissedNotifications');
      if (stored) {
        const dismissed = JSON.parse(stored);
        const dismissedAt = dismissed[deal.id];
        return dismissedAt && (Date.now() - dismissedAt) < 24 * 60 * 60 * 1000;
      }
    } catch {}
    return false;
  });

  const handleDismissNotification = useCallback(() => {
    if (!deal) return;
    try {
      const stored = localStorage.getItem('dismissedNotifications');
      const dismissed = stored ? JSON.parse(stored) : {};
      dismissed[deal.id] = Date.now();
      localStorage.setItem('dismissedNotifications', JSON.stringify(dismissed));
      setIsDealNotificationDismissed(true);
    } catch {}
  }, [deal?.id]);

  // Show loading state only for the initial load.
  // During background refetches (e.g., realtime events), keep the page rendered to avoid a full-page "refresh".
  if ((isDealsLoading || naitiveFallbackLoading) && !deal) {
    return (
      <div className="bg-transparent min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground">Loading deal...</p>
        </div>
      </div>
    );
  }

  if (!deal) {
    return (
      <div className="bg-transparent">
        <main className="container mx-auto max-w-5xl px-4 py-8">
          <div className="text-center">
            <h1 className="text-2xl font-semibold bg-brand-gradient bg-clip-text text-transparent dark:bg-none dark:text-white mb-4">Deal Not Found</h1>
            <Button variant="gradient" asChild>
              <Link to="/dashboard">Back to Dashboard</Link>
            </Button>
          </div>
        </main>
      </div>
    );
  }

  // Defensive fallbacks: when AI updates the stage/status to a value that
  // isn't in the standard config map (e.g. a naitive-pipeline stage), or
  // during a brief mid-refetch state, these lookups can return undefined
  // and crash the page on `.badgeColor` / `.label` access.
  const stageConfig = STAGE_CONFIG[deal.stage] ?? { label: String(deal.stage ?? 'Unknown'), color: 'bg-muted' };
  const statusConfig = STATUS_CONFIG[deal.status as DealStatus] ?? { label: String(deal.status ?? 'Unknown'), dotColor: 'bg-muted', badgeColor: 'bg-muted' };

  const formatValue = (value: number) => isFinServDeal ? formatFinServUSD(value) : formatCurrencyValue(value);

  const formatFee = (value: number) => formatCurrencyValue(value);

  // Format number with commas for display in inputs (using shared utility)
  const formatWithCommas = (value: number | undefined): string => {
    return formatCurrencyInputValue(value);
  };

  // Parse currency string (with commas) to number (using shared utility)
  const parseCurrencyInput = (valueStr: string): number | undefined => {
    return parseCurrencyInputValue(valueStr);
  };

  const parseValue = (valueStr: string): number => {
    const upperStr = valueStr.toUpperCase();
    const cleaned = valueStr.replace(/[^0-9.]/g, '');
    const numValue = parseFloat(cleaned) || 0;
    
    // If the string contains MM, it's already in millions
    if (upperStr.includes('MM') || upperStr.includes('M')) {
      return numValue * 1000000;
    }
    // If the string contains K, it's in thousands
    if (upperStr.includes('K')) {
      return numValue * 1000;
    }
    // If the number is >= 1000, assume it's the actual value (e.g., 15000000)
    if (numValue >= 1000) {
      return numValue;
    }
    // Otherwise assume it's in millions (e.g., typing "15" means $15M)
    return numValue * 1000000;
  };

  // Fields that should log activity (significant changes only)
  const ACTIVITY_LOG_FIELDS: (keyof Deal)[] = ['status', 'stage', 'value', 'manager', 'dealOwner', 'engagementType', 'exclusivity', 'dealTypes', 'mrr' as keyof Deal];
  
  /** Says why and returns true when the change breaks the closing-date rule (the database enforces it too). */
  const refusedForClosingDate = (change: Partial<Deal>): boolean => {
    const refused = deal ? closingDateBlockMessage(pipelines, deal, change) : null;
    if (!refused) return false;
    toast({ title: refused, variant: 'destructive' });
    return true;
  };

  /** `extra` saves further fields in the same write (a pipeline move and its stage). */
  const updateDeal = (field: keyof Deal, value: string | number | string[] | boolean | Referrer | null | undefined, extra?: Partial<Deal>) => {
    // Refuse before anything is shown or logged as changed.
    const change = { ...extra, [field]: value } as Partial<Deal>;
    if ((field === 'stage' || field === 'closingDate') && refusedForClosingDate(change)) return;
    setDeal(prev => {
      if (!prev) return prev;
      // Save current state to history before updating
      setEditHistory(history => [...history, { deal: prev, field, timestamp: new Date() }]);
      const syncedPatch = syncFinServValuePatch(change, prev);
      const updated = { ...prev, ...syncedPatch, updatedAt: new Date().toISOString() };

      // Total Fee is a Postgres generated column:
      //   total_fee = greatest(value * success_fee_percent / 100, success_fee_minimum)
      // Recompute locally via the shared helper so the UI stays in sync
      // until the next refetch.
      if (updated.dealClass === 'distressed') {
        // Distressed Debt: Our Fee × Expected Price (else Lender Credit Bid), never Total Claim.
        if (field === 'successFeePercent' || (field as string) === 'ddExpectedPrice' || (field as string) === 'ddCreditBid') {
          updated.totalFee = distressedExpectedFee(updated.successFeePercent, updated.ddExpectedPrice, updated.ddCreditBid) ?? 0;
        }
      } else if (field === 'successFeePercent' || field === 'value' || field === 'successFeeMinimum') {
        const dealValue = field === 'value' ? (value as number | undefined) : prev.value;
        const successPercent = field === 'successFeePercent' ? (value as number | undefined) : prev.successFeePercent;
        updated.totalFee = agreementTotalFee(dealValue, successPercent, updated.successFeeMinimum);
      }

      // FinServ deals derive their displayed pipeline-card amount and the
      // dashboard's per-stage Value / Weighted Value totals from
      // `deal.value`. Mirror MRR + One-Time Revenue into `value` locally so
      // the modal, card, and dashboard all reflect the edit instantly —
      // the same mirror is applied in useDealsDatabase.updateDeal so the
      // database row stays in sync.
      // Log activity only for significant changes (not every keystroke for text fields)
      const oldValue = prev[field];
      if (ACTIVITY_LOG_FIELDS.includes(field) && oldValue !== value) {
        if (field === 'status' || field === 'stage') {
          logActivity(
            field === 'status' ? 'status_change' : 'stage_change',
            `${field.charAt(0).toUpperCase() + field.slice(1)} changed`,
            { from: String(oldValue), to: String(value) }
          );
          
          // Show toast confirmation for stage changes
          if (field === 'stage') {
            const oldStageLabel = dealStages.find(s => s.id === String(oldValue))?.label || String(oldValue);
            const newStageLabel = dealStages.find(s => s.id === String(value))?.label || String(value);
            toast({
              title: "Stage updated",
              description: `Changed from "${oldStageLabel}" to "${newStageLabel}"`,
            });
          }
        } else if (field === 'value') {
          logActivity('value_updated', `Deal value updated`, { 
            field,
            oldValue: String(oldValue), 
            newValue: String(value) 
          });
        } else if (field === 'mrr') {
          const oldNum = Number(oldValue ?? 0) || 0;
          const newNum = Number(value ?? 0) || 0;
          const delta = newNum - oldNum;
          const deltaPct = oldNum !== 0 ? (delta / oldNum) * 100 : null;
          const isExpansion = delta > 0;
          const isContraction = delta < 0;
          const activityType = isExpansion
            ? 'mrr_expansion'
            : isContraction
              ? 'mrr_contraction'
              : 'deal_updated';
          const fmt = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
          const label = isExpansion ? 'Expansion' : isContraction ? 'Contraction' : 'MRR updated';
          const description = isExpansion || isContraction
            ? `MRR ${label}: ${fmt(oldNum)} → ${fmt(newNum)} (${delta > 0 ? '+' : ''}${fmt(delta)}${deltaPct !== null ? `, ${delta > 0 ? '+' : ''}${deltaPct.toFixed(1)}%` : ''})`
            : `MRR updated`;
          logActivity(activityType, description, {
            field: 'mrr',
            oldValue: String(oldNum),
            newValue: String(newNum),
            delta,
            deltaPct,
            changeType: isExpansion ? 'expansion' : isContraction ? 'contraction' : 'unchanged',
          });
        } else {
          logActivity('deal_updated', `${field.charAt(0).toUpperCase() + field.slice(1)} updated`, { 
            field,
            oldValue: oldValue !== undefined ? String(oldValue) : undefined,
            newValue: value !== undefined ? String(value) : undefined,
          });
        }
      }
      
      // Log activity for lender information updates (substage, stage changes via inline edit)
      if (field === 'lenders' && Array.isArray(value) && prev.lenders && value.length > 0 && typeof value[0] === 'object') {
        const newLenders = value as unknown as DealLender[];
        prev.lenders.forEach((oldLender) => {
          const newLender = newLenders.find(l => l.id === oldLender.id);
          if (newLender) {
            // Log substage changes
            if (oldLender.substage !== newLender.substage) {
              const oldLabel = oldLender.substage ? (configuredSubstages.find(s => s.id === oldLender.substage)?.label || oldLender.substage) : 'None';
              const newLabel = newLender.substage ? (configuredSubstages.find(s => s.id === newLender.substage)?.label || newLender.substage) : 'None';
              logActivity('lender_substage_change', `${newLender.name} milestone changed`, {
                lender_id: newLender.id,
                lender_name: newLender.name,
                from: oldLabel,
                to: newLabel,
              });
            }
            // Log stage changes (if done via inline select, not updateLenderGroup)
            if (oldLender.stage !== newLender.stage) {
              const oldStageLabel = configuredStages.find(s => s.id === oldLender.stage)?.label || oldLender.stage;
              const newStageLabel = configuredStages.find(s => s.id === newLender.stage)?.label || newLender.stage;
              logActivity('lender_stage_change', `${newLender.name} stage changed`, {
                lender_id: newLender.id,
                lender_name: newLender.name,
                from: oldStageLabel,
                to: newStageLabel,
              });
            }
          }
        });
      }
      
      // Persist to database with loading indicator
      withSavingAsync(`deal-${field}`, async () => {
        const patch: Partial<Deal> = syncFinServValuePatch(change, prev);
        await updateDealInDb(prev.id, patch);
      });
      
      return updated;
    });
  };

  const handleUndo = () => {
    if (editHistory.length === 0) return;
    
    const lastEdit = editHistory[editHistory.length - 1];
    setDeal(lastEdit.deal);
    setEditHistory(history => history.slice(0, -1));
    
    toast({
      title: "Change undone",
      description: `Reverted ${lastEdit.field} to previous value.`,
    });
  };

  // Deal Memo / Create Task / Status Report / Export cluster. Rendered in the
  // header card by default, or beneath the Ask AI bar in the context-rail layout.
  const dealMemoButton = (!isSimplifiedDeal && companyFeatures.deal_memo_enabled && hasPageAccess('deal_memo')) ? (
    <Suspense fallback={null}>
      <DealMemoDialog dealId={deal.id} companyName={deal.company} dealNarrative={deal.narrative} onGoToDataRoom={() => handleTabChange('data-room')} />
    </Suspense>
  ) : null;

  // Status note column. In the context-rail layout this is rendered directly
  // beneath the deal name (above the status/stage selectors) at 50% width;
  // otherwise it stays inside the header card.
  const statusNoteColumn = (
                <div className="relative w-full flex flex-col gap-0">
                   <div className="relative flex items-start gap-2 status-note-2rows">
                    <StaleStatusNudge
                      deal={deal}
                      onSave={(value) => {
                        const oldNotes = deal.notes || '';
                        updateDeal('notes', value);
                        if (oldNotes && oldNotes.trim() && oldNotes !== '<p></p>' && value !== oldNotes) {
                          addStatusNote(oldNotes.trim());
                        }
                      }}
                    />
                    <div className="flex-1 min-w-0 flex flex-col gap-0">
                    <div className="flex items-stretch gap-1">
                    <div className="relative flex-1 min-w-0 status-note-editor">
                    <RichTextInlineEdit
                      value={deal.notes || ''}
                      onSave={(value) => {
                        const oldNotes = deal.notes || '';
                        updateDeal('notes', value);
                        if (oldNotes && oldNotes.trim() && oldNotes !== '<p></p>' && value !== oldNotes) {
                          addStatusNote(oldNotes.trim());
                        }
                      }}
                      onExplicitSave={(value) => {
                        const oldMentions = extractMentionsFromHtml(deal.notes || '');
                        const allMentions = extractMentionsFromHtml(value);
                        const oldIds = new Set(oldMentions.map(m => m.id));
                        const freshMentions = allMentions.filter(m => !oldIds.has(m.id));
                        if (freshMentions.length > 0) {
                          setMentionTaskUsers(freshMentions);
                          setMentionNoteContext(value);
                          setIsTaskDialogOpen(true);
                        }
                      }}
                      placeholder="Click to add status notes..."
                      displayClassName="text-[14.4px] leading-[1.45] text-white"
                      autoSave
                      autoSaveDelay={1500}
                      mentionUsers={mentionUsers}
                    />
                    </div>
                    <div className="shrink-0 self-stretch flex flex-col items-center justify-between gap-1">
                      <DraftAiStatusButton
                        dealId={deal.id}
                        onApply={(text) => {
                          const oldNotes = deal.notes || '';
                          const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                          updateDeal('notes', `<p>${safe}</p>`);
                          if (oldNotes && oldNotes.trim() && oldNotes !== '<p></p>') addStatusNote(oldNotes.trim());
                        }}
                      />
                      <StatusHistoryPopover statusNotes={statusNotes} onDeleteNote={deleteStatusNote} />
                    </div>
                    {!isSimplifiedDeal && !isNaitiveDeal && !isProjectsDeal && widgetVis.hoursFees && (
                      <div className="shrink-0 w-[35%] flex justify-center pl-6">
                        <div className="w-[150px]">
                          <DealHoursFeesCard compact deal={deal} updateDeal={(field, value) => updateDeal(field as any, value)} onHoursChanged={() => { void refreshDeals?.(); }} />
                        </div>
                      </div>
                    )}
                    </div>
                    {deal.notesUpdatedAt && (
                    <div className={cn("pointer-events-none relative flex h-6 -mt-6 items-center justify-end", !isSimplifiedDeal && !isNaitiveDeal && !isProjectsDeal && widgetVis.hoursFees ? "mr-[calc(35%+54px)]" : "mr-[22px]")}>
                        <p className="whitespace-nowrap text-right text-xs leading-none text-muted-foreground/70">
                          Last updated {format(new Date(deal.notesUpdatedAt), 'MMM d, yyyy')}
                        </p>
                    </div>
                    )}
                    </div>
                  </div>
                </div>
  );

  const renderDealActionCluster = (asWidget: boolean) => (
    <div className={cn(asWidget ? "grid grid-flow-col auto-cols-fr items-stretch gap-2 w-full h-full deal-actions-grid" : "flex flex-wrap items-center gap-2 w-full")}>
      {dealMemoButton}
      {hasNaitivePipelineAccess && <EmailPromptCenterButton dealId={id!} dealName={deal?.company} contactEmail={(deal as any)?.contactEmail ?? null} />}
      {widgetVis.statusReport && (() => {
        const statusReportButton = (
          <Button
            variant="outline"
            aria-label="Status Report"
            onClick={openStatusReport}
            className="relative h-8 gap-2 transition-colors duration-200 hover:border-[hsl(292,46%,72%)]/60"
          >
            <FileText className="h-4 w-4" />
            <span className="text-sm">Status Report</span>
          </Button>
        );
        return statusReportGrayed ? <GrayedOut when>{statusReportButton}</GrayedOut> : (
          <Tooltip>
            <TooltipTrigger asChild>{statusReportButton}</TooltipTrigger>
            <TooltipContent side="bottom">Status Report</TooltipContent>
          </Tooltip>
        );
      })()}
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" aria-label="Export" className="relative h-8 gap-2 transition-colors duration-200 hover:border-[hsl(292,46%,72%)]/60">
                <Download className="h-4 w-4" />
                <span className="text-sm">Export</span>
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">Export</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="">
          <DropdownMenuItem onClick={() => {
            exportDealToCSV(deal);
            toast({ title: "CSV exported", description: "Deal data exported to CSV file." });
          }}>
            <FileText className="h-4 w-4 mr-2" />
            Export as CSV
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => {
            exportDealToPDF(deal);
            toast({ title: "PDF exported", description: "Deal report exported to PDF." });
          }}>
            <FileText className="h-4 w-4 mr-2" />
            Export as PDF
          </DropdownMenuItem>
          <DropdownMenuItem onClick={async () => {
            await exportDealToWord(deal);
            toast({ title: "Word document exported", description: "Deal report exported to Word document." });
          }}>
            <FileText className="h-4 w-4 mr-2" />
            Export as Word
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label="Open notes"
            onClick={() => setNotesDialogOpen(true)}
            className="relative h-8 gap-2 transition-colors duration-200 hover:border-[hsl(292,46%,72%)]/60"
          >
            <StickyNote className="h-4 w-4" />
            <span className="text-sm">Notes</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Notes</TooltipContent>
      </Tooltip>
      {!asWidget && dealWidgetSettings}
    </div>
  );
  const dealWidgetSettings = (isAdmin || isCompanyAdmin) ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              aria-label="Widget visibility settings"
              className="ml-auto h-8 w-8 p-0 transition-colors duration-200 hover:border-[hsl(292,46%,72%)]/60"
            >
              <GearIcon className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-3">
            <div className="text-sm font-medium mb-1">Show on deals</div>
            <p className="text-xs text-muted-foreground mb-3">Drag or use arrows to reorder. Widgets fill the left and right columns in this order. Applies to everyone in your account.</p>
            <DealWidgetOrderList
              order={widgetOrder}
              onReorder={(next) => { void setWidgetOrder(next); }}
              renderToggle={(key) => (
                <WidgetSwitch
                  checked={widgetVis[key]}
                  onCheckedChange={(v) => { void setWidgetVisible(key, v); }}
                />
              )}
            />
          </PopoverContent>
        </Popover>
  ) : null;
  const dealActionCluster = renderDealActionCluster(false);

  const dealTabsRow = (
            <div className="px-3 pt-1 pb-3 shrink-0">
              <div className="border-b border-[#3a4760] flex items-end gap-2">
                <div className="flex-1 min-w-0">
                    <HintTooltip
                      hint="Use these tabs to navigate a deal: Deal Space for AI insights, Deal Information for key details, Lenders for tracking, Deal Management for tasks, Deal Write Up for the memo, Data Room for documents, and Emails for correspondence."
                      visible={isHintVisible('deal-tabs')}
                      onDismiss={() => dismissHint('deal-tabs')}
                      side="bottom"
                    >
                      <TabsList
                        className="deal-underline-tabs inline-flex h-auto items-end justify-start gap-6 bg-transparent p-0 rounded-none max-w-full overflow-x-auto scrollbar-none"
                        style={{ scrollbarWidth: 'none' }}
                      >
                        <TabsTrigger
                          value="deal-info"
                          className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Deal Space
                        </TabsTrigger>
                        {!isSimplifiedDeal && !isProjectsDeal && (
                          <TabsTrigger
                            value="lenders"
                            className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                          >
                            Funding Sources
                            {deal.lenders && deal.lenders.length > 0 && (
                              <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px]">
                                {deal.lenders.length}
                              </Badge>
                            )}
                          </TabsTrigger>
                        )}
                        {canSeeAnalysisTab && !isSimplifiedDeal && !isProjectsDeal && (
                          <GrayedOut when={analysisGrayed} className="flex-shrink-0">
                            <TabsTrigger
                              value="analysis"
                              className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                            >
                              Analysis
                            </TabsTrigger>
                          </GrayedOut>
                        )}
                        {/* Management tab removed per product decision. */}
                        {false && (
                          <TabsTrigger
                            value="deal-management"
                            className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                          >
                            Management
                            {infoRequestActionCount > 0 && (
                              <Badge variant="destructive" className="notif-count">
                                {infoRequestActionCount}
                              </Badge>
                            )}
                          </TabsTrigger>
                        )}
                        {!isSimplifiedDeal && !isProjectsDeal && hasWriteUpTabAccess && (
                          <TabsTrigger
                            value="deal-writeup"
                            className="relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                          >
                            Write Up
                            <Badge variant="outline" className="ml-1.5 h-4 px-1 text-[9px] font-medium uppercase tracking-wide border-amber-400/40 text-amber-300 bg-amber-400/10">
                              Beta
                            </Badge>
                          </TabsTrigger>
                        )}
                        {(!isSimplifiedDeal || isFinServDeal) && (
                          <TabsTrigger
                            value="data-room"
                            className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                          >
                            Data Room
                            {attachments.length > 0 && (
                              <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px]">
                                {attachments.length}
                              </Badge>
                            )}
                          </TabsTrigger>
                        )}
                        {!isProjectsDeal && (
                        <TabsTrigger
                          value="activity-log"
                          className="gap-1.5 relative whitespace-nowrap flex-shrink-0 px-0 pb-2.5 pt-1 h-auto text-[13px] leading-none rounded-none font-medium text-muted-foreground bg-transparent border-0 border-b-2 border-transparent shadow-none -mb-px hover:text-white transition-colors duration-150 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:border-white"
                        >
                          <History className="h-3.5 w-3.5" />
                          Activity
                        </TabsTrigger>
                        )}
                      </TabsList>
                    </HintTooltip>
                </div>
                {useContextRailLayout && dealWidgetSettings && (
                  <div className="shrink-0 pb-1.5 [&_button]:ml-0 [&_button]:h-7 [&_button]:w-7 [&_button]:border-transparent [&_button]:bg-transparent">{dealWidgetSettings}</div>
                )}
              </div>
            </div>
  );

  const dealInfoWidgetNode = (useContextRailLayout && dealInfoTab === 'deal-info') ? (
    <section className="deal-info-widget deal-info-compact flex min-w-0 flex-col overflow-hidden h-[clamp(340px,calc(100vh-380px),720px)] rounded-lg !border-0 bg-transparent">
      <HiddenScrollArea className="min-h-0 flex-1">
      <DealContextRail
                unframed
                deal={deal}
                compact={dealInfoTab !== 'deal-info'}
                hideIdentity
                hideStatusStage
                measureRef={railMeasureRef}
                ownerOptions={memberOptions}
                hideOwner={!isDealInfoFieldVisible('dealOwner')}
                showManager={isDealInfoFieldVisible('dealManager')}
                lastActivityNode={
                  <DealUpdatesUnified
                    activities={activityLogs}
                    isLoadingActivities={isLoadingActivities}
                    timeAgoText={timeAgoData.text}
                    highlightClass={timeAgoData.highlightClass}
                    statusNotes={statusNotes}
                    onDeleteNote={deleteStatusNote}
                  />
                }
                layout="widget"
                className="lg:w-full lg:static"
                onUpdateField={(field, value) => updateDeal(field as any, value as any)}
              >
                <div ref={setRailPanelSlot} className="w-full" />
              </DealContextRail>
      </HiddenScrollArea>
    </section>
  ) : null;

  return (
    <>
      <Helmet>
        <title>{deal.name} - naitive</title>
        <meta name="description" content={`Deal details for ${deal.name} with ${deal.company}`} />
      </Helmet>
      <div
        key={deal.id}
        className={cn(
          "deal-carousel-viewport",
          "deal-detail-surface",
          isEmbedded && "flex h-full min-h-0 flex-1 flex-col overflow-hidden"
        )}
      >

      {/* Archive Deal Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Archive Deal?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-3">
              <p>
                What would you like to do with <strong>{deal.company}</strong>?
              </p>
              <div className="bg-muted/50 rounded-lg p-3 space-y-2 text-sm">
                <div className="flex items-start gap-2">
                  <Archive className="h-4 w-4 mt-0.5 text-primary" />
                  <div>
                    <span className="font-medium">Archive</span> - Hide from active deals but keep all data. You can restore it later.
                  </div>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel disabled={isDeleting} className="sm:mr-auto">Cancel</AlertDialogCancel>
            {deal.status !== 'archived' && (
              <Button
                variant="outline"
                onClick={handleArchiveDeal}
                disabled={isDeleting}
                className="gap-2"
              >
                <Archive className="h-4 w-4" />
                Archive
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Closing Date Sync Dialog */}
      <AlertDialog open={!!pendingClosingDateSync} onOpenChange={(open) => { if (!open) dismissClosingDateSync(); }}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Update Closing Date?</AlertDialogTitle>
            <AlertDialogDescription>
              Would you like to update the deal's closing date to match the "Closed & Funded" milestone date ({pendingClosingDateSync ? format(new Date(pendingClosingDateSync + 'T00:00:00'), 'MMM d, yyyy') : ''})?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>No</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (pendingClosingDateSync) {
                updateDeal('closingDate', pendingClosingDateSync);
              }
              dismissClosingDateSync();
            }}>
              Yes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* FinServ permanent delete confirmation */}
      <AlertDialog open={isPermanentDeleteOpen} onOpenChange={setIsPermanentDeleteOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Permanently delete this deal?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-3">
              <p>
                You are about to permanently delete{' '}
                <strong className="text-foreground">{deal.company}</strong>. This will
                also remove its projects, outstanding items, and any other
                related records.
              </p>
              <p className="text-destructive font-medium">
                This action cannot be undone.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={async () => {
                await handleDeleteDeal();
                setIsPermanentDeleteOpen(false);
              }}
              disabled={isDeleting}
              className="gap-2"
            >
              <Trash2 className="h-4 w-4" />
              {isDeleting ? 'Deleting…' : 'Delete Deal'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 5th Line only — Status/Stage On Hold mirror confirmation */}
      <AlertDialog open={!!pendingMirror} onOpenChange={(open) => { if (!open) setPendingMirror(null); }}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingMirror?.direction === 'status->stage'
                ? 'Also move Deal Stage to Deal Paused / On Hold?'
                : 'Also move Deal Status to On Hold?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              You changed{' '}
              {pendingMirror?.direction === 'status->stage' ? 'Deal Status to On Hold' : 'Deal Stage to Deal Paused / On Hold'}.
              Would you like to keep the matching field in sync? This will update the second field only after you confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPendingMirror(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (!pendingMirror || !deal) { setPendingMirror(null); return; }
              if (pendingMirror.direction === 'status->stage') {
                updateDeal('stage', isDistressedDeal ? DISTRESSED_ON_HOLD_STAGE_ID : 'on-hold');
                logActivity('deal_updated', 'Deal Stage mirrored to On Hold (user confirmed)', {
                  field: 'stage',
                  newValue: 'on-hold',
                  system_assisted: true,
                  user_confirmed: true,
                  mirrored_from: 'status',
                });
              } else {
                // Mirror path: route through the gate so the note
                // requirement still applies when status is changed
                // programmatically from a stage mirror confirmation.
                void requestStatusChange({
                  dealId: deal.id,
                  dealName: deal.company,
                  currentStatus: deal.status,
                  nextStatus: 'on-hold',
                });
                logActivity('deal_updated', 'Deal Status mirrored to On Hold (user confirmed)', {
                  field: 'status',
                  newValue: 'on-hold',
                  system_assisted: true,
                  user_confirmed: true,
                  mirrored_from: 'stage',
                });
              }
              setPendingMirror(null);
            }}>
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className={cn(
        "bg-transparent relative",
        isEmbedded && "flex-1 flex flex-col min-h-0 w-full overflow-hidden"
      )}>
        <GlobalSaveBar isAnySaving={isAnySaving} />

        <main
          className={
            isEmbedded
              // Inside the deal pop-up: <main> is a non-scrolling flex
              // column shell. The middle TabsContent region is the only
              // scroll owner, and the bottom tab rail is a frozen footer
              // that always remains flush with the modal's bottom edge.
              ? "w-full max-w-none px-[3px] sm:px-[5px] lg:px-2 xl:px-[clamp(10px,0.8vw,24px)] pt-1 pb-0 flex-1 min-h-0 flex flex-col overflow-hidden"
              : "container mx-auto max-w-7xl px-4 py-1 sm:px-6 lg:px-8 overflow-x-hidden"
          }
        >
          {/* Back button, alerts, and undo - side by side. Hidden in
              embedded (overlay) mode — the modal provides its own close
              affordance and we don't want a duplicate route header. */}
          {!isEmbedded && (
          <div className="flex items-center gap-3 mb-1 flex-wrap">
            {dealOrigin ? (
              <Button
                variant="ghost"
                size="sm"
                className="gap-2 shrink-0"
                onClick={handleSmartBack}
                title={dealOrigin.label}
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">{dealOrigin.label}</span>
                <span className="sm:hidden">Back</span>
              </Button>
            ) : (
              <Button variant="ghost" size="sm" className="gap-2 shrink-0" asChild>
                <Link to={isFinServDeal ? "/finserv" : isNaitiveDeal ? "/naitive-pipeline" : "/deals"}>
                  <ArrowLeft className="h-4 w-4" />
                  <span className="hidden sm:inline">Back to Pipeline</span>
                  <span className="sm:hidden">Back</span>
                </Link>
              </Button>
            )}

            {/* Proactive Alert Bar - inline (debt-pipeline only) */}
            {!isSimplifiedDeal && (
              <ProactiveAlertBar 
                deal={deal}
                checklistTotal={allChecklistItems.length}
                checklistComplete={0}
                outstandingItemsCount={outstandingItems.filter(i => !i.received && !i.approved).length}
                infoRequestCount={infoRequestActionCount}
                onNavigate={handleTabChange}
              />
            )}

            <div className="flex items-center gap-2 flex-wrap ml-auto">
              {deal?.id && (
                <FlexVisibilityBadge dealId={deal.id} stage={deal.stage} />
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-foreground"
                    onClick={() => setIsDeleteDialogOpen(true)}
                  >
                    <Archive className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Archive deal</TooltipContent>
              </Tooltip>
              {isFinServDeal && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => setIsPermanentDeleteOpen(true)}
                      aria-label="Delete deal"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Delete deal permanently</TooltipContent>
                </Tooltip>
              )}
              {viewModified && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 border-primary text-primary hover:bg-primary hover:text-primary-foreground"
                  onClick={saveViewPreferences}
                >
                  <Save className="h-4 w-4" />
                  Save View
                </Button>
              )}
              {editHistory.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={handleUndo}
                >
                  <Undo2 className="h-4 w-4" />
                  Undo ({editHistory.length})
                </Button>
              )}
            </div>
          </div>
          )}

          {/* Deal Pulse Dashboard - hidden per user request */}

          {/* Tabs + scroll owner opened ABOVE the Header Card so the
              header card lives inside the scrollable region and scrolls
              away with the body. Only the TabsList footer (sibling, below)
              stays frozen at the modal's bottom edge. */}
          <Tabs
            value={dealInfoTab}
            onValueChange={(v) => handleTabChange(v as 'deal-info' | 'lenders' | 'analysis' | 'deal-management' | 'deal-writeup' | 'data-room' | 'deal-space' | 'communication')}
            className={isEmbedded ? "flex-1 min-h-0 flex flex-col" : undefined}
          >
            <div
              className={cn(
                isEmbedded && "relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain pb-6 deal-popup-scroll"
              )}
              tabIndex={isEmbedded ? 0 : undefined}
              data-deal-modal-scroll-region={isEmbedded ? 'true' : undefined}
            >

          {/* Deal identity header: name + amount pinned to the very top of
              the deal pop-up (moved out of the left context rail). */}
          {useContextRailLayout && (
            <div
              className={cn(
                // ml-3 matches the status note wrapper so the title's first
                // letter on the status note box's left border (ml-3 = 12px).
                "flex flex-row flex-wrap items-baseline gap-x-3 gap-y-1 mt-4 min-w-0 ml-3",
                // Reserve the modal header's navigation zone (prev/next + close)
                // so the deal title never sits underneath it.
                isEmbedded && "pr-32 md:pr-[22rem]",
              )}
            >
              <InlineEditField
                value={deal.company}
                manualCommit
                fieldName="Deal name"
                onSave={(value) => updateDeal('company' as any, value as any)}
                className="deal-header-identity-field w-auto max-w-full shrink"
                displayClassName="text-[2rem] md:text-[2.7rem] font-bold leading-tight break-words text-foreground"
                inputClassName="w-auto max-w-full [field-sizing:content] deal-header-field !border-0 !outline-none !ring-0 !shadow-none !bg-transparent hover:!border-0 focus:!border-0 focus-visible:!border-0 focus-visible:!ring-0 focus-visible:!shadow-none"
              />
              <span
                aria-hidden
                className="text-[2rem] md:text-[2.7rem] font-bold leading-tight text-muted-foreground/70"
              >
                -
              </span>
              <InlineEditField
                value={isFinServDeal ? formatFinServUSD(deal.value) : formatUSD(deal.value)}
                editValue={formatAmountWithCommas(String(deal.value ?? 0))}
                sanitizeInput={(next) => next.replace(/[^0-9.,]/g, '')}
                manualCommit
                fieldName={isDistressedDeal ? DISTRESSED_DEAL_SIZE_LABEL : "Deal amount"}
                onSave={(value) => updateDeal('value' as any, (parseCurrencyInputValue(value) ?? 0) as any)}
                className="deal-header-identity-field w-auto shrink-0"
                displayClassName="text-[2rem] md:text-[2.7rem] font-bold leading-none text-primary"
                inputClassName="w-auto [field-sizing:content] deal-header-field !border-0 !outline-none !ring-0 !shadow-none !bg-transparent hover:!border-0 focus:!border-0 focus-visible:!border-0 focus-visible:!ring-0 focus-visible:!shadow-none"
              />
              <div className="flex items-center gap-2 self-center ml-1">
                <EditableDealStatusTag dealId={deal.id} status={deal.status} className="deal-rail-control" tagClassName="!h-6 !px-2 !text-xs !rounded-md gap-1.5" />
                <EditableDealStageTag
                  dealId={deal.id}
                  stage={deal.stage}
                  pipelineId={deal.pipelineId ?? null}
                  className="deal-rail-control"
                  onStageChange={(stage, pipelineId) =>
                    setDeal((prev) => (prev ? { ...prev, stage, pipelineId: pipelineId ?? undefined } : prev))
                  }
                />
              </div>
            </div>
          )}

          {/* Status note sits directly under the deal name, half-width. */}
          {useContextRailLayout && (
            <div className="w-full mt-2 ml-3 pr-3">
              {statusNoteColumn}
            </div>
          )}
          {useContextRailLayout && <div className="mt-1 [&>div]:pt-0">{dealTabsRow}</div>}

          <Dialog open={notesDialogOpen} onOpenChange={setNotesDialogOpen}>
            <DialogContent className="max-w-5xl max-h-[85vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Notes — {deal.company}</DialogTitle>
              </DialogHeader>
              {notesDialogOpen && <DealSpaceNotesTab dealId={deal.id} />}
            </DialogContent>
          </Dialog>

          <Dialog open={activityPopupOpen} onOpenChange={setActivityPopupOpen}>
            <DialogContent className="max-w-6xl w-[94vw] h-[85vh] flex flex-col overflow-hidden">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <History className="h-4 w-4" />
                  Activity — {deal.company}
                </DialogTitle>
              </DialogHeader>
{activityPopupOpen && (<>
                               <div className="flex min-w-0 flex-1 min-h-0 gap-4">
                                 <nav className="w-[196px] shrink-0 overflow-y-auto rounded-md border border-white/10 bg-white/[0.03] p-1.5">
                                   <button
                                     type="button"
                                     onClick={() => setActivityView('activity')}
                                     className={cn(
                                       "w-full inline-flex items-center gap-1.5 px-2.5 h-8 rounded-sm text-[12px] font-medium transition-colors",
                                       activityView === 'activity' ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                                     )}
                                   >
                                     <History className="h-3.5 w-3.5" />
                                     Activity
                                   </button>
                                   {activityView === 'activity' && (
                                     <div className="mt-0.5 mb-1 ml-3 border-l border-white/10 pl-1.5">
                                       {ACTIVITY_FILTER_OPTIONS.map((opt) => (
                                         <button
                                           key={opt.value}
                                           type="button"
                                           onClick={() => setActivityFilter(opt.value)}
                                           aria-pressed={activityFilter === opt.value}
                                           className={cn(
                                             "w-full text-left px-2 h-7 rounded-sm text-[11px] transition-colors",
                                             activityFilter === opt.value ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                                           )}
                                         >
                                           {opt.label}
                                         </button>
                                       ))}
                                     </div>
                                   )}
                                   <button
                                     type="button"
                                     onClick={() => setActivityView('communications')}
                                     className={cn(
                                       "w-full inline-flex items-center gap-1.5 px-2.5 h-8 rounded-sm text-[12px] font-medium transition-colors",
                                       activityView === 'communications' ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                                     )}
                                   >
                                     <Mail className="h-3.5 w-3.5" />
                                     Communications
                                   </button>
                                   {activityView === 'communications' && (
                                     <div className="mt-0.5 ml-3 border-l border-white/10 pl-1.5">
                                       {[{ v: false, l: 'All emails' }, { v: true, l: 'Attachments only' }].map((o) => (
                                         <button
                                           key={o.l}
                                           type="button"
                                           onClick={() => setCommsAttachmentsOnly(o.v)}
                                           aria-pressed={commsAttachmentsOnly === o.v}
                                           className={cn(
                                             "w-full text-left px-2 h-7 rounded-sm text-[11px] transition-colors",
                                             commsAttachmentsOnly === o.v ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                                           )}
                                         >
                                           {o.l}
                                         </button>
                                       ))}
                                     </div>
                                   )}
                                 </nav>
                                 <div className="min-w-0 flex-1 overflow-y-auto">
                                   {activityView === 'activity' ? (
                                     <Card className="w-full max-w-full overflow-hidden p-0 min-h-full">
                                       <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading activity…</div>}>
                                         <DealActivityLogTab
                                           dealId={id!}
                                           activeFilter={activityFilter}
                                           onFilterChange={setActivityFilter}
                                           hideFilterChips
                                         />
                                       </Suspense>
                                     </Card>
                                   ) : (
                                     <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading communications…</div>}>
                                       <DealCommunicationsTab
                                         dealId={id!}
                                         attachmentsOnly={commsAttachmentsOnly}
                                         onAttachmentsOnlyChange={setCommsAttachmentsOnly}
                                         hideAttachmentsToggle
                                       />
                                     </Suspense>
                                   )}
                                 </div>
                               </div>
</>)}
            </DialogContent>
          </Dialog>

          {/* Context-rail layout (5th Line, scoped deals): pins identity +
              at-a-glance facts to a left rail and lets the main column
              carry the content. Everything below is unchanged. */}
          <div className={cn(useContextRailLayout && "flex flex-col gap-2.5 mt-0")}>
          <div className={cn(
            useContextRailLayout && "flex-1 min-w-0 w-full",
          )}>
          {/* Header Card */}
          <Card className={cn(
            "w-full mt-4 mb-6 deal-milestones-card",
            useContextRailLayout
              ? "border-0 bg-transparent shadow-none"
              : "border-[hsl(272,100%,80%,0.45)] shadow-[0_0_16px_hsl(272,100%,70%,0.12),0_8px_32px_hsl(0,0%,0%,0.5)]",
            // Rail layout renders nothing inside this card; hide it so its
            // theme border doesn't draw a stray divider above the widgets.
            useContextRailLayout && "hidden",
            // Legacy (non-rail) layout keeps the header card on Deal Space only.
            !useContextRailLayout && dealInfoTab !== 'deal-info' && "hidden",
          )}
          >
            <CardHeader className={cn("pb-4", useContextRailLayout && "hidden")}>
              <div className={cn(
                "flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-4",
                useContextRailLayout && "hidden",
              )}>
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <InlineEditField
                    value={deal.company}
                    onSave={(value) => updateDeal('company', value)}
                    // Responsive fluid typography via clamp() so long deal
                    // names scale down gracefully and wrap rather than
                    // truncating aggressively across desktop/laptop widths.
                    displayClassName="font-semibold leading-tight bg-brand-gradient bg-clip-text text-transparent dark:bg-none dark:text-white break-words"
                    displayStyle={{ fontSize: 'clamp(1.5rem, 3.2vw, 3rem)' }}
                  />
                  <DealCompanyDetailsButton
                    crmCompanyId={(deal as any)?.crm_company_id ?? null}
                    companyName={deal.company}
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={activeFlagCount > 0 ? `${activeFlagCount} flag${activeFlagCount > 1 ? 's' : ''} for discussion` : 'Flag for discussion'}
                        className={`h-10 w-10 relative ${activeFlagCount > 0 ? 'text-destructive' : 'text-muted-foreground hover:text-destructive'}`}
                        onClick={() => setIsFlagDialogOpen(true)}
                      >
                        <Flag className={`h-5 w-5 ${activeFlagCount > 0 ? 'fill-current' : ''}`} />
                        {activeFlagCount > 1 && (
                          <span className="notif-count absolute -top-0.5 -right-0.5">
                            {activeFlagCount}
                          </span>
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {activeFlagCount > 0 ? `${activeFlagCount} flag${activeFlagCount > 1 ? 's' : ''} for discussion` : 'Flag for discussion'}
                    </TooltipContent>
                  </Tooltip>
                  <FlagNoteDialog
                    dealId={deal.id}
                    dealName={deal.company}
                    isOpen={isFlagDialogOpen}
                    onClose={() => setIsFlagDialogOpen(false)}
                    onFlagCountChange={setActiveFlagCount}
                  />
                </div>
                {!isSimplifiedDeal && !isProjectsDeal && (
                  <InlineEditField
                    value={formatValue(deal.value)}
                    // Edit mode shows the raw USD amount with thousands
                    // separators (e.g. "25,000,000"); display mode keeps
                    // the abbreviated $XX.00MM / $XX.00K format.
                    editValue={formatWithCommas(deal.value)}
                    sanitizeInput={(next) => next.replace(/[^0-9.,]/g, '')}
                    onSave={(value) => {
                      const parsed = parseCurrencyInput(value);
                      updateDeal('value', parsed ?? 0);
                    }}
                    // Right-align the Deal Size in the header. `sm:ml-auto`
                    // pushes the field flush right on sm+; `text-right`
                    // right-aligns the value within its inline input.
                    className="sm:ml-auto sm:justify-end shrink-0"
                    displayClassName="text-right font-semibold leading-tight bg-brand-gradient bg-clip-text text-transparent dark:bg-[linear-gradient(165deg,hsl(0_0%_100%)_0%,hsl(0_0%_100%)_45%,hsl(var(--primary))_100%)] dark:text-transparent whitespace-nowrap"
                    displayStyle={{ fontSize: 'clamp(1.5rem, 3.2vw, 3rem)' }}
                  />
                )}
              </div>
              <div className={cn("flex items-center justify-between gap-2 flex-wrap", !useContextRailLayout && "mt-4")}>
                <div className="flex items-center gap-2 flex-wrap">
                {!useContextRailLayout && (
                <Select
                  value={deal.status}
                  onValueChange={(value: DealStatus) => {
                    // Route through the global StatusChangeGate so the
                    // user is forced to enter a fresh status note before
                    // the status (and notes_updated_at) are persisted.
                    void requestStatusChange({
                      dealId: deal.id,
                      dealName: deal.company,
                      currentStatus: deal.status,
                      nextStatus: value,
                    }).then((committed) => {
                      if (
                        committed &&
                        is5thLineUser &&
                        value === 'on-hold' &&
                        genericStageId(deal.stage) !== 'on-hold'
                      ) {
                        setPendingMirror({ direction: 'status->stage' });
                      }
                    });
                  }}
                >
                  <SelectTrigger className={`w-auto text-xs rounded-md h-6 px-2 font-semibold border backdrop-blur-[8px] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] [text-shadow:0_1px_2px_rgba(0,0,0,0.55)] ${
                    ({
                      'on-track': 'border-teal-300/95 text-teal-50 bg-gradient-to-br from-teal-400/25 to-emerald-400/15',
                      'at-risk': 'border-yellow-300/95 text-yellow-50 bg-gradient-to-br from-yellow-400/25 to-amber-400/15',
                      'off-track': 'border-red-300/95 text-red-50 bg-gradient-to-br from-red-500/25 to-rose-400/15',
                      'on-hold': 'border-blue-300/95 text-blue-50 bg-gradient-to-br from-blue-500/25 to-sky-400/15',
                      'archived': 'border-orange-300/95 text-orange-50 bg-gradient-to-br from-orange-500/25 to-amber-500/15',
                    } as Record<string, string>)[deal.status as string] ?? 'border-white/40 text-white bg-white/10'
                  }`}>
                    <SelectValue>
                      {STATUS_CONFIG[deal.status as DealStatus]?.label || deal.status}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                      <SelectItem key={key} value={key}>
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${config.dotColor}`} />
                          {config.label}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                )}
                {deal.status === 'archived' && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-xs gap-1"
                    onClick={handleRestoreFromArchive}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restore from Archive
                  </Button>
                )}
                {!useContextRailLayout && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="h-6 px-2 text-xs rounded-lg border gap-1">
                      {getStageConfigForDeal(deal.stage, deal.pipelineId).label}
                      <ChevronDown className="h-3 w-3 opacity-50" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-[200px] max-h-[300px] overflow-y-auto">
                    <DropdownMenuLabel className="text-xs">Stage</DropdownMenuLabel>
                    {(() => {
                      const dealPipeline = deal.pipelineId ? pipelines.find(p => p.id === deal.pipelineId) : null;
                      const stagesForDeal = dealPipeline?.stages?.length ? dealPipeline.stages : dealStages;
                      return stagesForDeal.map((stage) => (
                        <DropdownMenuItem
                          key={stage.id}
                          onClick={() => {
                            if (refusedForClosingDate({ stage: stage.id as Deal['stage'] })) return;
                            updateDeal('stage', stage.id);
                            if (is5thLineUser && genericStageId(stage.id) === 'on-hold' && deal.status !== 'on-hold') {
                              setPendingMirror({ direction: 'stage->status' });
                            }
                          }}
                          className={cn("text-xs", deal.stage === stage.id && "bg-accent font-medium")}
                        >
                          {stage.label}
                        </DropdownMenuItem>
                      ));
                    })()}
                    {pipelines.length > 1 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger className="text-xs">
                            <GitBranch className="h-3 w-3 mr-2" />
                            Move to Pipeline
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="bg-popover min-w-[180px]">
                            {pipelines
                              .filter((pipeline) => {
                                // Projects pipeline is fully siloed: no moves in or out.
                                const pipeIsProjects = (pipeline.name || '').trim().toLowerCase() === 'projects';
                                if (isProjectsDeal) return pipeIsProjects; // only itself
                                // Distressed Debt is fully isolated too.
                                if (!allowedMoveTargets(pipelines, deal.pipelineId).some(p => p.id === pipeline.id)) return false;
                                return !pipeIsProjects; // hide Projects target for non-Projects deals
                              })
                              .map((pipeline) => (
                              <DropdownMenuSub key={pipeline.id}>
                                <DropdownMenuSubTrigger
                                  className={cn("text-xs", deal.pipelineId === pipeline.id && "bg-accent font-medium")}
                                >
                                  {pipeline.name}
                                  {deal.pipelineId === pipeline.id && (
                                    <span className="ml-auto text-[10px] text-muted-foreground">(current)</span>
                                  )}
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent className="bg-popover min-w-[160px]">
                                  <DropdownMenuLabel className="text-xs">Select starting stage</DropdownMenuLabel>
                                  {(pipeline.stages?.length ? pipeline.stages : dealStages).map((stage) => (
                                    <DropdownMenuItem
                                      key={stage.id}
                                      className="text-xs"
                                      onClick={() => {
                                        if (refusedForClosingDate({ stage: stage.id as Deal['stage'], pipelineId: pipeline.id })) return;
                                        updateDeal('stage', stage.id, { pipelineId: pipeline.id });
                                        toast({
                                          title: 'Pipeline changed',
                                          description: `Moved to "${pipeline.name}" → ${stage.label}`,
                                        });
                                      }}
                                    >
                                      {stage.label}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuSubContent>
                              </DropdownMenuSub>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
                )}
                </div>
                {!isSimplifiedDeal && !useContextRailLayout && (
                  <div className="flex items-center gap-1.5 ml-auto">
                    <span className="text-xs text-muted-foreground">Close:</span>
                    <NaitiveDatePicker
                      value={deal.closingDate || null}
                      onChange={(v) => updateDeal('closingDate', v)}
                      size="sm"
                      placeholder="Set close date"
                      buttonClassName="border-none bg-transparent hover:bg-muted/40 px-1"
                    />
                  </div>
                )}
              </div>
              
              <div className={cn(
                "flex flex-col sm:flex-row sm:items-start justify-between gap-4",
                !useContextRailLayout && "mt-4 pt-4 border-t border-border",
              )}>
                {!useContextRailLayout && (
                  <div className="w-full sm:w-[70%]">{statusNoteColumn}</div>
                )}
                <div className="flex flex-col items-end gap-2 shrink-0">
                  {deal.manager && !useContextRailLayout && (
                    <span className="text-sm text-white">{deal.manager}</span>
                  )}
                  {!useContextRailLayout && (
                    <div className="flex justify-end">{dealActionCluster}</div>
                  )}
                </div>
              </div>
            </CardHeader>
            {!useContextRailLayout && dealTabsRow}
          </Card>

          {/* Main Content Grid */}
          <div className={cn(
            "flex flex-col gap-3 min-w-0",
            !isEmbedded && "overflow-hidden",
            isEmbedded && "flex-1 min-h-0"
          )}>
            {/* Main Content */}
            <div className={cn(
              "flex flex-col gap-3 min-w-0 w-full",
              isEmbedded ? "flex-1 min-h-0 pb-0" : "pb-24"
            )}>
              {/* Tab Navigation */}
              {/* Tabs and scroll wrapper are opened above the Header Card
                  so the header scrolls with the body. Only the TabsList
                  footer below remains a frozen sibling. */}

                <TabsContent value="deal-info" className={cn("mt-0 space-y-3", "deal-tab-fade")}>
                  {/* Naitive pipeline deals get a fully Naitive-specific layout —
                      no debt panels (research, AI assistant, outstanding items,
                      activity timeline, benchmarks). */}
                  {isNaitiveDeal ? (
                    <div className="space-y-3">
                      <NaitiveStageMilestonesSection dealId={deal.id} stage={deal.stage} />
                      <NaitiveDealInformation
                        deal={deal}
                        onUpdate={(field, value) => updateDeal(field as any, value as any)}
                      />
                    </div>
                  ) : (
                  <>

                  {!useContextRailLayout && (
                  <div className="flex justify-end">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Reorder panels"
                          className="h-8 w-8 text-muted-foreground"
                          onClick={() => setIsPanelReorderDialogOpen(true)}
                        >
                          <Settings2 className="h-4 w-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">Reorder panels</TooltipContent>
                    </Tooltip>
                  </div>
                  )}

                  {hasDealSpaceAccess && canAccessDealAskAi && id && (
                    <div className="-mx-2 -mt-2 px-2 pb-2 pt-0">
                      <DealAskAiQuickBar
                        dealId={id}
                        dealName={deal?.name || deal?.company}
                        onOpenDealSpace={() => handleTabChange('deal-info')}
                      />
                    </div>
                  )}


                  {/* Panels rendered in custom order - only visible panels.
                      In the context-rail layout the Deal Information panel is
                      portaled into the left rail, so it is moved to the end of
                      the list to avoid leaving a hole in the 2-column grid. */}
                  {(() => {
                    const base = (useContextRailLayout && visiblePanels.includes('deal-information' as DealPanelId)
                      ? ([...visiblePanels.filter((p) => p !== 'deal-information'), 'deal-information'] as DealPanelId[])
                      : visiblePanels) as DealPanelId[];
                    // Tasks + Hours & Fees live in the main content column,
                    // paired on the same row as Outstanding Items.
                    const withTasksHours: DealPanelId[] = [];
                    for (const p of base) {
                      if (p === 'outstanding-items') {
                        if (withTasksHours.length % 2 !== 0) withTasksHours.push('__spacer__' as DealPanelId);
                        withTasksHours.push('tasks-hours' as DealPanelId, 'outstanding-items');
                      } else {
                        withTasksHours.push(p);
                      }
                    }
                    return withTasksHours;
                  })().reduce((acc: React.ReactNode[], panelId, index, panelList) => {
                    // Pair panels together for 2-column layout
                    const nextPanelId = panelList[index + 1];
                    
                    // Only process even indices to create pairs
                    if (index % 2 !== 0) return acc;
                    
                    const renderPanel = (id: DealPanelId) => {
                      switch (id) {
                        case ('__spacer__' as DealPanelId):
                          return <div key={id} />;
                        case ('tasks-hours' as DealPanelId):
                          // Tasks/Calendar are rendered with the ordered widget columns below.
                          return null;
                        case 'ai-research':
                          return (
                            <Collapsible key={id} open={isResearchPanelOpen} onOpenChange={setIsResearchPanelOpen} className="h-full">
                              <Card className="h-full flex flex-col">
                                <CollapsibleTrigger asChild>
                                  <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors py-3">
                                    <div className="flex items-center justify-between">
                                      <CardTitle className="text-base flex items-center gap-2">
                                        <Search className="h-4 w-4" />
                                        AI Research
                                      </CardTitle>
                                      {isResearchPanelOpen ? (
                                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                                      ) : (
                                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                      )}
                                    </div>
                                  </CardHeader>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="flex-1 flex flex-col">
                                  <CardContent className="pt-0 flex-1">
                                    <Suspense fallback={null}>
                                    <DealResearchPanel
                                      dealId={deal.id}
                                      companyName={deal.company}
                                      companyUrl={deal.companyUrl}
                                      industry={deal.dealTypes?.[0]}
                                      dealValue={deal.value}
                                      lenders={deal.lenders?.map(l => ({ name: l.name })) || []}
                                    />
                                    </Suspense>
                                  </CardContent>
                                </CollapsibleContent>
                              </Card>
                            </Collapsible>
                          );
                        case 'ai-assistant':
                          return (
                            <Collapsible key={id} open={isAssistantPanelOpen} onOpenChange={setIsAssistantPanelOpen} className="h-full">
                              <Card className="h-full flex flex-col">
                                <CollapsibleTrigger asChild>
                                  <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors py-3">
                                    <div className="flex items-center justify-between">
                                      <CardTitle className="text-base flex items-center gap-2">
                                        <MessageSquare className="h-4 w-4" />
                                        AI Deal Assistant
                                      </CardTitle>
                                      {isAssistantPanelOpen ? (
                                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                                      ) : (
                                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                      )}
                                    </div>
                                  </CardHeader>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="flex-1 flex flex-col">
                                  <CardContent className="pt-0 flex-1">
                                    <Suspense fallback={null}>
                                    <DealAssistantPanel
                                      dealContext={{
                                        company: deal.company,
                                        value: deal.value,
                                        stage: deal.stage,
                                        status: deal.status,
                                        manager: deal.manager,
                                        lenders: deal.lenders?.map(l => ({ name: l.name, stage: l.stage, notes: l.notes })),
                                        milestones: dbMilestones?.map(m => ({ title: m.title, completed: m.completed, dueDate: m.dueDate })),
                                        notes: deal.notes,
                                      }}
                                    />
                                    </Suspense>
                                  </CardContent>
                                </CollapsibleContent>
                              </Card>
                            </Collapsible>
                          );
                        case 'ai-activity-summary':
                          return (
                            <Collapsible key={id} open={isActivitySummaryOpen} onOpenChange={setIsActivitySummaryOpen} className="h-full">
                              <Card className="h-full flex flex-col">
                                <CollapsibleTrigger asChild>
                                  <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors py-3">
                                    <div className="flex items-center justify-between">
                                      <CardTitle className="text-base flex items-center gap-2">
                                        <Clock className="h-4 w-4" />
                                        AI Activity Summary
                                      </CardTitle>
                                      {isActivitySummaryOpen ? (
                                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                                      ) : (
                                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                      )}
                                    </div>
                                  </CardHeader>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="flex-1 flex flex-col">
                                  <CardContent className="pt-0 flex-1">
                                    <ActivitySummaryPanel
                                      dealInfo={{
                                        company: deal.company,
                                        value: deal.value,
                                        stage: deal.stage,
                                        status: deal.status,
                                      }}
                                      activities={activityLogs.map(log => ({
                                        type: log.activity_type,
                                        description: log.description,
                                        timestamp: format(new Date(log.created_at), 'MMM d, h:mm a'),
                                      }))}
                                      lenders={deal.lenders?.map(l => ({
                                        name: l.name,
                                        stage: l.stage,
                                        updatedAt: l.updatedAt,
                                      })) || []}
                                      milestones={dbMilestones?.map(m => ({
                                        title: m.title,
                                        completed: m.completed,
                                        dueDate: m.dueDate,
                                      })) || []}
                                    />
                                  </CardContent>
                                </CollapsibleContent>
                              </Card>
                            </Collapsible>
                          );
                        case 'ai-suggestions':
                          return (
                            <Collapsible key={id} open={isSuggestionsPanelOpen} onOpenChange={setIsSuggestionsPanelOpen} className="h-full">
                              <Card className="h-full flex flex-col">
                                <CollapsibleTrigger asChild>
                                  <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors py-3">
                                    <div className="flex items-center justify-between">
                                      <CardTitle className="text-base flex items-center gap-2">
                                        <AlertCircle className="h-4 w-4" />
                                        AI Smart Suggestions
                                      </CardTitle>
                                      {isSuggestionsPanelOpen ? (
                                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                                      ) : (
                                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                      )}
                                    </div>
                                  </CardHeader>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="flex-1 flex flex-col">
                                  <CardContent className="pt-0 flex-1">
                                    <ContextualSuggestionsPanel
                                      deal={{
                                        id: deal.id,
                                        company: deal.company,
                                        stage: deal.stage,
                                        status: deal.status,
                                        updatedAt: deal.updatedAt,
                                        lenders: deal.lenders?.map(l => ({
                                          id: l.id,
                                          name: l.name,
                                          stage: l.stage,
                                          updatedAt: l.updatedAt,
                                          notes: l.notes,
                                        })),
                                        milestones: dbMilestones?.map(m => ({
                                          id: m.id,
                                          title: m.title,
                                          completed: m.completed,
                                          dueDate: m.dueDate,
                                        })),
                                        notes: deal.notes,
                                      }}
                                    />
                                  </CardContent>
                                </CollapsibleContent>
                              </Card>
                            </Collapsible>
                          );
                        case 'deal-information': {
                          // Naitive pipeline deals use a Naitive-specific schema —
                          // do not render the debt-pipeline field set.
                          if (isNaitiveDeal) {
                            return (
                              <NaitiveDealInformation
                                key={id}
                                deal={deal}
                                onUpdate={(field, value) => updateDeal(field as any, value as any)}
                              />
                            );
                          }
                          const renderDealInfoField = (fieldId: DealInfoFieldId) => {
                            if (!isDealInfoFieldVisible(fieldId)) return null;
                            // Hide select fields for FinServ deals (pipeline-specific suppression).
                            if (isFinServDeal && (
                              fieldId === 'dealManager' ||
                              fieldId === 'type' ||
                              fieldId === 'engagement' ||
                              fieldId === 'exclusivity' ||
                              fieldId === 'analyst'
                            )) return null;
                            switch (fieldId) {
                               case 'narrative':
                                 return (
                                   <div key={fieldId} className="w-full min-w-0 col-span-full space-y-0.5 pb-0 [&_textarea]:mb-0">
                                     <div className="flex h-4 items-center justify-between gap-2 leading-none">
                                       <label className="text-xs font-medium text-muted-foreground">Narrative</label>
                                       <button
                                         type="button"
                                         aria-label="Expand narrative"
                                         title="Expand narrative"
                                         onClick={() => setNarrativeExpanded(true)}
                                         className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-white/10"
                                       >
                                         <Maximize2 className="h-3 w-3" />
                                       </button>
                                     </div>
                                     <DebouncedTextarea
                                       value={deal.narrative || ''}
                                       onValueChange={(value) => updateDeal('narrative', value)}
                                       placeholder="Enter deal narrative..."
                                       className="w-full min-h-[80px] resize-none bg-[#12141F] border border-white/[0.08]"
                                       debounceMs={800}
                                       showSaveIndicator
                                     />
                                     <Dialog open={narrativeExpanded} onOpenChange={setNarrativeExpanded}>
                                       <DialogContent className="sm:max-w-2xl">
                                         <DialogHeader>
                                           <DialogTitle className="text-base">Narrative</DialogTitle>
                                         </DialogHeader>
                                         <DebouncedTextarea
                                           value={deal.narrative || ''}
                                           onValueChange={(value) => updateDeal('narrative', value)}
                                           placeholder="Enter deal narrative..."
                                           className="w-full min-h-[50vh] resize-none bg-[#12141F] border border-white/[0.08]"
                                           debounceMs={800}
                                           showSaveIndicator
                                         />
                                       </DialogContent>
                                     </Dialog>
                                   </div>
                                 );
                              case 'dealManager':
                                // Shown in the top row of the Deal Info widget when railed.
                                if (useContextRailLayout && railPanelSlot) return null;
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Deal Manager</span>
                                    <Select value={deal.manager} onValueChange={(value) => updateDeal('manager', value)}>
                                      <SelectTrigger className="w-full h-8 text-sm"><SelectValue placeholder="Select manager" /></SelectTrigger>
                                      <SelectContent>
                                        {memberOptions.map((option) => (
                                          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                );
                              case 'dealOwner':
                                // Owner is edited in the left context rail; hidden here to avoid duplication.
                                return null;
                              case 'type':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Type</span>
                                    <Popover>
                                      <PopoverTrigger asChild>
                                        <Button variant="outline" className="w-full justify-between h-8 text-sm font-normal overflow-hidden">
                                          {deal.dealTypes && deal.dealTypes.length > 0 ? (
                                            <span className="flex gap-1 overflow-hidden min-w-0">
                                              {deal.dealTypes.map(typeId => {
                                                const typeConfig = availableDealTypes.find(t => t.id === typeId);
                                                return typeConfig ? (
                                                  <Badge key={typeId} variant="secondary" className="text-xs shrink-0">{typeConfig.label}</Badge>
                                                ) : null;
                                              })}
                                            </span>
                                          ) : (
                                            <span className="text-muted-foreground">Select types</span>
                                          )}
                                          <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0 ml-1" />
                                        </Button>
                                      </PopoverTrigger>
                                      <PopoverContent className="w-56 p-2 bg-[#171B2C] border-[rgba(157,162,245,0.2)] text-white backdrop-blur-none" align="start">
                                        <div className="space-y-1">
                                          {availableDealTypes.map((type) => {
                                            const isSelected = deal.dealTypes?.includes(type.id) || false;
                                            return (
                                              <button
                                                key={type.id}
                                                className="flex items-center gap-2 w-full px-2 py-1.5 text-sm rounded hover:bg-muted/50 text-left"
                                                onClick={() => {
                                                  const currentTypes = deal.dealTypes || [];
                                                  const newTypes = isSelected
                                                    ? currentTypes.filter(t => t !== type.id)
                                                    : [...currentTypes, type.id];
                                                  updateDeal('dealTypes', newTypes);
                                                }}
                                              >
                                                <Checkbox checked={isSelected} className="pointer-events-none" />
                                                {type.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </PopoverContent>
                                    </Popover>
                                  </div>
                                );
                              case 'engagement':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Engagement</span>
                                    <EngagementSelect value={deal.engagementType} onChange={(value) => updateDeal('engagementType', value as EngagementType)} />
                                  </div>
                                );
                              case 'exclusivity':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Exclusivity</span>
                                    <Select value={deal.exclusivity || ''} onValueChange={(value: ExclusivityType) => updateDeal('exclusivity', value)}>
                                      <SelectTrigger className="w-full h-8 text-sm"><SelectValue placeholder="Select..." /></SelectTrigger>
                                      <SelectContent>
                                        {Object.entries(EXCLUSIVITY_CONFIG).map(([key, config]) => (
                                          <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                );
                              case 'affiliatedContacts':
                                return <DealAffiliatedContactsField key={fieldId} dealId={deal.id} />;
                              case 'companyUrl':
                                return (
                                   <div key={fieldId} className="flex flex-col gap-1">
                                     <span className="flex items-center gap-1 text-muted-foreground text-xs font-medium">
                                       Company URL
                                       <CompanyRecordLink currentUrl={deal.companyUrl || ''} />
                                     </span>
                                     <div className="flex items-center gap-1">
                                       <DebouncedInput
                                         value={deal.companyUrl || ''}
                                         onChange={(value) => updateDeal('companyUrl', String(value))}
                                         placeholder="https://example.com"
                                         className="w-full h-8 text-sm"
                                       />
                                       <CompanyUrlPicker
                                         currentUrl={deal.companyUrl || ''}
                                         onSelect={(url) => updateDeal('companyUrl', url)}
                                       />
                                     </div>
                                   </div>
                                );
                              case 'businessModel':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Business Model</span>
                                    <Select value={deal.businessModel || ''} onValueChange={(value) => updateDeal('businessModel', value)}>
                                      <SelectTrigger className="w-full h-8 text-sm"><SelectValue placeholder="Select industry..." /></SelectTrigger>
                                      <SelectContent>
                                        {businessModelOptions.map((option) => (
                                          <SelectItem key={option} value={option}>{option}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                );
                              case 'clientContact': {
                                return (
                                  <DealClientContactField
                                    key={fieldId}
                                    deal={deal}
                                    linkedContact={primaryDealContact}
                                    contactPopoverOpen={contactPopoverOpen}
                                    onContactPopoverOpenChange={setContactPopoverOpen}
                                    onUpdateField={(field, value) => updateDeal(field, value)}
                                  />
                                );
                              }
                              case 'referralSource':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Referral Source</span>
                                    <ReferralSourceContactInput
                                      value={
                                        deal.referralSourceContactId
                                          ? { id: deal.referralSourceContactId, name: deal.referredBy?.name }
                                          : deal.referredBy?.name
                                            ? { id: deal.referredBy.name, name: deal.referredBy.name }
                                            : null
                                      }
                                      onChange={(sel) => {
                                        if (!sel) {
                                          updateDeal('referralSourceContactId' as any, null as any);
                                          updateDeal('referredBy' as any, null as any);
                                          return;
                                        }
                                        if (sel.kind === 'contact') {
                                          updateDeal('referralSourceContactId' as any, sel.id as any);
                                          updateDeal('referredBy' as any, { name: sel.name, email: sel.email || '' } as any);
                                        } else {
                                          updateDeal('referralSourceContactId' as any, null as any);
                                          updateDeal('referredBy' as any, { name: sel.name, email: sel.email || '' } as any);
                                        }
                                      }}
                                      className="[&_input]:h-8 [&_input]:text-sm"
                                    />
                                  </div>
                                );
                              case 'analyst':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Analyst</span>
                                    <Select value={deal.analyst || ''} onValueChange={(value: string) => updateDeal('analyst', value === '__none__' ? '' : value)}>
                                      <SelectTrigger className="w-full h-8 text-sm"><SelectValue placeholder="Select analyst..." /></SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="__none__">None</SelectItem>
                                        {members.map((member) => (
                                          <SelectItem key={member.id} value={member.display_name || member.user_id}>
                                            {member.display_name || 'Unknown'}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                );
                              case 'sourcedVia':
                                return (
                                  <div key={fieldId} className="flex flex-col gap-1">
                                    <span className="text-muted-foreground text-xs font-medium">Sourced Via</span>
                                    <Select value={deal.sourcedVia || ''} onValueChange={(value: string) => updateDeal('sourcedVia', value === '__none__' ? '' : value)}>
                                      <SelectTrigger className="w-full h-8 text-sm"><SelectValue placeholder="Select source..." /></SelectTrigger>
                                      <SelectContent side="bottom" align="start">
                                        <SelectItem value="__none__">None</SelectItem>
                                        {Array.from(new Set([...(deal.sourcedVia ? [deal.sourcedVia] : []), ...sourcedViaOptions])).map((option) => (
                                          <SelectItem key={option} value={option}>{option}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    <DealChannelPartnerField dealId={deal.id} sourcedVia={deal.sourcedVia} />
                                    <CountedAsReferralField dealId={deal.id} sourcedVia={deal.sourcedVia} />
                                  </div>
                                );
                              default:
                                return null;
                            }
                          };

                          // Separate fields into full-width, left-column, and right-column based on config order
                          const orderedMainFields = dealInfoFieldOrder.filter(
                            fId => fId !== 'narrative' && fId !== 'hoursAndFees' && isDealInfoFieldVisible(fId) && !(
                              isFinServDeal && (
                                fId === 'dealManager' ||
                                fId === 'type' ||
                                fId === 'engagement' ||
                                fId === 'exclusivity' ||
                                fId === 'analyst'
                              )
                            )
                          );
                           // Single-column rail list keeps Narrative in its configured position.
                           const orderedRailFields = dealInfoFieldOrder.filter(
                             fId => fId !== 'hoursAndFees' && isDealInfoFieldVisible(fId) && !(
                               isFinServDeal && (
                                 fId === 'dealManager' ||
                                 fId === 'type' ||
                                 fId === 'engagement' ||
                                 fId === 'exclusivity' ||
                                 fId === 'analyst'
                               )
                             )
                           );
                           const leftFields = orderedMainFields.filter(fId => {
                            const def = DEAL_INFO_FIELD_DEFINITIONS.find(d => d.id === fId);
                            return def?.column === 'left';
                          });
                          const rightFields = orderedMainFields.filter(fId => {
                            const def = DEAL_INFO_FIELD_DEFINITIONS.find(d => d.id === fId);
                            return def?.column === 'right';
                          });

                          const isRailed = useContextRailLayout && Boolean(railPanelSlot);
                          const dealInfoCard = (
                            <Card
                              key={id}
                              className={cn(
                                "rounded-2xl border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]",
                                isRailed && "w-full text-xs !border-0 !bg-transparent !shadow-none !rounded-none deal-plain-row deal-info-railed-card",
                              )}
                              style={isRailed ? undefined : { background: 'rgba(20, 26, 40, 0.74)' }}
                            >
                              {!isRailed && (
                              <CardHeader className="flex flex-row items-center justify-between py-4">
                                <CardTitle
                                  className="text-[15px] font-semibold tracking-[0.01em]"
                                  style={{ color: 'rgba(226, 232, 240, 0.92)' }}
                                >
                                  Deal Information
                                </CardTitle>
                              </CardHeader>
                              )}
                              <CardContent className={cn("space-y-4", isRailed && "px-0 pb-0 space-y-0 deal-info-widget-fields")}>
                                {!(isRailed && !isFinServDeal) && isDealInfoFieldVisible('narrative') && renderDealInfoField('narrative')}

                                {isFinServDeal ? (
                                  // FinServ-only strict form architecture:
                                  //   panel  = vertical flex column
                                  //   section= stacked block with a heading
                                  //   field  = label above a full-width control
                                  // No viewport-breakpoint grids here — the panel
                                  // is portaled into a narrow (~210px) rail, so
                                  // md: columns would wrap unpredictably.
                                  <div className="grid w-full min-w-0 grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3 [&_*]:min-w-0 deal-finserv-info">
                                    <section className="flex w-full min-w-0 flex-col gap-2">
                                      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 pb-1 border-b border-border/40">Company &amp; Source</h4>
                                      {!isRailed && renderDealInfoField('dealOwner')}
                                      {renderDealInfoField('companyUrl')}
                                      {renderDealInfoField('businessModel')}
                                      {renderDealInfoField('clientContact')}
                                      {renderDealInfoField('sourcedVia')}
                                      {renderDealInfoField('referralSource')}
                                    </section>

                                    <section className="flex w-full min-w-0 flex-col gap-2">
                                      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 pb-1 border-b border-border/40">Commercial</h4>
                                      <PipelineFieldRow stacked deal={deal} fieldKey="clientType" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <PipelineFieldRow stacked deal={deal} fieldKey="opportunityType" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <PipelineFieldRow stacked deal={deal} fieldKey="feeType" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <FinServMrrField
                                        dealId={deal.id}
                                        mrr={deal.mrr}
                                        mode={deal.mrrMode ?? 'manual'}
                                        onMrrCommit={(v) => updateDeal('mrr', v)}
                                        onModeChange={(m) => updateDeal('mrrMode' as any, m)}
                                        onCalculatedTotal={(t) =>
                                          setDeal((prev) =>
                                            prev && (prev.mrrMode ?? 'manual') === 'calculated'
                                              ? { ...prev, mrr: t }
                                              : prev,
                                          )
                                        }
                                      />
                                      <div className="flex w-full min-w-0 flex-col gap-1">
                                        <span className="text-xs font-medium text-muted-foreground break-words">One-Time Revenue</span>
                                        <div
                                          className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-muted/40 px-2 text-sm text-foreground"
                                          title="Calculated from Projects"
                                        >
                                          <span className="tabular-nums truncate">
                                            {(deal.oneTimeRevenue ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}
                                          </span>
                                          <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">from projects</span>
                                        </div>
                                        <Dialog>
                                          <DialogTrigger asChild>
                                            <Button type="button" variant="outline" size="sm" className="h-8 w-full px-2.5 text-xs">
                                              <Plus className="h-3 w-3 mr-1" />
                                              Add / Manage Projects
                                            </Button>
                                          </DialogTrigger>
                                          <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
                                            <DialogHeader>
                                              <DialogTitle>One-Time Revenue Projects</DialogTitle>
                                            </DialogHeader>
                                            <FinServProjectsCard
                                              projects={finservProjects}
                                              total={finservProjectsTotal}
                                              loading={finservProjectsLoading}
                                              onAdd={addFinservProject}
                                              onUpdate={updateFinservProject}
                                              onDelete={deleteFinservProject}
                                            />
                                          </DialogContent>
                                        </Dialog>
                                      </div>
                                    </section>

                                    <section className="flex w-full min-w-0 flex-col gap-2">
                                      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 pb-1 border-b border-border/40">Dates &amp; Status</h4>
                                      <PipelineFieldRow stacked deal={deal} fieldKey="contractStartDate" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <PipelineFieldRow stacked deal={deal} fieldKey="projectedCloseDate" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <PipelineFieldRow stacked deal={deal} fieldKey="contractEndDate" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                      <PipelineFieldRow stacked deal={deal} fieldKey="onHold" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                    </section>

                                    <section className="flex w-full min-w-0 flex-col gap-2 sm:col-span-2">
                                      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 pb-1 border-b border-border/40">Services</h4>
                                      <PipelineFullFieldRow deal={deal} fieldKey="servicesOffered" onUpdate={(f, v) => updateDeal(f as any, v)} />
                                    </section>
                                  </div>
                                ) : (

                                  <>
                                     {isRailed ? (
                                       // Single-column rail: render fields strictly in the
                                       // order configured in Settings → Deal Information Fields.
                                       orderedRailFields.length > 0 && (
                                         <div className="grid w-full min-w-0 grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 [&>*]:min-w-0 [&>*]:break-words">
                                           {[...orderedRailFields].sort((a, b) => Number(b === 'narrative') - Number(a === 'narrative')).map(fId => {
                                             // Skip fields that render nothing here (e.g. Deal Manager/Owner
                                             // live in the top row) so they don't leave empty grid slots.
                                             const node = renderDealInfoField(fId);
                                             if (!node) return null;
                                             return (
                                               <div key={fId} className={cn('min-w-0', fId === 'narrative' && 'col-span-full w-full')}>
                                                 {node}
                                               </div>
                                             );
                                           })}
                                         </div>
                                       )
                                     ) : (
                                       (leftFields.length > 0 || rightFields.length > 0) && (
                                       <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                         <div className="space-y-3 min-w-0">
                                          {leftFields.map(fId => renderDealInfoField(fId))}
                                        </div>
                                        <div className="space-y-3 min-w-0">
                                          {rightFields.map(fId => renderDealInfoField(fId))}
                                        </div>
                                      </div>
                                    ))}
                                    {/* Pipeline-specific fields. Driven by
                                        src/config/pipelineFieldSchemas.ts so the
                                        create-deal form and detail view stay in
                                        sync. */}
                                    {isDistressedDeal && (
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                                        <div className="flex flex-col gap-1 min-w-0">
                                          <span className="text-muted-foreground text-xs font-medium">Current Lender</span>
                                          <CurrentLenderPicker
                                            lenderId={deal.currentLenderId}
                                            lenderName={deal.currentLenderName}
                                            onChange={(l) => {
                                              updateDeal('currentLenderId' as any, (l?.id ?? '') as any);
                                              updateDeal('currentLenderName' as any, (l?.name ?? '') as any);
                                            }}
                                          />
                                        </div>
                                        <div className="sm:col-span-2"><RelatedPartiesField dealId={deal.id} /></div>
                                      </div>
                                    )}
                                    <PipelineSpecificFields
                                      deal={deal}
                                      onUpdate={(field, value) => updateDeal(field as any, value)}
                                    />
                                  </>
                                )}
                              </CardContent>
                            </Card>
                          );

                          return isRailed ? createPortal(dealInfoCard, railPanelSlot!) : dealInfoCard;
                        }
                        case 'outstanding-items': {
                          const milestonesWidget = (widgetVis.milestones && !isSimplifiedDeal) ? (
                            <Card className="shrink-0 deal-milestones-widget !bg-transparent !bg-none">
                              <CardContent className="pt-2 pb-2 px-3">
                                <DealMilestones
                                  milestones={dbMilestones}
                                  onAdd={addMilestone}
                                  onUpdate={updateMilestone}
                                  onDelete={deleteMilestone}
                                  onReorder={reorderMilestones}
                                  markerVariant="pill"
                                />
                              </CardContent>
                            </Card>
                          ) : null;
                          const fundingMixWidget = widgetVis.fundingMix ? (
                            <div className="shrink-0">
                              <FundingSourceMixPie
                                lenders={deal.lenders || []}
                                configuredStages={configuredStages as any}
                                className="w-full min-w-0 text-center"
                                title="Funding Source Mix"
                              />
                            </div>
                          ) : null;
                          // Outstanding Items is a debt-pipeline concept — skip for Naitive/Projects.
                          const renderOpenItems = (initialItemId?: string, standalone = false) => (
                              <OutstandingItems
                                initialItemId={initialItemId}
                                collapsed={standalone ? openItemsCollapsed : false}
                                onCollapsedChange={standalone ? setOpenItemsCollapsed : undefined}
                                items={outstandingItems}
                                isLoading={isLoadingOutstandingItems}
                                lenderNames={deal.lenders?.filter(l => configuredStages.find(s => s.id === l.stage)?.group !== 'passed').map(l => l.name) || []}
                                companyName={company?.name}
                                onAdd={addOutstandingItem}
                                onUpdate={updateOutstandingItem}
                                onDelete={deleteOutstandingItem}
                                onBulkAdd={bulkAddOutstandingItemsDb}
                                onReorder={reorderOutstandingItemsDb}
                                teamMembers={teamMembers}
                                readOnly={getDealInactiveReason(deal, pipelines.find(p => p.id === deal.pipelineId)?.name) !== null}
                                readOnlyReason={(() => { const reason = getDealInactiveReason(deal, pipelines.find(p => p.id === deal.pipelineId)?.name); return reason ? inactiveReasonLabel(reason) : undefined; })()}
                                onApplyDefaultChecklist={async () => {
                                  if (!company?.id || !user?.id) return;
                                  const result = await applyDefaultChecklistToOutstandingItems(deal.id, deal.dealTypes || [], company.id, user.id);
                                  await refreshOutstandingItems();
                                  await checklistPhaseControls.refresh();
                                  toast({ title: result.inserted > 0 ? 'Checklist applied' : 'Nothing to add', description: result.inserted > 0 ? `Added ${result.inserted} items from ${result.sourceLabel}.` : 'No new checklist items to add.' });
                                }}
                                phaseControls={isDistressedDeal ? undefined : checklistPhaseControls}
                              />
                          );
                          const openItemsWidget = (!isNaitiveDeal && !isProjectsDeal && widgetVis.openItems) ? (
                               <div className={openItemsCollapsed ? "shrink-0" : "shrink-0 h-[clamp(340px,calc(100vh-380px),720px)]"}>
                              {renderOpenItems(undefined, true)}
                              </div>
                          ) : null;
                          const finservWidget = isFinServDeal ? (
                            <div className="shrink-0">
                              <FinServProjectsCard
                                projects={finservProjects}
                                total={finservProjectsTotal}
                                loading={finservProjectsLoading}
                                onAdd={addFinservProject}
                                onUpdate={updateFinservProject}
                                onDelete={deleteFinservProject}
                              />
                            </div>
                          ) : null;
                          const hoursFeesWidget = (!isSimplifiedDeal && !isNaitiveDeal && !isProjectsDeal && widgetVis.hoursFees) ? (
                            <div className="deal-calendar-panel shrink-0 h-[280px] overflow-hidden">
                              <DealHoursFeesCard
                                deal={deal}
                                updateDeal={(field, value) => updateDeal(field as any, value)}
                                onHoursChanged={() => { void refreshDeals?.(); }}
                              />
                            </div>
                          ) : null;
                          const tasksWidget = (!isNaitiveDeal && !isProjectsDeal && widgetVis.tasks) ? (
                            <div className="shrink-0 h-[clamp(340px,calc(100vh-380px),720px)]">
                              <DealTasksPanel dealId={deal.id} />
                            </div>
                          ) : null;
                          // Calendar panel is hidden on FinServ deal detail by request
                          const calendarWidget = (!isNaitiveDeal && !isProjectsDeal && !isFinServDeal && widgetVis.calendar) ? (
                            <div className="shrink-0 h-[clamp(340px,calc(100vh-380px),720px)]">
                              <Card className="deal-calendar-panel overflow-hidden h-full flex flex-col">
                                <div className="flex-1 min-h-0 flex flex-col">
                                  <CalendarPanel deal={deal} />
                                </div>
                              </Card>
                            </div>
                          ) : null;
                          // Fixed pairing: Tasks (+ Open Items appended) matches the
                          // combined height of Milestones + Funding Source Mix;
                          // Calendar matches Hours & Fees.
                          // Milestones + Calendar are combined into one widget that
                          // stretches to the bottom of the Tasks / Open Items column.
                          const showCombinedCalendar = !!calendarWidget;
                          const milestonesCalendarWidget = (milestonesWidget || showCombinedCalendar) ? (
                            <section className="deal-milestones-calendar-widget flex-1 min-h-[420px] overflow-hidden flex flex-col rounded-lg !border-0 bg-transparent">
                              {milestonesWidget && (
                                <div className="shrink-0 [&_.deal-milestones-widget]:!border-0 [&_.deal-milestones-widget]:!shadow-none [&_.deal-milestones-widget]:!bg-transparent [&_.deal-milestones-widget]:!rounded-none">{milestonesWidget}</div>
                              )}
                              {showCombinedCalendar && (
                                <div className={cn("flex-1 min-h-[100px] flex flex-col", milestonesWidget && "border-t border-[#1E2C46]")}>
                                  <CalendarPanel deal={deal} listOnly />
                                </div>
                              )}
                              {hasNaitivePipelineAccess && (
                                <div className="shrink-0 min-h-[150px] max-h-[420px] overflow-y-auto border-t border-border">
                                  <DealQualifiersPanel dealId={deal.id} />
                                </div>
                              )}
                            </section>
                          ) : null;
                          const hasLeftTop = !!(milestonesCalendarWidget || fundingMixWidget);
                          const hasRightTop = !!(tasksWidget || openItemsWidget);
                          const hasBottom = !!(hoursFeesWidget || finservWidget);
                          if (useContextRailLayout) {
                            const openItemsLocked = (() => {
                              const pname = deal.pipelineId ? pipelines.find(p => p.id === deal.pipelineId)?.name : null;
                              return getDealInactiveReason(deal, pname) !== null;
                            })();
                            const mergedTasksWidget = tasksWidget ? (
                              <div className="shrink-0 h-[clamp(340px,calc(100vh-380px),720px)]">
                                <DealTasksPanel
                                  dealId={deal.id}
                                  openItems={openItemsWidget ? outstandingItems : undefined}
                                  openItemsReadOnly={openItemsLocked}
                                  openItemsReadOnlyReason={(() => { const reason = getDealInactiveReason(deal, pipelines.find(p => p.id === deal.pipelineId)?.name); return reason ? inactiveReasonLabel(reason) : undefined; })()}
                                  onToggleOpenItem={(itemId, completed) => { if (!openItemsLocked) void updateOutstandingItem(itemId, openItemCompletionUpdates(completed)); }}
                                  onUpdateOpenItem={(itemId, updates) => { if (!openItemsLocked) void updateOutstandingItem(itemId, updates); }}
                                  onDeleteOpenItem={(itemId) => { if (!openItemsLocked) void deleteOutstandingItem(itemId); }}
                                  onMoveOpenItem={(itemId, direction) => {
                                    if (openItemsLocked) return;
                                    const reordered = moveOpenItem(outstandingItems, itemId, direction);
                                    if (reordered) void reorderOutstandingItemsDb(reordered);
                                  }}
                                  renderOpenItemsManager={openItemsWidget ? (selectedId) => renderOpenItems(selectedId || undefined) : undefined}
                                  onAddOpenItem={(text) => addOutstandingItem(text, [])}
                                />
                              </div>
                            ) : null;
                            const tasksNode = (tasksWidget || openItemsWidget) ? (
                              <section aria-label="Tasks and open items" className="deal-tasks-openitems-widget flex flex-col overflow-hidden rounded-lg border-0 bg-transparent shadow-none [&>div>div[data-slot=card]]:!rounded-none [&>div>div[data-slot=card]]:!border-0 [&>div>div[data-slot=card]]:!shadow-none [&>div>div[data-slot=card]]:!bg-transparent">
                                {mergedTasksWidget ?? openItemsWidget}
                              </section>
                            ) : null;
                            return (
                              <div key={id} className={cn(
                                "relative lg:col-span-2 grid grid-cols-1 gap-3 lg:gap-x-6 lg:before:content-[''] lg:before:absolute lg:before:inset-y-0 lg:before:w-px lg:before:-translate-x-1/2 lg:before:bg-border lg:before:pointer-events-none",
                                // FinServ: Deal Info column widened (35% -> 46.5% -> 60.5%).
                                isFinServDeal
                                  ? "lg:grid-cols-[minmax(0,39.5fr)_minmax(0,60.5fr)] lg:before:left-[calc(39.5%+3.6px)]"
                                  : "lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:before:left-[calc(65%+3.6px)]",
                              )}>
                                <div className={cn("min-w-0 flex flex-col gap-3 lg:order-1", isFinServDeal && "lg:row-span-3")}>
                                  {dealInfoWidgetNode && (isFinServDeal ? (
                                    // FinServ: grow to fit all fields — no inner scrolling.
                                    <div className="min-w-0 [&_.deal-info-widget]:!h-auto [&_.deal-info-widget]:!overflow-visible [&_.deal-info-widget>div]:!flex-none [&_.deal-info-widget>div]:!overflow-visible [&_.deal-info-widget>div>div]:!h-auto [&_.deal-info-widget>div>div]:!overflow-visible">{dealInfoWidgetNode}</div>
                                  ) : (
                                    <div className="relative flex-1 min-h-[240px]">
                                      <div className="absolute inset-0 [&>*]:!h-full">{dealInfoWidgetNode}</div>
                                    </div>
                                  ))}
                                </div>
                                <div className="min-w-0 flex flex-col gap-3 lg:order-2">
                                  <div className="shrink-0 flex flex-col sm:flex-row gap-3">
                                    <section aria-label="Deal actions" className="deal-actions-widget flex-1 min-w-0 flex items-center gap-2 rounded-lg border-0 bg-transparent p-2 h-[72px]">
                                      <div className="flex-1 min-w-0 h-full self-center">{renderDealActionCluster(true)}</div>
                                    </section>
                                  </div>
                                  <div className="min-w-0 [&_.deal-tasks-openitems-widget>div]:!h-[clamp(260px,calc(100vh-464px),640px)]">{tasksNode}</div>
                                </div>
                                {!isFinServDeal && (
                                <div className="min-w-0 lg:order-3 grid grid-cols-1 sm:grid-cols-2 gap-0">
                                  {fundingMixWidget && <div className="deal-fsmix-borderless min-w-0 lg:h-[300px] [&>div]:h-full [&_.fs-tab-widget]:h-full [&_.fs-tab-widget]:flex [&_.fs-tab-widget]:flex-col [&_.fs-tab-widget>div:nth-child(2)]:my-auto [&_*]:!border-0 [&_*]:!shadow-none [&_.fs-tab-widget]:!p-2">{fundingMixWidget}</div>}
                                  <div className={cn("min-w-0 lg:h-[300px] [&>section]:!mb-0 [&>section]:h-full [&>section]:overflow-hidden [&>section]:!border-0 [&>section>div:first-child]:!px-2 [&>section>div:first-child]:!pt-2 [&>section>div:first-child]:!pb-1 [&>section>div:last-child]:!px-2 [&>section>div:last-child]:!pb-2", !fundingMixWidget && "sm:col-span-2")}><DealActivityTimelineChart dealId={deal.id} /></div>
                                </div>
                                )}
                                {milestonesCalendarWidget && (
                                  <div className="relative min-w-0 min-h-[240px] lg:min-h-0 lg:order-4">
                                    <div>{milestonesCalendarWidget}</div>
                                  </div>
                                )}
                                {finservWidget && <div className="min-w-0">{finservWidget}</div>}
                              </div>
                            );
                          }
                          return (
                            <Fragment key={id}>
                              {(hasLeftTop || hasRightTop) && (
                                <>
                                  <div className="flex flex-col gap-2 min-w-0 lg:order-2">
                                    {useContextRailLayout && (
                                      <section aria-label="Deal actions" className="deal-actions-widget flex items-center gap-2 rounded-lg border-0 bg-transparent p-2 shrink-0" style={{ height: actionsWidgetHeight && actionsWidgetHeight > 0 ? actionsWidgetHeight : 64 }}>
                                        <div className="flex-1 min-w-0 h-full self-center">{renderDealActionCluster(true)}</div>
                                      </section>
                                    )}
                                    {fundingMixWidget}
                                    {milestonesCalendarWidget}
                                  </div>
                                  <div className="min-w-0 lg:order-1 flex flex-col gap-2">
                                    {(tasksWidget || openItemsWidget) && (
                                      <section
                                        aria-label="Tasks and open items"
                                        className="deal-tasks-openitems-widget flex flex-col overflow-hidden rounded-lg border-0 bg-transparent shadow-none [&>div>div[data-slot=card]]:!rounded-none [&>div>div[data-slot=card]]:!border-0 [&>div>div[data-slot=card]]:!shadow-none [&>div>div[data-slot=card]]:!bg-transparent"
                                      >
                                        {tasksWidget}
                                        {tasksWidget && openItemsWidget && <div className="shrink-0 border-t border-[#1E2C46]" />}
                                        {openItemsWidget}
                                      </section>
                                    )}
                                    <DealActivityTimelineChart dealId={deal.id} />
                                  </div>
                                </>
                              )}
                              {(hasBottom || dealInfoWidgetNode) && (
                                <>
                                  <div className="flex flex-col gap-2 min-w-0 lg:order-4">
                                    {hoursFeesWidget}
                                  </div>
                                  <div className="flex flex-col gap-2 min-w-0 lg:order-3">
                                    {dealInfoWidgetNode}
                                    {finservWidget}
                                  </div>
                                </>
                              )}
                            </Fragment>
                          );
                        }
                        default:
                          return null;
                      }
                    };

                    return [
                      ...acc,
                      <div key={`row-${index}`} className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
                        {renderPanel(panelId)}
                        {nextPanelId && renderPanel(nextPanelId)}
                      </div>
                    ];
                  }, [])}

                  {/* Activity Timeline + Benchmarks: permanently retired from
                      the Deal Info tab. Do not re-introduce. */}


                  </>
                  )}
                </TabsContent>

                <TabsContent value="lenders" className={cn(useContextRailLayout ? "mt-1" : "mt-2", "deal-tab-fade")}>
              <div className="deal-fs-tab-layout relative w-full max-w-full min-w-0 min-h-0 mx-auto overflow-x-hidden grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-4 items-start lg:before:content-[''] lg:before:absolute lg:before:inset-y-0 lg:before:left-[calc(65%-2.4px)] lg:before:w-px lg:before:-translate-x-1/2 lg:before:bg-border lg:before:pointer-events-none">
              <div ref={fsRailRef} className="flex w-full min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
              {/* Funding source mix pie (with drilldown) */}
              <FundingSourceMixPie
                lenders={deal.lenders || []}
                configuredStages={configuredStages as any}
                className="w-full min-w-0 text-center"
              />
              {/* Lender stage progress table */}
              {(() => {
                const norm = (s?: string) => (s || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
                const funnel = configuredStages.filter(s => s.group === 'on-deck' || s.group === 'active');
                if (funnel.length === 0) return null;
                const rows = (deal.lenders || []).filter((l: any) => {
                  const ts = norm(l.trackingStatus);
                  return ts === 'active' || ts === 'on deck';
                }).map((l: any) => {
                  const idx = funnel.findIndex(s => s.id === l.stage);
                  const stageLabel = configuredStages.find(s => s.id === l.stage)?.label || l.stage || '—';
                  const step = idx >= 0 ? idx + 1 : 0;
                  return { id: l.id, name: l.name, stageLabel, step, pct: (step / funnel.length) * 100 };
                }).sort((a, b) => b.step - a.step);
                if (rows.length === 0) return null;
                return (
                  <div className="fs-tab-widget flex h-[220px] w-full min-w-0 flex-col rounded-lg px-4 pt-3 pb-3">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-white">Stage Progress</span>
                      <span className="text-[11px] tabular-nums text-white">{rows.length} active</span>
                    </div>
                    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
                      {rows.map(r => (
                        <div key={r.id} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-3">
                          <span className="truncate text-[13px] text-white" title={r.name}>{r.name}</span>
                          <div
                            className="w-full overflow-hidden rounded-full"
                            style={{ height: 6, backgroundColor: 'rgba(148, 163, 184, 0.22)' }}
                          >
                            <div
                              className="rounded-full"
                              style={{ height: 6, width: `${Math.max(4, r.pct)}%`, backgroundColor: '#7EB8F7' }}
                            />
                          </div>
                          <span
                            className="max-w-[140px] truncate text-right text-[11px] text-white"
                            title={r.stageLabel}
                          >
                            {r.stageLabel}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {/* Top 3 pass reasons (vertical bars) */}
              {(() => {
                const norm = (s?: string) => (s || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
                const labelFor = (l: any) => norm(configuredStages.find(s => s.id === l.stage)?.label || l.stage);
                const isPassed = (l: any) => {
                  const ts = norm(l.trackingStatus);
                  const lb = labelFor(l);
                  return ts === 'passed' || ts === 'pass' || ts === 'not a fit' || lb === 'passed' || lb.includes('not a fit');
                };
                const reasonCounts = new Map<string, number>();
                (deal.lenders || []).filter(isPassed).forEach((l: any) => {
                  const raw: string = l.passReason || '';
                  passReasonCategories(raw, passReasons.map(r => r.label)).forEach(category => {
                    reasonCounts.set(category, (reasonCounts.get(category) || 0) + 1);
                  });
                });
                const topReasons = Array.from(reasonCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
                const maxReason = topReasons[0]?.[1] || 1;
                return (
                  <div className="fs-tab-widget w-full min-w-0 rounded-lg px-4 py-3">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-white">Top pass reasons</p>
                    {topReasons.length === 0 ? (
                      <div className="mt-3 flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/60 py-8 text-center">
                        <p className="text-sm font-medium text-foreground">No pass reasons logged yet</p>
                        <p className="text-xs text-muted-foreground">
                          When a funding source is marked Passed, the reason you select will appear here.
                        </p>
                      </div>
                    ) : (
                    <div className="mt-4 grid grid-cols-3 gap-4 items-end" style={{ height: 180 }}>
                      {topReasons.map(([label, count]) => (
                        <div key={label} className="flex h-full flex-col items-center justify-end gap-2">
                          <span className="text-xs font-mono tabular-nums text-white">{count}</span>
                          <div
                            className="w-full max-w-[72px] rounded-t-md bg-red-400/70"
                            style={{ height: `${Math.max(6, (count / maxReason) * 100)}%` }}
                          />
                          <span className="w-full truncate text-center text-[11px] text-white" title={label}>{label}</span>
                        </div>
                      ))}
                    </div>
                    )}
                  </div>
                );
              })()}
              </div>
              {/* Lenders Card */}
                 <Card
                   className="fs-tab-widget flex w-full min-w-0 flex-col min-h-0 overflow-hidden max-h-[80vh] lg:max-h-none lg:h-[var(--fs-rail-h)] lg:col-start-1 lg:row-start-1"
                   style={fsRailHeight ? ({ '--fs-rail-h': `${fsRailHeight}px` } as import("react").CSSProperties) : undefined}
                 >
                   <CardHeader className="pb-3 pt-3">
                       <div className="flex items-center gap-2 flex-wrap">
                          <div className="flex-1 shrink basis-[180px] min-w-[120px] max-w-[260px]">
                           <LenderSearchInput
                             lenderNames={lenderNames}
                             existingLenderNames={existingLenderNames}
                             onAddLender={addLender}
                             isLoadingLenders={masterLendersLoading || masterLendersLoadingMore}
                             onQueryChange={setLenderSearchQuery}
                           />
                         </div>
                         <div className="shrink-0">
                          <Suspense fallback={null}>
                           <LenderDirectoryDialog
                         existingLenderNames={existingLenderNames}
                         onAddLender={addLender}
                         onRemoveLender={removeLenderFromDeal}
                         dealId={id}
                         matchingEnabled={hasLenderMatchingAccess && hasNaitivePipelineAccess}
                         matchingCriteria={{
                           industry: savedMatchingCriteria.industry || dealWriteUpData.industries?.join(', ') || undefined,
                           dealValue: deal.value || undefined,
                           capitalAsk: dealWriteUpData.capitalAsk || undefined,
                           dealTypes: deal.dealTypes || dealWriteUpData.dealTypes || undefined,
                           geo: dealWriteUpData.location || undefined,
                           cashBurnOk: savedMatchingCriteria.cashBurnOk,
                           sponsorship: savedMatchingCriteria.sponsorship,
                         }}
                         dealLenders={(deal.lenders || []).map(l => ({ id: l.id, name: l.name }))}
                         aiSearchSlot={
                          hasLenderMatchingAccess && hasNaitivePipelineAccess ? (
                            <LenderSuggestionsPanel
                              dealId={id}
                              criteria={{
                                industry: savedMatchingCriteria.industry || dealWriteUpData.industries?.join(', ') || undefined,
                                dealValue: deal.value || undefined,
                                capitalAsk: dealWriteUpData.capitalAsk || undefined,
                                dealTypes: deal.dealTypes || dealWriteUpData.dealTypes || undefined,
                                geo: dealWriteUpData.location || undefined,
                                cashBurnOk: savedMatchingCriteria.cashBurnOk,
                                sponsorship: savedMatchingCriteria.sponsorship,
                              }}
                              existingLenderNames={deal.lenders?.map(l => l.name) || []}
                              onAddLender={addLender}
                            />
                          ) : null
                        }
                      />
                          </Suspense>
                        </div>
                       <div className="flex flex-wrap items-center justify-end gap-1.5 ml-auto min-w-0 shrink">
                      {deal.lenders && deal.lenders.length > 0 && (
                        <div className="min-w-0">
                        <ToggleGroup
                          type="multiple"
                          value={Array.from(lenderGroupFilters)}
                          onValueChange={(vals) => {
                            setLenderGroupFilters(new Set(vals as StageGroup[]));
                            // Clear individual stage filters whenever group chips change to keep semantics simple
                            setLenderStageFilters(new Set());
                          }}
                          className="flex flex-nowrap items-center gap-0.5"
                        >
                          {(() => {
                            const groupOrder = ['active', 'on-deck', 'on-hold', 'passed', 'excluded'];
                            const groupLabels: Record<string, string> = {
                              'excluded': 'Excluded',
                              'active': 'Active',
                              'on-hold': 'On Hold',
                              'on-deck': 'On Deck',
                              'passed': 'Passed',
                            };
                            const byId = new Map(stageGroups.map(g => [g.id, g]));
                            return groupOrder.map(id => {
                              const group = byId.get(id);
                              const label = group?.label || groupLabels[id];
                              const count = deal.lenders?.filter(l => {
                                const stage = configuredStages.find(s => s.id === l.stage);
                                return stage?.group === id;
                              }).length || 0;
                              const theme = getLenderStatusTheme(id);
                              const isActive = lenderGroupFilters.has(id as StageGroup);
                              return (
                                <ToggleGroupItem
                                  key={id}
                                  value={id}
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Filter by ${label}`}
                                  className={cn(
                                    'h-7 px-2.5 text-xs whitespace-nowrap shrink-0 rounded-md border transition-colors duration-150 inline-flex items-center gap-1.5',
                                    isActive ? theme.tabActive : cn(theme.tabIdle, theme.tabHover),
                                  )}
                                >
                                  <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', theme.dot)} />
                                  <span>{label}</span>
                                  {count > 0 && (
                                    <span
                                      className={cn(
                                        'ml-0.5 inline-flex items-center justify-center min-w-[1.1rem] h-[1.05rem] px-1 rounded-full text-[10px] font-medium tabular-nums leading-none transition-colors',
                                        isActive ? theme.countActive : theme.countIdle,
                                      )}
                                    >
                                      {count}
                                    </span>
                                  )}
                                </ToggleGroupItem>
                              );
                            });
                          })()}
                        </ToggleGroup>
                        </div>
                      )}
                          <div className="flex items-center gap-1 ml-2 pl-2 border-l border-white/10 shrink-0">
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className={cn('h-8 w-8', (lenderStageFilters.size > 0 || lenderTypeFilters.size > 0) && 'text-primary')}
                                aria-label="Filter lenders"
                                title="Filter lenders"
                              >
                                <Filter className="h-4 w-4" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent align="end" sideOffset={6} className="w-[260px] max-h-[70vh] overflow-y-auto p-3 bg-background border border-border shadow-xl">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stage</span>
                                {(lenderStageFilters.size > 0 || lenderTypeFilters.size > 0) && (
                                  <button
                                    type="button"
                                    className="text-[11px] text-muted-foreground hover:text-foreground"
                                    onClick={() => { setLenderStageFilters(new Set()); setLenderTypeFilters(new Set()); }}
                                  >
                                    Clear all
                                  </button>
                                )}
                              </div>
                              <div className="space-y-1.5">
                                {configuredStages.map((stage) => (
                                  <label key={stage.id} className="flex items-center gap-2 text-xs cursor-pointer">
                                    <Checkbox
                                      checked={lenderStageFilters.has(stage.id)}
                                      onCheckedChange={(checked) => {
                                        setLenderStageFilters(prev => {
                                          const next = new Set(prev);
                                          if (checked) next.add(stage.id); else next.delete(stage.id);
                                          return next;
                                        });
                                      }}
                                    />
                                    <span className="flex items-center gap-1.5">
                                      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', getLenderStatusTheme(stage.group).dot)} />
                                      {stage.label}
                                    </span>
                                  </label>
                                ))}
                              </div>
                              <div className="mt-3 pt-3 border-t border-border">
                                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Lender type</span>
                                <div className="mt-2 space-y-1.5">
                                  {availableLenderTypes.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground">No categories on this deal's funding sources.</p>
                                  ) : availableLenderTypes.map((type) => (
                                    <label key={type} className="flex items-center gap-2 text-xs cursor-pointer">
                                      <Checkbox
                                        checked={lenderTypeFilters.has(type)}
                                        onCheckedChange={(checked) => {
                                          setLenderTypeFilters(prev => {
                                            const next = new Set(prev);
                                            if (checked) next.add(type); else next.delete(type);
                                            return next;
                                          });
                                        }}
                                      />
                                      <span className="truncate" title={type}>{type}</span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                aria-label="Sort lenders"
                                title="Sort lenders"
                              >
                                <ArrowDownUp className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="text-xs">
                              <DropdownMenuItem onSelect={() => setLenderSort('none')}>No Sort</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('updated-desc')}>Last Updated: Newest to Oldest</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('updated-asc')}>Last Updated: Oldest to Newest</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('stage-furthest')}>Stage: Furthest to Slowest</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('stage-slowest')}>Stage: Slowest to Furthest</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('submitted-desc')}>Most recently submitted</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('updated-desc')}>Most recently updated</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setLenderSort('status-changed-desc')}>Most recently changed status</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-8 w-8"
                            onClick={() => setIsLendersKanbanOpen(true)}
                            aria-label="View"
                            title="View"
                          >
                            <LayoutGrid className="h-4 w-4" />
                          </Button>
                          </div>
                      </div>
                    </div>
                  </CardHeader>
                  
                    <CardContent className="flex-1 min-h-0 overflow-y-auto">
                  <div className="space-y-4">
                    {(!deal.lenders || deal.lenders.length === 0) && (
                      <div className="rounded-lg border border-dashed border-border/60 bg-muted/20 py-10 px-6 text-center">
                        <p className="text-sm font-medium">No funding sources on this deal yet</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Add funding sources using the search box or the directory above to start tracking lender activity.
                        </p>
                      </div>
                    )}
                    {deal.lenders && deal.lenders.length > 0 && (
                      <>
                        {lenderGroupFilters.size === 0 && lenderStageFilters.size === 0 ? (
                          // Flat list when "All" is selected - with drag and drop
                          <div>
                          <div className="hidden md:grid grid-cols-[minmax(180px,1.3fr)_130px_minmax(260px,2.6fr)_auto] items-center gap-4 border-b border-border px-2 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            {([
                              { label: 'Lender', asc: 'name-asc', desc: 'name-desc' },
                              { label: 'Stage', asc: 'stage-slowest', desc: 'stage-furthest' },
                              { label: 'Latest update', asc: 'updated-asc', desc: 'updated-desc' },
                            ] as const).map((col) => {
                              const active = lenderSort === col.asc ? 'asc' : lenderSort === col.desc ? 'desc' : null;
                              return (
                                <button
                                  key={col.label}
                                  type="button"
                                  onClick={() => setLenderSort(active === 'asc' ? col.desc : active === 'desc' ? 'none' : col.asc)}
                                  aria-label={`Sort by ${col.label}`}
                                  className={cn(
                                    'flex items-center gap-1 text-left uppercase tracking-wider transition-colors hover:text-foreground',
                                    active && 'text-foreground',
                                  )}
                                >
                                  {col.label}
                                  {active === 'asc' ? (
                                    <ArrowUp className="h-3 w-3" />
                                  ) : active === 'desc' ? (
                                    <ArrowDown className="h-3 w-3" />
                                  ) : (
                                    <ArrowDownUp className="h-3 w-3 opacity-40" />
                                  )}
                                </button>
                              );
                            })}
                            <span className="text-right">Actions</span>
                          </div>
                          <DndContext
                            sensors={sensors}
                            collisionDetection={closestCenter}
                            onDragEnd={handleLenderDragEnd}
                          >
                            <SortableContext
                              items={filteredSortedLenders.map(l => l.id)}
                              strategy={verticalListSortingStrategy}
                            >
                              {filteredSortedLenders.map((lender, index) => {
                                // Defensive: a single malformed deal_lender record (e.g. missing
                                // name / id after a partial write) must not crash the entire
                                // Funding Sources section. Skip non-objects outright, and wrap
                                // the row render in an error boundary so downstream field
                                // access can throw without blanking the list.
                                if (!lender || typeof lender !== 'object') {
                                  // eslint-disable-next-line no-console
                                  console.warn('[FundingSources] skipping non-object deal_lender at index', index, lender);
                                  return null;
                                }
                                const safeName = typeof lender.name === 'string' ? lender.name : '';
                                const lenderOutstandingItems = outstandingItems.filter(
                                  item => Array.isArray(item.requestedBy)
                                    ? item.requestedBy.includes(safeName)
                                    : item.requestedBy === safeName
                                );
                                const staleStatus = (() => {
                                  try { return isLenderStale(lender); }
                                  catch (e) {
                                    // eslint-disable-next-line no-console
                                    console.error('[FundingSources] isLenderStale threw for', lender?.id, e);
                                    return { isStale: false, isUrgent: false } as ReturnType<typeof isLenderStale>;
                                  }
                                })();
                                const shouldAnimate = highlightStale && staleStatus.isStale;
                                const rowKey = lender.id || `lender-idx-${index}`;
                                return (
                                  <LenderRowBoundary key={rowKey} lenderId={lender.id} lenderName={lender.name}>
                                  <SortableLenderItem key={lender.id} lender={lender}>
                                    <div
                                      data-lender-id={lender.id}
                                      data-lender-stale={staleStatus.isStale ? 'true' : undefined}
                                      className={cn(
                                        'deal-plain-row relative border-b border-border/60 px-2 pt-6 pb-3 transition-colors hover:bg-muted/30',
                                        staleStatus.isStale && staleStatus.isUrgent && 'bg-destructive/5',
                                        staleStatus.isStale && !staleStatus.isUrgent && 'bg-warning/5',
                                        shouldAnimate && 'animate-pulse-highlight'
                                      )}>
                                      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.2fr)_120px_minmax(0,2.4fr)_auto] md:items-start md:gap-3">
                                         <div className="min-w-0 flex items-start justify-between gap-2">
                                   <div className="flex items-center gap-1 group/lender -ml-1 min-w-0">
                                    {scoreConfig.enabled && lender.score != null && (
                                      <Badge variant="outline" className="text-[10px] font-semibold px-1.5 py-0 h-4 shrink-0" style={getScoreStyles(lender.score, scoreConfig).badge}>
                                        {lender.score}
                                      </Badge>
                                    )}
                                    <AlertDialog>
                                      <AlertDialogTrigger asChild>
                                        <button className="opacity-0 group-hover/lender:opacity-100 transition-opacity text-muted-foreground hover:text-destructive -ml-0.5 shrink-0">
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      </AlertDialogTrigger>
                                      <AlertDialogContent>
                                        <AlertDialogHeader>
                                          <AlertDialogTitle>Remove lender</AlertDialogTitle>
                                          <AlertDialogDescription>
                                            Are you sure you want to remove {lender.name} from this deal?
                                          </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                                          <AlertDialogAction onClick={() => removeLenderFromDeal(lender.id)}>Remove</AlertDialogAction>
                                        </AlertDialogFooter>
                                      </AlertDialogContent>
                                    </AlertDialog>
                                      <div className="flex flex-col min-w-0">
                                      <button 
                                        className="font-medium truncate text-left hover:text-primary hover:underline cursor-pointer"
                                        onClick={() => setSelectedLenderName(lender.name)}
                                      >
                                        {lender.name}
                                      </button>
                                        <LenderTermSummary dealId={deal.id} dealLenderId={lender.id} />
                                        <LenderNoteTimestamp
                                          updatedAt={lender.notesUpdatedAt}
                                          additionalDates={[
                                            lender.lastStatusChangeAt,
                                            lender.updatedAt,
                                            lender.submittedAt,
                                            lender.onDeckAt,
                                            lender.onHoldAt,
                                            lender.approvedAt,
                                            lender.passedAt,
                                            lender.declinedAt,
                                            lender.excludedAt,
                                          ]}
                                        />
                                    </div>
                                  </div>
                                        </div>
                                        <div className="min-w-0 space-y-1.5">
                                  <Select
                                    value={lender.stage}
                                    onOpenChange={(open) => setLenderDropdownOpen(open)}
                                    onValueChange={(value: LenderStage) => {
                                      const newStage = configuredStages.find(s => s.id === value);
                                      if (newStage?.group === 'passed') {
                                        const currentStageConfig = configuredStages.find(s => s.id === lender.stage);
                                        const isAlreadyPassed = currentStageConfig?.group === 'passed' && value === lender.stage;
                                        setPendingPassStageChange({ lenderId: lender.id, newStageId: value, isEditing: isAlreadyPassed });
                                        // Pre-populate existing reasons when editing
                                        if (isAlreadyPassed && lender.passReason) {
                                          hydratePassReasonSelection(lender.passReason || '', lender.notes);
                                        } else {
                                          setSelectedPassReasons([]); setOtherPassReasonText("");
                                        }
                                        setPassReasonDialogOpen(true);
                                      } else {
                                        // Update local state optimistically
                                        setDeal(prev => {
                                          if (!prev) return prev;
                                          const updatedLenders = prev.lenders?.map(l => 
                                            l.id === lender.id ? { ...l, stage: value, passReason: undefined, updatedAt: new Date().toISOString() } : l
                                          );
                                          return { ...prev, lenders: updatedLenders };
                                        });
                                        
                                        // Persist to database
                                        const newGroup = newStage?.group || 'active';
                                        withSavingAsync(`lender-stage-${lender.id}`, async () => {
                                          await updateLenderInDb(lender.id, { 
                                            stage: value, 
                                            trackingStatus: newGroup,
                                            passReason: undefined 
                                          });
                                        });
                                        
                                        // Check if lender moved to "term-sheets" stage - prompt for milestone completion
                                        if (value === 'term-sheets') {
                                          checkTermSheetMilestone(lender.name);
                                        }
                                      }
                                    }}
                                  >
                                    <SelectTrigger className={cn(
                                      "h-7 w-full justify-start gap-1.5 rounded-md border px-2.5 text-xs [&>svg]:h-3 [&>svg]:w-3",
                                      getLenderStatusTheme(configuredStages.find(s => s.id === lender.stage)?.group).tabActive,
                                    )}>
                                      <SelectValue>
                                        <span className="flex items-center gap-1.5">
                                          <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', getLenderStatusTheme(configuredStages.find(s => s.id === lender.stage)?.group).dot)} />
                                          {formatRenderedLenderStage(lender.stage)}
                                        </span>
                                      </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                      {configuredStages.map((stage) => {
                                        const isCurrentPassedStage = stage.group === 'passed' && stage.id === lender.stage && lender.passReason;
                                        return (
                                          <SelectItem key={stage.id} value={stage.id}>
                                            <span className="flex items-center gap-1.5">
                                              {(stage.group === 'passed' || stage.group === 'excluded') && (
                                                <span className="w-2 h-2 rounded-full bg-destructive shrink-0" />
                                              )}
                                              {stage.label}
                                              {isCurrentPassedStage && (
                                                <span
                                                  className="ml-1 text-muted-foreground hover:text-foreground"
                                                  title="Edit pass reasons"
                                                  onPointerDown={(e) => {
                                                    e.stopPropagation();
                                                    e.preventDefault();
                                                    // Close select and open edit dialog
                                                    const trigger = (e.target as HTMLElement).closest('[data-radix-collection-item]');
                                                    if (trigger) {
                                                      // Programmatically close select by blurring
                                                      (document.activeElement as HTMLElement)?.blur();
                                                    }
                                                    setPendingPassStageChange({ lenderId: lender.id, newStageId: lender.stage, isEditing: true });
                                                    hydratePassReasonSelection(lender.passReason! || '', lender.notes);
                                                    setTimeout(() => setPassReasonDialogOpen(true), 100);
                                                  }}
                                                >
                                                  <Pencil className="h-3 w-3" />
                                                </span>
                                              )}
                                            </span>
                                          </SelectItem>
                                        );
                                      })}
                                    </SelectContent>
                                  </Select>
                                  {/* NDA & Marketing Materials Status Icons */}
                                  {(() => {
                                    const summary = getLenderSummary(lender.name);
                                    return (
                                      <div className="flex items-center justify-evenly">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <div className={cn("p-0.5 rounded", summary.hasNda ? "text-primary" : "text-muted-foreground/50")}>
                                              <FileSignature className="h-4 w-4" />
                                            </div>
                                          </TooltipTrigger>
                                          <TooltipContent><p>{summary.hasNda ? 'NDA on file' : 'No NDA'}</p></TooltipContent>
                                        </Tooltip>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <div className={cn("p-0.5 rounded", summary.hasMarketingMaterials ? "text-primary" : "text-muted-foreground/50")}>
                                              <Megaphone className="h-4 w-4" />
                                            </div>
                                          </TooltipTrigger>
                                          <TooltipContent><p>{summary.hasMarketingMaterials ? 'Marketing materials on file' : 'No marketing materials'}</p></TooltipContent>
                                        </Tooltip>
                                      </div>
                                    );
                                  })()}
                                  {substagesEnabled && (
                                  <Select
                                    value={lender.substage || '__none__'}
                                    onOpenChange={(open) => setLenderDropdownOpen(open)}
                                    onValueChange={(value: LenderSubstage) => {
                                      const newSubstage = value === '__none__' ? undefined : value;
                                      
                                      // Update local state optimistically
                                      setDeal(prev => {
                                        if (!prev) return prev;
                                        const updatedLenders = prev.lenders?.map(l => 
                                          l.id === lender.id ? { ...l, substage: newSubstage, updatedAt: new Date().toISOString() } : l
                                        );
                                        return { ...prev, lenders: updatedLenders };
                                      });
                                      
                                      // Persist to database
                                      withSavingAsync(`lender-substage-${lender.id}`, async () => {
                                        await updateLenderInDb(lender.id, { substage: newSubstage });
                                      });
                                    }}
                                  >
                                    <SelectTrigger className="w-full h-7 text-xs rounded-lg px-2 bg-muted/50 border-0 justify-start">
                                      <SelectValue placeholder="Milestone">
                                        {lender.substage ? formatRenderedLenderMilestone(lender.substage) : 'Milestone'}
                                      </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="__none__">None</SelectItem>
                                      {configuredSubstages.map((substage) => (
                                        <SelectItem key={substage.id} value={substage.id}>
                                          {substage.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  )}
                                         </div>
                                        <div className="min-w-0">
                                {/* Funding Source Notes */}
                                <div className="space-y-1 min-w-0">
                                  <div className="flex items-start gap-2">
                                    <LenderNotesField
                                      lenderId={lender.id}
                                      initialValue={lender.notes || ''}
                                      onSave={commitLenderNotes}
                                      onApprovePass={approveAiPass}                                      passReasons={passReasons}                                      alreadyPassed={lender.trackingStatus === 'passed'}
                                      isSaving={isSaving(`lender-notes-${lender.id}`)}
                                      showSuccess={savedNotesFlash.has(lender.id)}
                                      onFocusChange={handleNotesFocusChange}
                                      className="min-h-[48px] h-12"
                                      rows={2}
                                    />
                                    {/* Expand button - shows popover with full notes */}
                                    <Popover>
                                      <PopoverTrigger asChild>
                                        <button
                                          className="text-muted-foreground hover:text-foreground mt-1.5"
                                          title="Expand notes"
                                        >
                                          <Maximize2 className="h-3.5 w-3.5" />
                                        </button>
                                      </PopoverTrigger>
                                      <PopoverContent 
                                        className="w-80 p-3" 
                                        side="right" 
                                        align="start"
                                      >
                                        <div className="space-y-2">
                                          <div className="flex items-center justify-between">
                                            <span className="text-sm font-medium">{lender.name} Notes</span>
                                            {lender.notesUpdatedAt && (
                                              <span className="text-[10px] text-muted-foreground">
                                                Updated {format(new Date(lender.notesUpdatedAt), 'MMM d, yyyy')}
                                              </span>
                                            )}
                                          </div>
                                          <LenderNotesField
                                            lenderId={lender.id}
                                            initialValue={lender.notes || ''}
                                            onSave={commitLenderNotes}
                                            onApprovePass={approveAiPass}                                            passReasons={passReasons}                                            alreadyPassed={lender.trackingStatus === 'passed'}
                                            isSaving={isSaving(`lender-notes-${lender.id}`)}
                                            showSuccess={savedNotesFlash.has(lender.id)}
                                            onFocusChange={handleNotesFocusChange}
                                            className="min-h-[120px]"
                                            rows={6}
                                          />
                                        </div>
                                      </PopoverContent>
                                    </Popover>
                                  </div>
                                  {/* Notes History - Collapsible list */}
                                  {lender.notesHistory && lender.notesHistory.length > 0 && (
                                    <Collapsible 
                                      open={expandedLenderHistory.has(lender.id)}
                                      onOpenChange={(open) => {
                                        setExpandedLenderHistory(prev => {
                                          const next = new Set(prev);
                                          if (open) {
                                            next.add(lender.id);
                                          } else {
                                            next.delete(lender.id);
                                          }
                                          return next;
                                        });
                                      }}
                                      className="ml-5"
                                    >
                                      <CollapsibleTrigger className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground">
                                        <History className="h-3 w-3" />
                                        <span>{lender.notesHistory.length} previous note{lender.notesHistory.length > 1 ? "s" : ""}</span>
                                        {expandedLenderHistory.has(lender.id) ? (
                                          <ChevronUp className="h-3 w-3" />
                                        ) : (
                                          <ChevronDown className="h-3 w-3" />
                                        )}
                                      </CollapsibleTrigger>
                                      <CollapsibleContent className="mt-1 space-y-1.5">
                                        {lender.notesHistory.map((historyItem, idx) => (
                                          <div key={historyItem.id || idx} className="flex items-start gap-2 text-xs bg-muted/30 rounded px-2 py-1.5 group/note relative">
                                            <span className="text-[10px] text-muted-foreground whitespace-nowrap mt-0.5">
                                              {format(new Date(historyItem.updatedAt), "MM-dd HH:mm")}
                                            </span>
                                            <p className="text-foreground/80 pr-5">{historyItem.text}</p>
                                            {historyItem.id && (
                                              <button
                                                onClick={() => deleteLenderNoteHistory(historyItem.id!, lender.id)}
                                                className="absolute top-1.5 right-1.5 opacity-0 group-hover/note:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                                              >
                                                <Trash2 className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        ))}
                                      </CollapsibleContent>
                                    </Collapsible>
                                  )}
                                </div>
                                        </div>
                                        <div className="flex items-start gap-1 shrink-0 md:justify-end md:pr-1">
                                          <LenderFollowUpPopover
                                            className={"h-8 w-8 inline-flex items-center justify-center rounded-md border border-border/60 bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"}
                                            dealId={deal.id}
                                            dealName={deal.name}
                                            company={deal.company}
                                            dealLenderId={lender.id}
                                            lenderName={lender.name}
                                            lenderStage={configuredStages.find(s => s.id === lender.stage)?.label || lender.stage}
                                            lenderNotes={lender.notes}
                                            lenderUpdatedAt={lender.updatedAt}
                                            onSent={() => refreshDeals?.()}
                                          />
                                          <LogLenderActivityPopover
                                            className={"h-8 w-8 inline-flex items-center justify-center rounded-md border border-border/60 bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"}
                                            dealId={deal.id}
                                            dealLenderId={lender.id}
                                            lenderName={lender.name}
                                            currentNotes={lender.notes}
                                            onLogged={() => refreshDeals?.()}
                                          />
                                          <CreateLenderTaskButton
                                            className={"h-8 w-8 inline-flex items-center justify-center rounded-md border border-border/60 bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"}
                                            dealId={deal.id}
                                            lenderId={lender.id}
                                            lenderName={lender.name}
                                          />
                                        </div>
                                      </div>
                                {/* Lender History Warning Hint */}
                                {(() => {
                                  const warning = lenderWarningsMap?.get(lender.name);
                                  if (!warning || warning.isDismissed) return null;
                                  return (
                                    <LenderHistoryHint
                                      warning={warning}
                                      dealId={deal.id}
                                      onViewHistory={() => setHistoryDrawerLender(lender.name)}
                                      className="mt-2"
                                    />
                                  );
                                })()}
                                <RequestedItemsSummary
                                  items={lenderOutstandingItems}
                                  lenderName={lender.name}
                                  onViewAll={() => setRequestedItemsDrawerLender(lender.name)}
                                />
                                    </div>
                                  </SortableLenderItem>
                                  </LenderRowBoundary>
                                );
                              })}
                            </SortableContext>
                          </DndContext>
                          </div>
                        ) : (
                          // Grouped list when a specific group is selected
                          stageGroups
                            .filter(group => lenderGroupFilters.has(group.id))
                            .map(group => {
                              const groupLenders = filteredSortedLenders.filter(l => {
                                const stage = configuredStages.find(s => s.id === l.stage);
                                return stage?.group === group.id;
                              }) || [];
                              
                              if (groupLenders.length === 0) return null;
                              
                              return (
                                <div key={group.id} className="space-y-3">
                                  <div className="flex items-center gap-2 pb-1 border-b border-border">
                                    <span className={`h-2.5 w-2.5 rounded-full ${group.color}`} />
                                    <span className="text-sm font-medium text-muted-foreground">
                                      {group.label} ({groupLenders.length})
                                    </span>
                                  </div>
                                  {groupLenders.map((lender, index) => {
                                    if (!lender || typeof lender !== 'object') {
                                      // eslint-disable-next-line no-console
                                      console.warn('[FundingSources] skipping non-object deal_lender in group', group?.id, 'at index', index, lender);
                                      return null;
                                    }
                                    const safeName = typeof lender.name === 'string' ? lender.name : '';
                                    const lenderOutstandingItems = outstandingItems.filter(
                                      item => Array.isArray(item.requestedBy)
                                        ? item.requestedBy.includes(safeName)
                                        : item.requestedBy === safeName
                                    );
                                    const rowKey = lender.id || `${group?.id ?? 'grp'}-idx-${index}`;
                                    return (
                                       <LenderRowBoundary key={rowKey} lenderId={lender.id} lenderName={lender.name}>
                                       <div key={lender.id} className="relative border-b border-border/60 px-2 py-3 transition-colors hover:bg-muted/30">
                                         <div className="absolute right-3 top-3 flex items-center gap-1 z-10">
                                           <LenderFollowUpPopover
                                             dealId={deal.id}
                                             dealName={deal.name}
                                             company={deal.company}
                                             dealLenderId={lender.id}
                                             lenderName={lender.name}
                                             lenderStage={configuredStages.find(s => s.id === lender.stage)?.label || lender.stage}
                                             lenderNotes={lender.notes}
                                             lenderUpdatedAt={lender.updatedAt}
                                             onSent={() => refreshDeals?.()}
                                           />
                                           <LogLenderActivityPopover
                                             dealId={deal.id}
                                             dealLenderId={lender.id}
                                             lenderName={lender.name}
                                             currentNotes={lender.notes}
                                             onLogged={() => refreshDeals?.()}
                                           />
                                           <CreateLenderTaskButton
                                             dealId={deal.id}
                                             lenderId={lender.id}
                                             lenderName={lender.name}
                                           />
                                         </div>
                                         <div className="grid grid-cols-[160px_160px_140px_1fr] items-center gap-3 pr-16">
                                          <div className="flex items-center gap-1 group/lender -ml-1">
                                            {scoreConfig.enabled && lender.score != null && (
                                              <Badge variant="outline" className="text-[10px] font-semibold px-1.5 py-0 h-4 shrink-0" style={getScoreStyles(lender.score, scoreConfig).badge}>
                                                {lender.score}
                                              </Badge>
                                            )}
                                            <AlertDialog>
                                              <AlertDialogTrigger asChild>
                                                <button className="opacity-0 group-hover/lender:opacity-100 transition-opacity text-muted-foreground hover:text-destructive -ml-0.5 shrink-0">
                                                  <X className="h-3.5 w-3.5" />
                                                </button>
                                              </AlertDialogTrigger>
                                              <AlertDialogContent>
                                                <AlertDialogHeader>
                                                  <AlertDialogTitle>Remove lender</AlertDialogTitle>
                                                  <AlertDialogDescription>
                                                    Are you sure you want to remove {lender.name} from this deal?
                                                  </AlertDialogDescription>
                                                </AlertDialogHeader>
                                                <AlertDialogFooter>
                                                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                                                  <AlertDialogAction onClick={() => removeLenderFromDeal(lender.id)}>Remove</AlertDialogAction>
                                                </AlertDialogFooter>
                                              </AlertDialogContent>
                                            </AlertDialog>
                                             <div className="flex flex-col min-w-0">
                                              <button 
                                                className="font-medium truncate text-left hover:text-primary hover:underline cursor-pointer"
                                                onClick={() => setSelectedLenderName(lender.name)}
                                              >
                                                {lender.name}
                                              </button>
                                               <LenderTermSummary dealId={deal.id} dealLenderId={lender.id} />
                                               <LenderNoteTimestamp
                                                 updatedAt={lender.notesUpdatedAt}
                                                 additionalDates={[
                                                   lender.lastStatusChangeAt,
                                                   lender.updatedAt,
                                                   lender.submittedAt,
                                                   lender.onDeckAt,
                                                   lender.onHoldAt,
                                                   lender.approvedAt,
                                                   lender.passedAt,
                                                   lender.declinedAt,
                                                   lender.excludedAt,
                                                 ]}
                                               />
                                            </div>
                                          </div>
                                          <Select
                                            value={lender.stage}
                                            onOpenChange={(open) => setLenderDropdownOpen(open)}
                                            onValueChange={(value: LenderStage) => {
                                              const newStage = configuredStages.find(s => s.id === value);
                                              if (newStage?.group === 'passed') {
                                                const currentStageConfig = configuredStages.find(s => s.id === lender.stage);
                                                const isAlreadyPassed = currentStageConfig?.group === 'passed' && value === lender.stage;
                                                setPendingPassStageChange({ lenderId: lender.id, newStageId: value, isEditing: isAlreadyPassed });
                                                if (isAlreadyPassed && lender.passReason) {
                                                  hydratePassReasonSelection(lender.passReason || '', lender.notes);
                                                } else {
                                                  setSelectedPassReasons([]); setOtherPassReasonText("");
                                                }
                                                setPassReasonDialogOpen(true);
                                              } else {
                                                // Update local state optimistically
                                                setDeal(prev => {
                                                  if (!prev) return prev;
                                                  const updatedLenders = prev.lenders?.map(l => 
                                                    l.id === lender.id ? { ...l, stage: value, passReason: undefined, updatedAt: new Date().toISOString() } : l
                                                  );
                                                  return { ...prev, lenders: updatedLenders };
                                                });
                                                
                                                // Persist to database
                                                const newGroup = newStage?.group || 'active';
                                                withSavingAsync(`lender-stage-${lender.id}`, async () => {
                                                  await updateLenderInDb(lender.id, { 
                                                    stage: value, 
                                                    trackingStatus: newGroup,
                                                    passReason: undefined 
                                                  });
                                                });
                                                
                                                // Check if lender moved to "term-sheets" stage - prompt for milestone completion
                                                if (value === 'term-sheets') {
                                                  checkTermSheetMilestone(lender.name);
                                                }
                                              }
                                            }}
                                          >
                                            <SelectTrigger className="w-full h-7 text-xs rounded-lg px-2 bg-secondary border-0 justify-start">
                                              <SelectValue>
                                                <span className="flex items-center gap-1.5">
                                                  {(() => {
                                                    const g = configuredStages.find(s => s.id === lender.stage)?.group;
                                                    return (g === 'passed' || g === 'excluded') ? (
                                                      <span className="w-2 h-2 rounded-full bg-destructive shrink-0" />
                                                    ) : null;
                                                  })()}
                                                  {formatRenderedLenderStage(lender.stage)}
                                                </span>
                                              </SelectValue>
                                            </SelectTrigger>
                                            <SelectContent>
                                              {configuredStages.map((stage) => {
                                                const isCurrentPassedStage = stage.group === 'passed' && stage.id === lender.stage && lender.passReason;
                                                return (
                                                  <SelectItem key={stage.id} value={stage.id}>
                                                    <span className="flex items-center gap-1.5">
                                                      {(stage.group === 'passed' || stage.group === 'excluded') && (
                                                        <span className="w-2 h-2 rounded-full bg-destructive shrink-0" />
                                                      )}
                                                      {stage.label}
                                                      {isCurrentPassedStage && (
                                                        <span
                                                          className="ml-1 text-muted-foreground hover:text-foreground"
                                                          title="Edit pass reasons"
                                                          onPointerDown={(e) => {
                                                            e.stopPropagation();
                                                            e.preventDefault();
                                                            (document.activeElement as HTMLElement)?.blur();
                                                            setPendingPassStageChange({ lenderId: lender.id, newStageId: lender.stage, isEditing: true });
                                                            hydratePassReasonSelection(lender.passReason! || '', lender.notes);
                                                            setTimeout(() => setPassReasonDialogOpen(true), 100);
                                                          }}
                                                        >
                                                          <Pencil className="h-3 w-3" />
                                                        </span>
                                                      )}
                                                    </span>
                                                  </SelectItem>
                                                );
                                              })}
                                            </SelectContent>
                                          </Select>
                                          {substagesEnabled && (
                                          <Select
                                            value={lender.substage || '__none__'}
                                            onOpenChange={(open) => setLenderDropdownOpen(open)}
                                            onValueChange={(value: LenderSubstage) => {
                                              const newSubstage = value === '__none__' ? undefined : value;
                                              
                                              // Update local state optimistically
                                              setDeal(prev => {
                                                if (!prev) return prev;
                                                const updatedLenders = prev.lenders?.map(l => 
                                                  l.id === lender.id ? { ...l, substage: newSubstage, updatedAt: new Date().toISOString() } : l
                                                );
                                                return { ...prev, lenders: updatedLenders };
                                              });
                                              
                                              // Persist to database
                                              withSavingAsync(`lender-substage-${lender.id}`, async () => {
                                                await updateLenderInDb(lender.id, { substage: newSubstage });
                                              });
                                            }}
                                          >
                                            <SelectTrigger className="w-full h-7 text-xs rounded-lg px-2 bg-muted/50 border-0 justify-start">
                                              <SelectValue placeholder="Milestone">
                                                {lender.substage ? formatRenderedLenderMilestone(lender.substage) : 'Milestone'}
                                              </SelectValue>
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="__none__">None</SelectItem>
                                              {configuredSubstages.map((substage) => (
                                                <SelectItem key={substage.id} value={substage.id}>
                                                  {substage.label}
                                                </SelectItem>
                                              ))}
                                            </SelectContent>
                                          </Select>
                                          )}
                                        </div>
                                        {/* Lender History Warning Hint (grouped view) */}
                                        {(() => {
                                          const warning = lenderWarningsMap?.get(lender.name);
                                          if (!warning || warning.isDismissed) return null;
                                          return (
                                            <LenderHistoryHint
                                              warning={warning}
                                              dealId={deal.id}
                                              onViewHistory={() => setHistoryDrawerLender(lender.name)}
                                              className="mt-2"
                                            />
                                          );
                                        })()}
                                        <RequestedItemsSummary
                                          items={lenderOutstandingItems}
                                          lenderName={lender.name}
                                          onViewAll={() => setRequestedItemsDrawerLender(lender.name)}
                                        />
                                        {/* Funding Source Notes */}
                                        <div className="ml-2 mt-2 space-y-1">
                                          <div className="flex items-start gap-2">
                                            <LenderNotesField
                                              lenderId={lender.id}
                                              initialValue={lender.notes || ''}
                                              onSave={commitLenderNotes}
                                              onApprovePass={approveAiPass}                                              passReasons={passReasons}                                              alreadyPassed={lender.trackingStatus === 'passed'}
                                              isSaving={isSaving(`lender-notes-${lender.id}`)}
                                              showSuccess={savedNotesFlash.has(lender.id)}
                                              onFocusChange={handleNotesFocusChange}
                                              className={cn(
                                                "py-1.5",
                                                expandedLenderNotes.has(lender.id) ? 'min-h-[100px]' : 'min-h-[32px] h-8',
                                              )}
                                              rows={expandedLenderNotes.has(lender.id) ? 4 : 1}
                                            />
                                            <button
                                              onClick={() => {
                                                setExpandedLenderNotes(prev => {
                                                  const next = new Set(prev);
                                                  if (next.has(lender.id)) {
                                                    next.delete(lender.id);
                                                  } else {
                                                    next.add(lender.id);
                                                  }
                                                  return next;
                                                });
                                              }}
                                              className="text-muted-foreground hover:text-foreground mt-1.5"
                                            >
                                              {expandedLenderNotes.has(lender.id) ? (
                                                <Minimize2 className="h-3.5 w-3.5" />
                                              ) : (
                                                <Maximize2 className="h-3.5 w-3.5" />
                                              )}
                                            </button>
                                          </div>
                                          {/* Notes History */}
                                          {lender.notesHistory && lender.notesHistory.length > 0 && (
                                            <div className="ml-5">
                                              <button
                                                onClick={() => {
                                                  setExpandedLenderHistory(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(lender.id)) {
                                                      next.delete(lender.id);
                                                    } else {
                                                      next.add(lender.id);
                                                    }
                                                    return next;
                                                  });
                                                }}
                                                className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
                                              >
                                                <History className="h-3 w-3" />
                                                <span>{lender.notesHistory.length} previous note{lender.notesHistory.length > 1 ? 's' : ''}</span>
                                                {expandedLenderHistory.has(lender.id) ? (
                                                  <ChevronUp className="h-3 w-3" />
                                                ) : (
                                                  <ChevronDown className="h-3 w-3" />
                                                )}
                                              </button>
                                              {expandedLenderHistory.has(lender.id) && (
                                                <div className="mt-1 space-y-1 border-l-2 border-muted pl-2">
                                                  {lender.notesHistory.map((historyItem, idx) => (
                                                    <div key={historyItem.id || idx} className="text-xs group/note relative">
                                                      <span className="text-[10px] text-muted-foreground">
                                                        {format(new Date(historyItem.updatedAt), 'MM-dd')}
                                                      </span>
                                                      <p className="text-foreground/80 mt-0.5 pr-5">{historyItem.text}</p>
                                                      {historyItem.id && (
                                                        <button
                                                          onClick={() => deleteLenderNoteHistory(historyItem.id!, lender.id)}
                                                          className="absolute top-0 right-0 opacity-0 group-hover/note:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                                                        >
                                                          <Trash2 className="h-3 w-3" />
                                                        </button>
                                                      )}
                                                    </div>
                                                  ))}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                       </div>
                                       </LenderRowBoundary>
                                    );
                                  })}
                                </div>
                              );
                            })
                        )}
                      </>
                    )}
                  </div>
                    </CardContent>
                  
                </Card>
              </div>

                </TabsContent>

                {canSeeAnalysisTab && !analysisGrayed && (
                <TabsContent value="analysis" className={cn("mt-6", "deal-tab-fade")}>
                  <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading…</div>}>
                    <SaaSModelTab dealId={id!} dealData={{ company: deal.company, value: deal.value, stage: deal.stage }} />
                  </Suspense>
                </TabsContent>
                )}

                {hasDealManagementAccess && (
                <TabsContent value="deal-management" className={cn("mt-6 overflow-hidden", "deal-tab-fade")}>
                  <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading…</div>}>
                    <DealManagementTab dealId={id!} dealName={deal.company} dealValue={deal.value} dealStage={deal.stage} dealType={deal.dealTypes?.[0]} dealStatus={deal.status} lenderCount={deal.lenders?.length} />
                  </Suspense>
                </TabsContent>
                )}

                {hasWriteUpTabAccess && (
                <TabsContent value="deal-writeup" className={cn("mt-6 min-w-0", "deal-tab-fade")}>
                  <DealWriteUp
                    key={id}
                    dealId={id!}
                    data={dealWriteUpData}
                    onChange={setDealWriteUpData}
                    onSave={saveWriteupNow}
                    onCancel={() => setDealInfoTab('deal-info')}
                    isSaving={isSavingWriteup}
                    autoSaveStatus={autoSaveStatus}
                    markFieldEdited={markFieldEdited}
                    isFieldEdited={isFieldEdited}
                    editedCount={editedCount}
                    editedFieldKeys={editedFieldKeys}
                    resetAllEditFlags={resetAllEditFlags}
                  />
                </TabsContent>
                )}

                <TabsContent value="data-room" className={cn("mt-6 min-w-0", "deal-tab-fade")}>
                  <Card className="w-full max-w-full overflow-hidden p-0" style={{ height: 'calc(100vh - 190px)' }}>
                    <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading data room…</div>}>
                      <VdrErrorBoundary>
                        <VdrShell dealId={id!} embedded />
                      </VdrErrorBoundary>
                    </Suspense>
                  </Card>
                </TabsContent>

                <TabsContent value="activity-log" className={cn("mt-6 min-w-0", "deal-tab-fade")}>
                  <div className="flex min-w-0 gap-4" style={{ height: 'calc(100vh - 200px)' }}>
                    {/* Left rail: Activity / Communications are the primary menu,
                        their filters render as sub-items but keep toggle behaviour. */}
                    <nav className="w-[196px] shrink-0 overflow-y-auto rounded-md border border-white/10 bg-white/[0.03] p-1.5">
                      <button
                        type="button"
                        onClick={() => setActivityView('activity')}
                        className={cn(
                          "w-full inline-flex items-center gap-1.5 px-2.5 h-8 rounded-sm text-[12px] font-medium transition-colors",
                          activityView === 'activity'
                            ? "bg-primary/15 text-primary"
                            : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                      >
                        <History className="h-3.5 w-3.5" />
                        Activity
                      </button>
                      {activityView === 'activity' && (
                        <div className="mt-0.5 mb-1 ml-3 border-l border-white/10 pl-1.5 animate-fade-in">
                          {ACTIVITY_FILTER_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setActivityFilter(opt.value)}
                              aria-pressed={activityFilter === opt.value}
                              className={cn(
                                "w-full text-left px-2 h-7 rounded-sm text-[11px] transition-colors",
                                activityFilter === opt.value
                                  ? "bg-primary/10 text-primary"
                                  : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setActivityView('communications')}
                        className={cn(
                          "w-full inline-flex items-center gap-1.5 px-2.5 h-8 rounded-sm text-[12px] font-medium transition-colors",
                          activityView === 'communications'
                            ? "bg-primary/15 text-primary"
                            : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Communications
                      </button>
                      {activityView === 'communications' && (
                        <div className="mt-0.5 ml-3 border-l border-white/10 pl-1.5 animate-fade-in">
                          <button
                            type="button"
                            onClick={() => setCommsAttachmentsOnly(false)}
                            aria-pressed={!commsAttachmentsOnly}
                            className={cn(
                              "w-full text-left px-2 h-7 rounded-sm text-[11px] transition-colors",
                              !commsAttachmentsOnly
                                ? "bg-primary/10 text-primary"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                            )}
                          >
                            All emails
                          </button>
                          <button
                            type="button"
                            onClick={() => setCommsAttachmentsOnly(true)}
                            aria-pressed={commsAttachmentsOnly}
                            className={cn(
                              "w-full text-left px-2 h-7 rounded-sm text-[11px] transition-colors",
                              commsAttachmentsOnly
                                ? "bg-primary/10 text-primary"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                            )}
                          >
                            Attachments only
                          </button>
                        </div>
                      )}
                    </nav>
                    <div className="min-w-0 flex-1 overflow-y-auto">
                      {activityView === 'activity' ? (
                        <Card className="w-full max-w-full overflow-hidden p-0 h-full">
                          <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading activity…</div>}>
                            <DealActivityLogTab
                              dealId={id!}
                              activeFilter={activityFilter}
                              onFilterChange={setActivityFilter}
                              hideFilterChips
                            />
                          </Suspense>
                        </Card>
                      ) : (
                        <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading communications…</div>}>
                          <DealCommunicationsTab
                            dealId={id!}
                            attachmentsOnly={commsAttachmentsOnly}
                            onAttachmentsOnlyChange={setCommsAttachmentsOnly}
                            hideAttachmentsToggle
                          />
                        </Suspense>
                      )}
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="crm-search" className={cn("mt-3", "deal-tab-fade")}>
                  <Suspense fallback={<div className="text-sm text-muted-foreground p-4">Loading…</div>}>
                    <DealCrmSearch
                      dealId={id!}
                      dealCompany={deal?.company}
                      dealCrmCompanyId={(deal as any)?.crm_company_id ?? null}
                      dealContactEmail={(deal as any)?.contactEmail ?? null}
                    />
                  </Suspense>
                </TabsContent>


                </div>{/* close Main Content div */}
              </div>{/* close Main Content Grid div */}
              </div>{/* close context-rail main column */}
              </div>{/* close context-rail row */}
            </div>{/* close scroll wrapper div */}


          </Tabs>
        </main>
      </div>

      {/* Lender Detail Dialog */}
      {/* Required status note dialog on funding-source stage changes */}
      <Dialog
        open={!!pendingStageNoteChange}
        onOpenChange={(open) => {
          if (!open) setPendingStageNoteChange(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a status note</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Moving <span className="text-foreground font-medium">{pendingStageNoteChange?.lenderName}</span>{' '}
              from <span className="text-foreground">{pendingStageNoteChange?.fromLabel}</span>{' '}
              to <span className="text-foreground">{pendingStageNoteChange?.toLabel}</span>. A status note is required.
            </p>
            <Textarea
              value={pendingStageNoteText}
              onChange={(e) => setPendingStageNoteText(e.target.value)}
              placeholder="What changed? (context, next steps, etc.)"
              rows={4}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingStageNoteChange(null)}>
              Cancel
            </Button>
            <Button
              disabled={!pendingStageNoteText.trim()}
              onClick={() => {
                const change = pendingStageNoteChange;
                if (!change || !pendingStageNoteText.trim()) return;
                change.apply(pendingStageNoteText);
                setPendingStageNoteChange(null);
              }}
            >
              Save & update stage
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedLenderName} onOpenChange={(open) => !open && setSelectedLenderName(null)}>
        <DialogContent className="flat-tile-dialog max-w-6xl w-[95vw] h-[88vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="shrink-0 px-7 pt-5 pb-4 border-b border-[var(--border-subtle)] relative">
            <DialogTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight pr-40">
              {(() => {
                const ml = masterLenders.find(
                  (m) => m.name.toLowerCase().trim() === (selectedLenderName || '').toLowerCase().trim(),
                );
                const target = ml?.id
                  ? `/lenders?lender=${encodeURIComponent(ml.id)}`
                  : `/lenders?lender=${encodeURIComponent(selectedLenderName || '')}`;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLenderName(null);
                      navigate(target);
                    }}
                    className="text-left hover:underline underline-offset-2 decoration-dotted"
                    title="Open in Funding Sources"
                  >
                    {selectedLenderName}
                  </button>
                );
              })()}
              <LenderFlagIndicator lenderName={selectedLenderName || ''} />
            </DialogTitle>
            {(() => {
              const hdrLender = deal?.lenders?.find((l) => l.name === selectedLenderName);
              if (!deal || !hdrLender || !selectedLenderName) return null;
              return (
                <div className="mt-2.5 flex items-center gap-2">
                  <CreateLenderTaskButton
                    dealId={deal.id}
                    lenderId={hdrLender.id}
                    lenderName={selectedLenderName}
                    variant="labeled"
                    className="w-auto px-2.5"
                  />
                </div>
              );
            })()}
            {(() => {
              const lenderList = deal?.lenders || [];
              const idx = lenderList.findIndex(l => l.name === selectedLenderName);
              if (lenderList.length < 2 || idx < 0) return null;
              const goPrev = () => {
                const prev = lenderList[(idx - 1 + lenderList.length) % lenderList.length];
                if (prev) setSelectedLenderName(prev.name);
              };
              const goNext = () => {
                const next = lenderList[(idx + 1) % lenderList.length];
                if (next) setSelectedLenderName(next.name);
              };
              return (
                <div className="absolute right-14 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={goPrev}
                    className="p-2 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                    title="Previous funding source"
                  >
                    <ChevronLeft className="h-8 w-8" />
                  </button>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {idx + 1}/{lenderList.length}
                  </span>
                  <button
                    type="button"
                    onClick={goNext}
                    className="p-2 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                    title="Next funding source"
                  >
                    <ChevronRight className="h-8 w-8" />
                  </button>
                </div>
              );
            })()}
          </DialogHeader>
          {selectedLenderName && (() => {
            // Look up lender from the master lenders directory (database), with direct-fetch fallback
            const masterLender = masterLenders.find(ml => ml.name === selectedLenderName) || directFetchedLender;
            const lenderDetails = getLenderDetails(selectedLenderName);
            const lenderOutstandingItems = outstandingItems.filter(
              item => !item.deliveredToLenders.includes(selectedLenderName) && (Array.isArray(item.requestedBy) 
                ? item.requestedBy.includes(selectedLenderName)
                : item.requestedBy === selectedLenderName)
            );
            const lenderActivities = activities.filter(
              activity => activity.description?.includes(selectedLenderName) || 
                activity.metadata?.lenderName === selectedLenderName
            );
            const dealLender = deal?.lenders?.find(l => l.name === selectedLenderName);
            const lenderAllRequestedItems = outstandingItems.filter(item =>
              Array.isArray(item.requestedBy)
                ? item.requestedBy.includes(selectedLenderName)
                : item.requestedBy === selectedLenderName,
            );
            const lenderCompletedItems = lenderAllRequestedItems.filter(item =>
              item.deliveredToLenders.includes(selectedLenderName),
            );
            const currentStage = configuredStages.find(s => s.id === dealLender?.stage);
            return (
              <Tabs
                value={lenderDialogTab === 'overview' ? 'workflow' : lenderDialogTab}
                onValueChange={(v) => setLenderDialogTab(v as any)}
                className="w-full flex flex-col flex-1 min-h-0"
              >
                <div className="shrink-0 border-b border-border/60 px-7 pt-2">
                  <TabsList className="h-9 bg-transparent p-0 gap-1">
                    <TabsTrigger value="workflow" className="text-xs h-8 px-3 gap-1.5 fs-tab">
                      Deal Activity
                    </TabsTrigger>
                    <TabsTrigger value="funding-source" className="text-xs h-8 px-3 fs-tab">
                      Funding Source Profile
                    </TabsTrigger>
                  </TabsList>
                </div>

                <ScrollArea className="flex-1 min-h-0 min-w-0">
                  <div className="px-7 py-6">

                <TabsContent value="workflow" className="m-0 focus-visible:outline-none">
                  <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                  <div className="lg:col-span-3 min-w-0">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <ToggleGroup
                      type="single"
                      value={lenderWorkflowFilter}
                      onValueChange={(v) => v && setLenderWorkflowFilter(v as any)}
                      className="fs-pillbar rounded-md p-0.5"
                    >
                      <ToggleGroupItem value="all" className="h-7 px-3 text-xs fs-tab">
                        All Activity
                      </ToggleGroupItem>
                      <ToggleGroupItem value="comms" className="h-7 px-3 text-xs fs-tab">
                        Emails &amp; Meetings
                      </ToggleGroupItem>
                      <ToggleGroupItem value="requested" className="h-7 px-3 text-xs fs-tab gap-1.5">
                        Requested Items
                        {lenderOutstandingItems.length > 0 && (
                          <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px]">
                            {lenderOutstandingItems.length}
                          </Badge>
                        )}
                      </ToggleGroupItem>
                      <ToggleGroupItem value="completed" className="h-7 px-3 text-xs fs-tab gap-1.5">
                        Completed
                        {lenderCompletedItems.length > 0 && (
                          <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px]">
                            {lenderCompletedItems.length}
                          </Badge>
                        )}
                      </ToggleGroupItem>
                    </ToggleGroup>
                    {lenderAllRequestedItems.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1.5"
                        onClick={() => setRequestedItemsDrawerLender(selectedLenderName)}
                      >
                        <ListChecks className="h-3 w-3" />
                        Open full list
                      </Button>
                    )}
                  </div>

                  <div className="space-y-6">
                    {(lenderWorkflowFilter === 'all' || lenderWorkflowFilter === 'comms') && deal && (
                      <section>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                          Emails &amp; Meetings
                        </h4>
                        <LenderCommsTimeline
                          dealId={deal.id}
                          lenderName={selectedLenderName}
                          masterLenderId={masterLender?.id}
                        />
                      </section>
                    )}
                    {(lenderWorkflowFilter === 'all' || lenderWorkflowFilter === 'requested') && (
                      <section>
                        <div className="flex items-center gap-2 mb-2">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            {lenderWorkflowFilter === 'requested' ? 'All Requested Items' : 'Open Requested Items'}
                          </h4>
                        </div>
                        {(() => {
                          const items = lenderWorkflowFilter === 'requested'
                            ? lenderAllRequestedItems
                            : lenderOutstandingItems;
                          return items.length > 0 ? (
                            <RequestedItemsSummary
                              items={items}
                              lenderName={selectedLenderName!}
                              onViewAll={() => setRequestedItemsDrawerLender(selectedLenderName)}
                            />
                          ) : (
                            <p className="text-xs text-muted-foreground italic">
                              No items requested by this funding source
                            </p>
                          );
                        })()}
                      </section>
                    )}

                    {lenderWorkflowFilter === 'completed' && (
                      <section>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                          Delivered to this funding source
                        </h4>
                        {lenderCompletedItems.length > 0 ? (
                          <RequestedItemsSummary
                            items={lenderCompletedItems}
                            lenderName={selectedLenderName!}
                            onViewAll={() => setRequestedItemsDrawerLender(selectedLenderName)}
                          />
                        ) : (
                          <p className="text-xs text-muted-foreground italic">
                            Nothing has been marked delivered to this funding source yet
                          </p>
                        )}
                      </section>
                    )}

                    {lenderWorkflowFilter === 'all' && (
                      <section>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                          Deal Log
                        </h4>
                        {lenderActivities.length > 0 ? (
                          <ActivityTimeline activities={lenderActivities} />
                        ) : (
                          <p className="text-xs text-muted-foreground italic">
                            No activity recorded for this funding source on this deal
                          </p>
                        )}
                      </section>
                    )}
                  </div>
                  </div>
                  <aside className="lg:col-span-2 min-w-0 space-y-5">
                  {dealLender ? (<>
                        {/* Stage — visually prominent */}
                        <div className="fs-panel rounded-lg border p-3.5">
                          <Label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Stage
                          </Label>
                          <Select
                            value={dealLender.stage}
                            onValueChange={(value) => {
                              const newStage = configuredStages.find(s => s.id === value);
                              if (newStage?.group === 'passed') {
                                setPendingPassStageChange({ lenderId: dealLender.id, newStageId: value, isEditing: false });
                                setSelectedPassReasons([]); setOtherPassReasonText("");
                                setPassReasonDialogOpen(true);
                              } else {
                                const newGroup = newStage?.group || 'active';
                                withSavingAsync(`lender-stage-${dealLender.id}`, async () => {
                                  await updateLenderInDb(dealLender.id, {
                                    stage: value,
                                    trackingStatus: newGroup,
                                  });
                                });
                              }
                            }}
                          >
                            <SelectTrigger className="h-10 mt-2 w-full min-w-0 fs-field text-sm font-medium [&>span]:truncate [&>span]:whitespace-nowrap">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {configuredStages.map((stage) => (
                                <SelectItem key={stage.id} value={stage.id}>
                                  {stage.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {currentStage?.group && (
                            <p className="mt-2 text-[10px] capitalize text-muted-foreground/80">
                              Group · {currentStage.group}
                            </p>
                          )}
                        </div>

                        {/* Score (secondary) */}
                        {scoreConfig.enabled && (
                          <div className="min-w-0">
                            <Label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Score
                            </Label>
                            <Select
                              value={dealLender.score != null ? String(dealLender.score) : ''}
                              onValueChange={(value) => {
                                const scoreVal = value === '' ? null : Number(value);
                                withSavingAsync(`lender-score-${dealLender.id}`, async () => {
                                  await updateLenderInDb(dealLender.id, { score: scoreVal });
                                });
                              }}
                            >
                              <SelectTrigger className="h-9 mt-2 w-full min-w-0 fs-field [&>span]:truncate [&>span]:whitespace-nowrap">
                                <SelectValue placeholder="No score" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="1">1 — Most Interested</SelectItem>
                                <SelectItem value="2">2 — Moderate Interest</SelectItem>
                                <SelectItem value="3">3 — Least Interested</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        {/* Preferred contact for this deal */}
                        <DealLenderContactPicker
                          dealLenderId={dealLender.id}
                          masterLenderId={masterLender?.id ?? null}
                          directoryDefault={{
                            name: masterLender?.contact_name ?? null,
                            title: masterLender?.contact_title ?? null,
                            email: masterLender?.email ?? null,
                          }}
                        />

                        {/* Term sheet */}
                        <LenderTermSheetSection
                          key={dealLender.id}
                          dealId={deal.id}
                          dealLenderId={dealLender.id}
                          isTermSheetStage={dealLender.stage === 'term-sheets' || /term sheet/i.test(currentStage?.label ?? '')}
                        />

                        {/* Notes — larger */}
                        <div className="min-w-0">
                          <Label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Notes
                          </Label>
                          <div className="mt-2 min-h-[140px] fs-field rounded-lg border p-2 text-sm leading-relaxed">
                            <InlineEditField
                              value={dealLender.notes || ''}
                              onSave={(value) => {
                                withSavingAsync(`lender-notes-${dealLender.id}`, async () => {
                                  await updateLenderInDb(dealLender.id, { notes: value });
                                });
                              }}
                              type="textarea"
                              placeholder="Add notes specific to this funding source on this deal…"
                            />
                          </div>
                        </div>
                        <div className="fs-panel rounded-lg border p-4">
                          <div className="flex items-center justify-between mb-3">
                            <Label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Status History
                            </Label>
                            <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal">
                              Read-only
                            </Badge>
                          </div>
                          {(() => {
                            const timeline = buildStatusTimeline(dealLender);
                            if (timeline.length === 0) {
                              return <p className="text-xs text-muted-foreground italic">No recorded transitions</p>;
                            }
                            return (
                              <div className="space-y-2.5">
                                {timeline.map((event, index) => (
                                  <div key={`${event.kind}-${event.iso}-${index}`} className="flex gap-2.5">
                                    <div className="flex flex-col items-center pt-1">
                                      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                                      {index < timeline.length - 1 && <span className="mt-1 h-6 w-px bg-border" />}
                                    </div>
                                    <div className="min-w-0 pb-0.5">
                                      <div className="text-xs font-medium leading-tight">{event.label}</div>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="text-[10px] text-muted-foreground cursor-default">
                                            {event.approximate ? '~' : ''}{formatShortDate(event.iso)}
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent side="top">
                                          <div className="space-y-1">
                                            <div>{formatFullTimestamp(event.iso)}</div>
                                            {event.approximate && <div className="text-muted-foreground">approximate</div>}
                                          </div>
                                        </TooltipContent>
                                      </Tooltip>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Quick meta */}
                        <div className="fs-panel rounded-lg border p-4 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Open requests</span>
                            <span className="font-medium">{lenderOutstandingItems.length}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Completed</span>
                            <span className="font-medium">{lenderCompletedItems.length}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Activity events</span>
                            <span className="font-medium">{lenderActivities.length}</span>
                          </div>
                        </div>
                  </>) : (
                    <p className="text-sm text-muted-foreground italic">This funding source isn't linked to the deal yet.</p>
                  )}
                  </aside>
                  </div>
                </TabsContent>

                {/* ─────────── FUNDING SOURCE ─────────── */}
                <TabsContent value="funding-source" className="m-0 focus-visible:outline-none grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
                  {/* About the funding source */}
                  <section className="min-w-0">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        About {selectedLenderName}
                      </h4>
                      <LenderNotesPopover lenderName={selectedLenderName} masterLenderId={masterLender?.id} side="left">
                        <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                          <MessageSquare className="h-3 w-3" />
                          Internal notes
                        </Button>
                      </LenderNotesPopover>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground/80">
                      Directory record · not specific to this deal. Internal notes are not visible to lenders or borrowers.
                    </p>
                  </section>

                  {/* Available contacts */}
                  <section className="min-w-0">
                    <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Available Contacts
                    </h4>
                    {masterLender?.contact_name ? (
                      <div className="fs-panel rounded-lg border p-3.5 space-y-1 text-sm">
                        <p className="font-medium">
                          {masterLender.contact_name}
                          {masterLender.contact_title ? <span className="font-normal text-muted-foreground">, {masterLender.contact_title}</span> : null}
                        </p>
                        {masterLender.email && (
                          <p className="text-xs text-muted-foreground">{masterLender.email}</p>
                        )}
                        <p className="pt-1 text-[10px] uppercase tracking-wider text-muted-foreground/70">Directory default contact</p>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground italic">No contact information available</p>
                    )}
                    {dealLender && (
                      <div className="mt-3 min-w-0">
                        <DealLenderContactPicker
                          dealLenderId={dealLender.id}
                          masterLenderId={masterLender?.id ?? null}
                          directoryDefault={{
                            name: masterLender?.contact_name ?? null,
                            title: masterLender?.contact_title ?? null,
                            email: masterLender?.email ?? null,
                          }}
                        />
                      </div>
                    )}
                  </section>

                  {/* Deal preferences */}
                  <section className="min-w-0">
                    <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Deal Preferences
                    </h4>
                    {lenderDetails?.preferences && lenderDetails.preferences.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {lenderDetails.preferences.map((pref, idx) => (
                          <Badge key={idx} variant="secondary" className="text-xs">{pref}</Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground italic">No preferences listed</p>
                    )}
                  </section>

                  {/* Other deals with this lender */}
                  <section className="min-w-0">
                    <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Other Deals with {selectedLenderName}
                    </h4>
                    <div className="space-y-2">
                      {getLenderDeals(selectedLenderName).map((dealInfo) => (
                        <EditableLenderDealTile
                          key={dealInfo.dealId}
                          dealInfo={dealInfo}
                          configuredStages={configuredStages}
                          updateLenderInDb={updateLenderInDb}
                          trackingStatusConfig={getTrackingStatusConfig()}
                        />
                      ))}
                    </div>
                  </section>
                </TabsContent>

                  </div>
                </ScrollArea>
              </Tabs>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Pass Reason Dialog */}
      <Dialog open={passReasonDialogOpen} onOpenChange={(open) => {
        if (!open) {
          setPassReasonDialogOpen(false);
          setPendingPassStageChange(null);
          setSelectedPassReasons([]); setOtherPassReasonText("");
          setPassReasonSearch('');
          setOtherPassReasonText('');
          setPassReasonNote('');
        }
      }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {(() => {
                if (pendingPassStageChange?.isEditing) {
                  const stageName = configuredStages.find(s => s.id === pendingPassStageChange.newStageId)?.label || 'Passed';
                  return `Edit reasons for "${stageName}"`;
                }
                const stageName = pendingPassStageChange 
                  ? configuredStages.find(s => s.id === pendingPassStageChange.newStageId)?.label 
                  : null;
                return stageName && stageName.toLowerCase() !== 'passed'
                  ? `Why is this funding source "${stageName}"?`
                  : 'Why is this funding source being passed?';
              })()}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search pass reasons..."
                value={passReasonSearch}
                onChange={(e) => setPassReasonSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <p className="text-sm text-muted-foreground mb-2">Select up to 3 reasons ({selectedPassReasons.length}/3)</p>
            <div className="grid grid-cols-3 gap-2 max-h-[50vh] overflow-auto pr-1">
              {passReasons
                .filter((reason) => reason.label.toLowerCase().includes(passReasonSearch.toLowerCase()))
                .map((reason) => {
                  const isSelected = selectedPassReasons.includes(reason.id);
                  const isDisabled = !isSelected && selectedPassReasons.length >= 3;
                  return (
                    <Button
                      key={reason.id}
                      type="button"
                      variant={isSelected ? "default" : "outline"}
                      aria-pressed={isSelected}
                      className="h-auto min-h-[2.5rem] py-2 px-3 text-xs leading-tight whitespace-normal text-left justify-start break-words"
                      disabled={isDisabled}
                      onClick={() => {
                        setSelectedPassReasons((prev) =>
                          isSelected
                            ? prev.filter((id) => id !== reason.id)
                            : [...prev, reason.id]
                        );
                        if (isSelected && reason.label.toLowerCase() === 'other') {
                          setOtherPassReasonText('');
                        }
                      }}
                    >
                      {reason.label}
                    </Button>
                  );
                })}
              {passReasons.length === 0 && (
                <p className="col-span-3 text-sm text-muted-foreground text-center py-4">
                  No pass reasons configured. Add them in Settings.
                </p>
              )}
              {passReasons.length > 0 && passReasons.filter((r) => r.label.toLowerCase().includes(passReasonSearch.toLowerCase())).length === 0 && (
                <p className="col-span-3 text-sm text-muted-foreground text-center py-4">
                  No pass reasons match your search
                </p>
              )}
            </div>
            {(() => {
              const otherReason = passReasons.find(r => r.label.toLowerCase() === 'other');
              const otherSelected = !!otherReason && selectedPassReasons.includes(otherReason.id);
              if (!otherSelected) return null;
              return (
                <div className="space-y-1.5 pt-1">
                  <label htmlFor="other-pass-reason-note" className="text-xs font-medium text-muted-foreground">
                    Note for "Other" (required)
                  </label>
                  <Input
                    id="other-pass-reason-note"
                    autoFocus
                    maxLength={500}
                    placeholder="Briefly, why did they pass?"
                    value={otherPassReasonText}
                    onChange={(e) => setOtherPassReasonText(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Saved to this funding source's notes as "Pass reason: …".
                  </p>
                </div>
              );
            })()}
            <div className="space-y-1.5 pt-1">
              <label className="text-xs font-medium text-muted-foreground">
                Additional notes (optional)
              </label>
              <Textarea
                rows={3}
                placeholder="Add any additional context — this is saved to the funding source notes on this deal."
                value={passReasonNote}
                onChange={(e) => setPassReasonNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setPassReasonDialogOpen(false);
              setPendingPassStageChange(null);
              setSelectedPassReasons([]); setOtherPassReasonText("");
              setOtherPassReasonText('');
              setPassReasonNote('');
            }}>
              Cancel
            </Button>
            <Button 
              onClick={() => {
                if (!pendingPassStageChange) return;

                const lenderId = pendingPassStageChange.lenderId;
                const stageId = pendingPassStageChange.newStageId as LenderStage;

                const reasonLabels = selectedPassReasons.map(id => passReasons.find(r => r.id === id)?.label || id);
                // pass_reason holds category labels only; the "Other" note goes to the notes.
                const passReasonStr = buildPassReasonValue(reasonLabels);
                const otherSelected = reasonLabels.some(isOtherPassReason);

                // Build auto-note based on stage label
                const stageName = configuredStages.find(s => s.id === stageId)?.label || 'Passed';
                const freeText = passReasonNote.trim();
                const autoNote = composePassNote({
                  labels: reasonLabels,
                  otherNote: otherSelected ? otherPassReasonText : '',
                  extraNote: freeText,
                });

                // Optimistically update local state
                setDeal((prev) => {
                  if (!prev) return prev;
                  const updatedLenders = prev.lenders?.map((l) =>
                    l.id === lenderId
                      ? {
                          ...l,
                          stage: stageId,
                          trackingStatus: 'passed' as DealLender['trackingStatus'],
                          passReason: passReasonStr || undefined,
                          notes: autoNote || l.notes,
                          updatedAt: new Date().toISOString(),
                        }
                      : l
                  );
                  return { ...prev, lenders: updatedLenders };
                });

                // Persist to database
                withSavingAsync(`lender-stage-${lenderId}`, async () => {
                  await updateLenderInDb(lenderId, {
                    stage: stageId,
                    trackingStatus: 'passed',
                    passReason: passReasonStr || null,
                    ...(autoNote ? { notes: autoNote } : {}),
                  });
                });

                setPassReasonDialogOpen(false);
                setPendingPassStageChange(null);
                setSelectedPassReasons([]); setOtherPassReasonText("");
                setOtherPassReasonText('');
                setPassReasonNote('');
              }}
              disabled={(() => {
                if (selectedPassReasons.length === 0 && passReasons.length > 0) return true;
                const otherReason = passReasons.find(r => r.label.toLowerCase() === 'other');
                if (otherReason && selectedPassReasons.includes(otherReason.id) && !otherPassReasonText.trim()) return true;
                return false;
              })()}
            >
              {pendingPassStageChange?.isEditing ? 'Update Reasons' : 'Confirm Pass'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Referrer Detail Dialog */}
      <Dialog open={!!selectedReferrer} onOpenChange={(open) => !open && setSelectedReferrer(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{selectedReferrer?.name}</DialogTitle>
          </DialogHeader>
          {selectedReferrer && (() => {
            const referrerDeals = getReferrerDeals(selectedReferrer.id);
            return (
              <div className="space-y-6 mt-4">
                {/* Contact Information */}
                <div>
                  <h4 className="text-sm font-semibold mb-2">Contact Information</h4>
                  <div className="space-y-1 text-sm">
                    {selectedReferrer.company && (
                      <p><span className="text-muted-foreground">Company:</span> {selectedReferrer.company}</p>
                    )}
                    {selectedReferrer.email && (
                      <p><span className="text-muted-foreground">Email:</span> {selectedReferrer.email}</p>
                    )}
                    {selectedReferrer.phone && (
                      <p><span className="text-muted-foreground">Phone:</span> {selectedReferrer.phone}</p>
                    )}
                    {!selectedReferrer.company && !selectedReferrer.email && !selectedReferrer.phone && (
                      <p className="text-muted-foreground italic">No contact information available</p>
                    )}
                  </div>
                </div>

                {/* Deals Referred */}
                <div>
                  <h4 className="text-sm font-semibold mb-2">Deals Referred ({referrerDeals.length})</h4>
                  {referrerDeals.length > 0 ? (
                    <div className="space-y-2">
                      {referrerDeals.map((dealInfo) => (
                        <div key={dealInfo.dealId} className="flex items-center justify-between p-2 bg-muted/50 rounded-lg text-sm">
                          <div>
                            <p className="font-medium">{dealInfo.company}</p>
                            <p className="text-xs text-muted-foreground">{dealInfo.dealName}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-xs">
                              {STAGE_CONFIG[dealInfo.stage]?.label ?? String(dealInfo.stage ?? '')}
                            </Badge>
                            <Badge 
                              variant="secondary" 
                              className={`text-xs ${STATUS_CONFIG[dealInfo.status]?.badgeColor ?? 'bg-muted'} text-white`}
                            >
                              {STATUS_CONFIG[dealInfo.status].label}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">No deals referred yet</p>
                  )}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Lender History Warning Drawer */}
      <LenderHistoryDrawer
        open={!!historyDrawerLender}
        onOpenChange={(open) => { if (!open) setHistoryDrawerLender(null); }}
        warning={historyDrawerLender ? lenderWarningsMap?.get(historyDrawerLender) ?? null : null}
        currentDealContext={{
          industry: lenderHistoryDealContext?.industry,
          dealSize: lenderHistoryDealContext?.dealSize,
          geography: lenderHistoryDealContext?.geography,
        }}
      />

      {/* Requested Items Drawer */}
      <RequestedItemsPanel
        open={!!requestedItemsDrawerLender}
        onOpenChange={(open) => { if (!open) setRequestedItemsDrawerLender(null); }}
        items={requestedItemsDrawerLender ? outstandingItems.filter(
          item => Array.isArray(item.requestedBy)
            ? item.requestedBy.includes(requestedItemsDrawerLender)
            : item.requestedBy === requestedItemsDrawerLender
        ) : []}
        lenderName={requestedItemsDrawerLender || ''}
        onUpdateItem={updateOutstandingItem}
      />

      {/* Lenders Kanban Dialog */}
      <Dialog open={isLendersKanbanOpen} onOpenChange={setIsLendersKanbanOpen}>
        <DialogContent
          className="max-w-[90vw] w-full max-h-[90vh] overflow-auto border-white/10 bg-gradient-to-b from-card/95 via-card/90 to-background/95 shadow-[0_10px_30px_-18px_rgba(0,0,0,0.7)]"
          style={{
            backgroundImage:
              "radial-gradient(900px 320px at 12% -10%, hsl(var(--primary) / 0.12), transparent 60%), radial-gradient(700px 280px at 88% 110%, hsl(var(--primary) / 0.08), transparent 60%), linear-gradient(to bottom, hsl(var(--card) / 0.96), hsl(var(--background) / 0.96))",
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground/80">
              Lenders · By Stage
            </DialogTitle>
          </DialogHeader>
          {deal && deal.lenders && (
            <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading lenders…</div>}>
            <LendersKanban
              lenders={deal.lenders}
              dealId={deal.id}
              dealName={deal.name}
              dealCompany={deal.company}
              onFollowUpSent={() => refreshDeals?.()}
              configuredStages={configuredStages}
              stageGroups={stageGroups}
              passReasons={passReasons}
              onUpdateLenderGroup={updateLenderGroup}
              onUpdateLenderStage={updateLenderStageDirect}
              onEditPassReasons={(lenderId) => {
                const lender = deal.lenders?.find(l => l.id === lenderId);
                if (lender) {
                  setPendingPassStageChange({ lenderId, newStageId: lender.stage, isEditing: true });
                  if (lender.passReason) {
                    hydratePassReasonSelection(lender.passReason || '', lender.notes);
                  } else {
                    setSelectedPassReasons([]); setOtherPassReasonText("");
                  }
                  setPassReasonDialogOpen(true);
                }
              }}
              isSaving={isSaving}
              failedSaves={failedLenderSaves}
              onRetry={retryLenderSave}
              lenderMetrics={(() => {
                const metrics: Record<string, { activeDealCount: number; outstandingItemsCount: number; openTasksCount: number; contactName?: string; notesOutSince?: string }> = {};
                deal.lenders?.forEach(l => {
                  // Defensive: skip records missing a usable name — building
                  // metrics for a null/undefined name previously threw and
                  // crashed the entire Funding Sources section.
                  if (!l || typeof l.name !== 'string' || !l.name.trim()) {
                    // eslint-disable-next-line no-console
                    console.warn('[FundingSources] skipping deal_lender with missing name for metrics', l?.id);
                    return;
                  }
                  const key = l.name.toLowerCase().trim();
                  const masterLender = masterLenders.find(ml => typeof ml?.name === 'string' && ml.name.toLowerCase().trim() === key);
                  const lenderOutstanding = outstandingItems.filter(oi => !oi.completed && oi.requestedBy?.some(r => typeof r === 'string' && r.toLowerCase().trim() === key));
                  // Count active deals for this funding source across all deals
                  let activeDealCount = 0;
                  deals.forEach(d => {
                    d.lenders?.forEach(dl => {
                      if (dl && typeof dl.name === 'string' && dl.name.toLowerCase().trim() === key && dl.trackingStatus !== 'passed' && dl.trackingStatus !== 'on-deck') {
                        activeDealCount++;
                      }
                    });
                  });
                  metrics[key] = {
                    activeDealCount,
                    outstandingItemsCount: lenderOutstanding.length,
                    openTasksCount: 0, // Tasks don't have lender association currently
                    contactName: masterLender?.contact_name || undefined,
                    notesOutSince: l.notesUpdatedAt ? new Date(l.notesUpdatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : undefined,
                  };
                });
                return metrics;
              })()}
              onCardClick={(lender) => {
                setSelectedLenderName(lender.name);
                setIsLendersKanbanOpen(false);
              }}
              showScore={scoreConfig.enabled}
              scoreConfig={scoreConfig}
            />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>

      {/* Term Sheet Milestone Confirmation Dialog */}
      <AlertDialog open={termSheetMilestoneDialogOpen} onOpenChange={setTermSheetMilestoneDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark Milestone Complete?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingTermSheetMilestone?.lenderName} has been moved to "Term Sheets" stage. 
              Would you like to mark the "{pendingTermSheetMilestone?.milestoneTitle}" milestone as complete?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setTermSheetMilestoneDialogOpen(false);
              setPendingTermSheetMilestone(null);
            }}>
              No, Keep Incomplete
            </AlertDialogCancel>
            <AlertDialogAction onClick={async () => {
              if (pendingTermSheetMilestone) {
                await updateMilestoneInDb(pendingTermSheetMilestone.milestoneId, {
                  completed: true,
                  completedAt: new Date().toISOString(),
                });
                toast({
                  title: "Milestone completed",
                  description: `"${pendingTermSheetMilestone.milestoneTitle}" has been marked as complete.`,
                });
              }
              setTermSheetMilestoneDialogOpen(false);
              setPendingTermSheetMilestone(null);
            }}>
              Yes, Mark Complete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Upload Progress Overlay */}
      {showUploadProgress && uploadProgress.length > 0 && (
        <UploadProgressOverlay
          uploads={uploadProgress}
          onDismiss={() => {
            setShowUploadProgress(false);
            setUploadProgress([]);
          }}
        />
      )}

      {/* Panel Reorder Dialog */}
      <Suspense fallback={null}>
      <DealPanelReorderDialog
        open={isPanelReorderDialogOpen}
        onOpenChange={setIsPanelReorderDialogOpen}
        panelOrder={panelOrder}
        panelVisibility={panelVisibility}
        onReorder={reorderPanels}
        onToggleVisibility={togglePanelVisibility}
        onReset={resetToDefault}
      />
      </Suspense>

      {/* Checklist Link Dialog for file uploads */}
      <ChecklistLinkDialog
        open={!!pendingUpload}
        onOpenChange={(open) => {
          if (!open) handleChecklistDialogCancel();
        }}
        checklistItems={allChecklistItems}
        files={pendingUpload?.files || []}
        category={pendingUpload?.category || 'materials'}
        onConfirm={handleChecklistDialogConfirm}
        onCancel={handleChecklistDialogCancel}
      />

      {deal && (
        <StatusReportPreviewModal
          open={showStatusReportPreview && !statusReportGrayed}
          onOpenChange={setShowStatusReportPreview}
          deal={deal}
          configuredStages={configuredStages}
          configuredSubstages={configuredSubstages}
          outstandingItems={outstandingItems}
          onUpdateLender={async (lenderId, updates) => {
            await updateLenderInDb(lenderId, updates);
            setDeal(prev => prev ? {
              ...prev,
              lenders: prev.lenders?.map(l => l.id === lenderId
                ? { ...l, ...updates, updatedAt: new Date().toISOString() }
                : l),
            } : prev);
          }}
          onExport={(editableContent) => {
            // 1. Build the Status Report PDF and attach it to the outgoing draft.
            //    Generation runs synchronously (jsPDF) — wrap in try/catch so a
            //    failed PDF never opens a broken composer.
            try {
              const pdfFile = buildStatusReportPdfFile(
                deal,
                configuredStages,
                configuredSubstages,
                outstandingItems,
                editableContent,
              );
              const rawContact = (resolvedClientContact?.name || deal.contact || '').trim();
              const contactDisplayName = rawContact.split(/\s+/)[0] || '';
              // Salutation must be its OWN paragraph, then a blank line,
              // then the body sentence. The composer's signature insertion
              // appends another blank line + the signature block below.
              const salutation = contactDisplayName
                ? `Hey ${contactDisplayName},`
                : 'Hey there,';
              const bodyLine =
                'See attached. See the current status report for your review.';
              const greetingHtml = `<p>${salutation}</p><p><br/></p><p>${bodyLine}</p>`;
              const contactEmail =
                resolvedClientContact?.email ||
                (deal as any).contact_email ||
                deal.contactEmail ||
                null;
              setStatusEmailFlow({
                content: editableContent,
                attachment: pdfFile,
                greetingHtml,
                defaultSubject: `${deal.company} Status Update`,
                defaultRecipients: contactEmail ? [contactEmail] : [],
                contactDisplayName,
              });
              setShowStatusReportPreview(false);
            } catch (err) {
              console.error('Failed to generate status report PDF', err);
              toast({
                title: 'Could not generate status report',
                description:
                  err instanceof Error
                    ? err.message
                    : 'The PDF attachment failed to build. Please try again.',
                variant: 'destructive',
              });
            }
          }}
        />
      )}

      {/* Step 1: thread vs new-email picker (after PDF is generated). */}
      {deal && statusEmailFlow && !statusEmailDraftInitial && (
        <StatusEmailFlowPicker
          open
          onOpenChange={(o) => { if (!o) setStatusEmailFlow(null); }}
          dealId={deal.id}
          dealName={deal.company}
          defaultSubject={statusEmailFlow.defaultSubject}
          defaultRecipients={statusEmailFlow.defaultRecipients}
          bodyPreview={
            statusEmailFlow.contactDisplayName
              ? `Hey ${statusEmailFlow.contactDisplayName}, — See attached. See the current status report for your review.`
              : 'Hey there, — See attached. See the current status report for your review.'
          }
          attachmentName={statusEmailFlow.attachment.name}
          onContinue={(sel: StatusEmailFlowSelection) => {
            setStatusEmailDraftInitial({
              subject: sel.subject,
              bodyHtml: statusEmailFlow.greetingHtml,
              to: sel.to,
              dealId: deal.id,
              attachments: [statusEmailFlow.attachment],
              initialThreadId: sel.threadId,
            });
          }}
        />
      )}

      {/* Step 2: editable composer with attachment + signature. */}
      {deal && statusEmailDraftInitial && (
        <DraftAndSendDialog
          open
          onOpenChange={(o) => {
            if (!o) {
              setStatusEmailDraftInitial(null);
              setStatusEmailFlow(null);
            }
          }}
          contextLabel="Status Update"
          initial={statusEmailDraftInitial}
          onSent={() => {
            setStatusEmailDraftInitial(null);
            setStatusEmailFlow(null);
          }}
        />
      )}

      {/* Task creation prompt after mentioning someone */}
      <CreateTaskForMentionDialog
        open={isTaskDialogOpen}
        onOpenChange={setIsTaskDialogOpen}
        mentionedUsers={mentionTaskUsers}
        dealId={id}
        dealName={deal?.company}
        noteContext={mentionNoteContext}
      />

      {/* Deal Command Palette (⌘K) */}
      {deal && (
        <Suspense fallback={null}>
        <DealCommandPalette
          isOpen={isCommandPaletteOpen}
          onOpenChange={setIsCommandPaletteOpen}
          onNavigateTab={handleTabChange}
          onAction={(action) => {
            switch (action) {
              case 'open-memo':
                // Trigger memo dialog - handled by existing button
                break;
              case 'ask-ai':
                handleTabChange('deal-info');
                break;
              case 'export-report':
                openStatusReport();
                break;
              case 'add-lender':
                handleTabChange('lenders');
                break;
              case 'add-milestone':
                handleTabChange('deal-info');
                break;
              case 'ai-summarize':
              case 'ai-next-steps':
              case 'ai-risks':
                handleTabChange('deal-info');
                break;
            }
          }}
          dealName={deal.company}
          lenderCount={deal.lenders?.length || 0}
          milestoneCount={dbMilestones?.length || 0}
        />
        </Suspense>
      )}

      {/* Floating Deal AI Assistant with operations */}
      {!isEmbedded && (
        <Suspense fallback={null}>
        <FloatingDealAssistant
          dealId={deal.id}
          dealName={deal.company}
          dealValue={deal.value}
          dealStage={deal.stage}
          dealStatus={deal.status}
          dealManager={deal.manager}
          dealNotes={deal.notes}
        />
        </Suspense>
      )}

      </div>
      {/* Floating left/right pipeline arrows are only for the standalone
          /deal route. Inside the modal, navigation lives in the header. */}
      {!isEmbedded && (
        <DealDetailSideNavigation
          currentDealId={deal.id}
          pipelineId={deal.pipelineId}
          dealClass={deal.dealClass}
          companyId={company?.id}
        />
      )}
    </>
  );
}
