'use strict';

/**
 * PIN 확인 후 출석 자동 재개 테스트
 *  - 출석(instructorCompleteSession)이 PIN 게이트(pinRequired/needPin)로 거절되면 같은 회원·옵션
 *    (clientVisitKey·attendAlimtalk·skipAttendAlimtalk 등)을 1회성 대기 정보에 보관한다.
 *  - submitPin() 성공 시: 대기 정보를 먼저 비우고(null) 보드를 갱신한 뒤 출석 요청을 1회 자동 재실행한다.
 *  - 대기 정보가 없으면(일반 진입 PIN) 기존처럼 loadBoard()만 호출한다.
 *  - PIN 창 닫기/취소(closePin) 등에서는 대기 정보를 비워 엉뚱한 회원이 출석되지 않게 한다.
 *  - 잘못된 PIN 이면 대기 정보를 유지하고 재실행하지 않는다.
 *  - 자동 재실행된 출석이 오류로 끝나면 "출석 버튼을 다시 눌러 주세요." 안내를 원인과 함께 보여주고
 *    처리 중 상태·버튼 잠금을 해제한다. 다시 pinRequired 가 온 경우는 일반 오류 안내를 띄우지 않는다.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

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
      if (c === '\\') {
        i += 1;
        continue;
      }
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
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  throw new Error(name + ' 함수 끝을 찾지 못했다');
}

const FN_NAMES = [
  'isPinRequiredResponse_',
  'rememberPendingPinAttend_',
  'clearPendingPinAttend_',
  'takePendingPinAttend_',
  'pinAutoResumeErrorText_',
  'resetAttendUiAfterPinResumeError_',
  'showPin',
  'closePin',
  'resumePendingPinAttend_',
  'submitPin',
  'runCompleteSession',
  'executeCompleteSession',
  'showAttendResult',
];

function makeSandbox() {
  const calls = {
    toast: [],
    showPin: [],
    loadBoard: [],
    setButtonsDisabled: [],
    api: [],
    payloads: [],
    buildAlimtalk: 0,
    verify: 0,
    saveAttendResult: [],
  };
  let verifyResponse = { ok: true, pinRequired: true, message: '' };
  const completeQueue = [];
  const pendingAtLoadBoard = [];
  const pendingAtRunComplete = [];

  const overlayClass = { open: false };
  const classList = {
    toggle: function (cls, on) {
      if (cls === 'open') overlayClass.open = !!on;
    },
    add: function () { overlayClass.open = true; },
    remove: function () { overlayClass.open = false; },
    contains: function () { return overlayClass.open; },
  };
  const pinInput = { value: '', focus: function () {} };
  const document = {
    getElementById: function (id) {
      if (id === 'pinOverlay') return { classList: classList };
      if (id === 'pinInput') return pinInput;
      return { classList: { toggle: function () {}, add: function () {}, remove: function () {} }, value: '', textContent: '' };
    },
  };
  const sessionStore = {};

  const sandbox = {
    console: console,
    setTimeout: function (fn) { return 0; },
    clearTimeout: function () {},
    document: document,
    sessionStorage: {
      setItem: function (k, v) { sessionStore[k] = String(v); },
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : ''; },
    },
    PIN_KEY: 'real_instructor_pin_v1',
    state: {
      pin: '',
      attendProcessing: false,
      attendRecoverAttempt: 0,
      activeCompleteVisitKey: '',
      inlineAttendResult: null,
      selectedKey: '12345678|홍길동',
      lastAttendResultData: null,
      lastAttendResultOpts: null,
    },
    _pendingPinAttend: null,
    _completeSessionInFlight: false,
    _attendRequestGen: 0,
    _attendFlowStartedAt: 0,
    _pendingAttendAlimtalk: null,
    ATTEND_PROCESS_MAX_RECOVER_ATTEMPTS: 2,
    // ---- helpers / mocks ----
    toast: function (msg) { calls.toast.push(String(msg)); },
    api: async function (payload, opts) {
      calls.api.push(payload);
      if (payload && payload.action === 'instructorVerifyPin') {
        calls.verify += 1;
        return verifyResponse;
      }
      if (payload && payload.action === 'instructorCompleteSession') {
        return completeQueue.length ? completeQueue.shift() : { ok: false, message: 'no queued response' };
      }
      return { ok: true };
    },
    loadBoard: async function (opts) {
      calls.loadBoard.push(opts);
      pendingAtLoadBoard.push(sandbox._pendingPinAttend);
      return undefined;
    },
    completeSessionPayload: function (m, progress, opts) {
      const p = {
        action: 'instructorCompleteSession',
        clientVisitKey: opts.clientVisitKey || '',
        attendAlimtalk: opts.attendAlimtalk || null,
        skipAttendAlimtalk: !!opts.skipAttendAlimtalk,
        basicAttendOnly: !!opts.basicAttendOnly,
      };
      calls.payloads.push(p);
      return p;
    },
    attendApiTimeoutMs_: function () { return 1000; },
    recordAttendTiming_: function () {},
    beginAttendFlowIfNeeded_: function () {},
    isAttendFlowOverDeadline_: function () { return false; },
    armAttendNextBookingScrollOnce_: function () {},
    flushPendingSessionSavesBeforeAttend_: async function () { return true; },
    refreshNextBookingBeforeAttendAlimtalk_: async function () { return true; },
    buildAttendAlimtalkPayload: function () {
      calls.buildAlimtalk += 1;
      return { stage: '빌드시점', today: '오늘 진도', memo: '메모' };
    },
    memberKey: function (m) { return (m && m.suffix8 ? m.suffix8 : 'x') + '|' + (m && m.name ? m.name : ''); },
    makeClientVisitKey_: function () { return 'visit-key-1'; },
    setSessionActionButtonsDisabled: function (disabled) { calls.setButtonsDisabled.push(!!disabled); },
    showAttendProcessing: function () { sandbox.state.attendProcessing = true; },
    tickAttendProcessingCountdown_: function () {},
    stopAttendProcessingCountdown: function () {},
    releaseCompleteSessionInFlight_: function () { sandbox._completeSessionInFlight = false; },
    isAttendRequestActive_: function (gen) { return gen === sandbox._attendRequestGen; },
    updateSendBar: function () {},
    markAttendPrefetchCooldown_: function () {},
    stopAttendAlimtalkPoll_: function () {},
    escapeHtml: function (s) { return String(s); },
    saveMemberAttendResult_: function (mk, res) { calls.saveAttendResult.push({ mk: mk, res: res }); },
    renderSessionAlimtalkSection: function () {},
    cancelAttendNextBookingScroll_: function () {},
    applyCompleteSessionResult: function () {},
    tryRecoverMissingMemberSession_: async function () { return false; },
    isAmbiguousCompleteSessionFailure_: function (data) {
      return !!(data && !data.ok && (data.offline || data.recoverable));
    },
    tryRecoverCompleteSessionAfterFailure_: async function () { return null; },
    pollRecoverUntilAttendDone_: async function () { return null; },
    fetchCompleteSessionRecoverState_: async function () { return null; },
    showAttendRecoverGiveUpResult_: async function (m, opts, rec, lastErr) {
      sandbox.showAttendResult(m, lastErr || { ok: false, message: '중단' }, opts);
    },
    buildRecoveredCompleteData_: function () { return { ok: true }; },
    shouldPromptSamePhoneFamilyAttend_: function () { return false; },
    openSamePhoneFamilyModal: function () {},
    resolveAttendPassCount: function () { return 1; },
    openMultiPassModal: function () {},
    clientTwoSlotDecision_: function () { return { decided: false }; },
    openSameMemberTwoSlotModal: function () {},
    // success-branch-only helpers (not hit in these tests)
    buildInlineAttendResultHtml: function () { return ''; },
    buildSentAlimtalkText_: function () { return ''; },
    scheduleAttendNextBookingScrollOnce_: function () {},
    rememberSentMessage_: function () {},
    startAttendAlimtalkPoll_: function () {},
    retryScheduleSyncFromResult_: function () {},
  };

  vm.createContext(sandbox);
  FN_NAMES.forEach(function (name) {
    const src = extractFunction(html, name);
    vm.runInContext(src + '\nthis.' + name + ' = ' + name + ';', sandbox);
  });
  // runCompleteSession 실제 함수를 덮어쓸 수 있도록 원본 보관
  sandbox.__realRunCompleteSession = sandbox.runCompleteSession;
  // showPin 호출 기록 스파이
  sandbox.__realShowPin = sandbox.showPin;
  sandbox.showPin = function (show) {
    calls.showPin.push(!!show);
    return sandbox.__realShowPin(show);
  };

  sandbox.__calls = calls;
  sandbox.__completeQueue = completeQueue;
  sandbox.__pinInput = pinInput;
  sandbox.__overlayClass = overlayClass;
  sandbox.__sessionStore = sessionStore;
  sandbox.__pendingAtLoadBoard = pendingAtLoadBoard;
  sandbox.__pendingAtRunComplete = pendingAtRunComplete;
  sandbox.__setVerifyResponse = function (r) { verifyResponse = r; };
  sandbox.__spyRunComplete = function () {
    sandbox.runCompleteSession = async function (m, progress, opts) {
      calls.runComplete = calls.runComplete || [];
      calls.runComplete.push({ m: m, progress: progress, opts: opts });
      pendingAtRunComplete.push(sandbox._pendingPinAttend);
    };
  };
  sandbox.__restoreRunComplete = function () {
    sandbox.runCompleteSession = sandbox.__realRunCompleteSession;
  };
  return sandbox;
}

function sampleMember() {
  return { name: '홍길동', suffix8: '12345678', time: '10:00', instructorIndex: 0, phoneLast4: '5678' };
}

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

(async function () {
  // ---------- 정적 확인: markup·함수 순서 ----------
  assert.ok(html.includes('onclick="closePin()"'), 'PIN 창에 취소 버튼이 있어야 한다');
  assert.ok(html.includes("toast('PIN 확인 완료 · 출석 처리를 이어서 진행합니다.')"), 'PIN 확인 완료 안내 토스트');
  assert.ok(html.includes("'출석 처리 중 오류가 발생했습니다. '"), '오류 안내 문구');
  assert.ok(html.includes("' 출석 버튼을 다시 눌러 주세요.'"), '다시 눌러 주세요 안내 문구');
  const submitSrc = extractFunction(html, 'submitPin');
  const takeIdx = submitSrc.indexOf('takePendingPinAttend_()');
  const hideIdx = submitSrc.indexOf('showPin(false)');
  const loadIdx = submitSrc.indexOf('loadBoard(');
  assert.ok(takeIdx > -1 && hideIdx > takeIdx && loadIdx > hideIdx,
    'submitPin 은 대기 정보를 먼저 꺼내 비운 뒤 showPin(false) → 보드 갱신 순서여야 한다');
  const execSrc = extractFunction(html, 'executeCompleteSession');
  const pinBranch = execSrc.indexOf('isPinRequiredResponse_(data)');
  assert.ok(pinBranch > -1, 'executeCompleteSession 이 PIN 거절 응답을 처리해야 한다');
  const rememberIdx = execSrc.indexOf('rememberPendingPinAttend_', pinBranch);
  const showPinIdx = execSrc.indexOf('showPin(true)', pinBranch);
  assert.ok(rememberIdx > pinBranch && showPinIdx > rememberIdx, 'PIN 거절 시 대기 보관 후 PIN 창을 띄운다');
  const pinBranchReturnIdx = execSrc.indexOf('return;', pinBranch);
  const pinBranchSrc = execSrc.slice(pinBranch, pinBranchReturnIdx);
  assert.strictEqual(pinBranchSrc.indexOf('showAttendResult'), -1, 'PIN 거절 시 빨간 처리 실패 배너(showAttendResult)를 띄우지 않는다');
  assert.ok(pinBranchSrc.indexOf('stopAttendProcessingCountdown()') > -1 && pinBranchSrc.indexOf('state.attendProcessing = false') > -1, 'PIN 거절 시 처리 중 상태를 해제한다');
  assert.ok(pinBranchSrc.indexOf('setSessionActionButtonsDisabled(false)') > -1, 'PIN 거절 시 버튼 잠금을 해제한다');
  assert.ok(pinBranchSrc.indexOf("toast('강사 PIN 확인 후 출석을 이어서 진행합니다.')") > -1, 'PIN 확인 후 이어서 진행 안내');
  // 대기를 비우는 경로들
  assert.ok(extractFunction(html, 'closePin').includes('clearPendingPinAttend_()'), 'closePin 이 대기 정보를 비운다');
  assert.ok(extractFunction(html, 'showPin').includes('if (!show) clearPendingPinAttend_()'), 'showPin(false) 가 대기 정보를 비운다');
  assert.ok(extractFunction(html, 'clearSelectedMember_').includes('clearPendingPinAttend_()'), '선택 해제 시 대기 정보를 비운다');
  assert.ok(extractFunction(html, 'clearUiAfterManualBoardRefresh_').includes('clearPendingPinAttend_()'), '수동 새로고침 시 대기 정보를 비운다');
  assert.ok(extractFunction(html, 'selectMember').includes('clearPendingPinAttend_()'), '다른 회원 선택 시 대기 정보를 비운다');
  assert.ok(extractFunction(html, 'cancelAttendProcessing_').includes('clearPendingPinAttend_()'), '출석 중단 시 대기 정보를 비운다');

  // ---------- 1) 출석 pinRequired → 올바른 PIN → 1회 자동 재실행 + 변수 초기화 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    const progress = { m1: ['done'], m2: ['done'] };
    const opts = { attendAlimtalk: { stage: '원래옵션', today: '원래진도' }, clientVisitKey: 'visit-key-1' };
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, progress, opts);

    assert.ok(sb._pendingPinAttend, 'PIN 거절 시 대기 정보를 보관해야 한다');
    assert.strictEqual(sb._pendingPinAttend.member, member, '회원 객체 보관');
    assert.strictEqual(sb._pendingPinAttend.progress, progress, '진도 스냅숏 보관');
    assert.strictEqual(sb._pendingPinAttend.opts.clientVisitKey, 'visit-key-1', 'clientVisitKey 보존');
    assert.deepStrictEqual(sb._pendingPinAttend.opts.attendAlimtalk, sb.__calls.payloads[0].attendAlimtalk, 'attendAlimtalk 보존');
    assert.strictEqual(sb.__calls.buildAlimtalk, 1, '첫 요청에서 알림톡 옵션을 만든다');
    assert.ok(sb.__calls.showPin.indexOf(true) > -1, 'PIN 창을 띄워야 한다');
    assert.strictEqual(sb.state.activeCompleteVisitKey, '', '거절된 요청의 활성 방문키는 비운다');
    assert.strictEqual(sb.state.attendProcessing, false, '처리 중 상태 해제');
    assert.strictEqual(sb.__calls.setButtonsDisabled[sb.__calls.setButtonsDisabled.length - 1], false, '출석 버튼 다시 활성화');
    assert.strictEqual(sb._completeSessionInFlight, false, '진행 중 잠금 해제');
    assert.ok(!sb.__calls.toast.some(function (t) { return t.indexOf('다시 눌러 주세요') > -1; }), 'PIN 거절 자체는 오류 안내를 띄우지 않는다');
    assert.strictEqual(sb.state.inlineAttendResult, null, '빨간 처리 실패 배너를 남기지 않는다');
    assert.strictEqual(sb.__calls.saveAttendResult.length, 0, '실패 결과를 회원 결과 영역에 저장하지 않는다');
    assert.ok(sb.__calls.toast.indexOf('강사 PIN 확인 후 출석을 이어서 진행합니다.') > -1, 'PIN 확인 후 이어서 진행 안내 토스트');

    // 이제 올바른 PIN 입력
    sb.__spyRunComplete();
    sb.__pinInput.value = '2468';
    sb.__setVerifyResponse({ ok: true, pinRequired: true, message: '' });
    await sb.submitPin();

    assert.strictEqual(sb.state.pin, '2468', 'PIN 저장');
    assert.strictEqual(sb.__sessionStore.real_instructor_pin_v1, '2468', '세션 저장소에 PIN 저장');
    assert.ok(sb.__calls.showPin.indexOf(false) > -1, 'PIN 창 닫기');
    assert.strictEqual(sb.__calls.toast.indexOf('PIN 확인 완료 · 출석 처리를 이어서 진행합니다.') > -1, true, 'PIN 확인 완료 안내');
    assert.strictEqual(sb.__calls.loadBoard.length, 1, '보드 갱신 1회');
    assert.strictEqual(sb.__calls.loadBoard[0].silent, true, '선택·세션 상태를 유지하는 보드 갱신(silent)');
    assert.strictEqual(sb.__calls.loadBoard[0].keepSelection, true, '선택 유지 보드 갱신');
    assert.strictEqual(sb.__calls.runComplete.length, 1, '출석 요청을 정확히 1회 자동 재실행');
    const rc = sb.__calls.runComplete[0];
    assert.strictEqual(rc.m, member, '같은 회원으로 재실행');
    assert.strictEqual(rc.progress, progress, '같은 진도로 재실행');
    assert.strictEqual(rc.opts.clientVisitKey, 'visit-key-1', '재실행에도 같은 clientVisitKey');
    assert.strictEqual(rc.opts.skipAttendAlimtalk, undefined, '원래 skip 옵션 그대로');
    assert.deepStrictEqual(rc.opts.attendAlimtalk, sb.__calls.payloads[0].attendAlimtalk, '원래 요청의 attendAlimtalk 그대로 재사용');
    assert.strictEqual(rc.opts._pinAutoResume, true, '자동 재개 표시');
    assert.strictEqual(sb.__pendingAtLoadBoard[0], null, '보드 갱신 전에 대기 변수가 이미 null');
    assert.strictEqual(sb.__pendingAtRunComplete[0], null, '재실행 전에 대기 변수가 이미 null');
    assert.strictEqual(sb._pendingPinAttend, null, '대기 정보 초기화');

    // 곧바로 다음 submitPin (대기 없음) → 일반 loadBoard 만
    await sb.submitPin();
    assert.strictEqual(sb.__calls.runComplete.length, 1, '대기 정보가 없으면 다시 출석하지 않는다');
    assert.strictEqual(sb.__calls.loadBoard.length, 2, '일반 PIN 이면 loadBoard 호출');
    assert.strictEqual(sb.__calls.loadBoard[1], undefined, '일반 PIN 은 기존 loadBoard() 그대로');
  }

  // ---------- 1-b) 자동 재실행 시 알림톡 옵션을 다시 만들지 않고 보존 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    const progress = { m1: ['done'] };
    const opts = { attendAlimtalk: { stage: 'orig', today: 'orig' }, clientVisitKey: 'visit-key-1' };
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, progress, opts);
    const storedAlimtalk = sb._pendingPinAttend.opts.attendAlimtalk;
    assert.strictEqual(sb.__calls.buildAlimtalk, 1);
    // 재개 요청은 completeQueue 응답을 성공으로 두고 실제 runCompleteSession→executeCompleteSession 실행
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    sb.__completeQueue.push({ ok: true, completed: true, saved: true });
    sb.__pinInput.value = '2468';
    await sb.submitPin();
    assert.strictEqual(sb.__calls.buildAlimtalk, 1, '재개 시 buildAttendAlimtalkPayload 를 다시 호출하지 않는다');
    assert.deepStrictEqual(sb.__calls.payloads[1].attendAlimtalk, storedAlimtalk, '재개 요청에도 원래 알림톡 옵션 그대로');
    assert.strictEqual(sb.__calls.payloads[1].clientVisitKey, 'visit-key-1', '재개 요청에도 같은 clientVisitKey');
    assert.strictEqual(sb.__calls.api.filter(function (p) { return p.action === 'instructorCompleteSession'; }).length, 2, '출석 요청은 총 2회(거절 1 + 재개 1)');
  }

  // ---------- 2) 일반 진입 PIN → 올바른 PIN → loadBoard()만 ----------
  {
    const sb = makeSandbox();
    sb.__spyRunComplete();
    sb.__pinInput.value = '2468';
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    await sb.submitPin();
    assert.strictEqual(sb.__calls.loadBoard.length, 1, '일반 진입 PIN 은 loadBoard 호출');
    assert.strictEqual(sb.__calls.loadBoard[0], undefined, '기존 loadBoard() 그대로');
    assert.strictEqual(sb.__calls.runComplete, undefined, '출석 요청 재실행 없음');
    assert.ok(sb.__calls.toast.indexOf('PIN 확인 완료 · 출석 처리를 이어서 진행합니다.') === -1, '자동 재개 안내 없음');
  }

  // ---------- 3) PIN 창 닫기/취소 → 대기 초기화 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    sb.__completeQueue.push({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });
    assert.ok(sb._pendingPinAttend, 'needPin 에서도 대기 보관');
    assert.strictEqual(sb._pendingPinAttend.opts.skipAttendAlimtalk, true, 'skipAttendAlimtalk 보존');

    sb.closePin();
    assert.strictEqual(sb._pendingPinAttend, null, '취소하면 대기 정보 삭제');
    assert.strictEqual(sb.__overlayClass.open, false, 'PIN 창 닫힘');
    assert.ok(sb.__calls.toast.indexOf('PIN 입력을 취소했습니다.') > -1, '취소 안내');

    sb.__spyRunComplete();
    sb.__pinInput.value = '2468';
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    await sb.submitPin();
    assert.strictEqual(sb.__calls.runComplete, undefined, '취소 후 PIN 을 넣어도 출석하지 않는다');
    assert.strictEqual(sb.__calls.loadBoard.length, 1, 'loadBoard 만 호출');
    assert.strictEqual(sb.__calls.loadBoard[0], undefined, '일반 경로 그대로');
  }

  // ---------- 4) 잘못된 PIN → 대기 유지·재실행 없음 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });
    const pendingRef = sb._pendingPinAttend;
    assert.ok(pendingRef);

    sb.__spyRunComplete();
    sb.__pinInput.value = '0000';
    sb.__setVerifyResponse({ ok: false, pinRequired: true, message: 'PIN이 올바르지 않습니다.' });
    await sb.submitPin();
    assert.strictEqual(sb._pendingPinAttend, pendingRef, '잘못된 PIN 이면 대기 정보 유지');
    assert.ok(sb.__calls.toast.indexOf('PIN이 올바르지 않습니다.') > -1, 'PIN 오류 안내');
    assert.strictEqual(sb.__calls.loadBoard.length, 0, '보드 갱신 없음');
    assert.strictEqual(sb.__calls.runComplete, undefined, '출석 재실행 없음');
    assert.strictEqual(sb.state.pin, '', '틀린 PIN 을 저장하지 않는다');

    // 이어서 올바른 PIN 을 넣으면 재개된다
    sb.__pinInput.value = '2468';
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    await sb.submitPin();
    assert.strictEqual(sb.__calls.runComplete.length, 1, '올바른 PIN 입력 후 1회 재실행');
    assert.strictEqual(sb.__calls.runComplete[0].opts.skipAttendAlimtalk, true, '원래 고른 skipAttendAlimtalk 보존');
    assert.strictEqual(sb._pendingPinAttend, null, '재개 후 대기 초기화');
  }

  // ---------- 5) 자동 재실행 출석이 오류(네트워크/타임아웃 등)로 끝나면 다시 눌러달라 안내 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    sb.__completeQueue.push({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });
    assert.ok(sb._pendingPinAttend);

    // 자동 재실행 응답: 네트워크 오류(ambiguous) → 복구 조회 없음 → 최종 오류
    sb.__calls.toast.length = 0;
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    sb.__completeQueue.push({
      ok: false,
      offline: true,
      recoverable: true,
      message: '네트워크 오류로 서버에 연결하지 못했습니다. 처리 여부를 자동으로 확인합니다.',
    });
    sb.__pinInput.value = '2468';
    await sb.submitPin();

    const errToast = sb.__calls.toast.filter(function (t) { return t.indexOf('출석 버튼을 다시 눌러 주세요.') > -1; });
    assert.strictEqual(errToast.length, 1, '오류 안내 토스트 1회');
    assert.ok(errToast[0].indexOf('출석 처리 중 오류가 발생했습니다.') === 0, '오류 안내 문구로 시작');
    assert.ok(errToast[0].indexOf('네트워크 오류로 서버에 연결하지 못했습니다') > -1, '기존 오류 원인 보존');
    assert.ok(errToast[0].indexOf('출석 버튼을 다시 눌러 주세요.') > -1, '다시 눌러달라 안내');
    assert.strictEqual(sb.state.attendProcessing, false, '처리 중 상태 해제');
    assert.strictEqual(sb._completeSessionInFlight, false, '진행 중 잠금 해제');
    assert.strictEqual(sb.__calls.setButtonsDisabled[sb.__calls.setButtonsDisabled.length - 1], false, '출석 버튼 활성화');
    assert.ok(sb.state.inlineAttendResult && sb.state.inlineAttendResult.html.indexOf('출석 버튼을 다시 눌러 주세요.') > -1,
      '인라인 결과에도 다시 눌러달라 안내');
    assert.strictEqual(sb._pendingPinAttend, null, '오류 후 대기 정보는 남지 않는다(다시 누르면 새 요청)');
  }

  // ---------- 6) 자동 재실행 중 예외가 나도 버튼 잠금을 풀고 다시 눌러달라 안내 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });
    sb.__calls.toast.length = 0;
    sb.__calls.setButtonsDisabled.length = 0;
    sb.state.attendProcessing = true;
    sb._completeSessionInFlight = true;
    sb.runCompleteSession = async function () { throw new Error('boom'); };
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    sb.__pinInput.value = '2468';
    await sb.submitPin();
    const errToast = sb.__calls.toast.filter(function (t) { return t.indexOf('출석 버튼을 다시 눌러 주세요.') > -1; });
    assert.strictEqual(errToast.length, 1, '예외 시 오류 안내 토스트');
    assert.ok(errToast[0].indexOf('boom') > -1, '예외 원인 보존');
    assert.strictEqual(sb.state.attendProcessing, false, '예외 시 처리 중 상태 해제');
    assert.strictEqual(sb._completeSessionInFlight, false, '예외 시 진행 중 잠금 해제');
    assert.strictEqual(sb.__calls.setButtonsDisabled[sb.__calls.setButtonsDisabled.length - 1], false, '예외 시 버튼 활성화');
  }

  // ---------- 7) 자동 재실행에서 다시 pinRequired → 일반 오류 안내 없이 PIN 창 다시 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });
    sb.__calls.toast.length = 0;
    sb.__calls.showPin.length = 0;
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    sb.__completeQueue.push({ ok: false, pinRequired: true, message: 'PIN이 올바르지 않습니다.' });
    sb.__pinInput.value = '2468';
    await sb.submitPin();

    assert.ok(sb._pendingPinAttend, '다시 pinRequired 면 대기 정보 재보관');
    assert.ok(sb.__calls.showPin.indexOf(true) > -1, 'PIN 창 다시 표시');
    assert.ok(!sb.__calls.toast.some(function (t) { return t.indexOf('다시 눌러 주세요') > -1; }),
      'pinRequired 재발생은 일반 오류 안내 경로를 타지 않는다');
    assert.strictEqual(sb.state.attendProcessing, false, '처리 중 상태 해제');
    assert.strictEqual(sb._completeSessionInFlight, false, '잠금 해제');
  }

  // ---------- 8) PIN 거절 시 기존 결과 영역은 유지하고, sessionStorage 저장이 막혀도 state.pin 으로 재개 ----------
  {
    const sb = makeSandbox();
    const member = sampleMember();
    const prevResult = { memberKey: 'prev|이전회원', title: '이전 결과', html: '<p>이전 결과</p>' };
    sb.state.inlineAttendResult = prevResult;
    sb.__completeQueue.push({ ok: false, needPin: true, message: '강사 PIN이 필요합니다.' });
    await sb.executeCompleteSession(member, { m1: ['done'] }, { skipAttendAlimtalk: true });

    assert.strictEqual(sb.state.inlineAttendResult, prevResult, '이미 있던 결과 영역은 건드리지 않는다');
    assert.strictEqual(sb.__calls.saveAttendResult.length, 0, '처리 실패 결과를 저장하지 않는다');
    assert.strictEqual(sb.state.attendProcessing, false, '처리 중 상태 해제');
    assert.strictEqual(sb.__calls.setButtonsDisabled[sb.__calls.setButtonsDisabled.length - 1], false, '버튼 잠금 해제');
    assert.ok(sb.__calls.showPin.indexOf(true) > -1, 'PIN 창 표시');
    assert.ok(sb.__calls.toast.indexOf('강사 PIN 확인 후 출석을 이어서 진행합니다.') > -1, '이어서 진행 안내');

    // iOS 제한 등으로 sessionStorage.setItem 이 예외를 던져도 state.pin 으로 출석을 이어서 재개한다
    sb.sessionStorage.setItem = function () { throw new Error('QuotaExceededError'); };
    sb.__spyRunComplete();
    sb.__pinInput.value = '2468';
    sb.__setVerifyResponse({ ok: true, pinRequired: true });
    await sb.submitPin();
    assert.strictEqual(sb.state.pin, '2468', '메모리 PIN 저장');
    assert.strictEqual(sb.__calls.runComplete.length, 1, '저장소 예외에도 출석 1회 재개');
    assert.ok(sb.__calls.toast.indexOf('PIN 확인 완료 · 출석 처리를 이어서 진행합니다.') > -1, '재개 안내');
  }

  console.log('pin-auto-resume-attend.test.js 통과');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
