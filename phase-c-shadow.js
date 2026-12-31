/* Phase C-1 섀도 읽기(보드) 비교 + C-2 rpc 빠른 읽기 + write=rpc 쓰기 헬퍼.
   - C-1(shadow): GAS instructorDayBoard 응답이 화면에 반영된 "뒤"에, Supabase instructor-gateway 의
     같은 조회 결과를 병렬로 받아 집계만 비교·기록한다. (화면·흐름은 GAS 그대로)
   - C-2(rpc): 플래그 board === 'rpc' 이고 세션에 PIN 이 있으면, GAS 대신 instructor-gateway 로
     보드를 먼저 읽어(4초 타임아웃) 그대로 돌려준다. 조금이라도 실패하면 조용히 null 을 돌려주고
     호출부(loadBoard)가 즉시 기존 GAS 로 폴백한다.
   - write=rpc(쓰기 전환): 플래그 write === 'rpc' 이고 세션에 PIN 이 있으면, instructor-gateway 가 실제로
     구현한 강사 쓰기 액션(출석 instructorCompleteSession · 복구 replay instructorCompleteSessionRecover ·
     스케줄 재반영 no-op instructorRetryScheduleSync)만 게이트웨이로 보낸다. 그 밖의 쓰기·관리 액션은
     100% 기존 GAS 그대로다. 라우팅된 쓰기는 실패해도 GAS 로 폴백하지 않는다(이중 출석 방지).
     legacy(현재 라이브)에서는 어떤 쓰기 요청도 건드리지 않는다(항상 null → 기존 GAS 경로).
   - 절대 하지 않는 것: UI 변경, 예외 전파, 개인정보 기록.
   - 기록에는 이름·전화·메모를 남기지 않고 집계값(행 수·액션 이름·오류 코드 등)만 남긴다.
   - 플래그(rpc_public_flags)는 페이지 세션당 1회만 조회해 캐시하고, 실패/3초 초과 시 legacy 로 동작한다.
   - 게이트웨이 요청 헤더는 CORS 허용 목록(content-type, x-instructor-pin)만 사용한다. */
(function (root) {
  'use strict';

  var GATEWAY_URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co/functions/v1/instructor-gateway';
  var FLAGS_URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co/rest/v1/rpc/rpc_public_flags';
  var SUPABASE_ANON_KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var PIN_KEY = 'real_instructor_pin_v1';
  var FLAGS_TIMEOUT_MS = 3000;
  var SHADOW_TIMEOUT_MS = 10000;
  var RPC_TIMEOUT_MS = 4000;
  var RPC_FLAGS_WAIT_MS = 300;
  var WRITE_RPC_TIMEOUT_MS = 15000;
  // instructor-gateway/index.ts 가 실제로 구현한 쓰기 액션만 라우팅한다(그 밖은 100% GAS).
  var WRITE_RPC_ACTIONS = {
    instructorCompleteSession: true,
    instructorCompleteSessionRecover: true,
    instructorRetryScheduleSync: true
  };
  var LOG_KEY = '__phaseCShadowLog';
  var LOG_MAX = 20;
  var FALLBACK_FLAGS = { board: 'legacy', write: 'legacy' };

  var flagsPromise = null;
  var flagsResolved = false;

  function nowMs_() {
    try {
      if (root.performance && typeof root.performance.now === 'function') {
        return root.performance.now();
      }
    } catch (e) {}
    return Date.now();
  }

  function normalizeDate_(value) {
    var s = String(value || '').trim();
    var m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
    if (!m) return '';
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  function normalizePin_(value) {
    try {
      return String(value == null ? '' : value).trim();
    } catch (e) {
      return '';
    }
  }

  // 세션에 기억된 PIN 우선, 세션 저장소가 비어 있거나 막혀 있으면(iOS·인앱 브라우저 제한 등)
  // 호출부가 넘긴 PIN(payload.pin·opts.pin)으로 fallback. PIN 은 오직 x-instructor-pin 헤더로만 보낸다.
  function readPin_(fallbackPin) {
    try {
      var ss = root.sessionStorage;
      if (ss && typeof ss.getItem === 'function') {
        var stored = normalizePin_(ss.getItem(PIN_KEY));
        if (stored) return stored;
      }
    } catch (e) {}
    return normalizePin_(fallbackPin);
  }

  function safeError_(err) {
    var text = err && err.message ? err.message : (err == null ? 'error' : String(err));
    return String(text).replace(/\s+/g, ' ').trim().slice(0, 60) || 'error';
  }

  function serverErrorCode_(data) {
    if (!data || typeof data !== 'object') return 'not_ok';
    var text = data.code || data.message || 'not_ok';
    return String(text).replace(/\s+/g, ' ').trim().slice(0, 60) || 'not_ok';
  }

  // ---- 플래그: 페이지 세션당 1회 조회, 실패·시간 초과는 legacy 로 fail-silent ----------
  function getFlags() {
    if (!flagsPromise) {
      flagsPromise = fetchFlagsOnce_();
    }
    return flagsPromise;
  }

  function fetchFlagsOnce_() {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        flagsResolved = true;
        resolve(value);
      }
      var ctrl = (typeof root.AbortController === 'function') ? new root.AbortController() : null;
      var timer = null;
      try {
        timer = setTimeout(function () {
          try { if (ctrl) ctrl.abort(); } catch (e) {}
          finish(FALLBACK_FLAGS);
        }, FLAGS_TIMEOUT_MS);
      } catch (e) {
        finish(FALLBACK_FLAGS);
        return;
      }
      try {
        fetch(FLAGS_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            apikey: SUPABASE_ANON_KEY,
            authorization: 'Bearer ' + SUPABASE_ANON_KEY
          },
          body: '{}',
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
          return res && typeof res.json === 'function' ? res.json() : null;
        }).then(function (data) {
          clearTimeout(timer);
          var mode = data && data.phase_c_mode;
          var board = mode && typeof mode.board === 'string' ? mode.board : 'legacy';
          var write = mode && typeof mode.write === 'string' ? mode.write : 'legacy';
          finish({ board: board, write: write });
        }).catch(function () {
          clearTimeout(timer);
          finish(FALLBACK_FLAGS);
        });
      } catch (e) {
        clearTimeout(timer);
        finish(FALLBACK_FLAGS);
      }
    });
  }

  // ---- 비교: 회원 데이터는 메모리에서만 대조하고 집계값만 밖으로 낸다 -----------------
  function memberList_(data) {
    return (data && Array.isArray(data.members)) ? data.members : [];
  }

  function isMemberRow_(m) {
    var s8 = String((m && m.suffix8) || '').replace(/\D/g, '');
    return s8.length === 8;
  }

  function countMemberRows_(list) {
    var n = 0;
    for (var i = 0; i < list.length; i += 1) {
      if (isMemberRow_(list[i])) n += 1;
    }
    return n;
  }

  function memberRowKey_(m) {
    return [
      String((m && m.suffix8) || '').replace(/\D/g, ''),
      String((m && m.name) || '').trim(),
      String((m && m.time) || '').trim(),
      String((m && m.instructorIndex) == null ? '' : m.instructorIndex)
    ].join('|');
  }

  function indexMembers_(list) {
    var map = {};
    for (var i = 0; i < list.length; i += 1) {
      var base = memberRowKey_(list[i]);
      var key = base;
      var n = 1;
      while (Object.prototype.hasOwnProperty.call(map, key)) {
        n += 1;
        key = base + '#' + n;
      }
      map[key] = list[i];
    }
    return map;
  }

  function compareBoards(gasData, sbData) {
    var gasMembers = memberList_(gasData);
    var sbMembers = memberList_(sbData);
    var gasRows = gasMembers.length;
    var sbRows = sbMembers.length;
    var gasMemberRows = countMemberRows_(gasMembers);
    var sbMemberRows = countMemberRows_(sbMembers);
    var gasMap = indexMembers_(gasMembers);
    var sbMap = indexMembers_(sbMembers);
    var gasKeys = Object.keys(gasMap);
    var sbKeys = Object.keys(sbMap);
    var union = {};
    var i;
    for (i = 0; i < gasKeys.length; i += 1) union[gasKeys[i]] = true;
    for (i = 0; i < sbKeys.length; i += 1) union[sbKeys[i]] = true;
    var unionKeys = Object.keys(union);
    var attendedDiff = 0;
    for (i = 0; i < unionKeys.length; i += 1) {
      var a = gasMap[unionKeys[i]];
      var b = sbMap[unionKeys[i]];
      if (!a || !b) continue;
      if (!!a.attendedToday !== !!b.attendedToday || !!a.absentToday !== !!b.absentToday) {
        attendedDiff += 1;
      }
    }
    var match = gasRows === sbRows &&
      gasMemberRows === sbMemberRows &&
      attendedDiff === 0 &&
      gasKeys.length === unionKeys.length &&
      sbKeys.length === unionKeys.length;
    return {
      gasRows: gasRows,
      sbRows: sbRows,
      gasMemberRows: gasMemberRows,
      sbMemberRows: sbMemberRows,
      attendedDiff: attendedDiff,
      match: match
    };
  }

  // ---- 게이트웨이 조회(POST, 읽기 전용) -----------------------------------------------
  function fetchShadowBoard_(date, pin) {
    return new Promise(function (resolve) {
      var settled = false;
      function done(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }
      var ctrl = (typeof root.AbortController === 'function') ? new root.AbortController() : null;
      var timer = null;
      try {
        timer = setTimeout(function () {
          try { if (ctrl) ctrl.abort(); } catch (e) {}
          done({ ok: false, status: 0, error: 'timeout', data: null });
        }, SHADOW_TIMEOUT_MS);
      } catch (e) {
        done({ ok: false, status: 0, error: 'timer_error', data: null });
        return;
      }
      try {
        fetch(GATEWAY_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-instructor-pin': pin
          },
          body: JSON.stringify({ action: 'instructorDayBoard', date: date }),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
          var status = (res && typeof res.status === 'number') ? res.status : 0;
          var bodyPromise = (res && typeof res.json === 'function') ? res.json() : Promise.resolve(null);
          return bodyPromise.then(function (data) {
            clearTimeout(timer);
            if (!res || !res.ok) {
              done({ ok: false, status: status, error: 'HTTP ' + status, data: null });
              return;
            }
            if (!data || typeof data !== 'object' || data.ok !== true) {
              done({ ok: false, status: status, error: serverErrorCode_(data), data: null });
              return;
            }
            done({ ok: true, status: status, error: null, data: data });
          }, function () {
            clearTimeout(timer);
            done({ ok: false, status: status, error: 'invalid_json', data: null });
          });
        }).catch(function (err) {
          clearTimeout(timer);
          done({ ok: false, status: 0, error: safeError_(err), data: null });
        });
      } catch (e) {
        clearTimeout(timer);
        done({ ok: false, status: 0, error: safeError_(e), data: null });
      }
    });
  }

  function record_(summary) {
    try {
      var log = root[LOG_KEY];
      if (!Array.isArray(log)) {
        log = [];
        root[LOG_KEY] = log;
      }
      log.push(summary);
      while (log.length > LOG_MAX) log.shift();
      if (root.console && typeof root.console.debug === 'function') {
        root.console.debug('[phase-c shadow]', summary);
      }
    } catch (e) {}
    return summary;
  }

  // ---- C-2 rpc 빠른 읽기 --------------------------------------------------------------
  // 플래그가 아직 안 왔으면 짧게(RPC_FLAGS_WAIT_MS)만 기다린다. legacy/shadow 흐름을 늦추지 않고,
  // 기다려도 안 오면 이번 로드는 GAS 로 가고 플래그 요청은 계속 진행되어 다음 로드부터 rpc 를 쓴다.
  function getFlagsForLoad_() {
    if (flagsResolved) return getFlags();
    return new Promise(function (resolve) {
      var done = false;
      var timer = null;
      function finish(value) {
        if (done) return;
        done = true;
        if (timer != null) {
          try { clearTimeout(timer); } catch (e) {}
          timer = null;
        }
        resolve(value);
      }
      try {
        timer = setTimeout(function () { finish(FALLBACK_FLAGS); }, RPC_FLAGS_WAIT_MS);
      } catch (e) {
        finish(FALLBACK_FLAGS);
        return;
      }
      getFlags().then(function (flags) {
        finish(flags || FALLBACK_FLAGS);
      }, function () {
        finish(FALLBACK_FLAGS);
      });
    });
  }

  function recordRpc_(date, rpcMs, rows, ok, status, error) {
    var summary = {
      mode: 'rpc',
      date: date,
      rpcMs: rpcMs,
      rows: rows,
      ok: !!ok,
      status: status == null ? null : status,
      error: error || null
    };
    try {
      var log = root[LOG_KEY];
      if (!Array.isArray(log)) {
        log = [];
        root[LOG_KEY] = log;
      }
      log.push(summary);
      while (log.length > LOG_MAX) log.shift();
      if (root.console && typeof root.console.debug === 'function') {
        root.console.debug('[phase-c rpc]', summary);
      }
    } catch (e) {}
    return summary;
  }

  // 게이트웨이 조회(POST, 읽기 전용) — 4초 타임아웃, 외부 signal 로도 중단 가능
  function fetchRpcBoard_(date, pin, externalSignal) {
    return new Promise(function (resolve) {
      var settled = false;
      var ctrl = (typeof root.AbortController === 'function') ? new root.AbortController() : null;
      var timer = null;

      function cleanup() {
        if (timer != null) {
          try { clearTimeout(timer); } catch (e) {}
          timer = null;
        }
        if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
          try { externalSignal.removeEventListener('abort', onAbort); } catch (e) {}
        }
      }

      function done(result) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      }

      function onAbort() {
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        done({ ok: false, status: 0, error: 'aborted', data: null });
      }

      if (externalSignal && externalSignal.aborted) {
        done({ ok: false, status: 0, error: 'aborted', data: null });
        return;
      }
      try {
        if (externalSignal && typeof externalSignal.addEventListener === 'function') {
          externalSignal.addEventListener('abort', onAbort, { once: true });
        }
        timer = setTimeout(function () {
          try { if (ctrl) ctrl.abort(); } catch (e) {}
          done({ ok: false, status: 0, error: 'timeout', data: null });
        }, RPC_TIMEOUT_MS);
      } catch (e) {
        done({ ok: false, status: 0, error: 'timer_error', data: null });
        return;
      }
      try {
        fetch(GATEWAY_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-instructor-pin': pin
          },
          body: JSON.stringify({ action: 'instructorDayBoard', date: date }),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
          var status = (res && typeof res.status === 'number') ? res.status : 0;
          var bodyPromise = (res && typeof res.json === 'function') ? res.json() : Promise.resolve(null);
          return bodyPromise.then(function (data) {
            if (!res || !res.ok || status !== 200) {
              done({ ok: false, status: status, error: 'HTTP ' + status, data: null });
              return;
            }
            if (!data || typeof data !== 'object' || data.ok !== true) {
              done({ ok: false, status: status, error: serverErrorCode_(data), data: null });
              return;
            }
            if (!Array.isArray(data.members)) {
              done({ ok: false, status: status, error: 'invalid_members', data: null });
              return;
            }
            var respDate = normalizeDate_(data.date);
            if (respDate && respDate !== date) {
              done({ ok: false, status: status, error: 'date_mismatch', data: null });
              return;
            }
            done({ ok: true, status: 200, error: null, data: data });
          }, function () {
            done({ ok: false, status: status, error: 'invalid_json', data: null });
          });
        }).catch(function (err) {
          done({ ok: false, status: 0, error: safeError_(err), data: null });
        });
      } catch (e) {
        done({ ok: false, status: 0, error: safeError_(e), data: null });
      }
    });
  }

  /**
   * 플래그 board === 'rpc' 이고 세션 PIN 이 있을 때만 게이트웨이에서 보드를 읽는다.
   * 성공(HTTP 200 + ok:true + members 배열)이면 보드 데이터를 그대로, 그 밖의 모든 경우
   * (플래그 아님·PIN 없음·네트워크 오류·타임아웃·ok:false·needPin·HTTP != 200)는
   * 조용히 null 을 돌려준다 → 호출부가 기존 GAS fetchInstructorDayBoard_ 로 즉시 폴백.
   * 절대 throw 하지 않는다.
   */
  function fetchBoardRpc(date, opts) {
    opts = opts || {};
    try {
      var ymd = normalizeDate_(date);
      if (!ymd) return Promise.resolve(null);
      return getFlagsForLoad_().then(function (flags) {
        if (!flags || flags.board !== 'rpc') return null; // legacy/shadow: 손대지 않음
        var pin = readPin_(opts.pin);
        if (!pin) {
          recordRpc_(ymd, 0, null, false, null, 'no_pin');
          return null;
        }
        var t0 = nowMs_();
        return fetchRpcBoard_(ymd, pin, opts.signal).then(function (r) {
          var ms = Math.max(0, Math.round(nowMs_() - t0));
          if (!r || !r.ok) {
            recordRpc_(ymd, ms, null, false, r ? r.status : null, (r && r.error) || 'https_error');
            return null;
          }
          var rows = (r.data && Array.isArray(r.data.members)) ? r.data.members.length : 0;
          recordRpc_(ymd, ms, rows, true, r.status, null);
          return r.data;
        });
      }).catch(function (err) {
        recordRpc_(ymd, null, null, false, null, safeError_(err));
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  // ---- write=rpc 쓰기(출석·다음예약·취소) 헬퍼 ----------------------------------------
  // instructor-gateway 가 실제로 구현한 쓰기 액션만 라우팅한다:
  //   instructorCompleteSession        → rpc_complete_session (출석 + 다음예약 + 이전예약 취소)
  //   instructorCompleteSessionRecover → rpc_complete_session (같은 clientVisitKey → replay)
  //   instructorRetryScheduleSync      → no-op 성공(RPC 가 같은 트랜잭션에서 회차칸까지 반영)
  // 라우팅된 쓰기는 어떤 실패에도 GAS 로 폴백하지 않는다(이중 출석 방지).
  //   · PIN 없음 · needPin → GAS 호출 없이 {ok:false, needPin:true} (호출부가 PIN 모달 표시)
  //   · 타임아웃 · 네트워크 · 5xx · 비정상 JSON → recoverable:true 로 돌려 기존 복구 조회
  //     (instructorCompleteSessionRecover, 같은 clientVisitKey)가 처리하게 한다
  //   · 429 를 포함한 4xx · 501 · 설정 오류 → 반영되지 않았음이 확실하므로 명확한 오류만 돌려준다
  //   · 멱등키(clientVisitKey/requestId/idempotencyKey)를 포함한 본문 필드는 그대로 보낸다(PIN 은 헤더로만).

  function isWriteRpcAction(action) {
    return !!(action && WRITE_RPC_ACTIONS[String(action).trim()]);
  }

  function buildWriteBody_(payload) {
    var body = {};
    var src = payload && typeof payload === 'object' ? payload : {};
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (k === 'pin') continue; // PIN 원문은 본문에 남기지 않는다(헤더로만)
      body[k] = src[k];
    }
    return JSON.stringify(body);
  }

  function writeError_(message, extra) {
    var out = { ok: false, message: message };
    if (extra) {
      var keys = Object.keys(extra);
      for (var i = 0; i < keys.length; i += 1) out[keys[i]] = extra[keys[i]];
    }
    return out;
  }

  function recordWrite_(action, ms, ok, status, error) {
    var summary = {
      mode: 'write_rpc',
      action: action,
      writeMs: ms == null ? null : Math.max(0, Math.round(ms)),
      ok: !!ok,
      status: status == null ? null : status,
      error: error || null
    };
    try {
      var log = root[LOG_KEY];
      if (!Array.isArray(log)) {
        log = [];
        root[LOG_KEY] = log;
      }
      log.push(summary);
      while (log.length > LOG_MAX) log.shift();
      if (root.console && typeof root.console.debug === 'function') {
        root.console.debug('[phase-c write rpc]', summary);
      }
    } catch (e) {}
    return summary;
  }

  // 게이트웨이 쓰기 POST — 결과 종류만 돌려준다(resolve 전용, throw 없음).
  function postGatewayWrite_(payload, pin, opts) {
    return new Promise(function (resolve) {
      var settled = false;
      var ctrl = (typeof root.AbortController === 'function') ? new root.AbortController() : null;
      var timer = null;
      var externalSignal = opts && opts.signal ? opts.signal : null;

      function cleanup() {
        if (timer != null) {
          try { clearTimeout(timer); } catch (e) {}
          timer = null;
        }
        if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
          try { externalSignal.removeEventListener('abort', onExternalAbort); } catch (e) {}
        }
      }

      function done(result) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      }

      function onExternalAbort() {
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        done({ kind: 'aborted' });
      }

      if (externalSignal && externalSignal.aborted) {
        done({ kind: 'aborted' });
        return;
      }
      try {
        if (externalSignal && typeof externalSignal.addEventListener === 'function') {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        timer = setTimeout(function () {
          try { if (ctrl) ctrl.abort(); } catch (e) {}
          done({ kind: 'timeout' });
        }, WRITE_RPC_TIMEOUT_MS);
      } catch (e) {
        done({ kind: 'local_error', error: safeError_(e) });
        return;
      }
      try {
        fetch(GATEWAY_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-instructor-pin': pin
          },
          body: buildWriteBody_(payload),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
          var status = (res && typeof res.status === 'number') ? res.status : 0;
          var ok = !!(res && res.ok);
          var bodyPromise = (res && typeof res.json === 'function') ? res.json() : Promise.resolve(null);
          return bodyPromise.then(function (data) {
            done({ kind: 'http', status: status, ok: ok, data: data });
          }, function () {
            done({ kind: 'invalid_json', status: status, ok: ok });
          });
        }, function (err) {
          done({ kind: 'network', error: safeError_(err) });
        });
      } catch (e) {
        done({ kind: 'local_error', error: safeError_(e) });
      }
    });
  }

  function normalizeRetrySync_(data) {
    var out = {};
    var keys = Object.keys(data || {});
    for (var i = 0; i < keys.length; i += 1) out[keys[i]] = data[keys[i]];
    // 게이트웨이 no-op 응답({ok,success,synced,deferred,message})을 앱이 기대하는 필드로 맞춘다
    if (out.scheduleSynced == null) out.scheduleSynced = out.synced === true || out.ok === true;
    if (out.scheduleSyncPartial == null) out.scheduleSyncPartial = !!out.partialSync;
    if (out.scheduleSyncMessage == null) out.scheduleSyncMessage = out.message || '';
    return out;
  }

  function writeHttpErrorResponse_(action, status, data, ms) {
    var body = data && typeof data === 'object' ? data : null;
    var msg = body && body.message ? String(body.message) : '';
    var code = body && body.code ? String(body.code) : '';
    recordWrite_(action, ms, false, status, 'HTTP ' + status + (code ? ' ' + code : ''));
    if (status === 429) {
      var extra429 = { status: 429 };
      if (body && body.needPin) extra429.needPin = true;
      return writeError_(msg || '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', extra429);
    }
    if (status === 503 && (code === 'PIN_NOT_CONFIGURED' || code === 'FUNCTION_MISCONFIGURED')) {
      return writeError_(msg || '서버 설정 오류로 처리하지 못했습니다(HTTP 503). 관리자에게 알려 주세요.', { status: 503 });
    }
    if (status === 501) {
      // 게이트웨이가 액션을 구현하지 않음(DB 호출 전 거절) → 반영되지 않았음이 확실
      return writeError_('게이트웨이가 이 쓰기 기능을 아직 지원하지 않습니다(HTTP 501).', { status: 501 });
    }
    if (status >= 500) {
      // 그 밖의 5xx 는 서버가 쓰기를 반영했을 수도 있다 → 복구 조회로 확인한다(GAS 재전송 금지)
      return writeError_('서버 오류(HTTP ' + status + ') — 처리 여부를 자동으로 확인합니다.', {
        status: status,
        recoverable: true
      });
    }
    var fallback = '서버가 요청을 거절했습니다(HTTP ' + status + ').';
    if (status === 403) fallback = '허용되지 않은 접속 출처입니다(HTTP 403).';
    else if (status === 404) fallback = '쓰기 게이트웨이를 찾지 못했습니다(HTTP 404).';
    else if (status === 400) fallback = '서버가 요청 형식을 받아들이지 못했습니다(HTTP 400).';
    return writeError_(fallback, { status: status });
  }

  function buildWriteRpcResponse_(action, r, ms) {
    if (!r || r.kind === 'local_error') {
      recordWrite_(action, ms, false, null, (r && r.error) || 'local_error');
      return writeError_('요청을 준비하지 못했습니다. 새로고침 후 다시 시도해 주세요.');
    }
    if (r.kind === 'timeout') {
      recordWrite_(action, ms, false, 0, 'timeout');
      return writeError_(
        '서버 응답 시간 초과(약 ' + Math.round(WRITE_RPC_TIMEOUT_MS / 1000) + '초). 처리 여부를 자동으로 확인합니다.',
        { offline: true, recoverable: true, status: 0 }
      );
    }
    if (r.kind === 'network') {
      recordWrite_(action, ms, false, 0, r.error || 'network');
      return writeError_('네트워크 오류로 서버에 연결하지 못했습니다. 처리 여부를 자동으로 확인합니다.', {
        offline: true,
        recoverable: true,
        status: 0
      });
    }
    if (r.kind === 'aborted') {
      recordWrite_(action, ms, false, 0, 'aborted');
      return writeError_('요청이 취소되었습니다.', { aborted: true });
    }
    var status = r.status;
    if (r.kind === 'invalid_json') {
      if (r.ok === false && status >= 400 && status < 500) {
        return writeHttpErrorResponse_(action, status, null, ms);
      }
      recordWrite_(action, ms, false, status, 'invalid_json');
      return writeError_('서버 응답을 해석하지 못했습니다(HTTP ' + status + '). 처리 여부를 자동으로 확인합니다.', {
        status: status,
        recoverable: true
      });
    }
    // kind === 'http'
    var data = r.data;
    if (r.ok === true && status >= 200 && status < 300) {
      if (!data || typeof data !== 'object') {
        recordWrite_(action, ms, false, status, 'invalid_json');
        return writeError_('서버 응답 형식 오류 — 처리 여부를 자동으로 확인합니다.', {
          status: status,
          recoverable: true
        });
      }
      var out = data;
      if (out.needPin === true) {
        // PIN 불일치(HTTP 200 + ok:false, needPin:true) — 호출부가 PIN 모달을 다시 띄운다
        out = {};
        var pinKeys = Object.keys(data);
        for (var p = 0; p < pinKeys.length; p += 1) out[pinKeys[p]] = data[pinKeys[p]];
        out.ok = false;
        if (!out.message) out.message = '강사 PIN이 필요합니다.';
      } else if (action === 'instructorRetryScheduleSync' && out.ok === true) {
        out = normalizeRetrySync_(out);
      }
      var okFlag = out.ok === true;
      recordWrite_(action, ms, okFlag, status, okFlag ? null : serverErrorCode_(out));
      return out;
    }
    return writeHttpErrorResponse_(action, status, data, ms);
  }

  /**
   * write === 'rpc' 이고 instructor-gateway 가 구현한 쓰기 액션일 때만 게이트웨이로 보낸다.
   * 반환값:
   *   - null  → 라우팅하지 않음(액션 미지원 · write 플래그 아님 · 플래그 조회 실패) → 호출부가 기존 GAS 경로 그대로 실행
   *   - 객체  → 게이트웨이 응답(또는 라우팅된 쓰기의 오류 응답) → 호출부는 GAS 를 부르지 않고 이 값을 그대로 쓴다
   * 절대 throw 하지 않는다.
   */
  function fetchWriteRpc(payload, opts) {
    opts = opts || {};
    try {
      if (!payload || typeof payload !== 'object') return Promise.resolve(null);
      var action = String(payload.action || '').trim();
      if (!isWriteRpcAction(action)) return Promise.resolve(null);
      return getFlags().then(function (flags) {
        try {
          if (!flags || flags.write !== 'rpc') return null; // legacy(현재 라이브): 기존 GAS 경로 100% 그대로
          var pin = readPin_(payload.pin);
          if (!pin) {
            recordWrite_(action, 0, false, null, 'no_pin');
            return writeError_('강사 PIN이 필요합니다.', { needPin: true });
          }
          var t0 = nowMs_();
          return postGatewayWrite_(payload, pin, opts).then(function (r) {
            return buildWriteRpcResponse_(action, r, Math.max(0, Math.round(nowMs_() - t0)));
          }, function (err) {
            recordWrite_(action, Math.max(0, Math.round(nowMs_() - t0)), false, 0, safeError_(err));
            return writeError_('네트워크 오류로 서버에 연결하지 못했습니다. 처리 여부를 자동으로 확인합니다.', {
              offline: true,
              recoverable: true,
              status: 0
            });
          });
        } catch (e) {
          recordWrite_(action, 0, false, null, safeError_(e));
          return writeError_('요청을 준비하지 못했습니다. 새로고침 후 다시 시도해 주세요.');
        }
      }, function () {
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function runShadow_(gasData, date, gasMs, pin) {
    var started = nowMs_();
    var summary = {
      date: date,
      gasMs: gasMs,
      sbMs: null,
      gasRows: null,
      sbRows: null,
      gasMemberRows: null,
      sbMemberRows: null,
      attendedDiff: null,
      match: false,
      ok: false,
      status: null,
      error: null
    };
    var gasCmp = compareBoards(gasData, gasData);
    summary.gasRows = gasCmp.gasRows;
    summary.gasMemberRows = gasCmp.gasMemberRows;

    return getFlags().then(function (flags) {
      if (!flags || flags.board !== 'shadow') return null; // legacy: 조용히 건너뜀
      var t0 = nowMs_();
      return fetchShadowBoard_(date, pin).then(function (r) {
        summary.sbMs = Math.max(0, Math.round(nowMs_() - t0));
        summary.status = r.status;
        summary.ok = !!r.ok;
        if (!r.ok) {
          summary.error = r.error || 'https_error';
          return record_(summary);
        }
        var cmp = compareBoards(gasData, r.data);
        summary.sbRows = cmp.sbRows;
        summary.sbMemberRows = cmp.sbMemberRows;
        summary.attendedDiff = cmp.attendedDiff;
        summary.match = !!cmp.match;
        summary.error = null;
        return record_(summary);
      });
    }).catch(function (err) {
      summary.sbMs = Math.max(0, Math.round(nowMs_() - started));
      summary.ok = false;
      summary.match = false;
      summary.error = safeError_(err);
      return record_(summary);
    });
  }

  /** GAS 보드가 화면에 반영된 뒤 호출. 절대 예외를 던지지 않고, GAS 흐름을 기다리게 하지 않는다. */
  function scheduleBoardShadow(gasData, meta) {
    try {
      if (!gasData || gasData.ok !== true) return;
      var pin = readPin_(meta && meta.pin);
      if (!pin) return; // 세션·호출부 어디에도 PIN 이 없으면 조용히 건너뜀
      var date = normalizeDate_((meta && meta.date) || gasData.date);
      if (!date) return;
      var gasMs = null;
      if (meta && typeof meta.gasMs === 'number' && isFinite(meta.gasMs)) {
        gasMs = Math.max(0, Math.round(meta.gasMs));
      }
      var kick = function () {
        try {
          var p = runShadow_(gasData, date, gasMs, pin);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      };
      if (typeof setTimeout === 'function') setTimeout(kick, 0);
      else kick();
    } catch (e) {}
  }

  root.PhaseCShadow = {
    scheduleBoardShadow: scheduleBoardShadow,
    compareBoards: compareBoards,
    getFlags: getFlags,
    fetchBoardRpc: fetchBoardRpc,
    isWriteRpcAction: isWriteRpcAction,
    fetchWriteRpc: fetchWriteRpc
  };
})(typeof window !== 'undefined' ? window : this);
