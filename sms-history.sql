-- 문자·알림톡 보낸 기록.
-- Supabase SQL Editor에서 한 번 실행하는 제안입니다.
-- 이 파일은 저장소에만 있습니다. 데이터베이스에는 실행하지 않았습니다.
--
-- sms-history.js 는 public.sms_history 에 id 를 넣어 upsert 합니다.
-- 같은 id 가 다시 올라오면 줄을 더하지 않습니다.
-- 표가 없으면 발송은 그대로 두고, 기록은 그 기기에 모아 둡니다.
--
-- 플래너 표와 같이 로그인한 팀 계정이 기록을 함께 봅니다.
-- anon 으로는 열 수 없습니다. 서비스 롤 키는 페이지에 넣지 않습니다.

create table if not exists public.sms_history (
  id uuid primary key default gen_random_uuid(),
  sent_at timestamptz not null default now(),
  audience text not null default 'student',
  course text not null default '',
  label text not null default '',
  channel text not null default 'sms',
  body text not null default '',
  recipients jsonb not null default '[]'::jsonb,
  sent_count integer not null default 0,
  failed jsonb not null default '[]'::jsonb,
  constraint sms_history_audience_chk check (audience in ('student', 'member')),
  constraint sms_history_channel_chk check (channel in ('sms', 'alimtalk')),
  constraint sms_history_sent_count_chk check (sent_count >= 0)
);

create index if not exists sms_history_sent_at_idx
  on public.sms_history (sent_at desc);

alter table public.sms_history enable row level security;
alter table public.sms_history force row level security;

drop policy if exists sms_history_team_select on public.sms_history;
create policy sms_history_team_select
  on public.sms_history
  for select
  to authenticated
  using (true);

drop policy if exists sms_history_team_insert on public.sms_history;
create policy sms_history_team_insert
  on public.sms_history
  for insert
  to authenticated
  with check (true);

revoke all on table public.sms_history from public;
revoke all on table public.sms_history from anon;
grant select, insert on table public.sms_history to authenticated;
