/* 약수·인천 문의 기록. 문자 기록과 같은 Supabase·팀 로그인.
   새 표를 만들지 않고, 관리지원이 이미 쓰는 link_boards 문서(id: inquiry-log)에 모읍니다.
   연락처는 뒤 4자리만 저장합니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var STORE = 'rm_inquiry_log';
  var BOARD_ID = 'inquiry-log';
  var SOURCES = ['당근', '네이버 플레이스', '네이버 광고', '구글 광고', '인스타·블로그', '지인 소개', '기타'];
  var RESULTS = ['상담만', '예약', '등록'];
  var BRANCHES = { yaksu: '약수', incheon: '인천' };
  var PAGE = 10;
  var clientPromise = null;
  var rows = [];
  var editingId = '';
  var defaultBranch = 'yaksu';
  var statusText = '';
  var tableReady = true;
  var bound = false;
  var mounted = false;
  var shown = PAGE;
  var rootId = 'inquiryLogCard';

  function sb() {
    if (!clientPromise) {
      clientPromise = new Promise(function (resolve, reject) {
        function make() {
          if (!window.supabase || !window.supabase.createClient) {
            reject(new Error('Supabase 라이브러리를 불러오지 못했습니다.'));
            return;
          }
          resolve(window.supabase.createClient(URL, KEY, {
            auth: { persistSession: true, autoRefreshToken: true }
          }));
        }
        if (window.supabase && window.supabase.createClient) { make(); return; }
        var s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
        s.onload = make;
        s.onerror = function () { reject(new Error('Supabase 라이브러리를 불러오지 못했습니다.')); };
        document.head.appendChild(s);
      });
    }
    return clientPromise;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function newId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }
  function missingTable(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details)) || err || '');
    return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist|link_boards/i.test(msg);
  }
  function session() {
    return sb().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      return r && r.data && r.data.session;
    }).catch(function () { return null; });
  }
  function ymd(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function today() {
    return ymd(new Date());
  }
  function weekRange(now) {
    now = now || new Date();
    var d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var day = d.getDay();
    var back = day === 0 ? 6 : day - 1;
    var start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
    var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    return { start: ymd(start), end: ymd(end) };
  }
  function digits(raw) {
    return String(raw || '').replace(/\D/g, '');
  }
  function last4(raw) {
    return digits(raw);
  }
  function validLast4(raw) {
    var s = String(raw || '').trim();
    if (!s) return true;
    return /^\d{4}$/.test(s);
  }
  function normalizeBranch(raw) {
    var s = String(raw || '').trim();
    if (s === 'incheon' || s === '인천') return 'incheon';
    return 'yaksu';
  }
  function normalizeSource(raw) {
    var s = String(raw || '').trim();
    return SOURCES.indexOf(s) !== -1 ? s : '';
  }
  function normalizeResult(raw) {
    var s = String(raw || '').trim();
    return RESULTS.indexOf(s) !== -1 ? s : '상담만';
  }
  function normalizeDate(raw) {
    var s = String(raw || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : today();
  }
  function cleanRow(row) {
    row = row || {};
    var phone = last4(row.last4);
    return {
      id: String(row.id || newId()),
      date: normalizeDate(row.date),
      branch: normalizeBranch(row.branch),
      last4: phone.length === 4 ? phone : '',
      source: normalizeSource(row.source) || '기타',
      result: normalizeResult(row.result),
      memo: String(row.memo || '').trim().slice(0, 80),
      updated_at: String(row.updated_at || new Date().toISOString()),
      deleted: !!row.deleted
    };
  }
  function readLocal() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE) || '[]');
      return Array.isArray(raw) ? raw.map(cleanRow) : [];
    } catch (e) {
      return [];
    }
  }
  function writeLocal(list) {
    try { localStorage.setItem(STORE, JSON.stringify(list || [])); } catch (e) {}
  }
  function liveRows(list) {
    return (list || []).filter(function (row) { return row && !row.deleted; });
  }
  function rowSig(list) {
    return (list || []).map(function (row) {
      row = row || {};
      return [row.id, row.date, row.branch, row.last4, row.source, row.result, row.memo, row.updated_at, row.deleted ? 1 : 0].join('|');
    }).sort().join('\n');
  }
  function needsPush(merged, remote) {
    return rowSig(merged) !== rowSig((remote || []).map(cleanRow));
  }
  function mergeRows(a, b) {
    var map = {};
    function take(list) {
      (list || []).forEach(function (row) {
        if (!row || !row.id) return;
        var next = cleanRow(row);
        var prev = map[next.id];
        if (!prev || String(next.updated_at) >= String(prev.updated_at)) map[next.id] = next;
      });
    }
    take(a);
    take(b);
    return Object.keys(map).map(function (id) { return map[id]; }).sort(function (x, y) {
      var byDate = String(y.date).localeCompare(String(x.date));
      if (byDate) return byDate;
      return String(y.updated_at).localeCompare(String(x.updated_at));
    });
  }
  function weeklySummary(list, now) {
    var range = weekRange(now);
    var summary = { start: range.start, end: range.end, sources: {}, totals: { yaksu: emptyCounts(), incheon: emptyCounts() } };
    SOURCES.forEach(function (source) {
      summary.sources[source] = { yaksu: emptyCounts(), incheon: emptyCounts() };
    });
    liveRows(list).forEach(function (row) {
      if (row.date < range.start || row.date > range.end) return;
      var branch = row.branch === 'incheon' ? 'incheon' : 'yaksu';
      bump(summary.sources[row.source][branch], row.result);
      bump(summary.totals[branch], row.result);
    });
    return summary;
  }
  function emptyCounts() {
    return { inquiry: 0, booked: 0, enrolled: 0 };
  }
  function bump(counts, result) {
    counts.inquiry += 1;
    if (result === '예약' || result === '등록') counts.booked += 1;
    if (result === '등록') counts.enrolled += 1;
  }
  function persistRemote(list) {
    return session().then(function (sess) {
      if (!sess || !tableReady) return { local: true, fallback: !tableReady || !sess };
      return sb().then(function (c) {
        return c.from('link_boards').select('id,lead,items,updated_at').eq('id', BOARD_ID).limit(1);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            tableReady = false;
            return { local: true, fallback: true };
          }
          throw res.error;
        }
        var remote = ((res.data || [])[0] || {}).items;
        var merged = mergeRows(list, Array.isArray(remote) ? remote : []);
        rows = merged;
        writeLocal(merged);
        return sb().then(function (c) {
          return c.from('link_boards').upsert({
            id: BOARD_ID,
            updated_at: new Date().toISOString(),
            lead: '문의 기록',
            items: merged
          }, { onConflict: 'id' });
        }).then(function (saved) {
          if (saved && saved.error) {
            if (missingTable(saved.error)) {
              tableReady = false;
              return { local: true, fallback: true };
            }
            throw saved.error;
          }
          return { ok: true };
        });
      });
    }).catch(function () {
      return { local: true, fallback: true };
    });
  }
  function loadRemote() {
    rows = readLocal();
    return session().then(function (sess) {
      if (!sess || !tableReady) return { local: true, rows: rows };
      return sb().then(function (c) {
        return c.from('link_boards').select('id,lead,items,updated_at').eq('id', BOARD_ID).limit(1);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            tableReady = false;
            return { local: true, fallback: true, rows: rows };
          }
          throw res.error;
        }
        var remote = Array.isArray(((res.data || [])[0] || {}).items) ? ((res.data || [])[0] || {}).items : [];
        var merged = mergeRows(rows, remote);
        rows = merged;
        writeLocal(rows);
        if (needsPush(merged, remote)) {
          return persistRemote(merged).then(function (saved) {
            return { ok: !!(saved && saved.ok), pushed: true, rows: rows };
          });
        }
        return { ok: true, rows: rows };
      });
    }).catch(function () {
      return { local: true, fallback: true, rows: rows };
    });
  }
  function blankForm() {
    return { branch: defaultBranch, date: today(), last4: '', source: '', result: RESULTS[0], memo: '' };
  }
  function saveRow(entry) {
    entry = entry || {};
    var source = String(entry.source || '').trim();
    if (SOURCES.indexOf(source) === -1) {
      return Promise.resolve({ ok: false, message: '유입 경로를 선택해 주세요.' });
    }
    if (!validLast4(entry.last4)) {
      return Promise.resolve({ ok: false, message: '연락처는 뒤 4자리만 적어 주세요.' });
    }
    var next = cleanRow(entry);
    next.source = source;
    next.last4 = String(entry.last4 || '').trim() ? digits(entry.last4) : '';
    next.updated_at = new Date().toISOString();
    next.deleted = false;
    var list = mergeRows(readLocal(), rows);
    var found = false;
    list = list.map(function (row) {
      if (row.id !== next.id) return row;
      found = true;
      return next;
    });
    if (!found) list.unshift(next);
    rows = mergeRows(list, []);
    writeLocal(rows);
    statusText = '저장했습니다.';
    paint();
    return persistRemote(rows).then(function (res) {
      if (res && res.ok) statusText = '서버에 저장했습니다. 다른 기기에서도 같습니다.';
      else statusText = '이 기기에 저장했습니다. 팀 로그인 후 다른 기기와 맞춰집니다.';
      paint();
      return res;
    });
  }
  function deleteRow(id) {
    id = String(id || '');
    if (!id) return Promise.resolve({ ok: false });
    var list = mergeRows(readLocal(), rows).map(function (row) {
      if (row.id !== id) return row;
      return Object.assign({}, row, { deleted: true, updated_at: new Date().toISOString() });
    });
    rows = list;
    writeLocal(rows);
    if (editingId === id) editingId = '';
    statusText = '삭제했습니다.';
    paint();
    return persistRemote(rows).then(function (res) {
      paint();
      return res;
    });
  }
  function formValues() {
    var root = document.getElementById(rootId);
    if (!root) return null;
    return {
      id: editingId || newId(),
      date: (root.querySelector('[data-inq-date]') || {}).value,
      branch: (root.querySelector('[data-inq-branch]') || {}).value,
      last4: (root.querySelector('[data-inq-last4]') || {}).value,
      source: (root.querySelector('[data-inq-source]') || {}).value,
      result: (root.querySelector('[data-inq-result]') || {}).value,
      memo: (root.querySelector('[data-inq-memo]') || {}).value
    };
  }
  function fillForm(row) {
    var root = document.getElementById(rootId);
    if (!root) return;
    row = row || {};
    var date = root.querySelector('[data-inq-date]');
    var branch = root.querySelector('[data-inq-branch]');
    var last = root.querySelector('[data-inq-last4]');
    var source = root.querySelector('[data-inq-source]');
    var result = root.querySelector('[data-inq-result]');
    var memo = root.querySelector('[data-inq-memo]');
    if (date) date.value = row.date || today();
    if (branch) branch.value = normalizeBranch(row.branch || defaultBranch);
    if (last) last.value = row.last4 || '';
    if (source) source.value = normalizeSource(row.source);
    if (result) result.value = normalizeResult(row.result || RESULTS[0]);
    if (memo) memo.value = row.memo || '';
  }
  function optionHtml(list, selected) {
    return list.map(function (item) {
      return '<option value="' + esc(item) + '"' + (item === selected ? ' selected' : '') + '>' + esc(item) + '</option>';
    }).join('');
  }
  function countText(counts) {
    return '문의 ' + counts.inquiry + ' · 예약 ' + counts.booked + ' · 등록 ' + counts.enrolled;
  }
  function countCell(counts) {
    return '문의 ' + counts.inquiry + '<br>예약 ' + counts.booked + '<br>등록 ' + counts.enrolled;
  }
  function summaryHtml(summary) {
    var rowsHtml = SOURCES.map(function (source) {
      var y = summary.sources[source].yaksu;
      var i = summary.sources[source].incheon;
      if (!y.inquiry && !i.inquiry) return '';
      return '<tr><th>' + esc(source) + '</th><td>' + countCell(y) + '</td><td>' + countCell(i) + '</td></tr>';
    }).join('');
    if (!rowsHtml) rowsHtml = '<tr><td colspan="3">이번 주 문의가 없습니다.</td></tr>';
    return '<div class="inquiry-summary">' +
      '<p class="inquiry-summary-title">이번 주 요약 · ' + esc(summary.start.slice(5).replace('-', '/')) + '–' + esc(summary.end.slice(5).replace('-', '/')) + '</p>' +
      '<p class="inquiry-summary-total">약수 ' + esc(countText(summary.totals.yaksu)) + '<br>인천 ' + esc(countText(summary.totals.incheon)) + '</p>' +
      '<div class="inquiry-summary-wrap"><table class="inquiry-summary-table"><thead><tr><th>유입 경로</th><th>약수</th><th>인천</th></tr></thead><tbody>' +
      rowsHtml +
      '</tbody></table></div></div>';
  }
  function listHtml(list) {
    var live = liveRows(list);
    if (!live.length) return '<p class="cert-note">아직 문의 기록이 없습니다.</p>';
    var visible = live.slice(0, shown);
    var html = visible.map(function (row) {
      var phone = row.last4 ? ('뒤 ' + row.last4) : '연락처 없음';
      var meta = [row.date, BRANCHES[row.branch] || row.branch, phone, row.source, row.result].join(' · ');
      return '<article class="inquiry-item' + (editingId === row.id ? ' is-edit' : '') + '" data-inq-id="' + esc(row.id) + '">' +
        '<b>' + esc(meta) + '</b>' +
        (row.memo ? '<small>' + esc(row.memo) + '</small>' : '') +
        '<div class="inquiry-item-actions">' +
          '<button type="button" class="btn btn-ghost" data-inq-edit="' + esc(row.id) + '">수정</button>' +
          '<button type="button" class="btn btn-ghost" data-inq-del="' + esc(row.id) + '">삭제</button>' +
        '</div></article>';
    }).join('');
    if (live.length > shown) {
      html += '<button type="button" class="btn btn-ghost inquiry-more" data-inq-more>더 보기</button>';
    }
    return html;
  }
  function loginHtml(sess) {
    if (sess) {
      return '<p class="cert-note">팀 로그인 상태입니다. 기록은 다른 기기와 같이 맞춰집니다.</p>';
    }
    return '<form class="sms-history-login" id="inquiryLogLogin">' +
      '<p class="cert-note">기록을 여러 기기에서 같이 보려면 문자 기록과 같은 팀 계정으로 로그인하세요. 로그인 전 기록은 이 기기에 모아 두었다가 올립니다.</p>' +
      '<input type="email" id="inquiryLogEmail" placeholder="팀 이메일" autocomplete="username">' +
      '<input type="password" id="inquiryLogPass" placeholder="비밀번호" autocomplete="current-password">' +
      '<button type="submit" class="btn btn-ghost">기록 맞추기</button>' +
      '<p class="cert-note" id="inquiryLogMsg"></p>' +
    '</form>';
  }
  function paint() {
    var root = document.getElementById(rootId);
    if (!root) return;
    var body = root.querySelector('#inquiryLogBody') || root;
    session().then(function (sess) {
      var keep = null;
      var scrollY = window.scrollY || 0;
      if (!editingId && root.querySelector('[data-inq-date]')) {
        keep = {
          date: (root.querySelector('[data-inq-date]') || {}).value,
          branch: (root.querySelector('[data-inq-branch]') || {}).value,
          last4: (root.querySelector('[data-inq-last4]') || {}).value,
          source: (root.querySelector('[data-inq-source]') || {}).value,
          result: (root.querySelector('[data-inq-result]') || {}).value,
          memo: (root.querySelector('[data-inq-memo]') || {}).value
        };
      }
      var summary = weeklySummary(rows);
      body.innerHTML =
        loginHtml(sess) +
        '<form class="inquiry-form" id="inquiryLogForm">' +
          '<label>날짜<input type="date" data-inq-date></label>' +
          '<label>지점<select data-inq-branch><option value="yaksu">약수</option><option value="incheon">인천</option></select></label>' +
          '<label>연락처 뒤 4자리<input type="text" data-inq-last4 inputmode="numeric" maxlength="4" placeholder="선택" autocomplete="off"></label>' +
          '<label>유입 경로<select data-inq-source><option value="">선택해 주세요</option>' + optionHtml(SOURCES, '') + '</select></label>' +
          '<label>결과<select data-inq-result>' + optionHtml(RESULTS, RESULTS[0]) + '</select></label>' +
          '<label class="inquiry-memo">메모<input type="text" data-inq-memo maxlength="80" placeholder="짧게 남겨 주세요"></label>' +
          '<div class="inquiry-form-actions">' +
            '<button type="submit" class="btn btn-print">' + (editingId ? '수정 저장' : '기록 추가') + '</button>' +
            (editingId ? '<button type="button" class="btn btn-ghost" data-inq-cancel>취소</button>' : '') +
          '</div>' +
        '</form>' +
        (statusText ? '<p class="ocr-status">' + esc(statusText) + '</p>' : '') +
        summaryHtml(summary) +
        '<div class="inquiry-list">' + listHtml(rows) + '</div>';
      var current = editingId ? liveRows(rows).filter(function (row) { return row.id === editingId; })[0] : null;
      fillForm(current || keep || blankForm());
      bindInner(root);
      if (scrollY) window.scrollTo(0, scrollY);
    });
  }
  function bindInner(root) {
    var form = root.querySelector('#inquiryLogForm');
    if (form) form.onsubmit = function (e) {
      e.preventDefault();
      var values = formValues();
      saveRow(values).then(function (res) {
        if (res && res.ok === false && res.message) {
          statusText = res.message;
          paint();
          return;
        }
        editingId = '';
        fillForm(blankForm());
        paint();
      });
    };
    var login = root.querySelector('#inquiryLogLogin');
    if (login) login.onsubmit = function (e) {
      e.preventDefault();
      var email = (document.getElementById('inquiryLogEmail') || {}).value || '';
      var pass = (document.getElementById('inquiryLogPass') || {}).value || '';
      var msg = document.getElementById('inquiryLogMsg');
      if (!email || !pass) { if (msg) msg.textContent = '이메일과 비밀번호를 입력해 주세요.'; return; }
      if (msg) msg.textContent = '로그인 중입니다.';
      sb().then(function (c) {
        return c.auth.signInWithPassword({ email: String(email).trim(), password: pass });
      }).then(function (res) {
        if (res.error) throw res.error;
        return persistRemote(mergeRows(readLocal(), rows));
      }).then(function () {
        return refresh();
      }).then(function () {
        if (window.SmsHistory && SmsHistory.refresh) SmsHistory.refresh();
      }).catch(function (err) {
        if (msg) msg.textContent = (err && err.message) || '로그인에 실패했습니다.';
      });
    };
  }
  function bind(root) {
    if (bound || !root) return;
    bound = true;
    root.addEventListener('click', function (e) {
      var edit = e.target.closest('[data-inq-edit]');
      if (edit) {
        editingId = edit.getAttribute('data-inq-edit') || '';
        statusText = '';
        paint();
        return;
      }
      var del = e.target.closest('[data-inq-del]');
      if (del) {
        if (window.confirm && !window.confirm('이 문의 기록을 삭제할까요?')) return;
        deleteRow(del.getAttribute('data-inq-del'));
        return;
      }
      if (e.target.closest('[data-inq-cancel]')) {
        editingId = '';
        statusText = '';
        fillForm(blankForm());
        paint();
        return;
      }
      if (e.target.closest('[data-inq-more]')) {
        shown += PAGE;
        paint();
      }
    });
  }
  function refresh() {
    return loadRemote().then(function () {
      paint();
    });
  }
  function mount(id, opts) {
    rootId = id || rootId;
    opts = opts || {};
    if (opts.branch) defaultBranch = normalizeBranch(opts.branch);
    var root = document.getElementById(rootId);
    if (!root) return;
    bind(root);
    if (mounted) {
      setBranch(defaultBranch);
      return;
    }
    mounted = true;
    rows = readLocal();
    paint();
    refresh();
  }
  function setBranch(branch) {
    defaultBranch = normalizeBranch(branch);
    if (!editingId) {
      var root = document.getElementById(rootId);
      var sel = root && root.querySelector('[data-inq-branch]');
      if (sel) sel.value = defaultBranch;
    }
  }

  window.InquiryLog = {
    mount: mount,
    refresh: refresh,
    setBranch: setBranch,
    save: saveRow,
    remove: deleteRow,
    rows: function () { return liveRows(rows); },
    _test: {
      last4: last4,
      validLast4: validLast4,
      cleanRow: cleanRow,
      mergeRows: mergeRows,
      weeklySummary: weeklySummary,
      weekRange: weekRange,
      liveRows: liveRows,
      needsPush: needsPush,
      BOARD_ID: BOARD_ID,
      STORE: STORE,
      SOURCES: SOURCES,
      RESULTS: RESULTS,
      PAGE: PAGE
    }
  };
})();
