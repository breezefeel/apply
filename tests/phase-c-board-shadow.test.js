'use strict';

/* Phase C-1 보드 섀도 비교 헬퍼(phase-c-shadow.js) 단위 테스트.
   - 플래그 legacy → 건너뜀
   - 플래그 shadow → 집계 비교(일치/불일치)만 기록하고 개인정보를 남기지 않음
   - 플래그/게이트웨이 오류·시간 초과는 조용히 삼키고 GAS 흐름을 방해하지 않음 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'phase-c-shadow.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const FLAGS_PATH = '/rest/v1/rpc/rpc_public_flags';
const GATEWAY_PATH = '/functions/v1/instructor-gateway';
const PIN = '2468';
const DATE = '2026-12-30';

const PII_TOKENS = ['홍길동', '김영희', '박철수', '체험게스트', '01012345678', '01087654321', '12345678', '87654321', '5678'];

function jsonRes(body, status) {
  const code = status === undefined ? 200 : status;
  return {
    ok: code >= 200 && code < 300,
    status: code,
    json: async function () { return body; }
  };
}

function makeBoard() {
  return {
    ok: true,
    date: DATE,
    dayKr: '수',
    members: [
      { suffix8: '12345678', name: '홍길동', phoneDigits: '01012345678', phoneLast4: '5678', time: '10:00', instructorIndex: 0, attendedToday: true, absentToday: false, sessionDisplay: '1/10' },
      { suffix8: '87654321', name: '김영희', phoneDigits: '01087654321', phoneLast4: '4321', time: '11:00', instructorIndex: 1, attendedToday: false, absentToday: false, sessionDisplay: '0/5' },
      { suffix8: '', name: '체험게스트', phoneDigits: '', phoneLast4: '', time: '12:00', instructorIndex: 0, attendedToday: false, absentToday: false, sessionDisplay: '상담' }
    ]
  };
}

function loadHelper(opts) {
  opts = opts || {};
  const calls = [];
  const debugCalls = [];
  const timers = new Map();
  let timerId = 0;
  const store = Object.prototype.hasOwnProperty.call(opts, 'pin') ? (opts.pin ? { real_instructor_pin_v1: opts.pin } : {}) : { real_instructor_pin_v1: PIN };
  const sessionStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  const context = {
    console: {
      debug: function () { debugCalls.push(Array.prototype.slice.call(arguments)); },
      log: function () {}, warn: function () {}, error: function () {}
    },
    Promise: Promise,
    Date: Date,
    Math: Math,
    JSON: JSON,
    String: String,
    Number: Number,
    Array: Array,
    Object: Object,
    RegExp: RegExp,
    Error: Error,
    isFinite: isFinite,
    parseInt: parseInt,
    AbortController: AbortController,
    sessionStorage: sessionStorage,
    setTimeout: function (fn, ms) { const id = ++timerId; timers.set(id, { fn: fn, ms: ms }); return id; },
    clearTimeout: function (id) { timers.delete(id); },
    fetch: function (url, init) {
      calls.push({ url: url, method: init && init.method, headers: init && init.headers, body: init && init.body });
      if (url.indexOf(FLAGS_PATH) !== -1) {
        if (opts.flags) return opts.flags(url, init);
        return Promise.resolve(jsonRes({ phase_c_mode: { board: opts.board || 'shadow', write: 'legacy' } }));
      }
      if (url.indexOf(GATEWAY_PATH) !== -1) {
        if (opts.gateway) return opts.gateway(url, init);
        return Promise.resolve(jsonRes(opts.sbBoard || makeBoard()));
      }
      return Promise.reject(new Error('unexpected url ' + url));
    }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(src, context);
  return {
    ctx: context,
    calls: calls,
    debugCalls: debugCalls,
    timers: timers,
    fire: function (ms) {
      Array.from(timers.entries()).forEach(function (entry) {
        if (entry[1].ms === ms) {
          timers.delete(entry[0]);
          entry[1].fn();
        }
      });
    }
  };
}

async function drain(env) {
  for (let i = 0; i < 15; i += 1) {
    Array.from(env.timers.entries()).forEach(function (entry) {
      if (entry[1].ms === 0) {
        env.timers.delete(entry[0]);
        entry[1].fn();
      }
    });
    await new Promise(function (resolve) { setImmediate(resolve); });
  }
}

function callsTo(env, pathPart) {
  return env.calls.filter(function (c) { return c.url.indexOf(pathPart) !== -1; });
}

function assertNoPii(value, label) {
  const text = JSON.stringify(value);
  PII_TOKENS.forEach(function (token) {
    assert.ok(text.indexOf(token) === -1, label + ' 에 개인정보(' + token + ')가 남으면 안 된다: ' + text);
  });
  return text;
}

(async function () {
  // 1) 플래그 legacy → 게이트웨이 호출·기록 없이 건너뜀
  {
    const env = loadHelper({ board: 'legacy' });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 120 });
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'legacy 이면 게이트웨이를 부르지 않는다');
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그는 1회 조회');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0, 'legacy 면 기록하지 않는다');
    assert.strictEqual(env.debugCalls.length, 0, 'legacy 면 console.debug 없음');
  }

  // 2) 플래그 shadow + 동일 응답 → 집계 일치, 개인정보 없음, 헤더·본문 규격 확인
  {
    const gas = makeBoard();
    const env = loadHelper({ board: 'shadow', sbBoard: makeBoard() });
    env.ctx.PhaseCShadow.scheduleBoardShadow(gas, { date: DATE, gasMs: 432 });
    await drain(env);

    const log = env.ctx.__phaseCShadowLog;
    assert.ok(Array.isArray(log) && log.length === 1, 'record 1건');
    const s = log[0];
    assert.strictEqual(s.date, DATE);
    assert.strictEqual(s.gasMs, 432);
    assert.ok(typeof s.sbMs === 'number' && s.sbMs >= 0, 'sbMs 숫자');
    assert.strictEqual(s.gasRows, 3);
    assert.strictEqual(s.sbRows, 3);
    assert.strictEqual(s.gasMemberRows, 2, '회원 행(끝8 있음) 2명');
    assert.strictEqual(s.sbMemberRows, 2);
    assert.strictEqual(s.attendedDiff, 0);
    assert.strictEqual(s.match, true);
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.status, 200);
    assert.strictEqual(s.error, null);
    assert.deepStrictEqual(Object.keys(s).sort(), [
      'attendedDiff', 'date', 'error', 'gasMemberRows', 'gasMs', 'gasRows',
      'match', 'ok', 'sbMemberRows', 'sbMs', 'sbRows', 'status'
    ], '집계 필드만 기록');
    assertNoPii(log, '메모리 로그');
    assert.strictEqual(env.debugCalls.length, 1, 'console.debug 1회');
    assert.strictEqual(env.debugCalls[0][0], '[phase-c shadow]');
    assert.deepStrictEqual(env.debugCalls[0][1], s);
    assertNoPii(env.debugCalls, 'console.debug');

    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    assert.strictEqual(gw[0].method, 'POST');
    assert.strictEqual(gw[0].url, 'https://zjjziazvnhbkyygrtoxs.supabase.co/functions/v1/instructor-gateway');
    assert.deepStrictEqual(Object.keys(gw[0].headers).map(function (k) { return k.toLowerCase(); }).sort(),
      ['content-type', 'x-instructor-pin'], '게이트웨이 헤더는 허용 목록만');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], PIN);
    assert.strictEqual(gw[0].headers['content-type'], 'application/json');
    assert.deepStrictEqual(JSON.parse(gw[0].body), { action: 'instructorDayBoard', date: DATE });

    const fl = callsTo(env, FLAGS_PATH);
    assert.strictEqual(fl.length, 1, '플래그 1회 조회');
    assert.strictEqual(fl[0].method, 'POST');
    assert.ok(fl[0].headers.apikey && fl[0].headers.authorization.indexOf('Bearer ') === 0, 'anon 공개키 헤더');
  }

  // 3) 불일치: 출석 차이 + 행 수 차이 → match false, attendedDiff 1, 그래도 개인정보 없음
  {
    const sb = makeBoard();
    sb.members[0].attendedToday = false;
    sb.members.push({ suffix8: '00001111', name: '박철수', phoneDigits: '01000001111', time: '13:00', instructorIndex: 2, attendedToday: true, absentToday: false, sessionDisplay: '1/3' });
    const env = loadHelper({ board: 'shadow', sbBoard: sb });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 100 });
    await drain(env);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.gasRows, 3);
    assert.strictEqual(s.sbRows, 4);
    assert.strictEqual(s.gasMemberRows, 2);
    assert.strictEqual(s.sbMemberRows, 3);
    assert.strictEqual(s.attendedDiff, 1);
    assert.strictEqual(s.match, false);
    assertNoPii(env.ctx.__phaseCShadowLog, '불일치 로그');
    assertNoPii(env.debugCalls, '불일치 debug');
  }

  // 4) 행 순서만 다른 경우는 일치로 본다
  {
    const sb = makeBoard();
    sb.members.reverse();
    const env = loadHelper({ board: 'shadow', sbBoard: sb });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 100 });
    await drain(env);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].match, true);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].attendedDiff, 0);
  }

  // 5) 게이트웨이 네트워크 오류 → 삼키고 ok:false 기록, 예외 없음
  {
    const env = loadHelper({
      board: 'shadow',
      gateway: function () { return Promise.reject(new Error('Failed to fetch')); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 88 });
    await drain(env);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.match, false);
    assert.strictEqual(s.status, 0);
    assert.strictEqual(s.error, 'Failed to fetch');
    assert.strictEqual(s.gasRows, 3);
    assert.strictEqual(s.sbRows, null);
    assert.strictEqual(s.gasMs, 88);
  }

  // 6) 게이트웨이 HTTP 502 / 200 {ok:false, needPin} → ok:false, 상태·오류만 기록
  {
    const env = loadHelper({
      board: 'shadow',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: 'db_error', detail: { name: '홍길동' } }, 502)); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 50 });
    await drain(env);
    let s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 502);
    assert.strictEqual(s.error, 'HTTP 502');
    assertNoPii(env.ctx.__phaseCShadowLog, '502 로그(detail 미사용)');
  }
  {
    const env = loadHelper({
      board: 'shadow',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' }, 200)); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 50 });
    await drain(env);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 200);
    assert.strictEqual(s.error, '강사 PIN이 필요합니다.');
  }

  // 7) 세션에 PIN 없음 → 조용히 건너뜀 (플래그조차 조회하지 않음)
  {
    const env = loadHelper({ board: 'shadow', pin: '' });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(env.calls.length, 0, 'PIN 없으면 네트워크 호출 없음');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
    assert.strictEqual(env.debugCalls.length, 0);
  }

  // 8) GAS 응답이 ok:false/needPin 이면 비교하지 않음
  {
    const env = loadHelper({ board: 'shadow' });
    env.ctx.PhaseCShadow.scheduleBoardShadow({ ok: false, needPin: true }, { date: DATE, gasMs: 10 });
    env.ctx.PhaseCShadow.scheduleBoardShadow(null, { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(env.calls.length, 0);
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
  }

  // 9) 플래그 3초 시간 초과 → legacy 로 동작하고, 페이지 세션 동안 재조회하지 않음(1회 캐시)
  {
    const env = loadHelper({
      board: 'shadow',
      flags: function () { return new Promise(function () {}); } // 영원히 안 끝남
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '플래그 대기 중에는 게이트웨이를 부르지 않는다');
    env.fire(3000); // 3초 타임아웃 발동
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '타임아웃 → legacy 로 건너뜀');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);

    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '실패 플래그도 세션 내 캐시(재조회 없음)');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);

    // 노출된 getFlags 도 같은 캐시를 돌려준다
    const flags = await env.ctx.PhaseCShadow.getFlags();
    assert.strictEqual(flags.board, 'legacy');
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1);
  }

  // 10) 플래그 네트워크 오류·비정상 JSON → legacy fail-silent
  {
    const env = loadHelper({
      flags: function () { return Promise.reject(new Error('offline')); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
    const failedFlags = await env.ctx.PhaseCShadow.getFlags();
    assert.strictEqual(failedFlags.board, 'legacy');
  }
  {
    const env = loadHelper({
      flags: function () { return Promise.resolve(jsonRes({ unexpected: true })); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 10 });
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
  }

  // 11) 플래그 캐시: shadow 로 한 번 읽으면 여러 번 호출해도 플래그 요청은 1회
  {
    const env = loadHelper({ board: 'shadow' });
    for (let i = 0; i < 3; i += 1) {
      env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 20 });
      await drain(env);
    }
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '페이지 세션당 플래그 1회');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 3, '보드 로드마다 비교 1회');
    assert.strictEqual(env.ctx.__phaseCShadowLog.length, 3);
  }

  // 12) 로그 상한 20건
  {
    const env = loadHelper({ board: 'shadow' });
    for (let i = 0; i < 24; i += 1) {
      env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: i });
      await drain(env);
    }
    assert.strictEqual(env.ctx.__phaseCShadowLog.length, 20, '로그는 20건으로 제한');
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].gasMs, 4, '오래된 기록부터 밀려남');
    assert.strictEqual(env.ctx.__phaseCShadowLog[19].gasMs, 23);
  }

  // 13) compareBoards 직접 호출: guest 행·행 수 비교
  {
    const env = loadHelper({ board: 'shadow' });
    const cmp = env.ctx.PhaseCShadow.compareBoards(makeBoard(), makeBoard());
    assert.deepStrictEqual(JSON.parse(JSON.stringify(cmp)), {
      gasRows: 3, sbRows: 3, gasMemberRows: 2, sbMemberRows: 2, attendedDiff: 0, match: true
    });
    assertNoPii(cmp, 'compareBoards 결과');
  }

  // 14) 정적 점검: 격리·무부작용·index.html 연결 위치
  assert.ok(!/document\./.test(src), '헬퍼는 DOM 을 건드리지 않는다');
  assert.ok(!/innerHTML|localStorage|contains\(|insertBefore/.test(src), 'UI·저장소 쓰기 없음');
  assert.ok(!/console\.(log|warn|error)\(/.test(src), 'console.debug 한 줄만 사용');
  assert.ok(src.indexOf("'[phase-c shadow]'") !== -1, '디버그 태그 존재');
  assert.ok(/LOG_MAX\s*=\s*20/.test(src), '로그 상한 20');
  assert.ok(/FLAGS_TIMEOUT_MS\s*=\s*3000/.test(src), '플래그 타임아웃 3초');
  assert.ok(src.indexOf("'x-instructor-pin'") !== -1 && src.indexOf("'content-type'") !== -1);
  assert.ok(!/shadow_diffs/.test(src), '어디에도 데이터를 쓰지 않는다(테이블 미사용)');

  const tagIdx = html.indexOf('<script src="phase-c-shadow.js');
  const mainScriptIdx = html.indexOf('<script>\n    const API_URL');
  assert.ok(tagIdx !== -1, 'index.html 이 phase-c-shadow.js 를 불러온다');
  assert.ok(tagIdx < mainScriptIdx, '메인 스크립트 전에 로드');
  assert.ok(html.indexOf('<script src="eval-sheet.js') < tagIdx, 'eval-sheet.js 뒤에 로드');

  const loadBoardStart = html.indexOf('async function loadBoard(opts)');
  assert.ok(loadBoardStart !== -1);
  const loadBoardEnd = html.indexOf('\n    function isSyncBlockingModalOpen()', loadBoardStart);
  assert.ok(loadBoardEnd > loadBoardStart);
  const loadBoardSrc = html.slice(loadBoardStart, loadBoardEnd);
  const applyIdx = loadBoardSrc.indexOf('applyBoardPayload_(data, requestYmd, {');
  const hookIdx = loadBoardSrc.indexOf('window.PhaseCShadow.scheduleBoardShadow(data,');
  assert.ok(applyIdx !== -1, 'GAS 보드 반영 지점 존재');
  assert.ok(hookIdx !== -1, 'index.html 이 섀도 비교를 호출');
  assert.ok(hookIdx > applyIdx, '화면 반영(applyBoardPayload_) 뒤에 호출');
  assert.ok(/try \{\s*if \(window\.PhaseCShadow[\s\S]*?scheduleBoardShadow[\s\S]*?\} catch \(ignorePhaseCShadow\) \{\}/.test(loadBoardSrc), 'try/catch 로 격리');
  const shadowHookStart = loadBoardSrc.lastIndexOf('try {', hookIdx);
  const shadowHookBlock = loadBoardSrc.slice(shadowHookStart, hookIdx + 160);
  assert.ok(!/await\s+/.test(shadowHookBlock), '섀도 비교는 await 하지 않는다(비차단)');
  assert.ok(/tGasStart = Date\.now\(\);\s*data = await fetchInstructorDayBoard_/.test(loadBoardSrc), 'GAS 응답 시간 측정');
  assert.ok(/gasMs: Date\.now\(\) - tGasStart/.test(loadBoardSrc), 'gasMs 전달');

  console.log('phase-c board shadow tests passed');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
