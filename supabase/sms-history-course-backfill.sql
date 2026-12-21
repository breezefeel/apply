-- 회원 알림톡·문자 기록의 빈 센터 값(course) 보정.
-- SQL Editor에서 아래 확인 쿼리를 먼저 실행한 뒤, 보정 UPDATE를 실행합니다.
-- 이미 센터가 들어 있는 줄은 건드리지 않습니다. 여러 번 실행해도 됩니다.
--
-- 원인: 회원 관리(index.html)에서 알림톡·문자를 보낼 때
-- sms_history.course 를 빈 문자열로 저장했습니다.
-- 관리지원 「이 과정·센터」 필터는 course 가 yaksu / incheon 등과 같아야 걸립니다.
--
-- 보정 규칙(안전한 경우만):
-- 1) 본문·안내에 인천/작전만 있으면 incheon
-- 2) 본문·안내에 약수만 있으면 yaksu
-- 3) 둘 다 있거나 둘 다 없으면 그대로 두고, 아래 남은 줄 조회로 확인합니다.

-- 1) 보정 전 확인
select
  count(*) as empty_member_course
from public.sms_history
where audience = 'member'
  and coalesce(course, '') = '';

select
  id,
  sent_at,
  label,
  channel,
  left(body, 80) as body_head
from public.sms_history
where audience = 'member'
  and coalesce(course, '') = ''
order by sent_at desc
limit 120;

-- 2) 인천으로 볼 수 있는 빈 센터
update public.sms_history
set course = 'incheon'
where audience = 'member'
  and coalesce(course, '') = ''
  and (
    coalesce(body, '') ~ '인천|작전'
    or coalesce(label, '') ~ '인천|작전'
  )
  and coalesce(body, '') !~ '약수'
  and coalesce(label, '') !~ '약수';

-- 3) 약수로 볼 수 있는 빈 센터
update public.sms_history
set course = 'yaksu'
where audience = 'member'
  and coalesce(course, '') = ''
  and (
    coalesce(body, '') ~ '약수'
    or coalesce(label, '') ~ '약수'
  )
  and coalesce(body, '') !~ '인천|작전'
  and coalesce(label, '') !~ '인천|작전';

-- 4) 보정 후 확인. 남은 줄은 본문에 센터 단서가 없는 기록입니다.
select
  count(*) as still_empty_member_course
from public.sms_history
where audience = 'member'
  and coalesce(course, '') = '';

select
  course,
  count(*) as n
from public.sms_history
where audience = 'member'
group by course
order by n desc;
