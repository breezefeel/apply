-- 관리지원 3단계: 미예약 주간 스냅샷.
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 됩니다.
-- 이 파일은 저장소에만 있습니다. 데이터베이스에는 이 PR이 자동으로 적용하지 않습니다.
--
-- admin-phase3.js 는 public.unbooked_weeks 에 (week_key, branch) 로 upsert 합니다.
-- 표가 없으면 미예약 확인은 그대로 두고, 주간 비교는 그 기기에 모아 둡니다.
--
-- 로그인한 팀 계정만 읽고 씁니다. anon 으로는 열 수 없습니다.
-- 세금 서류의 주민등록번호·계좌번호는 이 표에 넣지 않습니다.
-- 회원 연락처는 미예약 확인 목록과 같은 운영 정보입니다.

create table if not exists public.unbooked_weeks (
  id uuid primary key default gen_random_uuid(),
  week_key text not null,
  branch text not null default '',
  saved_at timestamptz not null default now(),
  rows jsonb not null default '[]'::jsonb,
  constraint unbooked_weeks_week_chk check (week_key ~ '^[0-9]{4}-W[0-9]{2}$'),
  constraint unbooked_weeks_branch_chk check (branch in ('yaksu', 'incheon', ''))
);

create unique index if not exists unbooked_weeks_week_branch_uidx
  on public.unbooked_weeks (week_key, branch);

create index if not exists unbooked_weeks_saved_at_idx
  on public.unbooked_weeks (saved_at desc);

alter table public.unbooked_weeks enable row level security;
alter table public.unbooked_weeks force row level security;

drop policy if exists unbooked_weeks_team_select on public.unbooked_weeks;
create policy unbooked_weeks_team_select
  on public.unbooked_weeks
  for select
  to authenticated
  using ((select public.is_team_member()));

drop policy if exists unbooked_weeks_team_insert on public.unbooked_weeks;
create policy unbooked_weeks_team_insert
  on public.unbooked_weeks
  for insert
  to authenticated
  with check ((select public.is_team_member()));

drop policy if exists unbooked_weeks_team_update on public.unbooked_weeks;
create policy unbooked_weeks_team_update
  on public.unbooked_weeks
  for update
  to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

revoke all on table public.unbooked_weeks from public;
revoke all on table public.unbooked_weeks from anon;
grant select, insert, update on table public.unbooked_weeks to authenticated;

-- 확인
-- select tablename from pg_tables
--  where schemaname = 'public' and tablename = 'unbooked_weeks';
