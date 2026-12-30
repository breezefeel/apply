'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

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

(async function () {
  // 1) A3: preferPost === true 이면 GET 가능한 본문이어도 POST로 보낸다
  assert.ok(
    html.includes('var usePost = opts.forcePost === true || opts.preferPost === true || !canGet;'),
    'api()가 preferPost를 존중해야 한다'
  );
  const apiSrc = extractFunction(html, 'api');
  const apiSandbox = {
    state: { pin: '0000' },
    AbortController: AbortController,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    location: { protocol: 'https:' },
    apiCalls: [],
    apiCanUseGet_: function () { return true; },
    isUnknownActionResponse_: function () { return false; },
    isHttp404Response_: function () { return false; },
    apiFetchJson_: async function (method, body) {
      apiSandbox.apiCalls.push({ method: method, body: body });
      return { ok: true };
    },
  };
  vm.runInNewContext(apiSrc + '\nthis.api = api;', apiSandbox);
  apiSandbox.apiCalls.length = 0;
  await apiSandbox.api({ action: 'instructorCompleteSession' }, { preferPost: true });
  assert.strictEqual(apiSandbox.apiCalls[0].method, 'POST', 'preferPost는 POST를 써야 한다');
  apiSandbox.apiCalls.length = 0;
  await apiSandbox.api({ action: 'instructorCompleteSession' }, {});
  assert.strictEqual(apiSandbox.apiCalls[0].method, 'GET', 'preferPost 없는 조회는 GET 유지');
  apiSandbox.apiCalls.length = 0;
  await apiSandbox.api({ action: 'instructorCompleteSession' }, { forcePost: true });
  assert.strictEqual(apiSandbox.apiCalls[0].method, 'POST', 'forcePost는 POST 유지');

  // 2) A1: 출석 전 다음예약 대기는 최대 1.5초로 제한
  const capMatch = html.match(/var NEXT_BOOKING_PRE_ATTEND_MAX_WAIT_MS = (\d+);/);
  assert.ok(capMatch, '출석 전 다음예약 대기 상한 상수');
  assert.ok(Number(capMatch[1]) > 0 && Number(capMatch[1]) <= 1500, '상한은 1.5초 이하');
  const refreshNbSrc = extractFunction(html, 'refreshNextBookingBeforeAttendAlimtalk_');
  assert.ok(refreshNbSrc.includes('Promise.race('), '대기는 Promise.race로 상한을 둔다');
  assert.ok(refreshNbSrc.includes('NEXT_BOOKING_PRE_ATTEND_MAX_WAIT_MS'), '상한 상수를 사용');

  let releaseFetch = null;
  const nbWaitSandbox = {
    NEXT_BOOKING_PRE_ATTEND_MAX_WAIT_MS: Number(capMatch[1]),
    Promise: Promise,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    state: { nextBooking: { loadedKey: '', loading: false } },
    memberKey: function () { return 'k1'; },
    onNextBookingInputChange: function () {},
    userPickedNewNextBooking_: function () { return false; },
    fetchNextBookingForMember_: function () {
      return new Promise(function (resolve) { releaseFetch = resolve; });
    },
  };
  vm.runInNewContext(refreshNbSrc + '\nthis.refreshNextBookingBeforeAttendAlimtalk_ = refreshNextBookingBeforeAttendAlimtalk_;', nbWaitSandbox);
  const t0 = Date.now();
  await nbWaitSandbox.refreshNextBookingBeforeAttendAlimtalk_({ suffix8: '00000000', name: '회원' });
  const waited = Date.now() - t0;
  assert.ok(waited >= Number(capMatch[1]) - 100 && waited < 3000, '오래 걸리는 조회를 오래 기다리지 않는다: ' + waited + 'ms');
  assert.ok(typeof releaseFetch === 'function', '진행 중 조회는 계속 진행');
  assert.ok(!refreshNbSrc.includes('await fetchNextBookingForMember_(m);'), '무제한 await 제거');

  // 출석 전 알림톡 문구에 '불러오는 중…' 안내가 섞이지 않도록 가드
  assert.ok(html.includes("state.nextBooking && state.nextBooking.loading ? '' : getNextBookingAlimtalkLine()"));
  assert.ok(html.includes('nextAlimtalkLine && !payload.bookNextSchedule && !(state.nextBooking && state.nextBooking.loading)'));

  // 3) A2-1: 출석 응답의 다음 예약 줄이 지금 화면과 같으면 재조회 생략
  const applyResultSrc = extractFunction(html, 'applyCompleteSessionResult');
  assert.ok(applyResultSrc.includes('data.nextBookingLine'), '출석 응답의 다음 예약 줄 확인');
  assert.ok(applyResultSrc.includes('nbUnchanged'), '변경 없음 판정');
  assert.ok(
    applyResultSrc.includes('!data.nextBookingBooked && !data.nextBookingCancelled') &&
      applyResultSrc.includes('respNbLine === nbLineNow'),
    '예약 변경이 없고 줄이 같을 때만 생략'
  );
  assert.ok(/if \(!nbUnchanged\) \{[\s\S]*?fetchNextBookingForMember_\(m\);/.test(applyResultSrc), '변경 시에만 재조회');
  // 강제 재조회면 출석 전의 진행 중 조회를 기다리지 않고 새로 보낸다
  assert.ok(html.includes('var forceReloadPending = !!(state.nextBooking && state.nextBooking.forceReload);'));
  assert.ok(html.includes('if (_nextBookingInflight && _nextBookingInflight.promise === run)'));

  // 4) A2-2: 출석 완료 후 미리불러오기 쿨다운
  const cdMatch = html.match(/var ATTEND_PREFETCH_COOLDOWN_MS = (\d+);/);
  assert.ok(cdMatch, '미리불러오기 쿨다운 상수');
  assert.ok(Number(cdMatch[1]) >= 10000 && Number(cdMatch[1]) <= 20000, '쿨다운 10~20초');
  const waitStart = html.indexOf('async function waitWhileAttendBusy_');
  const waitSrc = html.slice(waitStart, html.indexOf('async function prefetchTodayMemberExtras_', waitStart));
  assert.ok(waitSrc.includes('_attendPrefetchCooldownUntil'), '대기 루프가 쿨다운을 확인');
  assert.ok(/_completeSessionInFlight \|\| state\.attendProcessing \|\| _scheduleSyncAutoBusy_/.test(waitSrc), '기존 바쁨 조건 유지');
  const showResultSrc = extractFunction(html, 'showAttendResult');
  assert.ok(showResultSrc.includes('markAttendPrefetchCooldown_()'), '출석 결과 표시 때 쿨다운 시작');
  const cancelSrc = extractFunction(html, 'cancelAttendProcessing_');
  assert.ok(cancelSrc.includes('markAttendPrefetchCooldown_()'), '출석 중단 때도 쿨다운 시작');

  // 5) A4: 검색 취소·캐시
  const ttlMatch = html.match(/var MEMBER_SEARCH_CACHE_TTL_MS = ([^;]+);/);
  assert.ok(ttlMatch, '검색 캐시 TTL 상수');
  assert.strictEqual(ttlMatch[1].replace(/\s+/g, ''), '2*60*1000', '검색 캐시 TTL 2분');
  const runSearchSrc = extractFunction(html, 'runMemberSearch_');
  assert.ok(runSearchSrc.includes('abortMemberSearch_()'), '이전 검색 취소');
  assert.ok(runSearchSrc.includes('AbortController'), 'AbortController 사용');
  assert.ok(runSearchSrc.includes('signal: controller ? controller.signal : undefined'), 'api에 취소 신호 전달');
  assert.ok(runSearchSrc.includes('getCachedMemberSearch_(query)'), '캐시 먼저 확인');
  assert.ok(runSearchSrc.includes('saveCachedMemberSearch_(query'), '성공 결과 캐시 저장');
  assert.ok(runSearchSrc.includes('data && data.aborted'), '취소 응답은 무시');
  const onInputSrc = extractFunction(html, 'onMemberSearchInput');
  assert.ok(onInputSrc.includes('abortMemberSearch_()'), '입력 비웠을 때도 취소');

  let fakeNow = 1000000;
  const lsStore = {};
  const searchSandbox = {
    MEMBER_SEARCH_CACHE_LS_KEY: 'rmMemberSearchCacheV1',
    MEMBER_SEARCH_CACHE_TTL_MS: 2 * 60 * 1000,
    MEMBER_SEARCH_CACHE_MAX: 20,
    _memberSearchAbort: null,
    boardDateYmd_: function () { return '2026-12-30'; },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null; },
      setItem: function (k, v) { lsStore[k] = String(v); },
    },
    Date: { now: function () { return fakeNow; } },
    _aborted: 0,
  };
  vm.runInNewContext(
    [
      extractFunction(html, 'abortMemberSearch_'),
      extractFunction(html, 'memberSearchCacheKey_'),
      extractFunction(html, 'readMemberSearchCache_'),
      extractFunction(html, 'getCachedMemberSearch_'),
      extractFunction(html, 'saveCachedMemberSearch_'),
      'this.abortMemberSearch_ = abortMemberSearch_;',
      'this.getCachedMemberSearch_ = getCachedMemberSearch_;',
      'this.saveCachedMemberSearch_ = saveCachedMemberSearch_;',
    ].join('\n'),
    searchSandbox
  );
  searchSandbox._memberSearchAbort = { abort: function () { searchSandbox._aborted += 1; } };
  searchSandbox.abortMemberSearch_();
  assert.strictEqual(searchSandbox._aborted, 1, 'abort 호출');
  assert.strictEqual(searchSandbox._memberSearchAbort, null, 'abort 후 참조 제거');

  searchSandbox.saveCachedMemberSearch_('홍길동', [{ name: '홍길동', suffix8: '00000000' }], true);
  const hit = searchSandbox.getCachedMemberSearch_(' 홍길동 ');
  assert.ok(hit && hit.results.length === 1 && hit.results[0].name === '홍길동' && hit.truncated === true, '같은 검색어 캐시 히트');
  assert.strictEqual(searchSandbox.getCachedMemberSearch_('다른이름'), null, '다른 검색어는 미스');
  fakeNow += 2 * 60 * 1000;
  assert.ok(searchSandbox.getCachedMemberSearch_('홍길동'), 'TTL 경계까지 유효');
  fakeNow += 1;
  assert.strictEqual(searchSandbox.getCachedMemberSearch_('홍길동'), null, 'TTL 지나면 만료');

  // 6) A7: 회원등록 폼은 캐시된 상세를 재사용
  const openFormSrc = extractFunction(html, 'openApplicationForm_');
  assert.ok(openFormSrc.includes('peekMemberDetailCache_(m)'), '캐시된 회원 상세 재사용');
  assert.ok(
    openFormSrc.indexOf('peekMemberDetailCache_(m)') < openFormSrc.indexOf("action: 'instructorMemberDetail'"),
    '캐시 확인이 상세 재조회보다 먼저'
  );

  console.log('phase-a-frontend.test.js 통과');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
