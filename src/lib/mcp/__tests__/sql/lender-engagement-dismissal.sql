\set ON_ERROR_STOP 1
-- Users: U1 member+author, U2 member (not author, not admin), U3 member+admin, U9 other tenant
INSERT INTO company_members VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','99999999-9999-4999-8999-999999999999');
INSERT INTO admins VALUES('33333333-3333-4333-8333-333333333333');
INSERT INTO master_lenders(id,company_id,name) VALUES
 ('a0000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','L1'),
 ('a0000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','L2'),
 ('a0000000-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','L3'),
 ('a0000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','L4 outsider'),
 ('b0000000-0000-4000-8000-000000000001','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Other tenant');
INSERT INTO deals VALUES('d0000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- a dismissal created in the app (ids unsorted, one lender since deleted) and engagements by U1
INSERT INTO lender_duplicate_dismissals(id,company_id,dismissal_key,lender_ids,created_by) VALUES('c0000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','a0000000-0000-4000-8000-000000000002__a0000000-0000-4000-8000-0000000000ff','{a0000000-0000-4000-8000-0000000000ff,a0000000-0000-4000-8000-000000000002}','22222222-2222-4222-8222-222222222222');
INSERT INTO lender_engagements(id,company_id,lender_id,activity_type,subject,occurred_at,source,external_ref,logged_by) SELECT ('e0000000-0000-4000-8000-00000000000'||g)::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','a0000000-0000-4000-8000-000000000001','meeting','M'||g,now(),'gcal','x'||g,'11111111-1111-4111-8111-111111111111' FROM generate_series(1,6) g;
INSERT INTO lender_engagements(id,company_id,lender_id,activity_type,occurred_at,source,logged_by) VALUES('e0000000-0000-4000-8000-0000000000b1','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','b0000000-0000-4000-8000-000000000001','meeting',now(),'gcal','99999999-9999-4999-8999-999999999999');
SET ROLE authenticated;
SELECT set_config('request.user_id','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE r jsonb; rid uuid; n int; L1 uuid:='a0000000-0000-4000-8000-000000000001'; L2 uuid:='a0000000-0000-4000-8000-000000000002'; L3 uuid:='a0000000-0000-4000-8000-000000000003'; L4 uuid:='a0000000-0000-4000-8000-000000000004';
BEGIN
 -- create needs 2 distinct ids and derives the key (ids given unsorted + duplicated)
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','create',L1,NULL,jsonb_build_object('lender_ids',jsonb_build_array(L1,L1))); RAISE EXCEPTION 'single id accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%at least 2 distinct%' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','create',L1,NULL,jsonb_build_object('lender_ids',jsonb_build_array(L2,L1),'dismissal_key','bogus')); RAISE EXCEPTION 'bad key accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%dismissal_key is derived%' THEN RAISE; END IF; END;
 r:=mcp_write_lender_related('lender_duplicate_dismissals','create',L1,NULL,jsonb_build_object('lender_ids',jsonb_build_array(L2,L1,L2)),false,'src','why'); rid:=(r->'record'->>'id')::uuid;
 IF r->'record'->>'dismissal_key'<>L1||'__'||L2 OR jsonb_array_length(r->'record'->'lender_ids')<>2 THEN RAISE EXCEPTION 'create key wrong: %',r; END IF;
 IF (SELECT count(DISTINCT lender_id) FROM lender_audit_logs WHERE metadata->>'record_id'=rid::text AND action='created' AND source='src' AND change_reason='why')<>2 THEN RAISE EXCEPTION 'create audit not on both lenders'; END IF;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','create',L2,NULL,jsonb_build_object('lender_ids',jsonb_build_array(L1,L2))); RAISE EXCEPTION 'duplicate set accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%already exists%' THEN RAISE; END IF; END;
 -- non-member lender_id is refused for update and delete, and nothing changes
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','update',L4,rid,jsonb_build_object('lender_ids',jsonb_build_array(L1,L2,L3))); RAISE EXCEPTION 'non-member update accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%lender_id is not part of this dismissal%' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','delete',L4,rid,'{}',true); RAISE EXCEPTION 'non-member delete accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%lender_id is not part of this dismissal%' THEN RAISE; END IF; END;
 -- update two -> three by record_id with the second member as lender_id; id is kept, key rebuilt
 r:=mcp_write_lender_related('lender_duplicate_dismissals','update',L2,rid,jsonb_build_object('lender_ids',jsonb_build_array(L3,L1,L2)),false,'src2','grow');
 IF (r->'record'->>'id')::uuid<>rid OR r->'record'->>'dismissal_key'<>L1||'__'||L2||'__'||L3 OR r->'record'->>'created_by'<>'11111111-1111-4111-8111-111111111111' THEN RAISE EXCEPTION 'update wrong: %',r; END IF;
 IF (SELECT count(DISTINCT lender_id) FROM lender_audit_logs WHERE metadata->>'record_id'=rid::text AND action='updated' AND field_changed='lender_duplicate_dismissals.lender_ids' AND source='src2')<>3 THEN RAISE EXCEPTION 'update audit not on all three lenders'; END IF;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','update',L1,rid,jsonb_build_object('lender_ids',jsonb_build_array(L1))); RAISE EXCEPTION 'shrink to one accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%at least 2 distinct%' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','update',L1,rid,jsonb_build_object('lender_ids',jsonb_build_array(L1,'b0000000-0000-4000-8000-000000000001'))); RAISE EXCEPTION 'cross-tenant lender accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','delete',L3,rid,'{}',false); RAISE EXCEPTION 'unconfirmed delete accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%confirm%' THEN RAISE; END IF; END;
 -- delete by record_id with the third member
 r:=mcp_write_lender_related('lender_duplicate_dismissals','delete',L3,rid,'{}',true,'src3','done');
 IF NOT (r->>'deleted')::bool OR EXISTS(SELECT 1 FROM lender_duplicate_dismissals WHERE id=rid) THEN RAISE EXCEPTION 'delete failed'; END IF;
 IF (SELECT count(DISTINCT lender_id) FROM lender_audit_logs WHERE metadata->>'record_id'=rid::text AND action='deleted' AND source='src3')<>3 THEN RAISE EXCEPTION 'delete audit not on all three lenders'; END IF;
 BEGIN PERFORM mcp_write_lender_related('lender_duplicate_dismissals','delete',L1,rid,'{}',true); RAISE EXCEPTION 'missing row deleted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%Record not found or access denied%' THEN RAISE; END IF; END;
 -- app-created row whose other lender no longer exists can still be removed (audited on the surviving lender only)
 r:=mcp_write_lender_related('lender_duplicate_dismissals','delete',L2,'c0000000-0000-4000-8000-000000000001','{}',true);
 IF EXISTS(SELECT 1 FROM lender_duplicate_dismissals WHERE id='c0000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'legacy delete failed'; END IF;
 -- history-warning dismissals: own row deletes by id; another user's row is visible but protected
 r:=mcp_write_lender_related('lender_history_warning_dismissals','create',L1,NULL,'{"deal_id":"d0000000-0000-4000-8000-000000000001"}'); rid:=(r->'record'->>'id')::uuid;
 PERFORM set_config('request.user_id','22222222-2222-4222-8222-222222222222',false);
 BEGIN PERFORM mcp_write_lender_related('lender_history_warning_dismissals','delete',L1,rid,'{}',true); RAISE EXCEPTION 'foreign warning dismissal deleted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%Delete denied by existing row-level permissions%' THEN RAISE; END IF; END;
 PERFORM set_config('request.user_id','11111111-1111-4111-8111-111111111111',false);
 r:=mcp_write_lender_related('lender_history_warning_dismissals','delete',L1,rid,'{}',true);
 IF EXISTS(SELECT 1 FROM lender_history_warning_dismissals WHERE id=rid) THEN RAISE EXCEPTION 'warning dismissal delete failed'; END IF;
END $$;
-- Engagement deletes
DO $$ DECLARE r jsonb; e1 uuid:='e0000000-0000-4000-8000-000000000001'; e2 uuid:='e0000000-0000-4000-8000-000000000002'; e3 uuid:='e0000000-0000-4000-8000-000000000003'; n int;
BEGIN
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY[e1],false); RAISE EXCEPTION 'unconfirmed accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%confirm:true%' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY[]::uuid[],true); RAISE EXCEPTION 'empty accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%between 1 and 50%' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY(SELECT gen_random_uuid() FROM generate_series(1,51)),true); RAISE EXCEPTION '51 accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%between 1 and 50%' THEN RAISE; END IF; END;
 -- other tenant's row and unknown id: not found, nothing changes (all-or-nothing)
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY[e1,'e0000000-0000-4000-8000-0000000000b1'::uuid],true); RAISE EXCEPTION 'cross-tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%Record not found or access denied%' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM lender_engagements)<>6 OR EXISTS(SELECT 1 FROM lender_audit_logs WHERE field_changed='lender_engagements') THEN RAISE EXCEPTION 'failed batch left changes'; END IF;
 -- a teammate who is neither author nor admin sees the row but cannot delete it
 PERFORM set_config('request.user_id','22222222-2222-4222-8222-222222222222',false);
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY[e1],true); RAISE EXCEPTION 'non-author delete accepted'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%Delete denied%' THEN RAISE; END IF; END;
 -- author deletes one; full row kept in a single audit entry with provenance
 PERFORM set_config('request.user_id','11111111-1111-4111-8111-111111111111',false);
 r:=mcp_delete_lender_engagements(ARRAY[e1],true,'calendar review','wrong funding source');
 IF NOT (r->>'deleted')::bool OR r->'engagements'->0->>'subject'<>'M1' OR EXISTS(SELECT 1 FROM lender_engagements WHERE id=e1) THEN RAISE EXCEPTION 'single delete failed: %',r; END IF;
 SELECT count(*) INTO n FROM lender_audit_logs WHERE lender_id='a0000000-0000-4000-8000-000000000001' AND action='deleted' AND field_changed='lender_engagements' AND (old_value::jsonb)->>'id'=e1::text AND (old_value::jsonb)->>'external_ref'='x1' AND new_value IS NULL AND source='calendar review' AND change_reason='wrong funding source' AND user_id=auth.uid();
 IF n<>1 THEN RAISE EXCEPTION 'expected exactly one audit entry, got %',n; END IF;
 IF NOT EXISTS(SELECT 1 FROM mcp_lender_write_log WHERE tool='delete_lender_engagement' AND target_id=e1 AND before->>'subject'='M1') THEN RAISE EXCEPTION 'write log missing'; END IF;
 BEGIN PERFORM mcp_delete_lender_engagements(ARRAY[e1],true); RAISE EXCEPTION 'repeat delete accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- admin teammate deletes several at once (duplicates in the list collapse)
 PERFORM set_config('request.user_id','33333333-3333-4333-8333-333333333333',false);
 r:=mcp_delete_lender_engagements(ARRAY[e2,e3,e2],true,NULL,NULL);
 IF (r->>'count')::int<>2 OR (SELECT count(*) FROM lender_engagements WHERE company_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>3 THEN RAISE EXCEPTION 'batch delete failed: %',r; END IF;
END $$;
RESET ROLE;
SELECT 'MCP engagement delete + dismissal assertions passed' AS result;
