CREATE OR REPLACE VIEW public.lender_outcome_stats
WITH (security_invoker = true) AS
WITH normalized AS (
  SELECT dl.master_lender_id,
         dl.deal_id,
         lower(COALESCE(dl.stage, ''::text)) AS stage,
         dl.submitted_at,
         dl.approved_at,
         dl.passed_at,
         dl.declined_at,
         dl.last_status_change_at,
         dl.quote_amount,
         dl.created_at
    FROM public.deal_lenders dl
   WHERE dl.master_lender_id IS NOT NULL
)
SELECT master_lender_id,
       (count(DISTINCT deal_id))::integer AS engagements,
       -- Term Sheets, In Diligence (95d7f698…) and Closed & Funded (25485be5…), plus the legacy labels counted before.
       (count(DISTINCT deal_id) FILTER (WHERE stage ~~ '%term%'::text
                                           OR stage = 'approved'::text
                                           OR stage ~~ '%funded%'::text
                                           OR stage = '95d7f698-edb5-4ebd-9dc0-8b0428a1f28e'::text
                                           OR stage = '25485be5-cc66-40c6-9c8e-0d749dd2a981'::text
                                           OR approved_at IS NOT NULL))::integer AS terms_count,
       -- Closed & Funded (25485be5…), plus the legacy "Funded" label counted before.
       (count(DISTINCT deal_id) FILTER (WHERE stage = '25485be5-cc66-40c6-9c8e-0d749dd2a981'::text
                                           OR stage ~~ '%funded%'::text))::integer AS funded_count,
       (count(*) FILTER (WHERE stage ~~ '%pass%'::text
                            OR stage ~~ '%not-a-fit%'::text
                            OR stage = 'unresponsive'::text
                            OR passed_at IS NOT NULL
                            OR declined_at IS NOT NULL))::integer AS passed_count,
       max(COALESCE(last_status_change_at, submitted_at, created_at)) AS last_activity_at
  FROM normalized
 GROUP BY master_lender_id;