/* 수강생·회원 문자 기록. 플래너와 같은 Supabase, 팀 로그인만 읽고 씁니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var OUTBOX = 'rm_sms_history_outbox';
  var META = 'rm_sms_work_meta';
  var ACTOR_KEY = 'rm_work_actor';
  var ACTORS = { '준규 님': 1, '운영이': 1 };
  var PAGE = 40;
  var clientPromise = null;
  var boxId = '';
  var courseOf = function () { return ''; };
  var onReuse = null;
  var onRetryFailed = null;
  var filter = 'all';
  var query = '';
  var period = 'all';
  var fromDate = '';
  var toDate = '';
  var rows = [];
  var openId = '';
  var workColsReady = true;
  var hasMore = false;
  var loadingMore = false;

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
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function phoneText(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d || String(raw || '');
  }
  function digits(raw) {
    return String(raw || '').replace(/\D/g, '');
  }
  function whenText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function dayText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }
  function courseText(code) {
    if (code === 'cmt') return 'CMT';
    if (code === 'ifc') return 'IFC';
    if (code === 'real') return 'Re:Al';
    if (code === 'yaksu') return '약수';
    if (code === 'incheon') return '인천';
    return '';
  }
  function normalizeCourse(raw) {
    var b = String(raw || '').trim();
    if (!b) return '';
    if (b === 'incheon' || b === 'yaksu' || b === 'cmt' || b === 'ifc' || b === 'real') return b;
    if (/인천|작전/.test(b)) return 'incheon';
    if (/약수/.test(b)) return 'yaksu';
    if (/cmt/i.test(b)) return 'cmt';
    if (/ifc/i.test(b)) return 'ifc';
    if (/re:?al|real/i.test(b)) return 'real';
    return b;
  }
  function outbox() {
    try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]') || []; } catch (e) { return []; }
  }
  function setOutbox(list) {
    try {
      if (!list.length) localStorage.removeItem(OUTBOX);
      else localStorage.setItem(OUTBOX, JSON.stringify(list.slice(-40)));
    } catch (e) {}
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
    return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist|sms_history/i.test(msg);
  }
  function missingWorkCols(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details)) || err || '');
    return (code === '42703' || code === 'PGRST204' || /does not exist/i.test(msg)) && /actor|work_status/i.test(msg);
  }
  function normalizeActor(raw) {
    var s = String(raw || '').trim();
    return ACTORS[s] ? s : '';
  }
  function currentActor() {
    var saved = '';
    try { saved = localStorage.getItem(ACTOR_KEY) || ''; } catch (e) {}
    return normalizeActor(saved) || '운영이';
  }
  function normalizeStatus(raw) {
    var s = String(raw || '').trim();
    if (s === 'review' || s === '준규 님 확인') return 'review';
    if (s === 'done' || s === '완료') return 'done';
    return 'draft';
  }
  function statusLabel(raw) {
    var id = normalizeStatus(raw);
    if (id === 'review') return '준규 님 확인';
    if (id === 'done') return '완료';
    return '초안';
  }
  function metaMap() {
    try { return JSON.parse(localStorage.getItem(META) || '{}') || {}; } catch (e) { return {}; }
  }
  function setMetaMap(map) {
    try { localStorage.setItem(META, JSON.stringify(map || {})); } catch (e) {}
  }
  function workOf(row) {
    row = row || {};
    var extra = metaMap()[row.id] || {};
    return {
      actor: normalizeActor(row.actor) || normalizeActor(extra.actor) || '',
      work_status: normalizeStatus(row.work_status || extra.work_status || 'draft')
    };
  }
  function stampIds(list) {
    var changed = false;
    (list || []).forEach(function (row) {
      if (!row || row.id) return;
      row.id = newId();
      changed = true;
    });
    if (changed) setOutbox(list);
    return outbox();
  }
  function baseWire(row) {
    return {
      id: row.id,
      sent_at: row.sent_at,
      audience: row.audience,
      course: row.course,
      label: row.label,
      channel: row.channel,
      body: row.body,
      recipients: row.recipients || [],
      sent_count: row.sent_count || 0,
      failed: row.failed || []
    };
  }
  function wireRow(row, withWork) {
    var out = baseWire(row);
    if (withWork !== false && workColsReady) {
      var work = workOf(row);
      out.actor = work.actor || normalizeActor(row.actor) || currentActor();
      out.work_status = work.work_status;
    }
    return out;
  }
  function session() {
    return sb().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      return r && r.data && r.data.session;
    });
  }
  var flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = Promise.resolve().then(flushOnce).then(function (uploaded) {
      flushing = null;
      if (uploaded && outbox().length) return flush();
    }, function (err) {
      flushing = null;
      throw err;
    });
    return flushing;
  }
  function flushOnce() {
    var pending = stampIds(outbox());
    if (!pending.length) return Promise.resolve(false);
    var sentIds = {};
    pending.forEach(function (row) { if (row && row.id) sentIds[row.id] = true; });
    return session().then(function (sess) {
      if (!sess) return false;
      return sb().then(function (c) {
        var write = c.from('sms_history');
        var op = write.upsert
          ? write.upsert(pending.map(function (row) { return wireRow(row); }), { onConflict: 'id', ignoreDuplicates: true })
          : write.insert(pending.map(function (row) { return wireRow(row); }));
        return op.then(function (res) {
          if (res.error && missingWorkCols(res.error)) {
            workColsReady = false;
            var retry = c.from('sms_history');
            var plain = pending.map(function (row) { return wireRow(row, false); });
            return retry.upsert
              ? retry.upsert(plain, { onConflict: 'id', ignoreDuplicates: true })
              : retry.insert(plain);
          }
          return res;
        }).then(function (res) {
          if (res.error) throw res.error;
          setOutbox(outbox().filter(function (row) { return !row || !sentIds[row.id]; }));
          return true;
        });
      });
    });
  }

  function buildRow(entry) {
    entry = entry || {};
    var people = (entry.recipients || []).map(function (p) {
      return { name: String((p && p.name) || '').trim(), phone: String((p && p.phone) || '').replace(/\D/g, '') };
    }).filter(function (p) { return p.name || p.phone; });
    return {
      id: newId(),
      sent_at: new Date().toISOString(),
      audience: entry.audience === 'member' ? 'member' : 'student',
      course: normalizeCourse(entry.course || ''),
      label: String(entry.label || ''),
      channel: entry.channel === 'alimtalk' ? 'alimtalk' : 'sms',
      body: String(entry.body || ''),
      recipients: people,
      sent_count: parseInt(entry.sentCount, 10) || people.length,
      failed: entry.failed || [],
      actor: normalizeActor(entry.actor) || currentActor(),
      work_status: normalizeStatus(entry.work_status || 'draft')
    };
  }
  function record(entry) {
    try {
      var row = buildRow(entry);
      var q = outbox();
      q.push(row);
      setOutbox(q);
      paint();
      return flush().then(function () {
        return load();
      }).then(function () {
        paint();
        var still = outbox().some(function (item) { return item && item.id === row.id; });
        return still ? { queued: true } : { ok: true };
      }).catch(function () {
        paint();
        return { queued: true };
      });
    } catch (e) {
      return Promise.resolve({ queued: true });
    }
  }

  function fetchPage(c, offset) {
    var cols = 'id,sent_at,audience,course,label,channel,body,recipients,sent_count,failed';
    if (workColsReady) cols += ',actor,work_status';
    var q = c.from('sms_history').select(cols)
      .order('sent_at', { ascending: false });
    if (q.range) return q.range(offset, offset + PAGE - 1);
    return q.limit(PAGE);
  }

  function load(opts) {
    opts = opts || {};
    var append = !!opts.append;
    return flush().catch(function () {}).then(function () {
      return session();
    }).then(function (sess) {
      if (!sess) {
        if (!append) rows = [];
        hasMore = false;
        return;
      }
      var offset = append ? rows.length : 0;
      return sb().then(function (c) {
        return fetchPage(c, offset).then(function (res) {
          if (res.error && missingWorkCols(res.error)) {
            workColsReady = false;
            return fetchPage(c, offset);
          }
          return res;
        });
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            if (!append) rows = [];
            hasMore = false;
            return;
          }
          throw res.error;
        }
        var got = res.data || [];
        if (append) {
          var seen = {};
          rows.forEach(function (r) { if (r && r.id) seen[r.id] = true; });
          got.forEach(function (r) {
            if (!r || (r.id && seen[r.id])) return;
            if (r.id) seen[r.id] = true;
            rows.push(r);
          });
        } else {
          rows = got;
        }
        hasMore = got.length >= PAGE;
      });
    });
  }

  function historyRows() {
    var seen = {};
    var list = [];
    function attach(row, extra) {
      var work = workOf(row);
      return Object.assign({}, row, extra || {}, { actor: work.actor, work_status: work.work_status });
    }
    rows.forEach(function (r) {
      if (!r) return;
      if (r.id) seen[r.id] = true;
      list.push(attach(r));
    });
    outbox().forEach(function (r) {
      if (!r || (r.id && seen[r.id])) return;
      if (r.id) seen[r.id] = true;
      list.push(attach({
        id: r.id,
        sent_at: r.sent_at,
        audience: r.audience,
        course: r.course,
        label: r.label,
        channel: r.channel,
        body: r.body,
        recipients: r.recipients,
        sent_count: r.sent_count,
        failed: r.failed,
        actor: r.actor,
        work_status: r.work_status
      }, { pending: true }));
    });
    list.sort(function (a, b) {
      return String(b.sent_at || '').localeCompare(String(a.sent_at || ''));
    });
    return list;
  }
  function inPeriod(iso) {
    if (period === 'all' && !fromDate && !toDate) return true;
    var day = dayText(iso);
    if (!day) return false;
    if (fromDate && day < fromDate) return false;
    if (toDate && day > toDate) return false;
    if (period === '7' || period === '30') {
      var now = new Date();
      var start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (period === '7' ? 6 : 29));
      var startDay = start.getFullYear() + '-' + String(start.getMonth() + 1).padStart(2, '0') + '-' + String(start.getDate()).padStart(2, '0');
      if (day < startDay) return false;
    }
    return true;
  }
  function matchesQuery(r, q) {
    if (!q) return true;
    var hay = [r.body, r.label, r.course, courseText(r.course)].join(' ').toLowerCase();
    if (hay.indexOf(q) !== -1) return true;
    var people = r.recipients || [];
    for (var i = 0; i < people.length; i++) {
      var p = people[i] || {};
      var name = String(p.name || '').toLowerCase();
      var phone = digits(p.phone);
      if (name.indexOf(q) !== -1) return true;
      if (q.replace(/\D/g, '') && phone.slice(-Math.max(4, q.replace(/\D/g, '').length)).indexOf(q.replace(/\D/g, '')) !== -1) return true;
      if (phone.indexOf(q.replace(/\D/g, '')) !== -1 && q.replace(/\D/g, '')) return true;
    }
    return false;
  }
  function visibleRows() {
    var course = courseOf() || '';
    var q = String(query || '').trim().toLowerCase();
    return historyRows().filter(function (r) {
      if (filter === 'member' && r.audience !== 'member') return false;
      if (filter === 'course' && r.course !== course) return false;
      if (!inPeriod(r.sent_at)) return false;
      return matchesQuery(r, q);
    });
  }
  function workBadgeHtml(r) {
    var work = workOf(r);
    var actorOpts = ['', '준규 님', '운영이'].map(function (name) {
      return '<option value="' + esc(name) + '"' + (name === work.actor ? ' selected' : '') + '>' + esc(name || '작업자') + '</option>';
    }).join('');
    var statusOpts = [['draft', '초안'], ['review', '준규 님 확인'], ['done', '완료']].map(function (pair) {
      return '<option value="' + pair[0] + '"' + (pair[0] === work.work_status ? ' selected' : '') + '>' + pair[1] + '</option>';
    }).join('');
    return '<div class="work-badges" data-sms-work="' + esc(r.id) + '">' +
      '<span class="work-badge work-badge-actor">' + esc(work.actor || '미지정') + '</span>' +
      '<span class="work-badge work-badge-status is-' + esc(work.work_status) + '">' + esc(statusLabel(work.work_status)) + '</span>' +
      '<select class="work-select" data-work-actor aria-label="작업자">' + actorOpts + '</select>' +
      '<select class="work-select" data-work-status aria-label="상태">' + statusOpts + '</select>' +
    '</div>';
  }
  function peopleLine(r) {
    var list = r.recipients || [];
    if (!list.length) return (r.sent_count || 0) + '명';
    var names = list.slice(0, 3).map(function (p) {
      return (p.name || phoneText(p.phone) || '이름 없음');
    });
    var more = list.length > 3 ? ' 외 ' + (list.length - 3) + '명' : '';
    return names.join(', ') + more;
  }
  function lastNotice(name, phone) {
    var wantName = String(name || '').trim();
    var wantPhone = digits(phone);
    var hit = null;
    historyRows().forEach(function (r) {
      if (!r) return;
      var people = r.recipients || [];
      var matched = people.some(function (p) {
        var pPhone = digits(p && p.phone);
        var pName = String((p && p.name) || '').trim();
        if (wantPhone && pPhone && (pPhone === wantPhone || pPhone.slice(-8) === wantPhone.slice(-8))) return true;
        if (!wantPhone && wantName && pName === wantName) return true;
        return false;
      });
      if (!matched) return;
      if (!hit || String(r.sent_at || '') > String(hit.sent_at || '')) hit = r;
    });
    if (!hit) return null;
    return { sent_at: hit.sent_at, day: dayText(hit.sent_at), label: hit.label || '', id: hit.id };
  }

  function toolsHtml() {
    return '<div class="sms-history-tools">' +
        '<button type="button" class="sms-history-chip' + (filter === 'all' ? ' is-on' : '') + '" data-sms-filter="all">전체</button>' +
        '<button type="button" class="sms-history-chip' + (filter === 'course' ? ' is-on' : '') + '" data-sms-filter="course">이 과정·센터</button>' +
        '<button type="button" class="sms-history-chip' + (filter === 'member' ? ' is-on' : '') + '" data-sms-filter="member">회원</button>' +
        '<button type="button" class="sms-history-chip' + (period === '7' ? ' is-on' : '') + '" data-sms-period="7">최근 7일</button>' +
        '<button type="button" class="sms-history-chip' + (period === '30' ? ' is-on' : '') + '" data-sms-period="30">최근 30일</button>' +
        '<button type="button" class="sms-history-chip' + (period === 'all' ? ' is-on' : '') + '" data-sms-period="all">전체 기간</button>' +
        '<button type="button" class="sms-history-chip" data-sms-logout>로그아웃</button>' +
      '</div>' +
      '<div class="sms-history-tools">' +
        '<input type="search" class="sms-history-search" data-sms-search placeholder="이름·연락처 뒷자리·내용 검색" value="' + esc(query) + '">' +
        '<input type="date" class="sms-history-date" data-sms-from value="' + esc(fromDate) + '" title="시작일">' +
        '<input type="date" class="sms-history-date" data-sms-to value="' + esc(toDate) + '" title="종료일">' +
      '</div>';
  }

  function paint() {
    var body = document.getElementById('smsHistoryBody');
    if (!body) return;
    session().then(function (sess) {
      var pending = outbox().length;
      if (!sess) {
        var localList = visibleRows();
        body.innerHTML =
          '<form class="sms-history-login" id="smsHistoryLogin">' +
            '<p class="cert-note">기록을 보려면 플래너와 같은 팀 계정으로 한 번 로그인하세요. 로그인 전 발송은 이 기기에 모아 두었다가 함께 올립니다.' +
            (pending ? ' 기다리는 기록 ' + pending + '건.' : '') + '</p>' +
            '<input type="email" id="smsHistEmail" placeholder="팀 이메일" autocomplete="username">' +
            '<input type="password" id="smsHistPass" placeholder="비밀번호" autocomplete="current-password">' +
            '<button type="submit" class="btn btn-ghost">기록 보기</button>' +
            '<p class="cert-note" id="smsHistMsg"></p>' +
          '</form>' +
          toolsHtml() +
          (localList.length
            ? localList.map(function (r) {
                var kind = r.audience === 'member' ? '회원' : '수강생';
                var where = courseText(r.course);
                var meta = [whenText(r.sent_at), kind, where, r.label, r.channel === 'alimtalk' ? '알림톡' : '문자', '이 기기'].filter(Boolean).join(' · ');
                var failLocal = (r.failed || []).length;
                return '<article class="sms-history-item" data-sms-id="' + esc(r.id) + '">' +
                  '<button type="button" class="sms-history-sum" data-sms-open="' + esc(r.id) + '">' +
                    '<b>' + esc(peopleLine(r)) + '</b>' +
                    '<small>' + esc(meta) + (failLocal ? ' · 실패 ' + failLocal + '명' : '') + '</small>' +
                  '</button>' +
                  workBadgeHtml(r) +
                  (failLocal
                    ? '<div class="sms-history-actions"><button type="button" class="btn btn-ghost" data-sms-retry="' + esc(r.id) + '">실패 인원 재발송</button></div>'
                    : '') +
                '</article>';
              }).join('')
            : '');
        var form = document.getElementById('smsHistoryLogin');
        if (form) form.onsubmit = function (e) {
          e.preventDefault();
          var email = (document.getElementById('smsHistEmail') || {}).value || '';
          var pass = (document.getElementById('smsHistPass') || {}).value || '';
          var msg = document.getElementById('smsHistMsg');
          if (!email || !pass) { if (msg) msg.textContent = '이메일과 비밀번호를 입력해 주세요.'; return; }
          if (msg) msg.textContent = '로그인 중입니다.';
          sb().then(function (c) {
            return c.auth.signInWithPassword({ email: String(email).trim(), password: pass });
          }).then(function (res) {
            if (res.error) throw res.error;
            return refresh();
          }).catch(function (err) {
            if (msg) msg.textContent = (err && err.message) || '로그인에 실패했습니다.';
          });
        };
        return;
      }
      var list = visibleRows();
      var chips = toolsHtml();
      var note = pending ? '<p class="cert-note">이 기기에 아직 올리지 못한 기록 ' + pending + '건이 있습니다.</p>' : '';
      var more = hasMore
        ? '<button type="button" class="btn btn-ghost sms-history-more" data-sms-more>' + (loadingMore ? '불러오는 중…' : '더 보기') + '</button>'
        : '';
      if (!list.length) {
        body.innerHTML = chips + note + '<p class="cert-note">아직 보낸 기록이 없습니다.</p>' + more;
        return;
      }
      body.innerHTML = chips + note + list.map(function (r) {
        var kind = r.audience === 'member' ? '회원' : '수강생';
        var where = courseText(r.course);
        var meta = [whenText(r.sent_at), kind, where, r.label, r.channel === 'alimtalk' ? '알림톡' : '문자', r.pending ? '이 기기' : ''].filter(Boolean).join(' · ');
        var open = openId === r.id;
        var failN = (r.failed || []).length;
        return '<article class="sms-history-item' + (open ? ' is-open' : '') + '" data-sms-id="' + esc(r.id) + '">' +
          '<button type="button" class="sms-history-sum" data-sms-open="' + esc(r.id) + '">' +
            '<b>' + esc(peopleLine(r)) + '</b>' +
            '<small>' + esc(meta) + (failN ? ' · 실패 ' + failN + '명' : '') + '</small>' +
          '</button>' +
          workBadgeHtml(r) +
          (open
            ? '<pre class="sms-history-body">' + esc(r.body) + '</pre>' +
              '<div class="sms-history-actions"><button type="button" class="btn btn-ghost" data-sms-reuse="' + esc(r.id) + '">이 내용으로 다시 쓰기</button>' +
              (failN ? '<button type="button" class="btn btn-ghost" data-sms-retry="' + esc(r.id) + '">실패 인원 재발송</button>' : '') +
              '</div>'
            : (failN
              ? '<div class="sms-history-actions"><button type="button" class="btn btn-ghost" data-sms-retry="' + esc(r.id) + '">실패 인원 재발송</button></div>'
              : '')) +
        '</article>';
      }).join('') + more;
    }).catch(function (err) {
      var msg = String((err && err.message) || err || '');
      if (/sms_history|schema cache|does not exist|42P01/i.test(msg)) {
        msg = '기록 표가 아직 없습니다. 컴퓨터에서 문자 기록 설치를 한 번 실행해 주세요.';
      }
      body.innerHTML = '<p class="cert-note">' + esc(msg || '기록을 불러오지 못했습니다.') + '</p>';
    });
  }

  function refresh() {
    return load().then(paint, paint);
  }
  function loadMore() {
    if (!hasMore || loadingMore) return Promise.resolve();
    loadingMore = true;
    paint();
    return load({ append: true }).then(function () {
      loadingMore = false;
      paint();
    }, function () {
      loadingMore = false;
      paint();
    });
  }
  function findRow(id) {
    var list = historyRows();
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  function mount(id, opts) {
    boxId = id || 'smsHistoryBody';
    opts = opts || {};
    if (typeof opts.course === 'function') courseOf = opts.course;
    if (typeof opts.onReuse === 'function') onReuse = opts.onReuse;
    if (typeof opts.onRetryFailed === 'function') onRetryFailed = opts.onRetryFailed;
    var root = document.getElementById('smsHistory');
    if (root && !root._smsBound) {
      root._smsBound = true;
      root.addEventListener('click', function (e) {
        var f = e.target.closest('[data-sms-filter]');
        if (f) { filter = f.getAttribute('data-sms-filter'); paint(); return; }
        var p = e.target.closest('[data-sms-period]');
        if (p) {
          period = p.getAttribute('data-sms-period') || 'all';
          if (period !== 'all') { fromDate = ''; toDate = ''; }
          paint();
          return;
        }
        if (e.target.closest('[data-sms-logout]')) {
          sb().then(function (c) { return c.auth.signOut(); }).then(refresh);
          return;
        }
        if (e.target.closest('[data-sms-more]')) {
          loadMore();
          return;
        }
        var reuse = e.target.closest('[data-sms-reuse]');
        if (reuse) {
          var row = findRow(reuse.getAttribute('data-sms-reuse'));
          if (row && typeof onReuse === 'function') onReuse(row);
          else if (row && window.SmsHistoryApp && window.SmsHistoryApp.reuse) window.SmsHistoryApp.reuse(row);
          return;
        }
        var retry = e.target.closest('[data-sms-retry]');
        if (retry) {
          var failedRow = findRow(retry.getAttribute('data-sms-retry'));
          if (failedRow && typeof onRetryFailed === 'function') onRetryFailed(failedRow);
          else if (failedRow && window.SmsHistoryApp && window.SmsHistoryApp.retryFailed) window.SmsHistoryApp.retryFailed(failedRow);
          return;
        }
        var open = e.target.closest('[data-sms-open]');
        if (!open) return;
        var next = open.getAttribute('data-sms-open');
        openId = openId === next ? '' : next;
        paint();
      });
      root.addEventListener('input', function (e) {
        if (e.target && e.target.matches && e.target.matches('[data-sms-search]')) {
          query = e.target.value;
          paint();
          var again = document.getElementById('smsHistoryBody');
          var box = again && again.querySelector('[data-sms-search]');
          if (box) {
            box.focus();
            try { box.setSelectionRange(box.value.length, box.value.length); } catch (err) {}
          }
        }
      });
      root.addEventListener('change', function (e) {
        var workBox = e.target && e.target.closest && e.target.closest('[data-sms-work]');
        if (workBox) {
          var actorSel = workBox.querySelector('[data-work-actor]');
          var statusSel = workBox.querySelector('[data-work-status]');
          setWork(workBox.getAttribute('data-sms-work'), {
            actor: actorSel ? actorSel.value : '',
            work_status: statusSel ? statusSel.value : 'draft'
          });
          return;
        }
        if (e.target && e.target.matches && e.target.matches('[data-sms-from]')) {
          fromDate = e.target.value || '';
          period = 'range';
          paint();
        }
        if (e.target && e.target.matches && e.target.matches('[data-sms-to]')) {
          toDate = e.target.value || '';
          period = 'range';
          paint();
        }
      });
    }
    refresh();
  }

  function setWork(id, patch) {
    id = String(id || '');
    if (!id) return Promise.resolve({ ok: false });
    var actor = normalizeActor(patch && patch.actor);
    var status = normalizeStatus(patch && patch.work_status);
    var map = metaMap();
    map[id] = { actor: actor, work_status: status };
    setMetaMap(map);
    rows = rows.map(function (row) {
      if (!row || row.id !== id) return row;
      return Object.assign({}, row, { actor: actor, work_status: status });
    });
    setOutbox(outbox().map(function (row) {
      if (!row || row.id !== id) return row;
      return Object.assign({}, row, { actor: actor, work_status: status });
    }));
    paint();
    if (window.OpsTrack && OpsTrack.paintLog) { try { OpsTrack.paintLog(); } catch (ePaint) {} }
    return session().then(function (sess) {
      if (!sess || !workColsReady) return { queued: !sess, local: !workColsReady };
      return sb().then(function (c) {
        return c.from('sms_history').update({ actor: actor, work_status: status }).eq('id', id);
      }).then(function (res) {
        if (res && res.error && missingWorkCols(res.error)) {
          workColsReady = false;
          return { queued: true, local: true };
        }
        if (res && res.error) return { queued: true };
        return { ok: true };
      });
    }).catch(function () { return { queued: true }; });
  }

  window.SmsHistory = {
    record: record,
    mount: mount,
    refresh: refresh,
    lastNotice: lastNotice,
    setWork: setWork,
    rows: function () { return historyRows(); },
    _test: {
      buildRow: buildRow,
      normalizeCourse: normalizeCourse,
      visibleRows: visibleRows,
      lastNotice: lastNotice,
      setFilter: function (next) {
        if (next.filter != null) filter = next.filter;
        if (next.query != null) query = next.query;
        if (next.period != null) period = next.period;
        if (next.fromDate != null) fromDate = next.fromDate;
        if (next.toDate != null) toDate = next.toDate;
      },
      setRows: function (list) { rows = list || []; },
      historyRows: historyRows,
      setWork: setWork,
      workOf: workOf,
      normalizeStatus: normalizeStatus
    }
  };
})();
