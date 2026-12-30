'use strict';

/**
 * B단계 호환 테스트
 * 1) apps-script/phaseBPerfPatch.gs 가 문법에 맞고, B1/B2/B3 함수가 문서대로 동작하는지
 *    (CacheService 목으로 25초 캐시·청크·무효화·검색 색인 10분 캐시 확인)
 * 2) index.html 클라이언트가 보드에 실려 온 nextBooking / nextBookingLine 을
 *    캐시에 미리 채워 재조회를 건너뛰되, 패치 전 서버 응답에서는 기존 조회를 그대로 하는지
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const patchSource = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'phaseBPerfPatch.gs'), 'utf8');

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

function makeScriptCache() {
  const clock = { now: 0 };
  const store = new Map();
  const cache = {
    _clock: clock,
    _store: store,
    get: function (k) {
      const entry = store.get(k);
      if (!entry) return null;
      if (entry.expiresAt <= clock.now) {
        store.delete(k);
        return null;
      }
      return entry.value;
    },
    put: function (k, v, ttlSec) {
      store.set(k, { value: String(v), expiresAt: clock.now + ttlSec * 1000 });
    },
    getAll: function (keys) {
      const out = {};
      keys.forEach(function (k) {
        const v = cache.get(k);
        if (v != null) out[k] = v;
      });
      return out;
    },
    putAll: function (values, ttlSec) {
      Object.keys(values).forEach(function (k) {
        cache.put(k, values[k], ttlSec);
      });
    },
    remove: function (k) {
      store.delete(k);
    },
    removeAll: function (keys) {
      keys.forEach(function (k) {
        store.delete(k);
      });
    },
  };
  return cache;
}

function loadPatch(cache) {
  const sandbox = {
    CacheService: { getScriptCache: function () { return cache; } },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: function (text) {
        return {
          _text: text,
          setMimeType: function () { return this; },
          getContent: function () { return this._text; },
        };
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(patchSource, sandbox);
  return sandbox;
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

(async function () {
  // ── 1) GAS 패치: 문법·계약 ────────────────────────────────────────────────
  assert.ok(patchSource.includes('/* phase-b-perf:start */') && patchSource.includes('/* phase-b-perf:end */'));
  new Function(patchSource); // 문법 오류면 여기서 던진다

  assert.doesNotMatch(patchSource, /api[_-]?key\s*[:=]\s*['"][A-Za-z0-9]/i, '키 없음');
  assert.doesNotMatch(patchSource, /api[_-]?secret\s*[:=]\s*['"]/i, '시크릿 없음');
  assert.doesNotMatch(patchSource, /NC[A-Z0-9]{10,}/, 'Solapi 키 형태 없음');
  assert.doesNotMatch(patchSource, /function\s+doGet|function\s+doPost/, 'doGet/doPost 를 새로 정의하지 않는다');

  // B2: 25초 캐시 + forceRefresh + 오류 비캐시
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    let calls = 0;
    const compute = function () {
      calls += 1;
      return { ok: true, date: '2026-12-30', members: [{ suffix8: '12345678', name: '김약수' }] };
    };
    const first = ctx.phaseBGetCachedBoard_('2026-12-30', compute, {});
    assert.strictEqual(calls, 1);
    assert.strictEqual(first.ok, true);
    cache._clock.now += 24 * 1000;
    const second = ctx.phaseBGetCachedBoard_('2026-12-30', compute, {});
    assert.strictEqual(calls, 1, '25초 안에는 캐시');
    assert.deepStrictEqual(clone(second), clone(first));
    cache._clock.now += 2 * 1000;
    ctx.phaseBGetCachedBoard_('2026-12-30', compute, {});
    assert.strictEqual(calls, 2, '25초가 지나면 다시 계산');
    ctx.phaseBGetCachedBoard_('2026-12-30', compute, { forceRefresh: true });
    assert.strictEqual(calls, 3, 'forceRefresh 는 캐시를 건너뛴다');

    let failCalls = 0;
    const failCompute = function () { failCalls += 1; return { ok: false, message: 'boom' }; };
    ctx.phaseBGetCachedBoard_('2026-12-31', failCompute, {});
    ctx.phaseBGetCachedBoard_('2026-12-31', failCompute, {});
    assert.strictEqual(failCalls, 2, 'ok:false 응답은 캐시하지 않는다');
    let pinCalls = 0;
    const pinCompute = function () { pinCalls += 1; return { needPin: true }; };
    ctx.phaseBGetCachedBoard_('2026-12-31', pinCompute, {});
    ctx.phaseBGetCachedBoard_('2026-12-31', pinCompute, {});
    assert.strictEqual(pinCalls, 2, 'needPin 응답은 캐시하지 않는다');
  }

  // B2: 95KB 초과는 덩어리로 저장, 너무 크면 캐시 건너뛰기
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    const big = { ok: true, date: '2026-12-30', members: [{ suffix8: '12345678', name: '가'.repeat(70000) }] };
    let calls = 0;
    const got = ctx.phaseBGetCachedBoard_('2026-12-30', function () { calls += 1; return big; }, {});
    assert.deepStrictEqual(clone(got), big);
    assert.strictEqual(calls, 1);
    // 덩어리 하나가 CacheService 한도(100KB) 아래여야 한다
    let chunkCount = 0;
    cache._store.forEach(function (entry, key) {
      if (/:c\d+$/.test(key)) {
        chunkCount += 1;
        assert.ok(entry.value.length <= 90000, '덩어리 길이 ' + entry.value.length);
      }
    });
    assert.ok(chunkCount >= 2, '70,000자 응답은 여러 덩어리로 저장: ' + chunkCount);
    const again = ctx.phaseBGetCachedBoard_('2026-12-30', function () { calls += 1; return big; }, {});
    assert.strictEqual(calls, 1, '덩어리 캐시에서 그대로 복원');
    assert.deepStrictEqual(clone(again), big);

    const huge = { ok: true, date: '2026-12-30', members: [{ suffix8: '12345678', name: '나'.repeat(200000) }] };
    let hugeCalls = 0;
    const huge1 = ctx.phaseBGetCachedBoard_('2026-12-29', function () { hugeCalls += 1; return huge; }, {});
    const huge2 = ctx.phaseBGetCachedBoard_('2026-12-29', function () { hugeCalls += 1; return huge; }, {});
    assert.strictEqual(hugeCalls, 2, '한도를 넘으면 캐시하지 않고 그대로 돌려준다');
    assert.strictEqual(huge1.members[0].name.length, 200000);
    assert.strictEqual(huge2.members[0].name.length, 200000);
  }

  // B2: 무효화(날짜 지정/전체)와 날짜 캐시 상한
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    const counters = {};
    function computeFor(date) {
      return function () {
        counters[date] = (counters[date] || 0) + 1;
        return { ok: true, date: date, members: [] };
      };
    }
    ctx.phaseBGetCachedBoard_('2026-12-30', computeFor('2026-12-30'), {});
    ctx.phaseBGetCachedBoard_('2026-12-31', computeFor('2026-12-31'), {});
    assert.strictEqual(ctx.phaseBInvalidateBoardCache_('2026-12-30'), 1);
    ctx.phaseBGetCachedBoard_('2026-12-30', computeFor('2026-12-30'), {});
    ctx.phaseBGetCachedBoard_('2026-12-31', computeFor('2026-12-31'), {});
    assert.strictEqual(counters['2026-12-30'], 2, '지정한 날짜만 무효화');
    assert.strictEqual(counters['2026-12-31'], 1, '다른 날짜 캐시는 유지');
    assert.ok(ctx.phaseBInvalidateBoardCache_() >= 1);
    ctx.phaseBGetCachedBoard_('2026-12-30', computeFor('2026-12-30'), {});
    ctx.phaseBGetCachedBoard_('2026-12-31', computeFor('2026-12-31'), {});
    assert.strictEqual(counters['2026-12-30'], 3, '인자 없이 전체 무효화');
    assert.strictEqual(counters['2026-12-31'], 2);

    ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].forEach(function (d) {
      ctx.phaseBGetCachedBoard_(d, computeFor(d), {});
    });
    ctx.phaseBGetCachedBoard_('2026-12-04', computeFor('2026-12-04'), {});
    assert.strictEqual(counters['2026-12-04'], 1, '최근 날짜는 캐시 유지');
    ctx.phaseBGetCachedBoard_('2026-12-01', computeFor('2026-12-01'), {});
    assert.strictEqual(counters['2026-12-01'], 2, '오래된 날짜 캐시는 밀려난다');
  }

  // B1: 보드 행 보강 헬퍼
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    const row = { suffix8: '12345678', name: '김약수', time: '10:00' };
    const line = '📅 다음 예약: 1월 2일 (토) 10:00 · 최진옥';
    const enriched = ctx.phaseBEnrichBoardRow_(row, '히스토리 3줄 요약', line);
    assert.deepStrictEqual(clone(enriched), {
      suffix8: '12345678',
      name: '김약수',
      time: '10:00',
      detailSummary: '히스토리 3줄 요약',
      nextBookingLine: line,
    });
    assert.deepStrictEqual(row, { suffix8: '12345678', name: '김약수', time: '10:00' }, '원본 행은 그대로');
    const plain = ctx.phaseBEnrichBoardRow_(row, '', '   ');
    assert.deepStrictEqual(clone(plain), row, '빈 값은 필드를 넣지 않는다');
    const nextBooking = { ok: true, booking: { ymd: '2027-01-02', timeStr: '10:00' } };
    const withFull = ctx.phaseBEnrichBoardRow_(row, null, '', nextBooking);
    assert.strictEqual(withFull.nextBooking, nextBooking);
    assert.strictEqual(withFull.detailSummary, undefined);
    const summaryObj = ctx.phaseBEnrichBoardRow_(row, { remain: 3 }, '');
    assert.deepStrictEqual(summaryObj.detailSummary, { remain: 3 });
  }

  // B3: 검색 색인 (10분 캐시)
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    const rows = [
      { suffix8: '12345678', name: '김약수', phoneDigits: '01012345678', phoneLast4: '5678', instructorName: '박준규', instructorIndex: 0, program: '기능 운동', branch: '약수', rowIndex: 5, attend: 10, payRounds: 20 },
      { suffix8: '12345678', name: '김약수', phoneDigits: '01012345678', phoneLast4: '5678', instructorName: '박준규', instructorIndex: 0, program: '기능 운동', branch: '약수', rowIndex: 5 },
      { name: '전화만', phone: '010-9999-8888' },
      { name: '' },
    ];
    let sourceCalls = 0;
    ctx.phaseBSearchIndexSource_ = function () { sourceCalls += 1; return rows; };
    const first = ctx.phaseBHandleSearchIndex_({});
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.cached, false);
    assert.strictEqual(first.index.length, 2, '이름 없음·중복은 뺀다');
    assert.deepStrictEqual(clone(first.index[0]), {
      id: '12345678',
      suffix8: '12345678',
      name: '김약수',
      phoneLast4: '5678',
      instructorName: '박준규',
      instructorIndex: 0,
      program: '기능 운동',
      branch: '약수',
      rowIndex: 5,
    });
    assert.strictEqual(first.index[0].attend, undefined, '자주 바뀌는 출석 수는 색인에 넣지 않는다');
    assert.strictEqual(first.index[1].id, '99998888', 'suffix8 이 없으면 전화 끝 8자리');
    assert.strictEqual(first.index[1].phoneLast4, '8888');
    const second = ctx.phaseBHandleSearchIndex_({});
    assert.strictEqual(second.cached, true);
    assert.strictEqual(sourceCalls, 1, '10분 캐시 안에서는 명단을 다시 읽지 않는다');
    ctx.phaseBHandleSearchIndex_({ forceRefresh: true });
    assert.strictEqual(sourceCalls, 2, 'forceRefresh 는 새로 만든다');
    cache._clock.now += 600 * 1000 + 1;
    ctx.phaseBHandleSearchIndex_({});
    assert.strictEqual(sourceCalls, 3, '10분이 지나면 다시 만든다');
  }
  {
    const cache = makeScriptCache();
    const ctx = loadPatch(cache);
    const out = ctx.phaseBHandleSearchIndex_({});
    assert.strictEqual(out.ok, false);
    assert.match(out.message, /phaseBLoadSearchIndexRows_/);
  }
  {
    const ctx = loadPatch(makeScriptCache());
    const response = ctx.phaseBJsonResponse_({ ok: true });
    assert.strictEqual(response.getContent(), '{"ok":true}');
  }

  // ── 2) apply/index.html: B1 보드 임베드 소비(100% 하위 호환) ────────────────
  const clientSrc = [
    'var _memberExtrasCache = Object.create(null);',
    extractFunction(html, 'normalizeMemberNameForKey_'),
    extractFunction(html, 'memberKey'),
    extractFunction(html, 'memberExtrasEntry_'),
    extractFunction(html, 'peekNextBookingCache_'),
    extractFunction(html, 'ensureNextBookingCached_'),
    extractFunction(html, 'nextBookingSeedValueFromBoardRow_'),
    extractFunction(html, 'seedNextBookingCacheFromBoard_'),
    extractFunction(html, 'hasScheduledNextBooking_'),
    extractFunction(html, 'syncNextBookingLineFromPicker_'),
    extractFunction(html, 'applyNextBookingApiData_'),
    'this.nextBookingSeedValueFromBoardRow_ = nextBookingSeedValueFromBoardRow_;',
    'this.seedNextBookingCacheFromBoard_ = seedNextBookingCacheFromBoard_;',
    'this.ensureNextBookingCached_ = ensureNextBookingCached_;',
    'this.applyNextBookingApiData_ = applyNextBookingApiData_;',
    'this.syncNextBookingLineFromPicker_ = syncNextBookingLineFromPicker_;',
    'this.memberKey = memberKey;',
    'this.memberExtrasEntry_ = memberExtrasEntry_;',
    'this.peekNextBookingCache_ = peekNextBookingCache_;',
  ].join('\n');

  const apiCalls = [];
  const sandbox = {
    state: { selected: null, nextBooking: null },
    api: async function (payload) {
      apiCalls.push(payload);
      if (payload.action === 'instructorMemberNextBooking') {
        return { ok: true, booking: { ymd: '2027-02-03', timeStr: '11:00', instIdx: 1, display: '2월 3일 (수) 11:00' } };
      }
      return { ok: false };
    },
    stopNextBookingCountdown: function () {},
    renderNextBookingPanel: function () {},
    renderSessionAlimtalkSection: function () {},
    isFutureNextBookingYmd_: function (ymd) { return /^\d{4}-\d{2}-\d{2}$/.test(String(ymd || '')); },
    formatNextBookingDisplayClient_: function (ymd, t) { return ymd + ' ' + t; },
    instructorNameByIndex_: function () { return '박준규'; },
    resetNextBookingState: function (m) {
      sandbox.state.nextBooking = {
        loading: false, fromSchedule: false, ymd: '', timeStr: '', display: '', line: '',
        pickedYmd: '', pickedTime: '', pickedInstIdx: 1, instIdx: 1, instName: '박준규',
        timeSlots: [], scheduleSheetUrl: '', previousBooking: null,
        rescheduleActive: false, replaceExisting: false, familyBookings: [],
        combinedNextBookingLine: '', boardLineOnly: false, boardLine: '', noBookingMessage: '',
      };
    },
    console: console,
  };
  vm.createContext(sandbox);
  vm.runInContext(clientSrc, sandbox);
  const client = sandbox;

  const line = '📅 다음 예약: 1월 2일 (토) 10:00 · 최진옥';
  const fullNextBooking = { ok: true, booking: { ymd: '2027-01-02', timeStr: '10:00', instIdx: 1, display: '1월 2일 (토) 10:00' } };
  const mLine = { suffix8: '11112222', name: '김한줄', instructorIndex: 1, phoneDigits: '01011112222' };
  const mFull = { suffix8: '33334444', name: '김전체', instructorIndex: 1, phoneDigits: '01033334444' };
  const mNone = { suffix8: '55556666', name: '김없음', instructorIndex: 1, phoneDigits: '01055556666' };

  // 2-1) 보드 행에서 캐시 값 만들기
  assert.strictEqual(client.nextBookingSeedValueFromBoardRow_(mNone), null, 'B1 필드가 없으면 null');
  assert.strictEqual(client.nextBookingSeedValueFromBoardRow_({ name: '번호없음', nextBookingLine: line }), null, 'suffix8 없으면 skip');
  assert.strictEqual(client.nextBookingSeedValueFromBoardRow_({ suffix8: '1', nextBooking: { ok: false } }), null, '실패 응답은 seed 안 함');
  assert.strictEqual(client.nextBookingSeedValueFromBoardRow_({ suffix8: '1', nextBooking: fullNextBooking }), fullNextBooking);
  assert.deepStrictEqual(
    clone(client.nextBookingSeedValueFromBoardRow_({ suffix8: '1', nextBookingLine: '  ' + line + '  ' })),
    { ok: true, _fromBoard: true, booking: null, nextBookingLine: line }
  );

  // 2-2) 보드 응답으로 캐시 채우기 → 해당 회원은 API 재조회 없이 즉시 반환
  const boardData = {
    ok: true,
    members: [
      Object.assign({}, mLine, { nextBookingLine: line }),
      Object.assign({}, mFull, { nextBooking: fullNextBooking }),
      Object.assign({}, mNone, { name: '김없음' }),
    ],
  };
  assert.strictEqual(client.seedNextBookingCacheFromBoard_(boardData), 2, '두 명만 채운다');
  const seededLine = await client.ensureNextBookingCached_(Object.assign({}, mLine));
  assert.strictEqual(seededLine._fromBoard, true);
  assert.strictEqual(seededLine.nextBookingLine, line);
  const seededFull = await client.ensureNextBookingCached_(Object.assign({}, mFull));
  assert.strictEqual(seededFull, fullNextBooking, 'nextBooking 객체는 그대로 캐시');
  assert.strictEqual(apiCalls.length, 0, '캐시로 채운 회원은 instructorMemberNextBooking 을 부르지 않는다');

  // 2-3) 캐시에 없는 회원(패치 전 서버 응답)은 기존처럼 API 조회 (하위 호환)
  const fetched = await client.ensureNextBookingCached_(Object.assign({}, mNone));
  assert.strictEqual(apiCalls.length, 1);
  assert.strictEqual(apiCalls[0].action, 'instructorMemberNextBooking');
  assert.strictEqual(fetched.booking.ymd, '2027-02-03');

  // 2-4) 이미 값이 있거나 조회 중이면 보드 seed 가 덮지 않는다
  const entryLine = client.memberExtrasEntry_(mLine);
  entryLine.nextBooking = { ok: true, booking: null, custom: 'kept' };
  assert.strictEqual(client.seedNextBookingCacheFromBoard_({ members: [Object.assign({}, mLine, { nextBookingLine: line })] }), 0);
  assert.strictEqual(client.peekNextBookingCache_(mLine).custom, 'kept');
  const mPending = { suffix8: '77778888', name: '김대기', instructorIndex: 1 };
  const entryPending = client.memberExtrasEntry_(mPending);
  entryPending.nextBookingPromise = Promise.resolve({});
  assert.strictEqual(client.seedNextBookingCacheFromBoard_({ members: [Object.assign({}, mPending, { nextBookingLine: line })] }), 0);
  assert.strictEqual(entryPending.nextBooking, null, '진행 중 조회는 덮지 않는다');

  // 2-5) 한 줄만 있는 캐시를 화면 상태에 반영하고, picker 동기화가 줄을 지우지 않는다
  sandbox.state.selected = mLine;
  sandbox.state.nextBooking = null;
  client.applyNextBookingApiData_(seededLine, mLine);
  const nb = sandbox.state.nextBooking;
  assert.strictEqual(nb.line, line);
  assert.strictEqual(nb.display, '1월 2일 (토) 10:00 · 최진옥');
  assert.strictEqual(nb.boardLineOnly, true);
  assert.strictEqual(nb.loadedKey, client.memberKey(mLine), 'loadedKey 를 채워 재조회·대기 생략');
  client.syncNextBookingLineFromPicker_(nb);
  assert.strictEqual(nb.line, line, 'board 한 줄 유지');
  assert.strictEqual(nb.display, '1월 2일 (토) 10:00 · 최진옥');

  // 2-6) 구조화된 nextBooking(전체) 응답은 기존 동작 그대로
  client.applyNextBookingApiData_(fullNextBooking, mFull);
  const nbFull = sandbox.state.nextBooking;
  assert.strictEqual(nbFull.fromSchedule, true);
  assert.strictEqual(nbFull.ymd, '2027-01-02');
  assert.strictEqual(nbFull.timeStr, '10:00');
  assert.strictEqual(nbFull.boardLineOnly, false);
  assert.ok(nbFull.line.startsWith('📅 다음 예약:'));
  assert.ok(nbFull.previousBooking && nbFull.previousBooking.ymd === '2027-01-02');

  // 2-7) 예약 없음 응답도 기존 그대로
  client.applyNextBookingApiData_({ ok: false, message: '한 달 이내 예약된 일정이 없습니다.' }, mNone);
  assert.strictEqual(sandbox.state.nextBooking.line, '');
  assert.strictEqual(sandbox.state.nextBooking.boardLineOnly, false);

  // 2-8) 보드 반영 함수가 '서버에서 온 보드'에서만 seed 하고, 캐시 보드에서는 하지 않는다
  const applyBoardSrc = extractFunction(html, 'applyBoardPayload_');
  assert.ok(applyBoardSrc.includes('if (!applyOpts.fromCache) seedNextBookingCacheFromBoard_(data);'));

  // 2-9) 검색 클라이언트는 그대로 — 미배포 instructorSearchIndex 액션을 부르지 않는다
  assert.ok(html.includes("action: 'instructorSearchMembers'"), '기본 검색은 기존 액션 유지');
  assert.ok(!html.includes("action: 'instructorSearchIndex'"), '배포 전에는 새 검색 액션을 부르지 않는다');

  console.log('phase-b-compat.test.js 통과');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
