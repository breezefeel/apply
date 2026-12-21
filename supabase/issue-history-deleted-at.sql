-- 관리지원 발급·자료 이력 soft delete.
-- 먼저 supabase/issue-history.sql 을 실행한 뒤, SQL Editor에서 이 파일을 실행합니다.
-- 여러 번 실행해도 됩니다.
--
-- 삭제 버튼은 줄을 지우지 않고 deleted_at 만 채웁니다.
-- 화면의 「삭제됨 보기」에서 복구하면 deleted_at 을 비웁니다.
-- 기존 RLS(팀 로그인 is_team_member)와 권한은 그대로 둡니다.
-- 컬럼이 아직 없어도 관리지원 화면은 기기에서 숨김·복구를 처리합니다.

alter table public.issue_history
  add column if not exists deleted_at timestamptz;

create index if not exists issue_history_deleted_at_idx
  on public.issue_history (deleted_at);

create index if not exists issue_history_active_issued_at_idx
  on public.issue_history (issued_at desc)
  where deleted_at is null;

-- 확인: 컬럼과 인덱스가 있는지
-- select column_name, data_type
--   from information_schema.columns
--  where table_schema = 'public'
--    and table_name = 'issue_history'
--    and column_name = 'deleted_at';
--
-- select indexname
--   from pg_indexes
--  where tablename = 'issue_history'
--    and indexname in ('issue_history_deleted_at_idx', 'issue_history_active_issued_at_idx');
--
-- 숨긴 줄 수
-- select count(*) as hidden_count
--   from public.issue_history
--  where deleted_at is not null;
