/**
 * B단계 GAS 성능 패치 (B1 · B2 · B3) — 「약수 신청서」 Apps Script용
 *
 * 이 파일은 저장소에만 있습니다. 라이브 웹앱(스크립트 ID
 * 1oGhoObowcEljUJg9wi0YLnnt6WQqOmPO8ED-yd65T7bKH71Zyz4GqxN5, 프로젝트명 「약수 신청서」)에
 * 이 파일 전체를 Code.gs 맨 아래에 붙여 넣고, 아래 연결 지점을 한 줄씩 넣은 뒤
 * [배포 > 웹 앱 > 새 버전으로 배포] 해야 적용됩니다.
 *
 * 이 파일에는 키·비밀값·PIN 이 없습니다. PIN 검사는 기존 doGet/doPost의 기존 검사를
 * 그대로 통과한 뒤에만 아래 함수를 부릅니다. (캐시에 있는 응답을 PIN 검사 없이
 * 돌려주는 일이 없도록, 반드시 PIN 검사 뒤에서 호출하세요.)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 연결 지점 1 — B2: instructorDayBoard 25초 캐시
 * ─────────────────────────────────────────────────────────────────────────────
 *   기존 instructorDayBoard 계산 코드를 함수 하나로 감싼다:
 *     function computeInstructorDayBoard_(body) { ...기존 계산·응답 코드 그대로... }
 *   doGet/doPost의 PIN 검사 통과 뒤 분기에서:
 *     if (action === 'instructorDayBoard') {
 *       var board = phaseBGetCachedBoard_(String(body.date || ''), function () {
 *         return computeInstructorDayBoard_(body);
 *       }, { forceRefresh: body.forceRefresh === true });
 *       return phaseBJsonResponse_(board);   // 프로젝트의 JSON 응답 헬퍼가 있으면 그걸 쓴다
 *     }
 *   - TTL 25초. forceRefresh:true 인 요청은 캐시를 건너뛰고 새로 계산해 다시 저장한다.
 *   - 응답이 100KB를 넘거나 한도를 넘으면 캐시하지 않고 그대로 돌려준다(응답에는 영향 없음).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 연결 지점 2 — B2: 쓰기 성공 직후 캐시 무효화
 * ─────────────────────────────────────────────────────────────────────────────
 *   보드를 바꾸는 쓰기 action이 성공한 직후(응답을 돌려주기 직전)에 넣는다:
 *     phaseBInvalidateBoardCache_();                      // 등록된 모든 날짜 캐시 삭제(가장 안전)
 *     // 또는 날짜를 알면: phaseBInvalidateBoardCache_(ymd);
 *   넣을 곳(성공 분기):
 *     - instructorCompleteSession (출석)
 *     - instructorRetryScheduleSync (스케줄표 반영)
 *     - instructorAddMember (임시 등록)
 *     - submitApplication (신청서 저장 — 같은 스크립트 프로젝트)
 *     - 그 밖에 보드의 회원 줄을 바꾸는 쓰기 action
 *   (무효화를 빠뜨려도 25초 뒤에는 새 보드가 나온다.)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 연결 지점 3 — B3: instructorSearchIndex (검색용 경량 명단, 10분 캐시)
 * ─────────────────────────────────────────────────────────────────────────────
 *   doGet/doPost의 PIN 검사 통과 뒤 분기에서:
 *     if (action === 'instructorSearchIndex') {
 *       return phaseBJsonResponse_(phaseBHandleSearchIndex_(body));
 *     }
 *   그리고 phaseBLoadSearchIndexRows_ 아래에 기존 instructorSearchMembers 가 쓰는
 *   회원 명단 읽기 함수를 한 줄로 연결한다(시트 이름·열은 라이브 Code.gs에만 있어 추측하지 않음):
 *     function phaseBSearchIndexSource_(params) {
 *       return 기존_회원전체목록_();   // [{ suffix8, name, phoneDigits, phoneLast4, instructorName, instructorIndex, program, branch, rowIndex }]
 *     }
 *   응답: { ok:true, cached:true/false, index:[{id, suffix8, name, phoneLast4, instructorName, instructorIndex, program, branch, rowIndex}] }
 *   현재 apply/index.html 검색은 기존 instructorSearchMembers 를 그대로 쓴다(이 액션이
 *   아직 배포되지 않았어도 앱은 그대로 동작한다). 나중에 클라이언트가 이 색인을 받아
 *   로컬 필터링으로 바꿀 때 쓸 수 있게 서버 쪽만 준비해 둔다.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 연결 지점 4 — B1: instructorDayBoard 회원 행에 다음 예약·상세 요약 곁들이기(선택)
 * ─────────────────────────────────────────────────────────────────────────────
 *   기존 instructorDayBoard 의 회원 행을 members 에 넣을 때:
 *     members.push(phaseBEnrichBoardRow_(row, detailSummary, nextBookingLine, nextBooking));
 *   - row: 기존 회원 행 객체(원본은 건드리지 않고 얕은 복사한다)
 *   - detailSummary: 회원 상세 요약(문자열 또는 객체). 없으면 null/'' 을 넘긴다.
 *   - nextBookingLine: '📅 다음 예약: 1월 2일 (토) 10:00 · 최진옥' 같은 한 줄. 없으면 ''.
 *   - nextBooking (선택, 4번째 인자): instructorMemberNextBooking 응답 객체 전체.
 *       있으면 클라이언트가 예약 변경·취소(이전 예약 취소)까지 재조회 없이 처리한다.
 *       없고 nextBookingLine 만 있으면 클라이언트는 그 줄을 보여 주고 조회를 건너뛴다
 *       (이전 예약 취소 체크는 비활성).
 *   행에 붙는 필드 계약:
 *     row.nextBookingLine : string  (있으면 클라이언트가 instructorMemberNextBooking 재조회 생략)
 *     row.nextBooking     : object  (선택: instructorMemberNextBooking 응답과 같은 모양)
 *     row.detailSummary   : string|object (예약: 클라이언트는 아직 읽지 않음)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 정리: 이 파일은 모두 phaseB… 이름을 쓰므로 기존 함수와 충돌하지 않는다.
 * 붙여 넣은 뒤 웹 앱을 [새 버전으로 배포]해야 라이브에 반영된다.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/* phase-b-perf:start */

var PHASE_B_BOARD_CACHE_PREFIX_ = 'phaseB.board.v1:';
var PHASE_B_BOARD_CACHE_TTL_SEC_ = 25;          // 보드 캐시 유효 시간(초)
var PHASE_B_BOARD_CACHE_REGISTRY_KEY_ = 'phaseB.board.v1:__dates';
var PHASE_B_BOARD_CACHE_REGISTRY_TTL_SEC_ = 600;
var PHASE_B_BOARD_CACHE_MAX_DATES_ = 3;         // 스크립트 캐시(500KB)를 아끼려 최근 3날짜만
var PHASE_B_CACHE_CHUNK_CHARS_ = 28000;         // 한글 3바이트/자 기준 약 84KB < CacheService 100KB 한도
var PHASE_B_CACHE_MAX_CHUNKS_ = 5;              // 140,000자까지. 더 크면 캐시를 건너뛴다
var PHASE_B_SEARCH_INDEX_CACHE_KEY_ = 'phaseB.searchIndex.v1';
var PHASE_B_SEARCH_INDEX_TTL_SEC_ = 600;        // 검색 색인 10분

function phaseBJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function phaseBCache_() {
  try {
    if (typeof CacheService === 'undefined' || !CacheService) return null;
    return CacheService.getScriptCache();
  } catch (e) {
    return null;
  }
}

/** 캐시 한 항목의 키들: manifest(:m) + 덩어리(:c0…:cN-1) */
function phaseBChunkKeys_(baseKey) {
  var keys = [baseKey + ':m'];
  var i;
  for (i = 0; i < PHASE_B_CACHE_MAX_CHUNKS_; i++) keys.push(baseKey + ':c' + i);
  return keys;
}

/**
 * CacheService 에서 JSON 값을 읽는다. 없거나 일부 덩어리가 사라졌으면 null.
 * (CacheService 한 항목 100KB 제한 때문에 덩어리로 나눠 저장한다.)
 */
function phaseBReadCachedJson_(cache, baseKey) {
  if (!cache) return null;
  try {
    var metaRaw = cache.get(baseKey + ':m');
    if (!metaRaw) return null;
    var meta = JSON.parse(metaRaw);
    var count = parseInt(meta && meta.n, 10) || 0;
    if (!count || count > PHASE_B_CACHE_MAX_CHUNKS_) return null;
    var keys = [];
    var i;
    for (i = 0; i < count; i++) keys.push(baseKey + ':c' + i);
    var parts = typeof cache.getAll === 'function' ? cache.getAll(keys) : null;
    var text = '';
    for (i = 0; i < count; i++) {
      var part = parts ? parts[keys[i]] : cache.get(keys[i]);
      if (part == null) return null;
      text += part;
    }
    if (meta.length != null && text.length !== Number(meta.length)) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

/** JSON 값을 덩어리로 나눠 저장한다. 너무 크면 캐시하지 않고 false 를 돌려준다. */
function phaseBWriteCachedJson_(cache, baseKey, value, ttlSec) {
  if (!cache) return false;
  var text;
  try {
    text = JSON.stringify(value);
  } catch (e) {
    return false;
  }
  if (text == null) return false;
  var chunkCount = Math.ceil(text.length / PHASE_B_CACHE_CHUNK_CHARS_) || 1;
  if (chunkCount > PHASE_B_CACHE_MAX_CHUNKS_) {
    // 100KB 한도를 넘는 큰 응답: 캐시를 건너뛰고 응답은 그대로 돌려준다.
    phaseBRemoveCachedJson_(cache, baseKey);
    return false;
  }
  var values = {};
  values[baseKey + ':m'] = JSON.stringify({
    n: chunkCount,
    length: text.length,
    savedAt: new Date().toISOString()
  });
  var i;
  for (i = 0; i < chunkCount; i++) {
    values[baseKey + ':c' + i] = text.slice(i * PHASE_B_CACHE_CHUNK_CHARS_, (i + 1) * PHASE_B_CACHE_CHUNK_CHARS_);
  }
  try {
    if (typeof cache.putAll === 'function') cache.putAll(values, ttlSec);
    else Object.keys(values).forEach(function (k) { cache.put(k, values[k], ttlSec); });
    // 예전에 더 길게 저장된 덩어리가 남지 않게 지운다.
    for (i = chunkCount; i < PHASE_B_CACHE_MAX_CHUNKS_; i++) {
      try { cache.remove(baseKey + ':c' + i); } catch (ignore) {}
    }
    return true;
  } catch (e) {
    return false;
  }
}

function phaseBRemoveCachedJson_(cache, baseKey) {
  if (!cache) return;
  try {
    var keys = phaseBChunkKeys_(baseKey);
    if (typeof cache.removeAll === 'function') cache.removeAll(keys);
    else keys.forEach(function (k) { cache.remove(k); });
  } catch (e) {}
}

function phaseBReadBoardDates_(cache) {
  try {
    var raw = cache.get(PHASE_B_BOARD_CACHE_REGISTRY_KEY_);
    var list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.map(String) : [];
  } catch (e) {
    return [];
  }
}

function phaseBWriteBoardDates_(cache, dates) {
  try {
    cache.put(PHASE_B_BOARD_CACHE_REGISTRY_KEY_, JSON.stringify(dates), PHASE_B_BOARD_CACHE_REGISTRY_TTL_SEC_);
  } catch (e) {}
}

function phaseBRememberBoardDate_(cache, dateKey) {
  var dates = phaseBReadBoardDates_(cache).filter(function (d) { return d !== dateKey; });
  dates.push(dateKey);
  while (dates.length > PHASE_B_BOARD_CACHE_MAX_DATES_) {
    var old = dates.shift();
    phaseBRemoveCachedJson_(cache, PHASE_B_BOARD_CACHE_PREFIX_ + old);
  }
  phaseBWriteBoardDates_(cache, dates);
}

/**
 * B2 — instructorDayBoard 응답을 25초 캐시한다.
 * @param {string} dateKey  보드 기준 날짜 ('YYYY-MM-DD')
 * @param {function} computeFn  캐시에 없을 때만 실행할 기존 계산 함수
 * @param {{forceRefresh?: boolean}} [opts]  forceRefresh:true 면 캐시를 건너뛰고 새로 계산
 * @return {Object} 기존 instructorDayBoard 응답 객체 그대로
 *
 * - ok:false · needPin:true · offline:true 응답은 캐시하지 않는다.
 * - 응답이 너무 커서 한도(약 140,000자)를 넘으면 캐시 없이 그대로 돌려준다.
 * - 반드시 PIN 검사를 통과한 뒤에 호출한다.
 */
function phaseBGetCachedBoard_(dateKey, computeFn, opts) {
  opts = opts || {};
  var key = String(dateKey || '').trim();
  if (!key || typeof computeFn !== 'function') return computeFn();
  var cache = phaseBCache_();
  var baseKey = PHASE_B_BOARD_CACHE_PREFIX_ + key;
  if (cache && !opts.forceRefresh) {
    var hit = phaseBReadCachedJson_(cache, baseKey);
    if (hit !== null) return hit;
  }
  var result = computeFn();
  var cacheable = result != null && result.ok !== false && result.needPin !== true && !result.offline;
  if (cache && cacheable) {
    if (phaseBWriteCachedJson_(cache, baseKey, result, PHASE_B_BOARD_CACHE_TTL_SEC_)) {
      phaseBRememberBoardDate_(cache, key);
    }
  }
  return result;
}

/**
 * B2 — 보드 캐시를 지운다. 쓰기 action(출석·스케줄 반영·임시 등록·신청 저장 등) 성공 직후 호출.
 * @param {string} [dateKey]  비우면 이 스크립트가 기억한 모든 날짜 캐시를 지운다.
 * @return {number} 지운 날짜 캐시 개수
 */
function phaseBInvalidateBoardCache_(dateKey) {
  var cache = phaseBCache_();
  if (!cache) return 0;
  var dates;
  if (dateKey) {
    var key = String(dateKey).trim();
    dates = [key];
    if (cache) phaseBWriteBoardDates_(cache, phaseBReadBoardDates_(cache).filter(function (d) { return d !== key; }));
  } else {
    dates = phaseBReadBoardDates_(cache);
    try { cache.remove(PHASE_B_BOARD_CACHE_REGISTRY_KEY_); } catch (ignore) {}
  }
  var i;
  for (i = 0; i < dates.length; i++) {
    phaseBRemoveCachedJson_(cache, PHASE_B_BOARD_CACHE_PREFIX_ + dates[i]);
  }
  return dates.length;
}

/**
 * B1 — 보드 회원 행 하나에 detailSummary / nextBookingLine / nextBooking 을 선택적으로 붙인다.
 * 원본 row 는 바꾸지 않고 얕은 복사본을 돌려준다. 값이 없으면 그 필드는 넣지 않는다.
 * (계약은 파일 맨 위 "연결 지점 4" 참고)
 */
function phaseBEnrichBoardRow_(row, detailSummary, nextBookingLine, nextBooking) {
  var out = {};
  if (row && typeof row === 'object') {
    Object.keys(row).forEach(function (k) { out[k] = row[k]; });
  }
  if (detailSummary != null && detailSummary !== '') {
    if (typeof detailSummary === 'string') {
      var summary = detailSummary.trim();
      if (summary) out.detailSummary = summary;
    } else {
      out.detailSummary = detailSummary;
    }
  }
  var line = nextBookingLine == null ? '' : String(nextBookingLine).trim();
  if (line) out.nextBookingLine = line;
  if (nextBooking && typeof nextBooking === 'object') out.nextBooking = nextBooking;
  return out;
}

/**
 * B3 — 검색 색인 한 항목. 기존 회원 행에서 필요한 최소 필드만 남긴다.
 * (출석·잔여 회차처럼 자주 바뀌는 값은 색인에 넣지 않는다. 회원을 고르면
 *  기존 instructorMemberDetail 이 최신 값으로 채운다.)
 */
function phaseBSearchIndexEntry_(row) {
  if (!row || typeof row !== 'object') return null;
  var name = String(row.name || '').trim();
  if (!name) return null;
  var phoneDigits = String(row.phoneDigits || row.phone || '').replace(/\D/g, '');
  var suffix8 = String(row.suffix8 || row.phoneSuffix8 || '').replace(/\D/g, '').slice(-8);
  if (suffix8.length !== 8 && phoneDigits.length >= 8) suffix8 = phoneDigits.slice(-8);
  var phoneLast4 = String(row.phoneLast4 || '').replace(/\D/g, '').slice(-4);
  if (phoneLast4.length !== 4) phoneLast4 = (phoneDigits || suffix8).slice(-4);
  var instIdx = row.instructorIndex;
  if (instIdx === '' || typeof instIdx === 'undefined') instIdx = null;
  return {
    id: suffix8 || String(row.rowIndex != null ? row.rowIndex : (row.id != null ? row.id : '')),
    suffix8: suffix8,
    name: name,
    phoneLast4: phoneLast4,
    instructorName: String(row.instructorName || '').trim(),
    instructorIndex: instIdx,
    program: String(row.program || '').trim(),
    branch: String(row.branch || '').trim(),
    rowIndex: row.rowIndex != null ? row.rowIndex : null
  };
}

function phaseBNormalizeSearchIndex_(rows) {
  var list = Array.isArray(rows) ? rows : [];
  var out = [];
  var seen = {};
  var i;
  for (i = 0; i < list.length; i++) {
    var entry = phaseBSearchIndexEntry_(list[i]);
    if (!entry) continue;
    var dedupe = entry.id + '|' + entry.name;
    if (seen[dedupe]) continue;
    seen[dedupe] = true;
    out.push(entry);
  }
  return out;
}

/**
 * [배포할 때 한 줄 연결] 기존 instructorSearchMembers 가 쓰는 회원 명단 읽기를 부른다.
 * 전역 함수 phaseBSearchIndexSource_(params) 가 있으면 그쪽을 먼저 쓴다.
 * 반환: [{ suffix8, name, phoneDigits, phoneLast4, instructorName, instructorIndex, program, branch, rowIndex }]
 * 시트 이름·열 위치는 라이브 Code.gs 에만 있어 여기서 추측하지 않는다.
 */
function phaseBLoadSearchIndexRows_(params) {
  if (typeof phaseBSearchIndexSource_ === 'function') return phaseBSearchIndexSource_(params);
  throw new Error('instructorSearchIndex: phaseBLoadSearchIndexRows_ 에 회원 명단 읽기를 연결해 주세요.');
}

/**
 * B3 — action 'instructorSearchIndex' 처리.
 * 응답: { ok:true, cached:boolean, index:[{id, suffix8, name, phoneLast4, instructorName, instructorIndex, program, branch, rowIndex}] }
 * 색인은 CacheService 에 10분 저장한다. forceRefresh:true 면 새로 만든다.
 * 반드시 PIN 검사를 통과한 뒤에 호출한다.
 */
function phaseBHandleSearchIndex_(params) {
  params = params || {};
  var cache = phaseBCache_();
  var baseKey = PHASE_B_SEARCH_INDEX_CACHE_KEY_;
  if (cache && !params.forceRefresh) {
    var hit = phaseBReadCachedJson_(cache, baseKey);
    if (hit && Array.isArray(hit.index)) return { ok: true, cached: true, index: hit.index };
  }
  var rows;
  try {
    rows = phaseBLoadSearchIndexRows_(params);
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err || '검색 색인을 만들지 못했습니다.') };
  }
  var index = phaseBNormalizeSearchIndex_(rows);
  if (cache) phaseBWriteCachedJson_(cache, baseKey, { index: index }, PHASE_B_SEARCH_INDEX_TTL_SEC_);
  return { ok: true, cached: false, index: index };
}

/* phase-b-perf:end */
