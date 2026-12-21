-- 관리지원 2단계: 작업자·상태, 자료 버전, 급여 스냅샷, 링크 모음.
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 됩니다.
-- 이 파일은 저장소에만 있습니다. 데이터베이스에는 이 PR이 자동으로 적용하지 않습니다.
--
-- 먼저 supabase/issue-history.sql 과 문자 기록 표를 실행한 뒤 이 파일을 실행합니다.
-- 컬럼·표가 없어도 관리지원 화면은 기기 캐시로 동작합니다.
--
-- 세금 서류의 주민등록번호·계좌번호는 아래 표와 스냅샷에 넣지 않습니다.
-- 로그인한 팀 계정만 읽고 씁니다. anon 으로는 열 수 없습니다.

alter table public.issue_history
  add column if not exists actor text not null default '';

alter table public.issue_history
  add column if not exists work_status text not null default 'draft';

alter table public.sms_history
  add column if not exists actor text not null default '';

alter table public.sms_history
  add column if not exists work_status text not null default 'draft';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'issue_history_work_status_chk'
  ) then
    alter table public.issue_history
      add constraint issue_history_work_status_chk
      check (work_status in ('draft', 'review', 'done'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'sms_history_work_status_chk'
  ) then
    alter table public.sms_history
      add constraint sms_history_work_status_chk
      check (work_status in ('draft', 'review', 'done'));
  end if;
end $$;

drop policy if exists sms_history_team_update on public.sms_history;
create policy sms_history_team_update
  on public.sms_history
  for update
  to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

grant update on table public.sms_history to authenticated;

create table if not exists public.asset_versions (
  id uuid primary key default gen_random_uuid(),
  asset_key text not null,
  version_no integer not null,
  effective_on date,
  is_current boolean not null default false,
  title text not null default '',
  payload jsonb not null default '{}'::jsonb,
  actor text not null default '',
  saved_at timestamptz not null default now(),
  constraint asset_versions_version_chk check (version_no >= 1),
  constraint asset_versions_key_ver_uidx unique (asset_key, version_no)
);

create index if not exists asset_versions_key_saved_idx
  on public.asset_versions (asset_key, saved_at desc);

create index if not exists asset_versions_current_idx
  on public.asset_versions (asset_key)
  where is_current;

alter table public.asset_versions enable row level security;
alter table public.asset_versions force row level security;

drop policy if exists asset_versions_team_select on public.asset_versions;
create policy asset_versions_team_select
  on public.asset_versions
  for select
  to authenticated
  using ((select public.is_team_member()));

drop policy if exists asset_versions_team_insert on public.asset_versions;
create policy asset_versions_team_insert
  on public.asset_versions
  for insert
  to authenticated
  with check ((select public.is_team_member()));

drop policy if exists asset_versions_team_update on public.asset_versions;
create policy asset_versions_team_update
  on public.asset_versions
  for update
  to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

drop policy if exists asset_versions_team_delete on public.asset_versions;
create policy asset_versions_team_delete
  on public.asset_versions
  for delete
  to authenticated
  using ((select public.is_team_member()));

revoke all on table public.asset_versions from public;
revoke all on table public.asset_versions from anon;
grant select, insert, update, delete on table public.asset_versions to authenticated;

create table if not exists public.payroll_snapshots (
  id uuid primary key default gen_random_uuid(),
  saved_at timestamptz not null default now(),
  source text not null default 'sheet',
  note text not null default '',
  payload jsonb not null default '{}'::jsonb,
  constraint payroll_snapshots_source_chk check (source in ('sheet', 'local', 'choice'))
);

create index if not exists payroll_snapshots_saved_at_idx
  on public.payroll_snapshots (saved_at desc);

alter table public.payroll_snapshots enable row level security;
alter table public.payroll_snapshots force row level security;

drop policy if exists payroll_snapshots_team_select on public.payroll_snapshots;
create policy payroll_snapshots_team_select
  on public.payroll_snapshots
  for select
  to authenticated
  using ((select public.is_team_member()));

drop policy if exists payroll_snapshots_team_insert on public.payroll_snapshots;
create policy payroll_snapshots_team_insert
  on public.payroll_snapshots
  for insert
  to authenticated
  with check ((select public.is_team_member()));

drop policy if exists payroll_snapshots_team_delete on public.payroll_snapshots;
create policy payroll_snapshots_team_delete
  on public.payroll_snapshots
  for delete
  to authenticated
  using ((select public.is_team_member()));

revoke all on table public.payroll_snapshots from public;
revoke all on table public.payroll_snapshots from anon;
grant select, insert, delete on table public.payroll_snapshots to authenticated;

create table if not exists public.link_boards (
  id text primary key default 'default',
  updated_at timestamptz not null default now(),
  lead text not null default '',
  items jsonb not null default '[]'::jsonb
);

alter table public.link_boards enable row level security;
alter table public.link_boards force row level security;

drop policy if exists link_boards_team_select on public.link_boards;
create policy link_boards_team_select
  on public.link_boards
  for select
  to authenticated
  using ((select public.is_team_member()));

drop policy if exists link_boards_team_insert on public.link_boards;
create policy link_boards_team_insert
  on public.link_boards
  for insert
  to authenticated
  with check ((select public.is_team_member()));

drop policy if exists link_boards_team_update on public.link_boards;
create policy link_boards_team_update
  on public.link_boards
  for update
  to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

revoke all on table public.link_boards from public;
revoke all on table public.link_boards from anon;
grant select, insert, update on table public.link_boards to authenticated;

-- 확인
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name in ('issue_history', 'sms_history')
--    and column_name in ('actor', 'work_status');
-- select tablename from pg_tables
--  where schemaname = 'public'
--    and tablename in ('asset_versions', 'payroll_snapshots', 'link_boards');
