'use strict';

/* Phase C write=rpc 쓰기 라우팅(phase-c-shadow.js: fetchWriteRpc / isWriteRpcAction) + index.html api() 연결 테스트.
   - write === 'rpc' + 세션 PIN + instructor-gateway 가 구현한 쓰기 액션일 때만 게이트웨이로 라우팅
       instructorCompleteSession / instructorCompleteSessionRecover / instructorRetryScheduleSync
   - 그 밖의 쓰기·관리·조회 액션과 write === 'legacy'(현재 라이브)는 100% 기존 GAS 경로 그대로
   - 라우팅된 쓰기는 실패해도 GAS 로 폴백하지 않는다(이중 출석 방지)
       타임아웃·네트워크·5xx·비정상 JSON → recoverable:true (같은 clientVisitKey 복구 조회로 확인)
       4xx(429 포함)·501·설정 오류 → 반영 안 됨이 확실하므로 명확한 오류
       PIN 없음·needPin → GAS 호출 없이 needPin 응답 + PIN 모달
   - 멱등키(clientVisitKey/requestId/idempotencyKey)와 본문 필드를 그대로 보존(PIN 은 헤더로만)
   - 기록(window.__phaseCShadowLog)에는 집계값만 남고 개인정보는 남지 않는다 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'phase-c-shadow.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const FLAGS_PATH = '/rest/v1/rpc/rpc_public_flags';
const GATEWAY_PATH = '/functions/v1/instructor-gateway';
const GATEWAY_URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co/functions/v1/instructor-gateway';
const PIN = '2468';
const WRITE_TIMEOUT_MS = 15000;

const PII_TOKENS = ['홍길동', '김영희', '박철수', '체험게스트', '01012345678', '01087654321', '12345678', '87654321', '5678'];

const WRITE_LOG_KEYS = ['action', 'error', 'mode', 'ok', 'status', 'writeMs'];

function jsonRes(body, status) {
  const code = status === undefined ? 200 : status;
  return {
    ok: code >= 200 && code < 300,
    status: code,
    json: async function () { return body; }
  };
}

function completeOk(extra) {
  return Object.assign({
    ok: true,
    success: true,
    saved: true,
    completed: true,
    status: 'completed',
    replayed: false,
    clientVisitKey: 'visit-key-1',
    memberName: '홍길동',
    sessionDisplay: '3/10',
    attendCount: 3,
    payRounds: 10,
    remaining: 7,
    attendeesToday: 1,
    scheduleSynced: true,
    nextBookingBooked: true,
    nextBookingCancelled: true,
    nextBookingLine: '📅 다음 예약: 1월 2일 (토) 10:00'
  }, extra || {});
}

function makePayload(action, extra) {
  return Object.assign({
    action: action || 'instructorCompleteSession',
    suffix8: '12345678',
    name: '홍길동',
    time: '10:00',
    instructorIndex: 0,
    instructorName: '박준규',
    scheduleInstructorIndex: 0,
    scheduleInstructorName: '박준규',
    rowKey: 12,
    phoneLast4: '5678',
    phoneDigits: '01012345678',
    clientVisitKey: 'visit-key-1',
    attendPassCount: 1,
    confirmExtraPass: false,
    skipAttendAlimtalk: false,
    nextBookingYmd: '2027-01-02',
    nextBookingTime: '10:00',
    bookNextSchedule: true,
    cancelPreviousBookingYmd: '2027-01-01',
    cancelPreviousBookingTime: '09:00',
    cancelPreviousInstIdx: 0
  }, extra || {});
}

function loadHelper(opts) {
  opts = opts || {};
  const calls = [];
  const debugCalls = [];
  const timers = new Map();
  let timerId = 0;
  let anyAborted = false;
  const store = Object.prototype.hasOwnProperty.call(opts, 'pin')
    ? (opts.pin ? { real_instructor_pin_v1: opts.pin } : {})
    : { real_instructor_pin_v1: PIN };
  const sessionStorage = opts.sessionStorageThrows
    ? {
        getItem: function () { throw new Error('SecurityError'); },
        setItem: function () { throw new Error('SecurityError'); },
        removeItem: function () { throw new Error('SecurityError'); }
      }
    : {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
        setItem: function (k, v) { store[k] = String(v); },
        removeItem: function (k) { delete store[k]; }
      };
  function setTimeoutStub(fn, ms) {
    const id = ++timerId;
    timers.set(id, { fn: fn, ms: ms });
    return id;
  }
  function clearTimeoutStub(id) {
    timers.delete(id);
  }
  function defaultFlags() {
    const mode = { board: opts.board || 'rpc' };
    if (opts.write !== null) mode.write = opts.write === undefined ? 'rpc' : opts.write;
    return { phase_c_mode: mode };
  }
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
    setTimeout: setTimeoutStub,
    clearTimeout: clearTimeoutStub,
    fetch: function (url, init) {
      calls.push({ url: url, method: init && init.method, headers: init && init.headers, body: init && init.body, signal: init && init.signal });
      if (url.indexOf(FLAGS_PATH) !== -1) {
        if (opts.flags) return opts.flags(url, init);
        return Promise.resolve(jsonRes(defaultFlags()));
      }
      if (url.indexOf(GATEWAY_PATH) !== -1) {
        if (init && init.signal && typeof init.signal.addEventListener === 'function') {
          init.signal.addEventListener('abort', function () { anyAborted = true; });
        }
        if (opts.gateway) return opts.gateway(url, init, calls.filter(function (c) { return c.url.indexOf(GATEWAY_PATH) !== -1; }).length);
        return Promise.resolve(jsonRes(opts.gatewayResp || completeOk()));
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
    setTimeoutStub: setTimeoutStub,
    clearTimeoutStub: clearTimeoutStub,
    wasAborted: function () { return anyAborted; },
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

/* ── index.html api() 추출 (phase-a-frontend.test.js 와 같은 방식) ─────────────── */
function extractFunction(source, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = re.exec(source);
  assert.ok(match, name + ' 함수가 index.html에 있어야 한다');
  const brace = source.indexOf('{', match.index);
  let depth = 0;
  let quote = '';
  for (let i = brace; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '/') {
      const nl = source.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      assert.ok(end !== -1, name + ' 블록 주석이 닫혀야 한다');
      i = end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  throw new Error(name + ' 함수 끝을 찾지 못했다');
}

const apiSrc = extractFunction(html, 'api');

function makeApiSandbox(opts) {
  opts = opts || {};
  const gasCalls = [];
  const shownPin = [];
  const helper = opts.helper || null;
  const helperCalls = [];
  let helperResult = opts.helperResult;
  let helperThrows = !!opts.helperThrows;
  const sandbox = {
    state: { pin: opts.statePin !== undefined ? opts.statePin : '9999' },
    API_URL: 'https://script.google.com/macros/s/TEST/exec',
    AbortController: AbortController,
    setTimeout: opts.setTimeout || setTimeout,
    clearTimeout: opts.clearTimeout || clearTimeout,
    location: { protocol: 'https:' },
    apiCanUseGet_: function () { return opts.canGet === true; },
    isUnknownActionResponse_: function () { return false; },
    isHttp404Response_: function () { return false; },
    apiFetchJson_: async function (method, body) {
      gasCalls.push({ method: method, body: body });
      return typeof opts.gasResult === 'function' ? opts.gasResult(method, body) : (opts.gasResult || { ok: true, viaGas: true });
    },
    showPin: function (v) { shownPin.push(v); }
  };
  if (opts.helper === undefined) {
    if (opts.writeActions) {
      sandbox.PhaseCShadow = {
        isWriteRpcAction: function (action) { return opts.writeActions.indexOf(action) !== -1; },
        fetchWriteRpc: function (payload, o) {
          helperCalls.push({ payload: payload, opts: o });
          if (helperThrows) return Promise.reject(new Error('boom'));
          const v = typeof helperResult === 'function' ? helperResult(payload) : helperResult;
          return Promise.resolve(v);
        }
      };
    }
  } else if (opts.helper) {
    sandbox.PhaseCShadow = opts.helper;
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(apiSrc + '\nthis.api = api;', sandbox);
  return {
    sandbox: sandbox,
    gasCalls: gasCalls,
    shownPin: shownPin,
    helperCalls: helperCalls,
    setHelperResult: function (v) { helperResult = v; },
    setHelperThrows: function (v) { helperThrows = !!v; }
  };
}

(async function () {
  // ══ Part A. phase-c-shadow.js 헬퍼 단위 테스트 ═════════════════════════════════════

  // A1) write === 'legacy' (현재 라이브) → null, 게이트웨이 호출 없음, 기록 없음 (기존 GAS 경로 100%)
  {
    const env = loadHelper({ write: 'legacy' });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out, null, 'legacy 면 null → 기존 GAS');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'legacy 면 게이트웨이 호출 없음');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0, 'legacy 면 기록 없음');
    assert.strictEqual(env.debugCalls.length, 0, 'legacy 면 console.debug 없음');
  }

  // A2) 플래그에 write 키가 없으면 legacy 로 간주 → null
  {
    const env = loadHelper({ write: null });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
  }

  // A3) write rpc + 지원 액션 + PIN → 게이트웨이 1회 POST(헤더·본문 규격), 응답 그대로, 집계 로그만, PII 없음
  {
    const okBody = completeOk();
    const env = loadHelper({ gatewayResp: okBody });
    const payload = makePayload();
    const snapshot = JSON.stringify(payload);
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(payload);
    await drain(env);

    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), JSON.parse(JSON.stringify(okBody)), '게이트웨이 응답을 그대로 돌려준다');
    assert.strictEqual(JSON.stringify(payload), snapshot, '호출부 payload 를 변형하지 않는다');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1, '게이트웨이 1회 호출');
    assert.strictEqual(gw[0].method, 'POST');
    assert.strictEqual(gw[0].url, GATEWAY_URL);
    assert.deepStrictEqual(Object.keys(gw[0].headers).map(function (k) { return k.toLowerCase(); }).sort(),
      ['content-type', 'x-instructor-pin'], '게이트웨이 헤더는 허용 목록만');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], PIN);
    assert.strictEqual(gw[0].headers['content-type'], 'application/json');
    assert.deepStrictEqual(JSON.parse(gw[0].body), JSON.parse(snapshot), '본문은 payload 그대로(PIN 없음)');
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그는 1회 조회해 캐시');

    const log = env.ctx.__phaseCShadowLog;
    assert.ok(Array.isArray(log) && log.length === 1, 'write 기록 1건');
    const s = log[0];
    assert.deepStrictEqual(Object.keys(s).sort(), WRITE_LOG_KEYS, '집계 필드만 기록');
    assert.strictEqual(s.mode, 'write_rpc');
    assert.strictEqual(s.action, 'instructorCompleteSession');
    assert.ok(typeof s.writeMs === 'number' && s.writeMs >= 0, 'writeMs 숫자');
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.status, 200);
    assert.strictEqual(s.error, null);
    assertNoPii(log, 'write 성공 로그');
    assert.strictEqual(env.debugCalls.length, 1);
    assert.strictEqual(env.debugCalls[0][0], '[phase-c write rpc]');
    assert.deepStrictEqual(env.debugCalls[0][1], s);
    assertNoPii(env.debugCalls, 'write console.debug');
    assertNoPii(gw[0].url, '게이트웨이 URL');
  }

  // A4) 멱등키(clientVisitKey/requestId/idempotencyKey)와 모든 본문 필드 보존, payload.pin 은 본문에서 제거
  {
    const env = loadHelper();
    const payload = makePayload('instructorCompleteSession', {
      requestId: 'req-abc-123',
      idempotencyKey: 'idem-xyz-789',
      pin: 'SHOULD_NOT_LEAVE_BODY',
      familyCoAttendNames: ['홍길동', '김영희'],
      attendAlimtalkStage: '무브먼트 3단계'
    });
    await env.ctx.PhaseCShadow.fetchWriteRpc(payload);
    await drain(env);
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    const body = JSON.parse(gw[0].body);
    assert.strictEqual(body.clientVisitKey, 'visit-key-1', 'clientVisitKey 보존');
    assert.strictEqual(body.requestId, 'req-abc-123', 'requestId 보존');
    assert.strictEqual(body.idempotencyKey, 'idem-xyz-789', 'idempotencyKey 보존');
    assert.strictEqual(body.nextBookingYmd, '2027-01-02');
    assert.strictEqual(body.cancelPreviousBookingYmd, '2027-01-01');
    assert.strictEqual(body.cancelPreviousInstIdx, 0);
    assert.strictEqual(body.attendPassCount, 1);
    assert.deepStrictEqual(body.familyCoAttendNames, ['홍길동', '김영희']);
    assert.strictEqual(body.attendAlimtalkStage, '무브먼트 3단계');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(body, 'pin'), false, 'PIN 원문은 본문에 넣지 않는다');
    assert.strictEqual(payload.pin, 'SHOULD_NOT_LEAVE_BODY', '원본 payload 는 변형하지 않는다');
    assertNoPii(env.ctx.__phaseCShadowLog, '멱등키 로그');
  }

  // A5) board === 'legacy' 여도 write === 'rpc' 면 쓰기는 라우팅된다(플래그 독립)
  {
    const env = loadHelper({ board: 'legacy', write: 'rpc' });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === true);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
  }

  // A6) write rpc + 세션 PIN 없음 → 게이트웨이 호출 없이 needPin 응답, no_pin 기록
  {
    const env = loadHelper({ pin: '' });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === false, 'null 이 아니다(→ GAS 폴백 금지)');
    assert.strictEqual(out.needPin, true);
    assert.ok(out.message && out.message.length > 0);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'PIN 없으면 게이트웨이를 부르지 않는다');
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.mode, 'write_rpc');
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, null);
    assert.strictEqual(s.error, 'no_pin');
    assertNoPii(env.ctx.__phaseCShadowLog, 'no_pin 로그');
  }

  // A6-b) 세션 PIN 은 비어 있어도 payload.pin 이 있으면 게이트웨이 호출 + x-instructor-pin 헤더로만 전송
  {
    const env = loadHelper({ write: 'rpc', pin: '' });
    const payload = makePayload('instructorCompleteSession', { pin: '2468' });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(payload);
    await drain(env);
    assert.ok(out && out.ok === true, 'payload.pin fallback 으로 정상 처리');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1, '게이트웨이 1회 호출');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], '2468', 'payload.pin 을 헤더로 보낸다');
    assert.strictEqual(gw[0].url.indexOf('2468'), -1, 'URL 에 PIN 을 남기지 않는다');
    const body = JSON.parse(gw[0].body);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(body, 'pin'), false, '본문에 PIN 을 넣지 않는다');
    assert.strictEqual(JSON.stringify(env.ctx.__phaseCShadowLog).indexOf('2468'), -1, '로그에 PIN 을 남기지 않는다');
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].ok, true);
  }

  // A6-c) sessionStorage 접근 자체가 막혀(예: iOS·인앱 브라우저 제한)도 payload.pin 으로 동작
  {
    const env = loadHelper({ write: 'rpc', sessionStorageThrows: true });
    const payload = makePayload('instructorCompleteSession', { pin: '1357' });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(payload);
    await drain(env);
    assert.ok(out && out.ok === true, '저장소 예외에도 payload.pin 으로 처리');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    assert.strictEqual(gw[0].headers['x-instructor-pin'], '1357');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(JSON.parse(gw[0].body), 'pin'), false);
  }

  // A6-d) fetchBoardRpc 도 세션 PIN 이 비어 있으면 opts.pin 으로 fallback
  {
    const env = loadHelper({
      board: 'rpc',
      pin: '',
      gateway: function () { return Promise.resolve(jsonRes({ ok: true, date: '2026-12-30', members: [] }, 200)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchBoardRpc('2026-12-30', { pin: '2468' });
    await drain(env);
    assert.ok(out && Array.isArray(out.members), '보드 응답 반환');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    assert.strictEqual(gw[0].headers['x-instructor-pin'], '2468', 'opts.pin 을 헤더로 보낸다');
    assert.strictEqual(gw[0].url.indexOf('2468'), -1);
  }

  // A6-e) scheduleBoardShadow 도 세션 PIN 이 비어 있으면 meta.pin 으로 fallback
  {
    const env = loadHelper({
      board: 'shadow',
      pin: '',
      gateway: function () { return Promise.resolve(jsonRes({ ok: true, date: '2026-12-30', members: [] }, 200)); }
    });
    env.ctx.PhaseCShadow.scheduleBoardShadow({ ok: true, date: '2026-12-30', members: [] }, { date: '2026-12-30', gasMs: 10, pin: '2468' });
    await drain(env);
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1, 'meta.pin 이 있으면 섀도 조회를 건넌다');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], '2468');
    assert.strictEqual(gw[0].url.indexOf('2468'), -1);
  }

  // A7) 200 { ok:false, needPin:true } (잘못된 PIN) → needPin 응답 그대로, 로그 ok false
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' }, 200)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === false);
    assert.strictEqual(out.needPin, true);
    assert.strictEqual(out.message, '강사 PIN이 필요합니다.');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 200);
    assert.ok(s.error && s.error.length > 0);
  }

  // A8) 지원 쓰기 액션 3종만 라우팅된다(isWriteRpcAction)
  {
    const env = loadHelper();
    const supported = ['instructorCompleteSession', 'instructorCompleteSessionRecover', 'instructorRetryScheduleSync'];
    supported.forEach(function (a) {
      assert.strictEqual(env.ctx.PhaseCShadow.isWriteRpcAction(a), true, a + ' 라우팅 대상');
    });
    const unsupported = [
      'instructorSaveSession', 'instructorAddMember', 'instructorResendAttendAlimtalk',
      'instructorAttendAlimtalkStatus', 'instructorDayBoard', 'instructorSearchMembers',
      'instructorMemberNextBooking', 'instructorMemberDetail', 'instructorVerifyPin',
      'instructorSaveProgramPlan', 'instructorLoadProgramPlanSlot', 'instructorClearProgramPlanSlot',
      'instructorUnpinProgramPlan', 'instructorSaveMemberBriefNotes', 'instructorSaveEvalSnapshot',
      'instructorSaveFirstEvalBrief', 'instructorSendEvalSms', 'instructorRetryScheduleSyncX',
      'submitApplication', '', null, undefined
    ];
    unsupported.forEach(function (a) {
      assert.strictEqual(env.ctx.PhaseCShadow.isWriteRpcAction(a), false, String(a) + ' 는 GAS 유지');
    });
    for (const a of unsupported.slice(0, 18)) {
      const payload = { action: a, suffix8: '12345678', name: '홍길동' };
      const out = await env.ctx.PhaseCShadow.fetchWriteRpc(payload);
      assert.strictEqual(out, null, a + ' 는 라우팅하지 않는다(null → GAS)');
    }
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '미지원 액션은 게이트웨이 호출 없음');
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 0, '미지원 액션은 플래그 조회도 하지 않는다');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
  }

  // A9) 잘못된 payload(null/문자열/action 없음) → null, throw 없음
  {
    const env = loadHelper();
    const r1 = await env.ctx.PhaseCShadow.fetchWriteRpc(null);
    const r2 = await env.ctx.PhaseCShadow.fetchWriteRpc('nope');
    const r3 = await env.ctx.PhaseCShadow.fetchWriteRpc({});
    const r4 = await env.ctx.PhaseCShadow.fetchWriteRpc({ action: '' });
    assert.strictEqual(r1, null);
    assert.strictEqual(r2, null);
    assert.strictEqual(r3, null);
    assert.strictEqual(r4, null);
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 0);
  }

  // A10) HTTP 502(db_error) → null 아님, recoverable:true + 명확한 메시지, 본문 PII 는 로그에 남지 않음
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: 'db_error', detail: { name: '홍길동' } }, 502)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === false, 'null 이 아니어야 한다(GAS 폴백 금지)');
    assert.strictEqual(out.status, 502);
    assert.strictEqual(out.recoverable, true, '5xx 는 처리 여부 불확실 → 복구 조회로 확인');
    assert.ok(/502/.test(out.message));
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'HTTP 502');
    assertNoPii(env.ctx.__phaseCShadowLog, '502 로그');
    assertNoPii(env.debugCalls, '502 debug');
  }

  // A11) HTTP 500 gateway_error → recoverable:true
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: 'gateway_error', detail: 'Error: x' }, 500)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 500);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'HTTP 500');
  }

  // A12) HTTP 503 + HTML(비정상 JSON) → 처리 여부 불확실 → recoverable:true (invalid_json)
  {
    const env = loadHelper({
      gateway: function () {
        return Promise.resolve({
          ok: false,
          status: 503,
          json: function () { return Promise.reject(new Error('bad json')); }
        });
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 503);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'invalid_json');
  }

  // A13) HTTP 503 PIN_NOT_CONFIGURED(설정 오류) → 반영 전 거절이 확실 → recoverable 없음, 명확한 메시지
  {
    const env = loadHelper({
      gateway: function () {
        return Promise.resolve(jsonRes({ ok: false, code: 'PIN_NOT_CONFIGURED', message: '강사 PIN 해시가 설정되지 않았습니다.' }, 503));
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 503);
    assert.ok(!out.recoverable, '설정 오류는 복구 조회 대상이 아니다');
    assert.ok(/PIN|설정/.test(out.message));
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'HTTP 503 PIN_NOT_CONFIGURED');
  }

  // A14) HTTP 429(요청 제한) → 반영 전 거절이 확실 → recoverable 없음, 본문 메시지 유지
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 429);
    assert.ok(!out.recoverable, '429 는 쓰기가 반영되지 않았으므로 복구 조회를 돌리지 않는다');
    assert.ok(/너무 많/.test(out.message));
    assert.ok(!out.needPin);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'HTTP 429');
  }

  // A15) HTTP 429(PIN 실패 제한) → needPin:true 유지, recoverable 없음
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, needPin: true, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.needPin, true);
    assert.strictEqual(out.status, 429);
    assert.ok(!out.recoverable);
  }

  // A16) HTTP 501(게이트웨이 미구현) → 반영 안 됨이 확실 → 명확한 오류, recoverable 없음
  {
    const env = loadHelper({
      gateway: function () {
        return Promise.resolve(jsonRes({ ok: false, code: 'NOT_IMPLEMENTED_IN_PHASE_C', message: 'Phase C 게이트웨이에 없는 액션: instructorCompleteSession' }, 501));
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 501);
    assert.ok(!out.recoverable);
    assert.ok(/지원하지 않|501/.test(out.message));
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'HTTP 501 NOT_IMPLEMENTED_IN_PHASE_C');
  }

  // A17) HTTP 403(출처 거절) → 명확한 오류, recoverable 없음
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: 'origin_not_allowed' }, 403)); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 403);
    assert.ok(!out.recoverable);
    assert.ok(/403/.test(out.message));
  }

  // A18) 15초 타임아웃 → abort, null 아님, offline+recoverable, 명확한 메시지, timeout 기록
  {
    const env = loadHelper({
      gateway: function () { return new Promise(function () {}); }
    });
    const p = env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(!env.ctx.__phaseCShadowLog, '타임아웃 전에는 기록 없음');
    env.fire(WRITE_TIMEOUT_MS);
    const out = await p;
    assert.ok(out && out.ok === false, '타임아웃도 null 이 아니다(GAS 재전송 금지)');
    assert.strictEqual(out.offline, true);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(out.status, 0);
    assert.ok(/시간 초과/.test(out.message));
    assert.strictEqual(env.wasAborted(), true, '타임아웃 시 요청을 abort 한다');
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.ok, false);
    assert.strictEqual(s.status, 0);
    assert.strictEqual(s.error, 'timeout');
    assert.strictEqual(s.action, 'instructorCompleteSession');
    assertNoPii(env.ctx.__phaseCShadowLog, 'timeout 로그');
  }

  // A19) 네트워크 오류(fetch reject) → offline+recoverable, 오류 메시지만 기록
  {
    const env = loadHelper({
      gateway: function () { return Promise.reject(new Error('Failed to fetch')); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === false);
    assert.strictEqual(out.offline, true);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(out.status, 0);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'Failed to fetch');
    assertNoPii(env.ctx.__phaseCShadowLog, 'network 로그');
  }

  // A20) HTTP 200 비정상 JSON → 중간에 서버가 커밋했을 수 있음 → recoverable:true
  {
    const env = loadHelper({
      gateway: function () {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: function () { return Promise.reject(new Error('bad json')); }
        });
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 200);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'invalid_json');
  }

  // A21) HTTP 429 비정상 JSON → 4xx 는 반영 전 거절이 확실 → recoverable 없음 + 429 기본 메시지
  {
    const env = loadHelper({
      gateway: function () {
        return Promise.resolve({
          ok: false,
          status: 429,
          json: function () { return Promise.reject(new Error('bad json')); }
        });
      }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 429);
    assert.ok(!out.recoverable);
    assert.ok(/너무 많/.test(out.message));
  }

  // A22) 외부 AbortSignal 취소 → {ok:false, aborted:true}, aborted 기록
  {
    const env = loadHelper({
      gateway: function () { return new Promise(function () {}); }
    });
    const ac = new AbortController();
    const p = env.ctx.PhaseCShadow.fetchWriteRpc(makePayload(), { signal: ac.signal });
    await drain(env);
    ac.abort();
    const out = await p;
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.aborted, true);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'aborted');
  }

  // A23) instructorRetryScheduleSync no-op 성공 → 앱이 기대하는 scheduleSynced 필드로 정규화
  {
    const env = loadHelper({
      gateway: function () { return Promise.resolve(jsonRes({ ok: true, success: true, synced: true, deferred: false, message: '' }, 200)); }
    });
    const p = makePayload('instructorRetryScheduleSync', {
      suffix8: '12345678', name: '홍길동', rowKey: 12, phoneLast4: '5678',
      scheduleInstHint: '', multiPassesApplied: null, multiStartAttend: null, pendingFamilySyncTargets: []
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(p);
    await drain(env);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.synced, true);
    assert.strictEqual(out.success, true);
    assert.strictEqual(out.scheduleSynced, true, '앱은 scheduleSynced 를 본다');
    assert.strictEqual(out.scheduleSyncPartial, false);
    assert.strictEqual(out.scheduleSyncMessage, '');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    assert.strictEqual(JSON.parse(gw[0].body).action, 'instructorRetryScheduleSync');
    const s = env.ctx.__phaseCShadowLog[0];
    assert.strictEqual(s.action, 'instructorRetryScheduleSync');
    assert.strictEqual(s.ok, true);
  }

  // A24) instructorCompleteSession 성공 응답은 필드를 하나도 바꾸지 않고 그대로 돌려준다
  {
    const okBody = completeOk({ needExtraPassConfirm: false, familySharedPool: false, warnings: [] });
    const env = loadHelper({ gatewayResp: okBody });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), JSON.parse(JSON.stringify(okBody)));
  }

  // A25) instructorCompleteSessionRecover(같은 clientVisitKey replay) → 응답 그대로
  {
    const recBody = { ok: true, completed: true, status: 'idempotent_replay', replayed: true, recovered: true, attendCompletedToday: true, clientVisitKey: 'visit-key-1', sessionDisplay: '3/10' };
    const env = loadHelper({ gatewayResp: recBody });
    const p = { action: 'instructorCompleteSessionRecover', suffix8: '12345678', name: '홍길동', rowKey: 12, clientVisitKey: 'visit-key-1' };
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(p);
    await drain(env);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), recBody);
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    const body = JSON.parse(gw[0].body);
    assert.strictEqual(body.action, 'instructorCompleteSessionRecover');
    assert.strictEqual(body.clientVisitKey, 'visit-key-1', '같은 멱등키로 replay');
  }

  // A26) 200 { ok:true, completed:false, needExtraPassConfirm:true } (비즈니스 응답) → 그대로 통과, 로그 ok true
  {
    const biz = { ok: true, success: false, saved: false, completed: false, needExtraPassConfirm: true, attendMessage: '이미 오늘 출석이 기록되어 있습니다. 수강권을 하나 더 사용하시겠습니까?', sessionDisplay: '1/10' };
    const env = loadHelper({ gatewayResp: biz });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), biz);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].ok, true, 'HTTP·JSON 정상 응답이면 ok 로 기록');
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, null);
  }

  // A27) 플래그 조회 실패 → legacy 로 fail-safe(null → GAS), 게이트웨이 호출 없음
  {
    const env = loadHelper({ flags: function () { return Promise.reject(new Error('offline')); } });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(out, null);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
  }

  // A28) 플래그가 늦게 와도 쓰기는 기다린다(보드와 달리 300ms 폴백 없음) → rpc 로 라우팅
  {
    let resolveFlags;
    const env = loadHelper({ flags: function () { return new Promise(function (resolve) { resolveFlags = resolve; }); } });
    const p = env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '플래그 결정 전에는 게이트웨이를 부르지 않는다');
    env.fire(300); // 보드 폴백 대기(300ms) 지나도 계속 대기
    await drain(env);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
    resolveFlags(jsonRes({ phase_c_mode: { board: 'rpc', write: 'rpc' } }));
    const out = await p;
    await drain(env);
    assert.ok(out && out.ok === true, '플래그가 write=rpc 로 도착하면 라우팅');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그는 세션당 1회만 조회');
  }

  // A29) fetch 가 동기 throw 해도 예외를 던지지 않고 오류 응답(null 아님 → GAS 폴백 금지)
  {
    const env = loadHelper({
      gateway: function () { throw new Error('sync fetch boom'); }
    });
    const out = await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
    await drain(env);
    assert.ok(out && out.ok === false, '동기 throw 여도 null 이 아니어야 한다');
    assert.ok(/준비하지 못|오류/.test(out.message));
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'sync fetch boom');
    assertNoPii(env.ctx.__phaseCShadowLog, 'sync throw 로그');
  }

  // A30) 로그 상한 20건 공유 + write 기록에 개인정보 없음
  {
    const env = loadHelper();
    for (let i = 0; i < 24; i += 1) {
      await env.ctx.PhaseCShadow.fetchWriteRpc(makePayload());
      await drain(env);
    }
    assert.strictEqual(env.ctx.__phaseCShadowLog.length, 20, '로그는 20건으로 제한');
    assert.ok(env.ctx.__phaseCShadowLog.every(function (s) { return s.mode === 'write_rpc' && s.ok === true; }));
    assertNoPii(env.ctx.__phaseCShadowLog, '반복 write 로그');
    assert.strictEqual(callsTo(env, FLAGS_PATH).length, 1, '플래그는 세션당 1회만 조회');
  }

  // ══ Part B. index.html api() 연결 (샌드박스 통합) ════════════════════════════════

  // B1) write legacy(현재 라이브) → GAS 경로 100% 그대로(본문·메서드·state.pin 병합 모두 동일)
  {
    const env = loadHelper({ board: 'rpc', write: 'legacy' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, statePin: '0000', canGet: false, gasResult: { ok: true, viaGas: true } });
    const payload = makePayload();
    const out = await api.sandbox.api(payload, { preferPost: true, timeoutMs: 5000 });
    await drain(env);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), { ok: true, viaGas: true }, 'GAS 응답 그대로');
    assert.strictEqual(api.gasCalls.length, 1, 'legacy 는 GAS 1회 호출');
    assert.strictEqual(api.gasCalls[0].method, 'POST');
    assert.deepStrictEqual(JSON.parse(api.gasCalls[0].body), Object.assign({ pin: '0000' }, payload), 'GAS 본문 형식 그대로(pin 병합)');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'legacy 는 게이트웨이 호출 없음');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0, 'legacy 는 기록 없음');
    assert.strictEqual(api.shownPin.length, 0);
  }

  // B2) write legacy + GET 가능한 작은 본문 → 기존 GET 경로 그대로
  {
    const env = loadHelper({ write: 'legacy' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, canGet: true, gasResult: { ok: true } });
    await api.sandbox.api({ action: 'instructorCompleteSession', suffix8: '12345678' }, {});
    await drain(env);
    assert.strictEqual(api.gasCalls.length, 1);
    assert.strictEqual(api.gasCalls[0].method, 'GET', 'preferPost 없으면 기존처럼 GET');
  }

  // B3) write rpc + 지원 액션 + PIN → 게이트웨이 1회, GAS 0회, 응답 그대로
  {
    const env = loadHelper({ write: 'rpc' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, canGet: true, gasResult: { ok: true, viaGas: true } });
    const payload = makePayload();
    const out = await api.sandbox.api(payload, { timeoutMs: 150000, preferPost: true });
    await drain(env);
    assert.ok(out && out.ok === true && out.completed === true, '게이트웨이 응답 반환');
    assert.strictEqual(out.sessionDisplay, '3/10');
    assert.strictEqual(api.gasCalls.length, 0, 'rpc 성공 시 GAS 를 부르지 않는다');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1);
    assert.strictEqual(gw[0].headers['x-instructor-pin'], PIN);
    const body = JSON.parse(gw[0].body);
    assert.strictEqual(body.action, 'instructorCompleteSession');
    assert.strictEqual(body.clientVisitKey, 'visit-key-1');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(body, 'pin'), false);
    assert.strictEqual(api.shownPin.length, 0, '정상 응답이면 PIN 모달 없음');
  }

  // B4) write rpc + PIN 없음(세션·state 모두 빈 값) → GAS 0회, needPin 응답 + PIN 모달 호출
  {
    const env = loadHelper({ write: 'rpc', pin: '' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, statePin: '', gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api(makePayload(), { preferPost: true });
    await drain(env);
    assert.ok(out && out.ok === false);
    assert.strictEqual(out.needPin, true);
    assert.strictEqual(api.gasCalls.length, 0, 'PIN 없으면 GAS 로 쓰지 않는다');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, 'PIN 없으면 게이트웨이도 부르지 않는다');
    assert.deepStrictEqual(api.shownPin, [true], 'PIN 모달을 띄운다');
  }

  // B4-b) 세션 저장소는 비었지만 state.pin 이 있으면 → 게이트웨이로 PIN 헤더를 보내 처리한다(통신 0.0초 needPin 방지)
  {
    const env = loadHelper({ write: 'rpc', pin: '' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, statePin: '2468', gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api(makePayload(), { preferPost: true });
    await drain(env);
    assert.ok(out && out.ok === true && out.completed === true, '게이트웨이 응답 반환');
    assert.strictEqual(api.gasCalls.length, 0, 'GAS 로 가지 않는다');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 1, '게이트웨이 1회 호출');
    assert.strictEqual(gw[0].headers['x-instructor-pin'], '2468', 'state.pin 을 헤더로 보낸다');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(JSON.parse(gw[0].body), 'pin'), false, '본문에 PIN 없음');
    assert.strictEqual(api.shownPin.length, 0, 'PIN 모달 없음');
  }

  // B5) 잘못된 PIN(200 needPin) → GAS 0회, needPin 응답 + PIN 모달 호출
  {
    const env = loadHelper({
      write: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' }, 200)); }
    });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api(makePayload(), { preferPost: true });
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.needPin, true);
    assert.strictEqual(api.gasCalls.length, 0);
    assert.deepStrictEqual(api.shownPin, [true], 'PIN 모달을 다시 띄운다');
  }

  // B6) write rpc + 15초 타임아웃 → GAS 로 폴백하지 않고 recoverable 오류 반환(이중 출석 방지)
  {
    const env = loadHelper({
      write: 'rpc',
      gateway: function () { return new Promise(function () {}); }
    });
    const api = makeApiSandbox({
      helper: env.ctx.PhaseCShadow,
      setTimeout: env.setTimeoutStub,
      clearTimeout: env.clearTimeoutStub,
      gasResult: { ok: true, viaGas: true }
    });
    const p = api.sandbox.api(makePayload(), { preferPost: true, timeoutMs: 150000 });
    await drain(env);
    assert.strictEqual(api.gasCalls.length, 0, '타임아웃 전에는 GAS 도 부르지 않는다');
    env.fire(WRITE_TIMEOUT_MS);
    const out = await p;
    assert.ok(out && out.ok === false, '실패 응답');
    assert.strictEqual(out.offline, true);
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(api.gasCalls.length, 0, '타임아웃 후에도 GAS 로 재전송하지 않는다');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
    assert.strictEqual(env.ctx.__phaseCShadowLog[0].error, 'timeout');
  }

  // B7) write rpc + 502 → GAS 폴백 없이 recoverable 오류 → 복구 조회(같은 clientVisitKey)도 게이트웨이로
  {
    const env = loadHelper({
      write: 'rpc',
      gateway: function (url, init, n) {
        if (n === 1) return Promise.resolve(jsonRes({ ok: false, message: 'db_error' }, 502));
        return Promise.resolve(jsonRes(completeOk({ replayed: true, status: 'idempotent_replay', recovered: true, attendCompletedToday: true }), 200));
      }
    });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, gasResult: { ok: true, viaGas: true } });

    const first = await api.sandbox.api(makePayload(), { preferPost: true });
    await drain(env);
    assert.strictEqual(first.ok, false);
    assert.strictEqual(first.status, 502);
    assert.strictEqual(first.recoverable, true);
    assert.strictEqual(api.gasCalls.length, 0, '502 여도 GAS 로 폴백하지 않는다');

    // 앱의 복구 흐름: instructorCompleteSessionRecover 를 같은 clientVisitKey 로 호출
    const rec = await api.sandbox.api({
      action: 'instructorCompleteSessionRecover',
      suffix8: '12345678',
      name: '홍길동',
      rowKey: 12,
      clientVisitKey: 'visit-key-1'
    }, { timeoutMs: 30000, preferPost: true });
    await drain(env);
    assert.strictEqual(rec.ok, true, '복구 조회는 게이트웨이에서 replay 됨');
    assert.strictEqual(rec.recovered, true);
    assert.strictEqual(api.gasCalls.length, 0, '복구 조회도 GAS 가 아닌 게이트웨이로');
    const gw = callsTo(env, GATEWAY_PATH);
    assert.strictEqual(gw.length, 2);
    assert.strictEqual(JSON.parse(gw[1].body).action, 'instructorCompleteSessionRecover');
    assert.strictEqual(JSON.parse(gw[1].body).clientVisitKey, 'visit-key-1', '같은 멱등키로 복구 확인');
    assert.strictEqual(JSON.parse(gw[1].body).pin, undefined);
  }

  // B8) write rpc + 429 → 반영 안 됨이 확실 → recoverable 없음, GAS 0회
  {
    const env = loadHelper({
      write: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: false, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429)); }
    });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api(makePayload(), { preferPost: true });
    await drain(env);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.status, 429);
    assert.ok(!out.recoverable);
    assert.strictEqual(api.gasCalls.length, 0);
  }

  // B9) 미지원 쓰기 액션(instructorSaveSession/AddMember/ResendAttendAlimtalk)은 write rpc 여도 100% GAS
  {
    const env = loadHelper({ write: 'rpc' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, canGet: false, gasResult: { ok: true, viaGas: true } });
    const actions = ['instructorSaveSession', 'instructorAddMember', 'instructorResendAttendAlimtalk', 'instructorSaveProgramPlan'];
    for (const action of actions) {
      const p = { action: action, suffix8: '12345678', name: '홍길동' };
      const out = await api.sandbox.api(p, { preferPost: true });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), { ok: true, viaGas: true }, action + ' 는 GAS 응답');
    }
    await drain(env);
    assert.strictEqual(api.gasCalls.length, actions.length, '모두 GAS 로 감');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0, '게이트웨이 호출 없음');
    assert.ok(!env.ctx.__phaseCShadowLog || env.ctx.__phaseCShadowLog.length === 0);
  }

  // B10) 조회 액션(instructorDayBoard/SearchMembers/MemberDetail/VerifyPin)도 write rpc 라우팅 대상이 아니다
  {
    const env = loadHelper({ write: 'rpc' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, canGet: false, gasResult: { ok: true, viaGas: true } });
    const actions = ['instructorDayBoard', 'instructorSearchMembers', 'instructorMemberDetail', 'instructorMemberNextBooking', 'instructorVerifyPin', 'instructorAttendAlimtalkStatus'];
    for (const action of actions) {
      await api.sandbox.api({ action: action, date: '2026-12-30', pin: '2468' }, { preferPost: true });
    }
    await drain(env);
    assert.strictEqual(api.gasCalls.length, actions.length, '조회·인증 액션은 기존 GAS 그대로');
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 0);
  }

  // B11) instructorRetryScheduleSync → 게이트웨이 no-op 응답이 앱 기대 필드로 정규화되어 GAS 0회
  {
    const env = loadHelper({
      write: 'rpc',
      gateway: function () { return Promise.resolve(jsonRes({ ok: true, success: true, synced: true, deferred: false, message: '' }, 200)); }
    });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api({
      action: 'instructorRetryScheduleSync', suffix8: '12345678', name: '홍길동', rowKey: 12, phoneLast4: '5678'
    }, { timeoutMs: 60000, preferPost: true });
    await drain(env);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.scheduleSynced, true);
    assert.strictEqual(api.gasCalls.length, 0);
    assert.strictEqual(callsTo(env, GATEWAY_PATH).length, 1);
  }

  // B12) PhaseCShadow 가 아예 없으면(스크립트 미로드) 기존 GAS 흐름 그대로
  {
    const api = makeApiSandbox({ helper: null, canGet: false, gasResult: { ok: true, viaGas: true } });
    const out = await api.sandbox.api({ action: 'instructorCompleteSession', suffix8: '12345678' }, { preferPost: true });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), { ok: true, viaGas: true });
    assert.strictEqual(api.gasCalls.length, 1);
  }

  // B13) 헬퍼가 throw 해도 GAS 로 조용히 재전송하지 않고 recoverable 오류를 돌려준다(이중 쓰기 방지)
  {
    const env = loadHelper({ write: 'rpc' });
    const api = makeApiSandbox({ helper: env.ctx.PhaseCShadow, gasResult: { ok: true, viaGas: true } });
    // 페이지 로드 중 헬퍼가 비정상 상태라고 가정: fetchWriteRpc 가 throw 하도록 교체
    api.sandbox.PhaseCShadow = {
      isWriteRpcAction: function () { return true; },
      fetchWriteRpc: function () { throw new Error('boom'); }
    };
    const out = await api.sandbox.api(makePayload(), { preferPost: true });
    assert.ok(out && out.ok === false, 'throw 시 실패 응답');
    assert.strictEqual(out.recoverable, true);
    assert.strictEqual(api.gasCalls.length, 0, 'GAS 로 재전송하지 않는다');
  }

  // B14) 비-라우팅 액션은 fetchWriteRpc 를 아예 부르지 않아 기존 흐름과 동일(마이크로태스크 추가 없음)
  {
    const api = makeApiSandbox({ writeActions: ['instructorCompleteSession'], canGet: false, gasResult: { ok: true, viaGas: true } });
    await api.sandbox.api({ action: 'instructorMemberDetail', suffix8: '12345678' }, {});
    assert.strictEqual(api.helperCalls.length, 0, '미지원 액션은 isWriteRpcAction 에서 걸러 헬퍼를 부르지 않는다');
    assert.strictEqual(api.gasCalls.length, 1);
    await api.sandbox.api({ action: 'instructorCompleteSession', suffix8: '12345678' }, {});
    assert.strictEqual(api.helperCalls.length, 1, '지원 액션만 헬퍼 호출');
  }

  // ══ Part C. 정적 점검 ══════════════════════════════════════════════════════════
  assert.ok(/WRITE_RPC_TIMEOUT_MS\s*=\s*15000/.test(src), '쓰기 게이트웨이 타임아웃 15초');
  assert.ok(/GATEWAY_URL\s*=\s*'https:\/\/zjjziazvnhbkyygrtoxs\.supabase\.co\/functions\/v1\/instructor-gateway'/.test(src));
  assert.ok(src.indexOf('isWriteRpcAction: isWriteRpcAction') !== -1, 'PhaseCShadow.isWriteRpcAction 노출');
  assert.ok(src.indexOf('fetchWriteRpc: fetchWriteRpc') !== -1, 'PhaseCShadow.fetchWriteRpc 노출');
  assert.ok(src.indexOf("'[phase-c write rpc]'") !== -1, 'write 디버그 태그 존재');
  assert.ok(src.indexOf("if (k === 'pin') continue;") !== -1, 'PIN 은 본문에서 제외(헤더로만)');
  assert.ok(!/document\./.test(src), '헬퍼는 DOM 을 건드리지 않는다');
  assert.ok(!/console\.(log|warn|error)\(/.test(src), 'console.debug 한 줄만 사용');
  assert.ok(!/shadow_diffs/.test(src), '헬퍼가 테이블에 직접 쓰지 않는다');

  // 라우팅 화이트리스트: 정확히 게이트웨이가 구현한 3개 액션만
  const wlMatch = src.match(/var WRITE_RPC_ACTIONS = \{([\s\S]*?)\};/);
  assert.ok(wlMatch, 'WRITE_RPC_ACTIONS 정의');
  const wlActions = (wlMatch[1].match(/([A-Za-z0-9_]+)\s*:\s*true/g) || [])
    .map(function (x) { return x.split(':')[0].trim(); })
    .sort();
  assert.deepStrictEqual(wlActions, [
    'instructorCompleteSession',
    'instructorCompleteSessionRecover',
    'instructorRetryScheduleSync'
  ], '라우팅 대상은 게이트웨이 구현 3종뿐');
  ['instructorSaveSession', 'instructorAddMember', 'instructorResendAttendAlimtalk', 'instructorVerifyPin',
    'instructorDayBoard', 'instructorSearchMembers', 'instructorMemberDetail', 'instructorSaveProgramPlan'
  ].forEach(function (a) {
    assert.ok(wlMatch[1].indexOf(a) === -1, a + ' 는 화이트리스트에 없어야 한다');
  });

  // index.html: write rpc 훅은 api() 안, GAS 호출보다 앞, legacy 경로(본문 형식) 그대로
  assert.ok(apiSrc.indexOf('window.PhaseCShadow.fetchWriteRpc(writeRpcPayload, opts)') !== -1, 'api 가 fetchWriteRpc 를 호출');
  assert.ok(apiSrc.indexOf('window.PhaseCShadow.isWriteRpcAction(payload.action)') !== -1, 'api 가 화이트리스트를 먼저 확인');
  assert.ok(apiSrc.indexOf("var body = JSON.stringify(Object.assign({ pin: state.pin }, payload));") !== -1, 'GAS 본문 형식 그대로');
  const hookIdx = apiSrc.indexOf('isWriteRpcAction(payload.action)');
  const gasFetchIdx = apiSrc.indexOf('var body = JSON.stringify(Object.assign({ pin: state.pin }, payload));');
  assert.ok(hookIdx !== -1 && gasFetchIdx > hookIdx, 'write rpc 훅이 GAS 경로보다 앞');
  assert.ok(/if \(writeRpcRes\) \{[\s\S]*?return writeRpcRes;[\s\S]*?\}/.test(apiSrc), '라우팅된 응답은 즉시 반환(아래 GAS 경로로 내려가지 않음)');
  assert.ok(/writeRpcRes\.needPin[\s\S]*?showPin\(true\)/.test(apiSrc), 'needPin 이면 PIN 모달 호출');
  assert.ok(/catch \(ignoreWriteRpc\) \{[\s\S]*?recoverable: true/.test(apiSrc), '헬퍼 throw 시에도 GAS 재전송 없이 복구 오류');
  assert.ok(html.indexOf('instructor-gateway') === -1, 'index.html 에 게이트웨이 URL 없음(헬퍼에만 존재)');
  assert.ok(src.indexOf('readPin_(payload.pin)') !== -1, 'fetchWriteRpc 가 payload.pin 으로 fallback');
  assert.ok(src.indexOf('readPin_(opts.pin)') !== -1, 'fetchBoardRpc 가 opts.pin 으로 fallback');
  assert.ok(src.indexOf('readPin_(meta && meta.pin)') !== -1, 'scheduleBoardShadow 가 meta.pin 으로 fallback');
  assert.ok(apiSrc.indexOf('Object.assign({ pin: state.pin }, payload)') !== -1, 'api 가 state.pin 을 payload.pin 으로 전달');
  assert.ok(html.indexOf('<script src="phase-c-shadow.js?v=4"></script>') !== -1, '스크립트 캐시버스터 v=4');
  assert.ok(html.indexOf('<script src="phase-c-shadow.js') < html.indexOf('<script>\n    const API_URL'), '메인 스크립트 전에 로드');

  console.log('phase-c write rpc tests passed');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
