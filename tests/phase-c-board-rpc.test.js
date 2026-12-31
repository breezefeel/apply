'use strict';

/* Phase C-2 보드 rpc 빠른 읽기(phase-c-shadow.js: fetchBoardRpc) + index.html loadBoard 연결 테스트.
   - board === 'rpc' + 세션 PIN → 게이트웨이로 먼저 읽어 GAS 를 부르지 않는다
   - 타임아웃(4초)·HTTP 5xx·needPin·PIN 없음·네트워크 오류·비정상 응답 → 조용히 null → GAS 폴백
   - board === 'legacy'/'shadow' 동작은 그대로 (rpc 헬퍼가 아무것도 하지 않음)
   - 기록(window.__phaseCShadowLog)에는 집계값만 남고 개인정보는 남지 않는다
   - index.html: rpc 성공 시 GAS 미호출, 실패 시 GAS 호출, 쓰기는 GAS 그대로 */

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
        return Promise.resolve(jsonRes({ phase_c_mode: { board: opts.board || 'rpc', write: 'legacy' } }));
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

async function drain(env, rounds) {
  const n = rounds || 15;
  for (let i = 0; i < n; i += 1) {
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

const RPC_LOG_KEYS = ['date', 'error', 'mode', 'ok', 'rows', 'rpcMs', 'status'];
const SHADOW_LOG_KEYS = [
  'attendedDiff', 'date', 'error', 'gasMemberRows', 'gasMs', 'gasRows',
  'match', 'ok', 'sbMemberRows', 'sbMs', 'sbRows', 'status'
];

/* ── loadBoard 샌드박스 (index.html 의 loadBoard 만 떼어 실행) ───────────────────── */
const loadBoardStart = html.indexOf('async function loadBoard(opts)');
const loadBoardEnd = html.indexOf('\n    function isSyncBlockingModalOpen()', loadBoardStart);
assert.ok(loadBoardStart !== -1 && loadBoardEnd > loadBoardStart, 'index.html 에 loadBoard 가 있어야 한다');
const loadBoardSrc = html.slice(loadBoardStart, loadBoardEnd);

function makeLoadBoardSandbox(opts) {
  opts = opts || {};
  const applied = [];
  const gasCalls = [];
  const shadowCalls = [];
  const rpcCalls = [];
  const failures = [];
  const cleared = [];
  const shownPin = [];
  const state = {};
  const dateLine = { textContent: '' };
  const sandbox = {
    state: state,
    _boardSyncInFlight: false,
    _boardLoadAbort: null,
    _boardLoadGen: 0,
    AbortController: AbortController,
    Date: Date,
    console: console,
    document: { getElementById: function () { return dateLine; } },
    normalizeBoardYmd_: function (ymd) { return /^\d{4}-\d{2}-\d{2}$/.test(String(ymd || '')) ? String(ymd) : DATE; },
    boardDateYmd_: function () { return DATE; },
    syncBoardDateUi_: function () {},
    boardHasSnapshotForYmd_: function () { return false; },
    startMemberLoadCountdown: function () {},
    readCachedBoard_: function () { return null; },
    applyBoardPayload_: function (data, requestYmd, applyOpts) {
      applied.push({ data: data, requestYmd: requestYmd, opts: applyOpts });
      state.board = data;
      state.boardOnline = !applyOpts || !applyOpts.fromCache;
    },
    schedulePrefetchTodayMemberExtras_: function () {},
    fetchInstructorDayBoard_: async function (requestYmd, o, signal) {
      gasCalls.push({ requestYmd: requestYmd, opts: o });
      return typeof opts.gasBoard === 'function' ? opts.gasBoard() : (opts.gasBoard || makeBoard());
    },
    paintBoardLoadFailure_: function (msg) { failures.push(msg); },
    showPin: function (v) { shownPin.push(v); },
    renderProgramList: function () {},
    setMemberChipsMessage: function () {},
    writeCachedBoard_: function () {},
    clearMemberExtrasCache_: function () { cleared.push(1); },
    clearLoadCountdown: function () {},
    boardDateLineText_: function () { return ''; },
    scheduleNextBoardAutoSync_: function () {}
  };
  if (Object.prototype.hasOwnProperty.call(opts, 'phaseC')) {
    if (opts.phaseC) sandbox.PhaseCShadow = opts.phaseC;
  } else {
    sandbox.PhaseCShadow = {
      fetchBoardRpc: function (date, o) {
        rpcCalls.push({ date: date, opts: o });
        const v = typeof opts.rpcResult === 'function' ? opts.rpcResult() : opts.rpcResult;
        return Promise.resolve(v);
      },
      scheduleBoardShadow: function (data, meta) {
        shadowCalls.push({ data: data, meta: meta });
      }
    };
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(loadBoardSrc, sandbox);
  return {
    sandbox: sandbox,
    applied: applied,
    gasCalls: gasCalls,
    shadowCalls: shadowCalls,
    rpcCalls: rpcCalls,
    failures: failures,
    cleared: cleared,
    shownPin: shownPin,
    state: state
  };
}

(async function () {
  // ══ Part A. phase-c-shadow.js 헬퍼 단위 테스트 ═════════════════════════════════════

  // A1) rpc 성공: 게이트웨이 1회 POST(헤더·본문 규격), 보드 그대로 반환, 집계 로그만, PII 없음
  {
    const board = makeBoard();
    const env = loadHelper({ board: 'rpc', sbBoard: board });
    assert.strictEqual(typeof env.ctx.PhaseCShadow.fetchBoardRpc, 'function', 'fetchBoardRpc 노출');
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);

    assert.deepStrictEqual(out, board, '성공 시 게이트웨이 보드를 그대로 돌려준다');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1, '게이트웨이 1회 호출');
    assert.strictEqual(gw[0].method, 'POST');
    assert.strictEqual(gw[0].url, 'https://zjjziazvnhbkyygrtoxs.supabase.co/functions/v1/instructor-gateway');
    assert.deepStrictEqual(Object.keys(gw[0].headers).map(function (k) { return k.toLowerCase(); }).sort(),
      ['content-type', 'x-instructor-pin'], '게이트웨이 헤더는 허용 목록만');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], PIN);
    assert.strictEqual(gw[0].headers['content-type'], 'application/json');
    assert.deepStrictEqual(JSON.parse(gw[0].body), { action: 'instructorDayBoard', date: DATE });
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그 1회 조회');

    const log = env.ctx.__phaseCShadowLog;
    assert.ok(Array.isArray(log) && log.length === 1, 'rpc 기록 1건');
    const s = log[0];
    assert.strictEqual(s.mode, 'rpc');
    assert.strictEqual(s.date, DATE);
    assert.ok(typeof s.rpcMs === 'number' && s.rpcMs >= 0, 'rpcMs 숫자');
    assert.strictEqual(s.rows, 3);
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.status, 200);
    assert.strictEqual(s.error, null);
    assert.deepStrictEqual(Object.keys(s).sort(), RPC_LOG_KEYS, '집계 필드만 기록');
    assertNoPii(log, 'rpc 성공 로그');
    assert.strictEqual(env.debugCalls.length, 1);
    assert.strictEqual(env.debugCalls[0][0], '[phase-c rpc]');
    assertNoPii(env.debugCalls, 'rpc console.debug');
  }

  // A2) rpc 모드 + 세션 PIN 없음 → 게이트웨이 호출 없이 null, no_pin 기록
  {
    const env = loadHelper({ board: 'rpc', pin: '' });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null, 'PIN 없으면 null → GAS 폴백');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'PIN 없으면 게이트웨이를 부르지 않는다');
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.mode, 'rpc');
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.error, 'no_pin');
    assert.strictEqual(s.status, null);
    assert.strictEqual(s.rows, null);
    assertNoPii(env.ctx.__phaseCShadowLog, 'no_pin 로그');
  }

  // A3) HTTP 5xx → null, HTTP 상태만 기록 (본문의 개인정보는 읽지 않음)
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: 'db_error', detail: { name: '홍길동' } }, 502)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 502);
    assert.strictEqual(s.error, 'HTTP 502');
    assert.strictEqual(s.rows, null);
    assertNoPii(env.ctx.__phaseCShadowLog, '502 로그');
    assertNoPii(env.debugCalls, '502 debug');
  }

  // A4) 4초 타임아웃 → null, timeout 기록
  {
    let aborted = false;
    const env = loadHelper({
      board: 'rpc',
      gateway: function (url, init) {
        if (init && init.signal && typeof init.signal.addEventListener === 'function') {
          init.signal.addEventListener('abort', function () { aborted = true; });
        }
        return new Promise(function () {}); // 영원히 안 끝남
      }
    });
    const p = env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(env.ctx.__phaseCShadowLog, undefined, '타임아웃 전에는 기록 없음');
    env.fire(4000); // RPC_TIMEOUT_MS
    const out = await p;
    assert.strictEqual(out, null, '타임아웃 → null');
    assert.strictEqual(aborted, true, '타임아웃 시 요청을 abort 한다');
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 0);
    assert.strictEqual(s.error, 'timeout');
    assertNoPii(env.ctx.__phaseCShadowLog, 'timeout 로그');
  }

  // A5) 200 { ok:false, needPin:true } → null, needPin 메시지 기록
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' }, 200)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 200);
    assert.strictEqual(s.error, '강사 PIN이 필요합니다.');
  }

  // A6) 200 ok:true 이지만 members 배열이 아님 → null (invalid_members)
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: true, date: DATE, members: 'nope' }, 200)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'invalid_members');
  }

  // A7) 다른 날짜 응답(date_mismatch) → null
  {
    const other = makeBoard();
    other.date = '2026-12-29';
    const env = loadHelper({ board: 'rpc', sbBoard: other });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'date_mismatch');
  }

  // A8) 네트워크 오류 → null, 오류 메시지만 기록
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () { return Promise.reject(new Error('Failed to fetch')); }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 0);
    assert.strictEqual(s.error, 'Failed to fetch');
  }

  // A9) 비정상 JSON → null (invalid_json)
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: function () { return Promise.reject(new Error('bad json')); }
        });
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'invalid_json');
  }

  // A10) 외부 signal abort → 즉시 null (aborted)
  {
    const env = loadHelper({
      board: 'rpc',
      gateway: function () { return new Promise(function () {}); }
    });
    const ac = new AbortController();
    const p = env.ctx.PhaseCShadow.fetchBoardRpc(DATE, { signal: ac.signal });
    await drain(env);
    ac.abort();
    const out = await p;
    assert.strictEqual(out, null);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'aborted');
  }

  // A11) legacy: rpc 헬퍼는 아무것도 하지 않는다 (게이트웨이·로그·debug 없음)
  {
    const env = loadHelper({ board: 'legacy' });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'legacy 면 게이트웨이 호출 없음');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0, 'legacy 면 기록 없음');
    assert.strictEqual(env.debugCalls.length, 0);
  }

  // A12) shadow: rpc 헬퍼는 가만히 있고, 기존 섀도 비교는 100% 그대로 동작한다
  {
    const env = loadHelper({ board: 'shadow' });
    const rpcOut = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(rpcOut, null, 'shadow 면 rpc 읽기 없음');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'rpc 헬퍼는 shadow 에서 게이트웨이를 부르지 않는다');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0, 'rpc 기록 없음');

    env.ctx.PhaseCShadow.scheduleBoardShadow(makeBoard(), { date: DATE, gasMs: 321 });
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1, '기존 섀도 비교는 게이트웨이 1회');
    const log = env.ctx.__phaseCShadowLog;
    assert.ok(Array.isArray(log) && log.length === 1, '섀도 기록 1건');
    const s = log[0];
    assert.deepStrictEqual(Object.keys(s).sort(), SHADOW_LOG_KEYS, '섀도 기록 형식 그대로');
    assert.strictEqual(s.match, true);
    assert.strictEqual(s.gasMs, 321);
    assert.strictEqual(s.ok, true);
    assert.strictEqual(env.debugCalls.length, 1);
    assert.strictEqual(env.debugCalls[0][0], '[phase-c shadow]');
    assertNoPii(log, '섀도 로그');
  }

  // A13) 플래그가 늦게 오면 300ms 만 기다리고 GAS 로 넘기며, 다음 로드부터 rpc 를 쓴다
  {
    let resolveFlags;
    const env = loadHelper({
      board: 'rpc',
      flags: function () { return new Promise(function (resolve) { resolveFlags = resolve; }); }
    });
    const first = env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '플래그 대기 중에는 게이트웨이를 부르지 않는다');
    env.fire(300); // RPC_FLAGS_WAIT_MS
    const firstOut = await first;
    assert.strictEqual(firstOut, null, '플래그 지연 → 이번 로드는 GAS 폴백');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);

    resolveFlags(jsonRes({ phase_c_mode: { board: 'rpc' } }));
    await drain(env);
    const secondOut = await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
    await drain(env);
    assert.ok(secondOut && secondOut.ok === true, '플래그가 도착하면 다음 로드부터 rpc 성공');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그는 세션당 1회만 조회');
  }

  // A14) 로그 상한 20건 공유 + rpc 기록에 개인정보 없음
  {
    const env = loadHelper({ board: 'rpc' });
    for (let i = 0; i < 24; i += 1) {
      await env.ctx.PhaseCShadow.fetchBoardRpc(DATE);
      await drain(env);
    }
    assert.strictEqual(env.ctx.__phaseCShadowLog.length, 20, '로그는 20건으로 제한');
    assertNoPii(env.ctx.__phaseCShadowLog, '반복 rpc 로그');
    assert.ok(env.ctx.__phaseCShadowLog.every(function (s) { return s.mode === 'rpc' && s.ok === true; }));
  }

  // ══ Part B. index.html loadBoard 연결 (샌드박스 통합) ═════════════════════════════

  // B1) rpc 성공 → GAS 호출 0회, rpc 보드를 그대로 applyBoardPayload_ 로, 섀도 비교는 생략
  {
    const rpcBoard = makeBoard();
    rpcBoard.viaRpc = true;
    const env = makeLoadBoardSandbox({ rpcResult: rpcBoard });
    await env.sandbox.loadBoard();
    assert.strictEqual(env.rpcCalls.length, 1, 'rpc 헬퍼 1회 호출');
    assert.strictEqual(env.rpcCalls[0].date, DATE);
    assert.ok(env.rpcCalls[0].opts && env.rpcCalls[0].opts.signal, 'AbortSignal 전달');
    assert.strictEqual(env.gasCalls.length, 0, 'rpc 성공 시 GAS 를 부르지 않는다');
    assert.strictEqual(env.applied.length, 1);
    assert.strictEqual(env.applied[0].data, rpcBoard, 'rpc 응답을 그대로 화면에 반영');
    assert.strictEqual(env.applied[0].requestYmd, DATE);
    assert.strictEqual(env.shadowCalls.length, 0, 'rpc 성공 시 섀도 비교 없음');
    assert.strictEqual(env.failures.length, 0);
    assert.strictEqual(env.state.boardOnline, true);
  }

  // B2) rpc 성공 + forceRefresh → GAS 없이 즉시 갱신, 선택 초기화·추가 캐시 정리 그대로
  {
    const rpcBoard = makeBoard();
    const env = makeLoadBoardSandbox({ rpcResult: rpcBoard });
    await env.sandbox.loadBoard({ forceRefresh: true, date: DATE });
    assert.strictEqual(env.gasCalls.length, 0, 'forceRefresh 도 rpc 로 충분 (Supabase 는 라이브 Postgres)');
    assert.strictEqual(env.applied.length, 1);
    assert.strictEqual(env.applied[0].opts.clearSelection, true, 'forceRefresh 선택 초기화 유지');
    assert.strictEqual(env.cleared.length, 1, 'forceRefresh 캐시 정리 유지');
  }

  // B3) rpc 실패(null) → 즉시 기존 GAS 폴백, 섀도 훅은 GAS 응답으로 1회 그대로 호출
  {
    const gasBoard = makeBoard();
    gasBoard.fromGas = true;
    const env = makeLoadBoardSandbox({ rpcResult: null, gasBoard: gasBoard });
    await env.sandbox.loadBoard();
    assert.strictEqual(env.rpcCalls.length, 1);
    assert.strictEqual(env.gasCalls.length, 1, '실패 시 GAS 를 부른다');
    assert.strictEqual(env.applied.length, 1);
    assert.strictEqual(env.applied[0].data, gasBoard, 'GAS 응답을 그대로 화면에 반영');
    assert.strictEqual(env.shadowCalls.length, 1, 'GAS 응답이면 기존 섀도 비교 호출 유지');
    assert.strictEqual(env.shadowCalls[0].data, gasBoard);
    assert.strictEqual(env.shadowCalls[0].meta.date, DATE);
    assert.ok(typeof env.shadowCalls[0].meta.gasMs === 'number' && env.shadowCalls[0].meta.gasMs >= 0, 'gasMs 전달');
  }

  // B4) rpc 헬퍼가 throw 해도 GAS 로 폴백하고 UI 가 깨지지 않는다
  {
    const gasBoard = makeBoard();
    const env = makeLoadBoardSandbox({
      rpcResult: function () { throw new Error('boom'); },
      gasBoard: gasBoard
    });
    await env.sandbox.loadBoard();
    assert.strictEqual(env.gasCalls.length, 1, 'throw 해도 GAS 폴백');
    assert.strictEqual(env.applied[0].data, gasBoard);
    assert.strictEqual(env.failures.length, 0);
  }

  // B5) PhaseCShadow 가 아예 없으면 기존 GAS 흐름 그대로
  {
    const gasBoard = makeBoard();
    const env = makeLoadBoardSandbox({ phaseC: null, gasBoard: gasBoard });
    await env.sandbox.loadBoard();
    assert.strictEqual(env.gasCalls.length, 1);
    assert.strictEqual(env.applied[0].data, gasBoard);
  }

  // B6) GAS needPin 응답 흐름은 기존 그대로 (rpc 실패 후)
  {
    const env = makeLoadBoardSandbox({ rpcResult: null, gasBoard: { ok: false, needPin: true } });
    await env.sandbox.loadBoard();
    assert.strictEqual(env.gasCalls.length, 1);
    assert.deepStrictEqual(env.shownPin, [true], 'PIN 입력 요청 유지');
    assert.strictEqual(env.applied.length, 0);
  }

  // B7) 실제 헬퍼 + loadBoard: rpc 성공이면 GAS 미호출, 기록은 집계만
  {
    const helper = loadHelper({ board: 'rpc' });
    const rpcBoard = makeBoard();
    const env = makeLoadBoardSandbox({ phaseC: helper.ctx.PhaseCShadow, gasBoard: makeBoard() });
    await env.sandbox.loadBoard();
    await drain(helper);
    assert.strictEqual(env.gasCalls.length, 0, '실제 헬퍼 rpc 성공 → GAS 호출 없음');
    assert.strictEqual(env.applied.length, 1);
    assert.deepStrictEqual(env.applied[0].data, rpcBoard);
    assert.strictEqual(env.shadowCalls.length, 0);
    assert.strictEqual(helper.ctx.__phaseCShadowLog.length, 1);
    assert.strictEqual(helper.ctx.__phaseCShadowLog[0].mode, 'rpc');
    assertNoPii(helper.ctx.__phaseCShadowLog, '통합 rpc 로그');
    assertNoPii(helper.debugCalls, '통합 rpc debug');
  }

  // B8) 실제 헬퍼 + loadBoard: 4초 타임아웃이면 GAS 폴백 (즉시, UI 안 끊김)
  {
    const helper = loadHelper({
      board: 'rpc',
      gateway: function () { return new Promise(function () {}); }
    });
    const gasBoard = makeBoard();
    gasBoard.fromGas = true;
    const env = makeLoadBoardSandbox({ phaseC: helper.ctx.PhaseCShadow, gasBoard: gasBoard });
    const loading = env.sandbox.loadBoard();
    await drain(helper);
    assert.strictEqual(env.gasCalls.length, 0, '타임아웃 전에는 GAS 도 아직 안 부른다');
    helper.fire(4000);
    await loading;
    assert.strictEqual(env.gasCalls.length, 1, '4초 타임아웃 → 즉시 GAS 폴백');
    assert.strictEqual(env.applied.length, 1);
    assert.strictEqual(env.applied[0].data, gasBoard);
    assert.strictEqual(helper.ctx.__phaseCShadowLog[0].error, 'timeout');
  }

  // B9) 실제 헬퍼 + loadBoard: 세션 PIN 없으면 rpc 시도 없이 GAS
  {
    const helper = loadHelper({ board: 'rpc', pin: '' });
    const gasBoard = makeBoard();
    const env = makeLoadBoardSandbox({ phaseC: helper.ctx.PhaseCShadow, gasBoard: gasBoard });
    await env.sandbox.loadBoard();
    await drain(helper);
    assert.strictEqual(callsTo(helper, GATEWAY_PATH).length, 0, 'PIN 없으면 게이트웨이 호출 없음');
    assert.strictEqual(env.gasCalls.length, 1, 'PIN 없으면 GAS 폴백');
    assert.strictEqual(env.applied[0].data, gasBoard);
    assert.strictEqual(helper.ctx.__phaseCShadowLog[0].error, 'no_pin');
  }

  // ══ Part C. 정적 점검 ══════════════════════════════════════════════════════════
  assert.ok(/RPC_TIMEOUT_MS\s*=\s*4000/.test(src), 'rpc 타임아웃 4초');
  assert.ok(/GATEWAY_URL\s*=\s*'https:\/\/zjjziazvnhbkyygrtoxs\.supabase\.co\/functions\/v1\/instructor-gateway'/.test(src));
  assert.ok(src.indexOf("action: 'instructorDayBoard'") !== -1);
  assert.ok(src.indexOf("'x-instructor-pin'") !== -1 && src.indexOf("'content-type'") !== -1);
  assert.ok(src.indexOf('fetchBoardRpc: fetchBoardRpc') !== -1, 'PhaseCShadow.fetchBoardRpc 노출');
  assert.ok(!/document\./.test(src), '헬퍼는 DOM 을 건드리지 않는다');
  assert.ok(!/console\.(log|warn|error)\(/.test(src), 'console.debug 한 줄만 사용');

  // index.html: rpc 시도는 GAS 호출보다 앞, 실패 시에만 GAS 호출, 쓰기 액션은 전부 GAS 그대로
  const rpcCallIdx = loadBoardSrc.indexOf('window.PhaseCShadow.fetchBoardRpc(requestYmd, { signal: ac.signal, pin: state.pin })');
  const gasCallIdx = loadBoardSrc.indexOf('data = await fetchInstructorDayBoard_(requestYmd, opts, ac.signal)');
  assert.ok(rpcCallIdx !== -1, 'loadBoard 가 fetchBoardRpc 를 호출한다');
  assert.ok(gasCallIdx > rpcCallIdx, 'rpc 시도가 GAS 호출보다 앞');
  assert.ok(/if \(!data\) \{\s*tGasStart = Date\.now\(\);\s*data = await fetchInstructorDayBoard_/.test(loadBoardSrc), 'rpc 결과가 없을 때만 GAS 호출');
  assert.ok(/catch \(ignorePhaseCRpc\) \{\s*data = null;\s*\}/.test(loadBoardSrc), 'rpc 시도는 try/catch 로 격리');
  assert.ok(loadBoardSrc.indexOf('boardSource === \'gas\'') !== -1, '섀도 비교는 GAS 응답일 때만');
  assert.strictEqual((loadBoardSrc.match(/window\.PhaseCShadow\.fetchBoardRpc\(/g) || []).length, 1, 'loadBoard 에 rpc 호출은 한 곳');
  assert.ok(html.indexOf('instructor-gateway') === -1, 'index.html 직접 게이트웨이 호출 없음(모든 읽기·쓰기 기존 api/GAS 경로 그대로)');
  assert.ok(html.indexOf('<script src="phase-c-shadow.js') !== -1);

  console.log('phase-c board rpc tests passed');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
