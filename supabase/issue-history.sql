-- 관리지원(영수증.html) 발급·자료 이력.
-- Supabase SQL Editor에서 한 번 실행합니다.
-- 이 파일은 저장소에 있습니다. 데이터베이스에는 이 PR이 자동으로 적용하지 않습니다.
--
-- issue-history.js 는 public.issue_history 에 id 를 넣어 upsert 합니다.
-- 같은 id 가 다시 올라오면 줄을 더하지 않습니다.
-- 표가 없으면 발급·저장은 그대로 두고, 기록은 그 기기에 모아 둡니다.
--
-- 문자 기록(sms_history)과 같이 로그인한 팀 계정만 읽고 씁니다.
-- 운영 DB의 sms_history 정책은 public.is_team_member() 를 씁니다.
-- anon 으로는 열 수 없습니다. 서비스 롤 키는 페이지에 넣지 않습니다.
-- 세금 서류의 주민등록번호·계좌번호는 이 표에 넣지 않습니다.

create table if not exists public.issue_history (
  id uuid primary key default gen_random_uuid(),
  issued_at timestamptz not null default now(),
  kind text not null,
  center text not null default '',
  course text not null default '',
  org_id text not null default '',
  title text not null default '',
  recipient text not null default '',
  issue_date date,
  doc_no text not null default '',
  amount numeric(12, 0),
  action text not null default 'save',
  snapshot jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  seed_key text,
  created_by uuid default auth.uid(),
  constraint issue_history_kind_chk check (
    kind in ('receipt', 'certificate', 'poster', 'proposal', 'price', 'brochure', 'sign', 'plaque')
  ),
  constraint issue_history_action_chk check (
    action in ('print', 'png', 'pdf', 'save')
  ),
  constraint issue_history_amount_chk check (amount is null or amount >= 0)
);

create unique index if not exists issue_history_seed_key_uidx
  on public.issue_history (seed_key)
  where seed_key is not null;

create index if not exists issue_history_issued_at_idx
  on public.issue_history (issued_at desc);

create index if not exists issue_history_kind_issued_at_idx
  on public.issue_history (kind, issued_at desc);

create index if not exists issue_history_recipient_idx
  on public.issue_history (recipient);

create index if not exists issue_history_org_id_idx
  on public.issue_history (org_id);

create index if not exists issue_history_deleted_at_idx
  on public.issue_history (deleted_at);

create index if not exists issue_history_active_issued_at_idx
  on public.issue_history (issued_at desc)
  where deleted_at is null;

alter table public.issue_history enable row level security;
alter table public.issue_history force row level security;

drop policy if exists issue_history_team_select on public.issue_history;
create policy issue_history_team_select
  on public.issue_history
  for select
  to authenticated
  using ((select public.is_team_member()));

drop policy if exists issue_history_team_insert on public.issue_history;
create policy issue_history_team_insert
  on public.issue_history
  for insert
  to authenticated
  with check ((select public.is_team_member()));

drop policy if exists issue_history_team_update on public.issue_history;
create policy issue_history_team_update
  on public.issue_history
  for update
  to authenticated
  using ((select public.is_team_member()))
  with check ((select public.is_team_member()));

drop policy if exists issue_history_team_delete on public.issue_history;
create policy issue_history_team_delete
  on public.issue_history
  for delete
  to authenticated
  using ((select public.is_team_member()));

revoke all on table public.issue_history from public;
revoke all on table public.issue_history from anon;
grant select, insert, update, delete on table public.issue_history to authenticated;
