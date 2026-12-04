'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// 1) 측정 한 줄 — 순수 함수 블록
const a = html.indexOf('/* attend-timing:start */');
const b = html.indexOf('/* attend-timing:end */');
assert.ok(a !== -1 && b > a, 'attend-timing 블록이 있어야 한다');
const api = new Function(html.slice(a, b) + '\nreturn { formatAttendTimingLine_, attendTimingSec_ };')();

assert.strictEqual(api.attendTimingSec_(12340), '12.3');
assert.strictEqual(api.attendTimingSec_(0), '0.0');

const server = {
  v: 282, totalMs: 14200,
  steps: [
    ['completeSession saveSession', 3100], ['completeSession lockWait', 120], ['completeSession attend', 4300],
    ['completeSession post count', 900], ['completeSession post summary', 150], ['processRollbookAttendance_ total', 4200],
  ],
};
const line = api.formatAttendTimingLine_({
  prepMs: 400, apiMs: 15100, server,
  syncMs: 8200, syncServer: { totalMs: 7000, steps: [['sync findTodaySlots', 2500], ['sync pickHits+applyCells', 2800], ['sync flush', 900]] },
  totalMs: 24000,
});
assert.ok(line.startsWith('⏱ 출석 15.5초 = 준비 0.4 + 통신 15.1'), line);
assert.ok(line.includes('진도저장 3.1') && line.includes('출석쓰기 4.3') && line.includes('후처리-횟수 0.9'), line);
assert.ok(!line.includes('잠금대기'), '300ms 미만 구간은 생략');
assert.ok(!line.includes('processRollbookAttendance_'), '겹치는 합계 구간은 표시 안 함');
assert.ok(line.includes('기타 '), '설명 안 되는 시간은 기타로 보여 준다: ' + line);
assert.ok(line.includes('스케줄 8.2초') && line.includes('칸찾기 2.5') && line.includes('칸쓰기 2.8'), line);
assert.ok(line.endsWith('전체 24.0초'), line);
assert.ok(api.formatAttendTimingLine_({ prepMs: 0, apiMs: 1000, server: null }).includes('서버 v282 필요'), '구버전 서버는 안내');
assert.strictEqual(api.formatAttendTimingLine_(null), '');
assert.ok(!/\d{3}-\d{4}|010\d{4}/.test(line), '전화번호 형태 없음');

// 2) 연결 지점
assert.ok(html.includes("recordAttendTiming_('start'"), '출석 시작 시각 기록');
assert.ok(html.includes("recordAttendTiming_('attend'"), '출석 응답 시간 기록');
assert.ok(html.includes("recordAttendTiming_('sync'"), '스케줄 반영 시간 기록');
assert.ok(html.includes('id="attendTimingLine"'), '표시 줄 요소');

// 3) 미리 불러오기: 동시 1건·최대 8명·출석 완료 제외·출석 중 멈춤
assert.match(html, /const MEMBER_EXTRAS_PREFETCH_CONCURRENCY = 1;/);
assert.match(html, /const MEMBER_EXTRAS_PREFETCH_MAX = 8;/);
const prefetchStart = html.indexOf('async function prefetchTodayMemberExtras_');
const prefetchSrc = html.slice(prefetchStart, html.indexOf('function markNextBookingLookupSettled_', prefetchStart));
assert.ok(prefetchSrc.includes('!m.attendedToday && !m.sessionCompleted'), '출석 완료 회원은 미리 불러오지 않음');
assert.ok(prefetchSrc.includes('MEMBER_EXTRAS_PREFETCH_MAX'), '최대 인원 제한');
assert.ok(prefetchSrc.includes('waitWhileAttendBusy_(gen)'), '출석 중에는 멈춤');
const waitStart = html.indexOf('async function waitWhileAttendBusy_');
const waitSrc = html.slice(waitStart, html.indexOf('async function prefetchTodayMemberExtras_', waitStart));
assert.ok(/_completeSessionInFlight \|\| state\.attendProcessing \|\| _scheduleSyncAutoBusy_/.test(waitSrc));

// 4) 알림톡 발송 확인 폴링은 간격이 점점 늘어난다 (5초 고정 12번 → 8·12·20·30초…)
const m = html.match(/var ALIMTALK_POLL_DELAYS_MS_ = \[([^\]]+)\];/);
assert.ok(m, '폴링 간격 배열');
const delays = m[1].split(',').map(Number);
assert.ok(delays[0] >= 8000 && delays.every((d, i) => i === 0 || d >= delays[i - 1]), '간격은 줄지 않는다');
assert.ok(delays.length <= 12, '횟수는 예전(12) 이하');
assert.ok(!/setTimeout\(tick, 5000\)/.test(html), '5초 고정 폴링 제거');

// 5) 안전장치·잠금과 관련된 앱 쪽 동작은 그대로
assert.ok(html.includes('data.staleClientView'), 'stale 응답 처리 유지');
assert.ok(html.includes('ATTEND_BOARD_MAX_AGE_MS = 5 * 60 * 1000'), '목록 5분 초과 시 서버 판단 유지');
assert.ok(html.includes("retryScheduleSyncFromResult_({ auto: true })"), '자동 스케줄 반영 유지');

console.log('attend-timing.test.js 통과');
