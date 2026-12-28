/* 관리지원 2단계: 통합 기록, 자료 버전, 가격 정합성, 급여 충돌, 링크 모음.
   새 표·컬럼이 없어도 기기 캐시로 화면이 동작합니다. 주민등록번호·계좌번호는 저장하지 않습니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var ACTOR_KEY = 'rm_work_actor';
  var VERSION_KEY = 'rm_ops_asset_versions';
  var SNAP_KEY = 'rm_ops_payroll_snapshots';
  var LINK_KEY = 'rm_ops_link_board';
  var BASE_KEY = 'rm_ops_payroll_base';
  var SECRET = /^(rrn|resident|account|bank|phone|docRrn|docPhone|docAccount|주민|계좌)/i;
  var ACTORS = ['준규 님', '운영이'];
  var STATUSES = [
    { id: 'draft', label: '초안' },
    { id: 'review', label: '준규 님 확인' },
    { id: 'done', label: '완료' }
  ];
  var clientPromise = null;
  var tablesReady = { asset_versions: true, payroll_snapshots: true, link_boards: true };
  var logFilter = { kind: '', center: '', q: '' };
  var linkEditing = false;
  var linkBoard = null;
  var linkStatus = '';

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
  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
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
    return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist/i.test(msg);
  }
  function missingColumn(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details)) || err || '');
    return code === '42703' || code === 'PGRST204' || /column|actor|work_status/i.test(msg);
  }
  function session() {
    return sb().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      return r && r.data && r.data.session;
    }).catch(function () { return null; });
  }

  function normalizeActor(raw) {
    var s = String(raw || '').trim();
    if (ACTORS.indexOf(s) >= 0) return s;
    return '';
  }
  function currentActor() {
    var saved = '';
    try { saved = localStorage.getItem(ACTOR_KEY) || ''; } catch (e) {}
    return normalizeActor(saved) || '운영이';
  }
  function setCurrentActor(name) {
    var next = normalizeActor(name) || '운영이';
    try { localStorage.setItem(ACTOR_KEY, next); } catch (e) {}
    return next;
  }
  function normalizeStatus(raw) {
    var s = String(raw || '').trim();
    if (s === 'review' || s === '준규 님 확인') return 'review';
    if (s === 'done' || s === '완료') return 'done';
    return 'draft';
  }
  function statusLabel(raw) {
    var id = normalizeStatus(raw);
    for (var i = 0; i < STATUSES.length; i++) if (STATUSES[i].id === id) return STATUSES[i].label;
    return '초안';
  }
  function nextStatus(raw) {
    var id = normalizeStatus(raw);
    if (id === 'draft') return 'review';
    if (id === 'review') return 'done';
    return 'draft';
  }
  function workOf(row) {
    row = row || {};
    var snap = row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {};
    return {
      actor: normalizeActor(row.actor) || normalizeActor(snap.actor) || '',
      work_status: normalizeStatus(row.work_status || snap.work_status || 'draft')
    };
  }
  function badgeHtml(id, actor, status, source) {
    var who = normalizeActor(actor) || '미지정';
    var st = normalizeStatus(status);
    var actorOpts = '<option value="">작업자</option>' + ACTORS.map(function (name) {
      return '<option value="' + esc(name) + '"' + (name === actor ? ' selected' : '') + '>' + esc(name) + '</option>';
    }).join('');
    var statusOpts = STATUSES.map(function (item) {
      return '<option value="' + item.id + '"' + (item.id === st ? ' selected' : '') + '>' + item.label + '</option>';
    }).join('');
    return '<div class="work-badges" data-work-source="' + esc(source || '') + '" data-work-id="' + esc(id || '') + '">' +
      '<span class="work-badge work-badge-actor">' + esc(who) + '</span>' +
      '<span class="work-badge work-badge-status is-' + st + '">' + esc(statusLabel(st)) + '</span>' +
      '<select class="work-select" data-work-actor aria-label="작업자">' + actorOpts + '</select>' +
      '<select class="work-select" data-work-status aria-label="상태">' + statusOpts + '</select>' +
    '</div>';
  }

  function stripSecrets(value, depth) {
    depth = depth || 0;
    if (value == null || depth > 8) return value;
    if (Array.isArray(value)) return value.map(function (item) { return stripSecrets(item, depth + 1); });
    if (typeof value !== 'object') return value;
    var out = {};
    Object.keys(value).forEach(function (key) {
      if (SECRET.test(key) || /주민등록|계좌번호/.test(key)) return;
      out[key] = stripSecrets(value[key], depth + 1);
    });
    return out;
  }
  function clone(value) {
    return JSON.parse(JSON.stringify(value == null ? null : value));
  }

  function centerOf(raw) {
    var s = String(raw || '').toLowerCase();
    if (/인천|작전|incheon/.test(s)) return 'incheon';
    if (/약수|yaksu/.test(s)) return 'yaksu';
    if (s === 'tree' || s === '힐링트리') return 'yaksu';
    return '';
  }
  function whenMs(iso) {
    var t = Date.parse(iso);
    return isNaN(t) ? 0 : t;
  }
  function smsKind(row) {
    var label = String((row && row.label) || '');
    return /미예약/.test(label) ? 'unbooked' : 'sms';
  }
  function peopleNames(row) {
    return ((row && row.recipients) || []).map(function (p) {
      return String((p && p.name) || '').trim();
    }).filter(Boolean).join(', ');
  }
  function mergeWorkLog(input) {
    input = input || {};
    var list = [];
    (input.sms || []).forEach(function (row) {
      if (!row) return;
      var work = workOf(row);
      var kind = smsKind(row);
      list.push({
        id: 'sms:' + (row.id || ''),
        source: 'sms',
        sourceId: row.id || '',
        kind: kind,
        at: row.sent_at || '',
        center: centerOf(row.course),
        subject: peopleNames(row) || row.label || '문자',
        title: row.label || (kind === 'unbooked' ? '미예약 안내' : '문자'),
        detail: String(row.body || '').slice(0, 180),
        actor: work.actor,
        work_status: work.work_status,
        pending: !!row.pending
      });
    });
    (input.issues || []).forEach(function (row) {
      if (!row || row.deleted_at) return;
      var work = workOf(row);
      list.push({
        id: 'issue:' + (row.id || ''),
        source: 'issue',
        sourceId: row.id || '',
        kind: 'issue',
        at: row.issued_at || '',
        center: centerOf(row.center || row.org_id || row.course),
        subject: row.recipient || row.title || '',
        title: row.title || row.kind || '자료',
        detail: [row.doc_no, row.kind, row.action].filter(Boolean).join(' · '),
        actor: work.actor,
        work_status: work.work_status,
        pending: !!row.pending
      });
    });
    (input.closes || []).forEach(function (row) {
      if (!row) return;
      list.push({
        id: row.id || ('close:' + (row.at || '') + ':' + (row.title || '')),
        source: 'close',
        sourceId: row.id || '',
        kind: 'payroll',
        at: row.at || '',
        center: centerOf(row.center) || row.center || '',
        subject: row.subject || '',
        title: row.title || '월 마감',
        detail: row.detail || '',
        actor: normalizeActor(row.actor) || '',
        work_status: normalizeStatus(row.work_status || 'done'),
        pending: false
      });
    });
    list.sort(function (a, b) { return whenMs(b.at) - whenMs(a.at); });
    return list;
  }
  function filterWorkLog(items, filter) {
    filter = filter || {};
    var kind = String(filter.kind || '');
    var center = String(filter.center || '');
    var q = String(filter.q || '').trim().toLowerCase();
    return (items || []).filter(function (row) {
      if (!row) return false;
      if (kind && row.kind !== kind) return false;
      if (center && row.center !== center) return false;
      if (!q) return true;
      var hay = [row.subject, row.title, row.detail, row.actor, statusLabel(row.work_status), row.center].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function payerCenter(payer) {
    if (payer === 'incheon') return 'incheon';
    if (payer === 'tree') return 'yaksu';
    return '';
  }
  function personName(docs, pid) {
    var people = (docs && docs.people) || [];
    for (var i = 0; i < people.length; i++) if (people[i] && people[i].id === pid) return people[i].name || pid;
    return pid || '';
  }
  function closeCenter(docs, pid, ym) {
    var found = '';
    ['tree', 'incheon', 'other'].forEach(function (payer) {
      var pays = docs && docs.buckets && docs.buckets[payer] && docs.buckets[payer].pays;
      (pays || []).forEach(function (pay) {
        if (pay && pay.pid === pid && pay.ym === ym) found = payerCenter(payer) || found;
      });
    });
    return found;
  }
  function closeEvents(docs) {
    docs = stripSecrets(docs || {});
    var events = [];
    var mc = docs.monthClose && typeof docs.monthClose === 'object' ? docs.monthClose : {};
    Object.keys(mc).forEach(function (ym) {
      var row = mc[ym] || {};
      var staff = row.staff && typeof row.staff === 'object' ? row.staff : {};
      Object.keys(staff).forEach(function (pid) {
        var st = staff[pid] || {};
        if (!st.paid) return;
        var name = personName(docs, pid);
        events.push({
          id: 'close-staff-' + ym + '-' + pid,
          at: (st.paidAt || ym) + (String(st.paidAt || '').length === 10 ? 'T12:00:00' : ''),
          center: closeCenter(docs, pid, ym),
          subject: name,
          title: ym + ' 급여 지급 완료',
          detail: name + ' 지급 완료',
          work_status: 'done'
        });
      });
      [['withhold', '원천세 신고 완료'], ['simple', '간이지급명세서 신고 완료'], ['wetax', '위택스 신고 완료']].forEach(function (pair) {
        var st = row[pair[0]] || {};
        if (!st.done) return;
        events.push({
          id: 'close-tax-' + ym + '-' + pair[0],
          at: (st.doneAt || ym) + (String(st.doneAt || '').length === 10 ? 'T12:00:00' : ''),
          center: '',
          subject: pair[1],
          title: ym + ' ' + pair[1],
          detail: st.doneAt ? ('완료일 ' + st.doneAt) : pair[1],
          work_status: 'done'
        });
      });
    });
    return events;
  }

  function moneyMentions(text) {
    var s = String(text || '');
    var out = [];
    var re = /(\d+)\s*만\s*(\d+)\s*천\s*원|(\d+(?:\.\d+)?)\s*만\s*원|(\d{1,3}(?:,\d{3})+|\d{4,})\s*원/g;
    var m;
    while ((m = re.exec(s))) {
      var won = 0;
      if (m[1]) won = parseInt(m[1], 10) * 10000 + parseInt(m[2], 10) * 1000;
      else if (m[3]) won = Math.round(parseFloat(m[3]) * 10000);
      else won = parseInt(String(m[4]).replace(/,/g, ''), 10);
      if (won > 0) out.push({ raw: m[0], won: won });
    }
    return out;
  }
  function cardAmounts(card) {
    var set = {};
    function add(text) {
      moneyMentions(text).forEach(function (item) { set[item.won] = true; });
    }
    card = card || {};
    add(card.sigPrice);
    (card.programs || []).forEach(function (prog) {
      (prog.rows || []).forEach(function (row) {
        add(row && row.total);
        add(row && row.unit);
      });
    });
    return set;
  }
  function detectPriceDrift(card, texts) {
    var canon = cardAmounts(card);
    var hits = [];
    (texts || []).forEach(function (item) {
      if (!item) return;
      moneyMentions(item.text).forEach(function (mention) {
        if (canon[mention.won]) return;
        hits.push({
          source: item.source || '',
          label: item.label || '',
          branch: item.branch || '',
          raw: mention.raw,
          won: mention.won
        });
      });
    });
    return hits;
  }
  function driftHtml(hits) {
    if (!hits || !hits.length) return '';
    return '<div class="price-drift" role="status">' +
      '<b>가격표와 안내 금액이 다릅니다</b>' +
      '<ul>' + hits.map(function (hit) {
        return '<li>' + esc(hit.label || hit.source) + ' · ' + esc(hit.raw) + '</li>';
      }).join('') + '</ul>' +
    '</div>';
  }

  function nextVersionNo(list, key) {
    var n = 0;
    (list || []).forEach(function (row) {
      if (row && row.asset_key === key && (row.version_no || 0) > n) n = row.version_no;
    });
    return n + 1;
  }
  function markCurrent(list, key, id) {
    return (list || []).map(function (row) {
      if (!row || row.asset_key !== key) return row;
      return Object.assign({}, row, { is_current: row.id === id });
    });
  }
  function buildVersion(list, entry) {
    entry = entry || {};
    var key = String(entry.asset_key || '');
    var row = {
      id: entry.id || newId(),
      asset_key: key,
      version_no: entry.version_no || nextVersionNo(list, key),
      effective_on: entry.effective_on || '',
      is_current: entry.is_current !== false,
      title: String(entry.title || ''),
      payload: stripSecrets(entry.payload || {}),
      actor: normalizeActor(entry.actor) || currentActor(),
      saved_at: entry.saved_at || new Date().toISOString()
    };
    return row;
  }
  function localVersions() { return readJson(VERSION_KEY, []) || []; }
  function setLocalVersions(list) { writeJson(VERSION_KEY, (list || []).slice(0, 80)); }
  function saveAssetVersion(entry) {
    var list = localVersions();
    var row = buildVersion(list, entry);
    if (row.is_current) list = markCurrent(list, row.asset_key, row.id);
    list = list.filter(function (item) { return item && item.id !== row.id; });
    list.unshift(row);
    setLocalVersions(list);
    return session().then(function (sess) {
      if (!sess || !tablesReady.asset_versions) return { queued: true, row: row, local: true };
      return sb().then(function (c) {
        var chain = Promise.resolve();
        if (row.is_current) {
          chain = chain.then(function () {
            return c.from('asset_versions').update({ is_current: false }).eq('asset_key', row.asset_key);
          });
        }
        return chain.then(function () {
          return c.from('asset_versions').upsert(row, { onConflict: 'id' });
        }).then(function (res) {
          if (res && res.error) {
            if (missingTable(res.error) || missingColumn(res.error)) {
              tablesReady.asset_versions = false;
              return { queued: true, row: row, local: true };
            }
            throw res.error;
          }
          return { ok: true, row: row };
        });
      });
    }).catch(function () {
      return { queued: true, row: row, local: true };
    });
  }
  function loadAssetVersions(key) {
    var local = localVersions().filter(function (row) { return !key || row.asset_key === key; });
    return session().then(function (sess) {
      if (!sess || !tablesReady.asset_versions) return local;
      return sb().then(function (c) {
        var q = c.from('asset_versions').select('id,asset_key,version_no,effective_on,is_current,title,payload,actor,saved_at')
          .order('saved_at', { ascending: false }).limit(80);
        return q;
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error) || missingColumn(res.error)) {
            tablesReady.asset_versions = false;
            return local;
          }
          throw res.error;
        }
        var seen = {};
        var list = [];
        (res.data || []).forEach(function (row) {
          if (!row || !row.id || seen[row.id]) return;
          seen[row.id] = true;
          list.push(row);
        });
        local.forEach(function (row) {
          if (!row || !row.id || seen[row.id]) return;
          seen[row.id] = true;
          list.push(row);
        });
        setLocalVersions(list);
        return key ? list.filter(function (row) { return row.asset_key === key; }) : list;
      });
    }).catch(function () { return local; });
  }
  function currentVersion(list, key) {
    var found = null;
    (list || []).forEach(function (row) {
      if (!row || row.asset_key !== key) return;
      if (row.is_current) found = row;
      else if (!found) found = row;
    });
    return found;
  }

  function payKey(payer, pay) {
    return [payer, pay.pid || '', pay.ym || '', pay.date || '', pay.desc || ''].join('|');
  }
  function payrollPays(docs) {
    docs = stripSecrets(docs || {});
    var list = [];
    ['tree', 'incheon', 'other'].forEach(function (payer) {
      var bucket = docs.buckets && docs.buckets[payer];
      ((bucket && bucket.pays) || []).forEach(function (pay) {
        if (!pay) return;
        list.push({
          key: payKey(payer, pay),
          payer: payer,
          pid: pay.pid || '',
          name: personName(docs, pay.pid),
          ym: pay.ym || '',
          date: pay.date || '',
          amount: pay.amount == null ? null : pay.amount,
          desc: pay.desc || ''
        });
      });
    });
    list.sort(function (a, b) { return a.key.localeCompare(b.key); });
    return list;
  }
  function payrollCloseSig(docs) {
    docs = stripSecrets(docs || {});
    return JSON.stringify(docs.monthClose || {});
  }
  function payrollFingerprint(docs) {
    return JSON.stringify({ pays: payrollPays(docs), close: payrollCloseSig(docs) });
  }
  function diffPayroll(local, remote) {
    var left = payrollPays(local);
    var right = payrollPays(remote);
    var mapL = {};
    var mapR = {};
    left.forEach(function (row) { mapL[row.key] = row; });
    right.forEach(function (row) { mapR[row.key] = row; });
    var keys = {};
    left.forEach(function (row) { keys[row.key] = true; });
    right.forEach(function (row) { keys[row.key] = true; });
    var rows = [];
    Object.keys(keys).sort().forEach(function (key) {
      var a = mapL[key];
      var b = mapR[key];
      if (a && b && a.amount === b.amount && a.desc === b.desc && a.date === b.date) return;
      var sample = a || b;
      rows.push({
        key: key,
        payer: sample.payer,
        pid: sample.pid,
        name: sample.name,
        ym: sample.ym,
        field: a && b ? 'amount' : (a ? 'local-only' : 'remote-only'),
        local: a ? a.amount : null,
        remote: b ? b.amount : null,
        localDesc: a ? a.desc : '',
        remoteDesc: b ? b.desc : ''
      });
    });
    if (payrollCloseSig(local) !== payrollCloseSig(remote)) {
      rows.push({
        key: 'monthClose',
        payer: '',
        pid: '',
        name: '월 마감',
        ym: '',
        field: 'close',
        local: '이 기기',
        remote: '시트',
        localDesc: '월 마감 체크',
        remoteDesc: '월 마감 체크'
      });
    }
    return { same: rows.length === 0, rows: rows };
  }
  function readBase() { return readJson(BASE_KEY, null); }
  function writeBase(docs) {
    writeJson(BASE_KEY, { fingerprint: payrollFingerprint(docs), at: Date.now() });
  }
  function payrollDecision(local, remote, base) {
    var diff = diffPayroll(local, remote);
    if (diff.same) return { action: 'keep', reason: 'same', diff: diff };
    var baseFp = base && base.fingerprint ? base.fingerprint : '';
    if (!baseFp) return { action: 'ask', reason: 'no-base', diff: diff };
    var localChanged = payrollFingerprint(local) !== baseFp;
    var remoteChanged = payrollFingerprint(remote) !== baseFp;
    if (localChanged && remoteChanged) return { action: 'ask', reason: 'both', diff: diff };
    if (localChanged) return { action: 'push-local', reason: 'local-only', diff: diff };
    if (remoteChanged) return { action: 'apply-remote', reason: 'remote-only', diff: diff };
    return { action: 'ask', reason: 'diverge', diff: diff };
  }
  function makePayrollSnapshot(docs, meta) {
    meta = meta || {};
    return {
      id: newId(),
      saved_at: new Date().toISOString(),
      source: meta.source === 'local' || meta.source === 'choice' ? meta.source : 'sheet',
      note: String(meta.note || ''),
      payload: stripSecrets(clone(docs || {}))
    };
  }
  function localSnaps() { return readJson(SNAP_KEY, []) || []; }
  function setLocalSnaps(list) { writeJson(SNAP_KEY, (list || []).slice(0, 30)); }
  function rememberPayrollSnapshot(docs, meta) {
    var row = makePayrollSnapshot(docs, meta);
    var list = localSnaps();
    list.unshift(row);
    setLocalSnaps(list);
    return session().then(function (sess) {
      if (!sess || !tablesReady.payroll_snapshots) return { queued: true, row: row };
      return sb().then(function (c) {
        return c.from('payroll_snapshots').insert({
          id: row.id,
          saved_at: row.saved_at,
          source: row.source,
          note: row.note,
          payload: row.payload
        });
      }).then(function (res) {
        if (res && res.error) {
          if (missingTable(res.error)) tablesReady.payroll_snapshots = false;
          return { queued: true, row: row };
        }
        return { ok: true, row: row };
      });
    }).catch(function () { return { queued: true, row: row }; });
  }
  function loadPayrollSnapshots() {
    var local = localSnaps();
    return session().then(function (sess) {
      if (!sess || !tablesReady.payroll_snapshots) return local;
      return sb().then(function (c) {
        return c.from('payroll_snapshots').select('id,saved_at,source,note,payload')
          .order('saved_at', { ascending: false }).limit(30);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            tablesReady.payroll_snapshots = false;
            return local;
          }
          throw res.error;
        }
        var seen = {};
        var list = [];
        (res.data || []).concat(local).forEach(function (row) {
          if (!row || !row.id || seen[row.id]) return;
          seen[row.id] = true;
          row.payload = stripSecrets(row.payload || {});
          list.push(row);
        });
        setLocalSnaps(list);
        return list;
      });
    }).catch(function () { return local; });
  }

  function defaultLinkBoard() {
    function item(id, icon, name, sub, href, copy) {
      return { id: id, icon: icon, name: name, sub: sub, href: href, copy: copy || href };
    }
    return {
      lead: '자주 쓰는 사이트를 새 탭으로 엽니다.',
      groups: [
        { id: 'review', title: '회원 후기', items: [
          item('y-member-review', '✍️', '약수점 후기', '회원 후기 작성', 'https://breezefeel.github.io/drpark/review?branch=yaksu'),
          item('i-member-review', '✍️', '인천점 후기', '회원 후기 작성', 'https://breezefeel.github.io/drpark/review?branch=incheon')
        ]},
        { id: 'guide', title: '안내', items: [
          item('profile', '🏠', '프로필', '고객용 허브 · 증상 가이드', 'https://breezefeel.github.io/drpark/'),
          item('academy', '🎓', '아카데미', '전문가 과정 · CMT · IFC · Re:Al', 'https://breezefeel.github.io/academy'),
          item('self', '🧘', '셀프 소도구 가이드', '폼롤러 · 마사지볼', 'self.html', 'https://breezefeel.github.io/apply/self.html'),
          item('planner', '🗓', '플래너', '콘텐츠 · 발행 일정', 'https://breezefeel.github.io/Thewellness/'),
          item('psp1', '📘', 'PSP 임상 프로토콜', '컨셉 요약 · 1 / 2', 'https://breezefeel.github.io/drpark/?flow=psp'),
          item('psp2', '🗂', '전체 구조 상세보기', 'PSP · 2 / 2', 'https://breezefeel.github.io/drpark/?flow=psp&page=2'),
          item('cmt', '🎓', 'CMT 정규반', '아카데미 · 도수치료', 'https://breezefeel.github.io/academy/#cmt'),
          item('cmt-study', '📚', '스터디', 'CMT 스터디 모임', 'https://breezefeel.github.io/academy/#cmt-study'),
          item('ifc', '✨', 'IFC 정규반', '얼굴교정', 'https://breezefeel.github.io/academy/#ifc'),
          item('ifc-research', '🔬', '연구모임', 'IFC 연구 모임', 'https://breezefeel.github.io/academy/#ifc-research'),
          item('real-oneday', '🧘', 'Re:Al 패시브', '원데이 스트레칭', 'https://breezefeel.github.io/academy/#real-oneday'),
          item('real-regular', '🏃', '정규반', 'Re:Al PAR', 'https://breezefeel.github.io/academy/#real-regular')
        ]},
        { id: 'yaksu', title: '약수점', items: [
          item('y-talk', '💬', '네이버 톡톡', '상담 · 예약', 'https://talk.naver.com/profile/c/real_movement_y'),
          item('y-kakao', '💛', '카카오채널', '채팅 상담', 'https://pf.kakao.com/_nVSxdn/chat'),
          item('y-blog', '📍', '오시는 길', '블로그 안내글', 'https://blog.naver.com/allenjoy/224307689748'),
          item('y-place', '🗺', '스마트플레이스', '정보 · 지도 · 예약', 'https://naver.me/x2YstInq'),
          item('y-review', '⭐', '네이버 리뷰', '리뷰 바로 작성', 'https://map.naver.com/p/entry/place/2018185163?placePath=%2Freview'),
          item('y-tel', '📞', '0507-1359-4596', '전화', 'tel:0507-1359-4596', '0507-1359-4596')
        ]},
        { id: 'incheon', title: '인천점', items: [
          item('i-talk', '💬', '네이버 톡톡', '상담 · 예약', 'https://talk.naver.com/profile/c/real_movement_i'),
          item('i-kakao', '💛', '카카오채널', '채팅 상담', 'https://pf.kakao.com/_unqbX/chat'),
          item('i-blog', '📍', '오시는 길', '블로그 안내글', 'https://blog.naver.com/allenjoy/224122998739'),
          item('i-place', '🗺', '스마트플레이스', '정보 · 지도 · 예약', 'https://naver.me/xYNbHrY9'),
          item('i-review', '⭐', '네이버 리뷰', '리뷰 바로 작성', 'https://map.naver.com/p/entry/place/2044467520?placePath=%2Freview'),
          item('i-tel', '📞', '0507-1312-4596', '전화', 'tel:0507-1312-4596', '0507-1312-4596')
        ]},
        { id: 'content', title: '콘텐츠', items: [
          item('blog', '📝', '네이버 블로그', 'blog.naver.com/allenjoy', 'https://blog.naver.com/allenjoy'),
          item('insta', '📷', '인스타그램', '@dr.park_dc.pt', 'https://www.instagram.com/dr.park_dc.pt/'),
          item('threads', '🧵', '쓰레드', '@dr.park_dc.pt', 'https://www.threads.com/@dr.park_dc.pt'),
          item('youtube', '▶', '유튜브', 'youtube.com', 'https://www.youtube.com/'),
          item('center-insta', '📷', '센터 인스타', '@re.al_movement_official', 'https://www.instagram.com/re.al_movement_official/')
        ]},
        { id: 'ai', title: 'AI', items: [
          item('chatgpt', '💬', 'ChatGPT', 'chatgpt.com', 'https://chatgpt.com/'),
          item('gemini', '✦', 'Gemini', 'gemini.google.com', 'https://gemini.google.com/'),
          item('claude', '◐', 'Claude', 'claude.ai', 'https://claude.ai/'),
          item('mango', '🎨', '망고보드', '디자인 제작', 'https://www.mangoboard.net/aichat/designer'),
          item('github', '🖥', 'GitHub', 'github.com/breezefeel', 'https://github.com/breezefeel')
        ]}
      ]
    };
  }
  function cloneBoard(board) {
    board = board && board.groups ? board : defaultLinkBoard();
    return {
      lead: String(board.lead || ''),
      groups: (board.groups || []).map(function (group) {
        return {
          id: group.id || newId(),
          title: String(group.title || ''),
          items: (group.items || []).map(function (item) {
            return {
              id: item.id || newId(),
              icon: String(item.icon || ''),
              name: String(item.name || ''),
              sub: String(item.sub || ''),
              href: String(item.href || ''),
              copy: String(item.copy || item.href || '')
            };
          })
        };
      })
    };
  }
  function findGroup(board, groupId) {
    var groups = (board && board.groups) || [];
    for (var i = 0; i < groups.length; i++) if (groups[i].id === groupId) return groups[i];
    return null;
  }
  function addLinkGroup(board, title) {
    var next = cloneBoard(board);
    next.groups.push({ id: newId(), title: String(title || '새 묶음'), items: [] });
    return next;
  }
  function addLinkItem(board, groupId, item) {
    var next = cloneBoard(board);
    var group = findGroup(next, groupId);
    if (!group) return next;
    item = item || {};
    group.items.push({
      id: item.id || newId(),
      icon: String(item.icon || '🔗'),
      name: String(item.name || '새 링크'),
      sub: String(item.sub || ''),
      href: String(item.href || ''),
      copy: String(item.copy || item.href || '')
    });
    return next;
  }
  function updateLinkItem(board, groupId, itemId, patch) {
    var next = cloneBoard(board);
    var group = findGroup(next, groupId);
    if (!group) return next;
    group.items = group.items.map(function (item) {
      if (item.id !== itemId) return item;
      patch = patch || {};
      return {
        id: item.id,
        icon: patch.icon != null ? String(patch.icon) : item.icon,
        name: patch.name != null ? String(patch.name) : item.name,
        sub: patch.sub != null ? String(patch.sub) : item.sub,
        href: patch.href != null ? String(patch.href) : item.href,
        copy: patch.copy != null ? String(patch.copy) : item.copy
      };
    });
    if (patch && patch.title != null) group.title = String(patch.title);
    return next;
  }
  function removeLinkItem(board, groupId, itemId) {
    var next = cloneBoard(board);
    var group = findGroup(next, groupId);
    if (!group) return next;
    group.items = group.items.filter(function (item) { return item.id !== itemId; });
    return next;
  }
  function moveLinkItem(board, groupId, itemId, dir) {
    var next = cloneBoard(board);
    var group = findGroup(next, groupId);
    if (!group) return next;
    var i = -1;
    group.items.forEach(function (item, idx) { if (item.id === itemId) i = idx; });
    var j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= group.items.length) return next;
    var tmp = group.items[i];
    group.items[i] = group.items[j];
    group.items[j] = tmp;
    return next;
  }
  function moveLinkGroup(board, groupId, dir) {
    var next = cloneBoard(board);
    var i = -1;
    next.groups.forEach(function (group, idx) { if (group.id === groupId) i = idx; });
    var j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= next.groups.length) return next;
    var tmp = next.groups[i];
    next.groups[i] = next.groups[j];
    next.groups[j] = tmp;
    return next;
  }
  function removeLinkGroup(board, groupId) {
    var next = cloneBoard(board);
    next.groups = next.groups.filter(function (group) { return group.id !== groupId; });
    return next;
  }
  function localBoard() {
    var saved = readJson(LINK_KEY, null);
    if (saved && saved.groups) return cloneBoard(saved);
    return null;
  }
  function saveLinkBoard(board) {
    var next = cloneBoard(board);
    writeJson(LINK_KEY, next);
    linkBoard = next;
    return session().then(function (sess) {
      if (!sess || !tablesReady.link_boards) {
        linkStatus = '이 기기에 저장했습니다. 서버 표가 없으면 기본 목록과 이 기기 저장을 씁니다.';
        return { queued: true, local: true, board: next };
      }
      return sb().then(function (c) {
        return c.from('link_boards').upsert({
          id: 'default',
          updated_at: new Date().toISOString(),
          lead: next.lead,
          items: next.groups
        }, { onConflict: 'id' });
      }).then(function (res) {
        if (res && res.error) {
          if (missingTable(res.error)) {
            tablesReady.link_boards = false;
            linkStatus = '서버 표가 아직 없어 이 기기에 저장했습니다.';
            return { queued: true, local: true, board: next };
          }
          throw res.error;
        }
        linkStatus = '서버에 저장했습니다.';
        return { ok: true, board: next };
      });
    }).catch(function () {
      linkStatus = '서버에 올리지 못해 이 기기에 저장했습니다.';
      return { queued: true, local: true, board: next };
    });
  }
  function loadLinkBoard() {
    var local = localBoard();
    return session().then(function (sess) {
      if (!sess || !tablesReady.link_boards) return local || defaultLinkBoard();
      return sb().then(function (c) {
        return c.from('link_boards').select('id,lead,items,updated_at').eq('id', 'default').limit(1);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            tablesReady.link_boards = false;
            return local || defaultLinkBoard();
          }
          throw res.error;
        }
        var row = (res.data || [])[0];
        if (row && row.items) {
          var board = cloneBoard({ lead: row.lead, groups: row.items });
          writeJson(LINK_KEY, board);
          return board;
        }
        return local || defaultLinkBoard();
      });
    }).catch(function () { return local || defaultLinkBoard(); });
  }

  function kindLabel(kind) {
    if (kind === 'sms') return '문자';
    if (kind === 'issue') return '영수증/자료';
    if (kind === 'unbooked') return '미예약 안내';
    if (kind === 'payroll') return '급여/세금';
    return kind || '';
  }
  function centerLabel(center) {
    if (center === 'yaksu') return '약수';
    if (center === 'incheon') return '인천';
    return '전체';
  }
  function whenText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function collectSources() {
    var sms = [];
    var issues = [];
    try { if (window.SmsHistory && SmsHistory.rows) sms = SmsHistory.rows() || []; } catch (e1) {}
    try { if (window.IssueHistory && IssueHistory.rows) issues = IssueHistory.rows() || []; } catch (e2) {}
    var docs = null;
    try { docs = JSON.parse(localStorage.getItem('receipt-docs-v3') || 'null'); } catch (e3) { docs = null; }
    return { sms: sms, issues: issues, closes: closeEvents(docs || {}) };
  }
  function paintLog() {
    var body = document.getElementById('workLogBody');
    if (!body) return;
    var merged = mergeWorkLog(collectSources());
    var list = filterWorkLog(merged, logFilter);
    var actor = currentActor();
    var html =
      '<div class="work-log-tools">' +
        '<label>작업자 <select id="workActorPick">' +
          ACTORS.map(function (name) {
            return '<option value="' + esc(name) + '"' + (name === actor ? ' selected' : '') + '>' + esc(name) + '</option>';
          }).join('') +
        '</select></label>' +
        '<div class="work-log-chips">' +
          [['', '전체'], ['sms', '문자'], ['issue', '영수증/자료'], ['unbooked', '미예약 안내'], ['payroll', '급여/세금']].map(function (pair) {
            return '<button type="button" class="sms-history-chip' + (logFilter.kind === pair[0] ? ' is-on' : '') + '" data-log-kind="' + pair[0] + '">' + pair[1] + '</button>';
          }).join('') +
        '</div>' +
        '<div class="work-log-chips">' +
          [['', '센터 전체'], ['yaksu', '약수'], ['incheon', '인천']].map(function (pair) {
            return '<button type="button" class="sms-history-chip' + (logFilter.center === pair[0] ? ' is-on' : '') + '" data-log-center="' + pair[0] + '">' + pair[1] + '</button>';
          }).join('') +
        '</div>' +
        '<input type="search" id="workLogQuery" class="issue-history-search" placeholder="회원·대상자 이름 또는 키워드" value="' + esc(logFilter.q) + '">' +
      '</div>';
    if (!list.length) {
      body.innerHTML = html + '<p class="cert-note">조건에 맞는 기록이 없습니다.</p>';
      return;
    }
    body.innerHTML = html + list.map(function (row) {
      var meta = [whenText(row.at), kindLabel(row.kind), centerLabel(row.center), row.pending ? '이 기기' : ''].filter(Boolean).join(' · ');
      var controls = (row.source === 'sms' || row.source === 'issue')
        ? badgeHtml(row.sourceId, row.actor, row.work_status, row.source)
        : '<div class="work-badges"><span class="work-badge work-badge-status is-done">완료</span></div>';
      return '<article class="issue-history-item">' +
        '<div class="issue-history-sum">' +
          '<b>' + esc(row.subject || row.title) + '</b>' +
          '<span>' + esc(row.title) + '</span>' +
          '<small>' + esc(meta) + '</small>' +
        '</div>' +
        controls +
      '</article>';
    }).join('');
  }
  function refreshLog() {
    var jobs = [];
    try { if (window.SmsHistory && SmsHistory.refresh) jobs.push(SmsHistory.refresh()); } catch (e1) {}
    try { if (window.IssueHistory && IssueHistory.refresh) jobs.push(IssueHistory.refresh()); } catch (e2) {}
    return Promise.all(jobs.map(function (p) { return Promise.resolve(p).catch(function () {}); })).then(paintLog, paintLog);
  }
  function bindLog() {
    var root = document.getElementById('panelLog');
    if (!root || root._logBound) return;
    root._logBound = true;
    root.addEventListener('click', function (e) {
      var kind = e.target.closest('[data-log-kind]');
      if (kind) { logFilter.kind = kind.getAttribute('data-log-kind') || ''; paintLog(); return; }
      var center = e.target.closest('[data-log-center]');
      if (center) { logFilter.center = center.getAttribute('data-log-center') || ''; paintLog(); }
    });
    root.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'workLogQuery') {
        logFilter.q = e.target.value;
        paintLog();
        var box = document.getElementById('workLogQuery');
        if (box) {
          box.focus();
          try { box.setSelectionRange(box.value.length, box.value.length); } catch (err) {}
        }
      }
    });
    root.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'workActorPick') {
        setCurrentActor(e.target.value);
        return;
      }
      var box = e.target && e.target.closest && e.target.closest('.work-badges');
      if (!box) return;
      var id = box.getAttribute('data-work-id');
      var source = box.getAttribute('data-work-source');
      var actorSel = box.querySelector('[data-work-actor]');
      var statusSel = box.querySelector('[data-work-status]');
      var patch = {
        actor: actorSel ? actorSel.value : '',
        work_status: statusSel ? statusSel.value : 'draft'
      };
      var job = Promise.resolve();
      if (source === 'sms' && window.SmsHistory && SmsHistory.setWork) job = SmsHistory.setWork(id, patch);
      if (source === 'issue' && window.IssueHistory && IssueHistory.setWork) job = IssueHistory.setWork(id, patch);
      Promise.resolve(job).then(paintLog, paintLog);
    });
  }

  function linkCardHtml(group, item, editing) {
    var go = item.href
      ? '<a class="link-card-go" href="' + esc(item.href) + '"' + (/^https?:/i.test(item.href) ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' +
          '<span class="link-card-ico">' + esc(item.icon || '🔗') + '</span>' +
          '<span class="link-card-txt"><span class="link-card-name">' + esc(item.name) + '</span><span class="link-card-sub">' + esc(item.sub) + '</span></span>' +
        '</a>'
      : '<span class="link-card-go"><span class="link-card-name">' + esc(item.name) + '</span></span>';
    var edit = editing
      ? '<div class="link-edit-row">' +
          '<button type="button" class="btn-sm" data-link-up="' + esc(group.id) + '" data-link-id="' + esc(item.id) + '">위로</button>' +
          '<button type="button" class="btn-sm" data-link-down="' + esc(group.id) + '" data-link-id="' + esc(item.id) + '">아래로</button>' +
          '<button type="button" class="btn-sm" data-link-edit="' + esc(group.id) + '" data-link-id="' + esc(item.id) + '">수정</button>' +
          '<button type="button" class="btn-sm" data-link-del="' + esc(group.id) + '" data-link-id="' + esc(item.id) + '">삭제</button>' +
        '</div>'
      : '';
    return '<div class="link-card">' + go +
      '<button type="button" class="link-copy" data-copy="' + esc(item.copy || item.href) + '">복사</button>' +
      edit +
    '</div>';
  }
  function paintLinks() {
    var root = document.getElementById('panelLinks');
    if (!root) return;
    var board = linkBoard || localBoard() || defaultLinkBoard();
    linkBoard = board;
    var html = '<div class="link-board-tools">' +
      '<button type="button" class="btn btn-ghost" id="btnLinkEdit">' + (linkEditing ? '편집 닫기' : '링크 편집') + '</button>' +
      (linkEditing ? '<button type="button" class="btn btn-print" id="btnLinkSave">서버에 저장</button>' : '') +
      (linkEditing ? '<button type="button" class="btn btn-ghost" id="btnLinkReset">기본 목록</button>' : '') +
      (linkStatus ? '<p class="cert-note">' + esc(linkStatus) + '</p>' : '') +
    '</div>';
    if (linkEditing) {
      html += '<label class="link-lead-edit">머리말 <input id="linkLeadInput" value="' + esc(board.lead) + '"></label>';
    } else {
      html += '<p class="links-lead">' + esc(board.lead) + '</p>';
    }
    board.groups.forEach(function (group) {
      html += '<div class="links-group" data-link-group="' + esc(group.id) + '">' +
        '<div class="links-group-title">' + esc(group.title) +
          (linkEditing
            ? ' <button type="button" class="btn-sm" data-group-up="' + esc(group.id) + '">묶음 위로</button>' +
              ' <button type="button" class="btn-sm" data-group-down="' + esc(group.id) + '">묶음 아래로</button>' +
              ' <button type="button" class="btn-sm" data-group-del="' + esc(group.id) + '">묶음 삭제</button>'
            : '') +
        '</div>' +
        '<div class="links-grid">' + group.items.map(function (item) { return linkCardHtml(group, item, linkEditing); }).join('') + '</div>';
      if (linkEditing) {
        html += '<div class="link-add-row">' +
          '<input data-add-name="' + esc(group.id) + '" placeholder="이름">' +
          '<input data-add-sub="' + esc(group.id) + '" placeholder="설명">' +
          '<input data-add-href="' + esc(group.id) + '" placeholder="주소">' +
          '<button type="button" class="btn-sm" data-link-add="' + esc(group.id) + '">추가</button>' +
        '</div>';
      }
      html += '</div>';
    });
    if (linkEditing) {
      html += '<div class="link-add-row"><input id="linkNewGroup" placeholder="새 묶음 이름"><button type="button" class="btn-sm" id="btnLinkAddGroup">묶음 추가</button></div>';
    }
    root.innerHTML = html;
  }
  function bindLinks() {
    var root = document.getElementById('panelLinks');
    if (!root || root._linkBoardBound) return;
    root._linkBoardBound = true;
    root.addEventListener('click', function (e) {
      if (e.target.id === 'btnLinkEdit') { linkEditing = !linkEditing; paintLinks(); return; }
      if (e.target.id === 'btnLinkSave') {
        var lead = document.getElementById('linkLeadInput');
        if (lead && linkBoard) linkBoard.lead = lead.value;
        saveLinkBoard(linkBoard).then(paintLinks, paintLinks);
        return;
      }
      if (e.target.id === 'btnLinkReset') {
        linkBoard = defaultLinkBoard();
        paintLinks();
        return;
      }
      if (e.target.id === 'btnLinkAddGroup') {
        var name = (document.getElementById('linkNewGroup') || {}).value || '';
        linkBoard = addLinkGroup(linkBoard || defaultLinkBoard(), name);
        paintLinks();
        return;
      }
      var add = e.target.closest('[data-link-add]');
      if (add) {
        var gid = add.getAttribute('data-link-add');
        var nameEl = root.querySelector('[data-add-name="' + gid + '"]');
        var subEl = root.querySelector('[data-add-sub="' + gid + '"]');
        var hrefEl = root.querySelector('[data-add-href="' + gid + '"]');
        linkBoard = addLinkItem(linkBoard, gid, {
          name: nameEl ? nameEl.value : '',
          sub: subEl ? subEl.value : '',
          href: hrefEl ? hrefEl.value : '',
          copy: hrefEl ? hrefEl.value : ''
        });
        paintLinks();
        return;
      }
      var up = e.target.closest('[data-link-up]');
      if (up) { linkBoard = moveLinkItem(linkBoard, up.getAttribute('data-link-up'), up.getAttribute('data-link-id'), -1); paintLinks(); return; }
      var down = e.target.closest('[data-link-down]');
      if (down) { linkBoard = moveLinkItem(linkBoard, down.getAttribute('data-link-down'), down.getAttribute('data-link-id'), 1); paintLinks(); return; }
      var del = e.target.closest('[data-link-del]');
      if (del) { linkBoard = removeLinkItem(linkBoard, del.getAttribute('data-link-del'), del.getAttribute('data-link-id')); paintLinks(); return; }
      var edit = e.target.closest('[data-link-edit]');
      if (edit) {
        var groupId = edit.getAttribute('data-link-edit');
        var itemId = edit.getAttribute('data-link-id');
        var group = findGroup(linkBoard, groupId);
        var item = group && group.items.filter(function (row) { return row.id === itemId; })[0];
        if (!item) return;
        var name = window.prompt('이름', item.name);
        if (name == null) return;
        var sub = window.prompt('설명', item.sub);
        if (sub == null) return;
        var href = window.prompt('주소', item.href);
        if (href == null) return;
        linkBoard = updateLinkItem(linkBoard, groupId, itemId, { name: name, sub: sub, href: href, copy: href.indexOf('tel:') === 0 ? href.slice(4) : href });
        paintLinks();
        return;
      }
      var gUp = e.target.closest('[data-group-up]');
      if (gUp) { linkBoard = moveLinkGroup(linkBoard, gUp.getAttribute('data-group-up'), -1); paintLinks(); return; }
      var gDown = e.target.closest('[data-group-down]');
      if (gDown) { linkBoard = moveLinkGroup(linkBoard, gDown.getAttribute('data-group-down'), 1); paintLinks(); return; }
      var gDel = e.target.closest('[data-group-del]');
      if (gDel) { linkBoard = removeLinkGroup(linkBoard, gDel.getAttribute('data-group-del')); paintLinks(); }
    });
  }
  function mountLinks() {
    bindLinks();
    linkBoard = localBoard() || defaultLinkBoard();
    paintLinks();
    return loadLinkBoard().then(function (board) {
      linkBoard = board;
      paintLinks();
    }, paintLinks);
  }

  function versionListHtml(list, key) {
    var rows = (list || []).filter(function (row) { return row && row.asset_key === key; });
    if (!rows.length) return '<p class="cert-note">아직 남긴 버전이 없습니다. 표가 없으면 이 기기에만 남습니다.</p>';
    return rows.map(function (row) {
      return '<article class="asset-version-item">' +
        '<b>v' + esc(row.version_no) + '</b> ' + esc(row.title || row.asset_key) +
        '<small>적용일 ' + esc(row.effective_on || '—') + (row.is_current ? ' · 현재 사용 중' : '') + '</small>' +
        '<button type="button" class="btn-sm" data-asset-load="' + esc(row.id) + '">불러오기</button>' +
        (row.is_current ? '' : '<button type="button" class="btn-sm" data-asset-current="' + esc(row.id) + '">현재로 표시</button>') +
      '</article>';
    }).join('');
  }
  function paintVersions(boxId, key) {
    var box = document.getElementById(boxId);
    if (!box) return Promise.resolve();
    return loadAssetVersions(key).then(function (list) {
      box.innerHTML = '<div class="reply-label"><span>자료 버전</span></div>' +
        '<p class="cert-lead">수정본을 버전 번호·적용일과 함께 남깁니다. 서버 표가 없으면 이 기기에 저장합니다.</p>' +
        '<div class="asset-version-save">' +
          '<input type="date" data-asset-date="' + esc(key) + '">' +
          '<button type="button" class="btn btn-ghost" data-asset-save="' + esc(key) + '">이 수정본 버전으로 남기기</button>' +
        '</div>' +
        versionListHtml(list, key);
      box._assetList = list;
    });
  }

  function conflictHtml(diff) {
    var rows = (diff && diff.rows) || [];
    return '<div class="payroll-conflict-card">' +
      '<h2>급여 자료가 양쪽에서 바뀌었습니다</h2>' +
      '<p>저장 시각만으로 덮어쓰지 않습니다. 강사별·항목별 차이를 보고 어느 쪽을 쓸지 고르세요. 주민등록번호와 계좌번호는 비교에 넣지 않습니다.</p>' +
      '<table class="payroll-conflict-table"><thead><tr><th>강사</th><th>항목</th><th>이 기기</th><th>시트</th></tr></thead><tbody>' +
      rows.map(function (row) {
        return '<tr><td>' + esc(row.name) + '</td><td>' + esc((row.ym || '') + ' ' + (row.localDesc || row.remoteDesc || row.field)) + '</td><td>' + esc(row.local == null ? '없음' : row.local) + '</td><td>' + esc(row.remote == null ? '없음' : row.remote) + '</td></tr>';
      }).join('') +
      '</tbody></table>' +
      '<div class="chat-actions">' +
        '<button type="button" class="btn btn-print" data-payroll-pick="local">이 기기 적용</button>' +
        '<button type="button" class="btn btn-ghost" data-payroll-pick="remote">시트 적용</button>' +
      '</div>' +
    '</div>';
  }
  function showPayrollConflict(diff) {
    var box = document.getElementById('payrollConflict');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = conflictHtml(diff);
  }
  function hidePayrollConflict() {
    var box = document.getElementById('payrollConflict');
    if (box) { box.hidden = true; box.innerHTML = ''; }
  }

  function mount() {
    bindLog();
    mountLinks();
  }

  window.OpsTrack = {
    mergeWorkLog: mergeWorkLog,
    filterWorkLog: filterWorkLog,
    closeEvents: closeEvents,
    detectPriceDrift: detectPriceDrift,
    driftHtml: driftHtml,
    moneyMentions: moneyMentions,
    diffPayroll: diffPayroll,
    payrollDecision: payrollDecision,
    payrollFingerprint: payrollFingerprint,
    stripSecrets: stripSecrets,
    makePayrollSnapshot: makePayrollSnapshot,
    rememberPayrollSnapshot: rememberPayrollSnapshot,
    loadPayrollSnapshots: loadPayrollSnapshots,
    writeBase: writeBase,
    readBase: readBase,
    saveAssetVersion: saveAssetVersion,
    loadAssetVersions: loadAssetVersions,
    currentVersion: currentVersion,
    markCurrent: markCurrent,
    nextVersionNo: nextVersionNo,
    defaultLinkBoard: defaultLinkBoard,
    addLinkGroup: addLinkGroup,
    addLinkItem: addLinkItem,
    updateLinkItem: updateLinkItem,
    removeLinkItem: removeLinkItem,
    moveLinkItem: moveLinkItem,
    moveLinkGroup: moveLinkGroup,
    removeLinkGroup: removeLinkGroup,
    saveLinkBoard: saveLinkBoard,
    loadLinkBoard: loadLinkBoard,
    badgeHtml: badgeHtml,
    currentActor: currentActor,
    setCurrentActor: setCurrentActor,
    normalizeStatus: normalizeStatus,
    nextStatus: nextStatus,
    statusLabel: statusLabel,
    paintLog: paintLog,
    refreshLog: refreshLog,
    paintVersions: paintVersions,
    showPayrollConflict: showPayrollConflict,
    hidePayrollConflict: hidePayrollConflict,
    mount: mount,
    mountLinks: mountLinks,
    tablesReady: function () { return tablesReady; },
    _test: {
      mergeWorkLog: mergeWorkLog,
      filterWorkLog: filterWorkLog,
      closeEvents: closeEvents,
      detectPriceDrift: detectPriceDrift,
      diffPayroll: diffPayroll,
      payrollDecision: payrollDecision,
      stripSecrets: stripSecrets,
      makePayrollSnapshot: makePayrollSnapshot,
      nextVersionNo: nextVersionNo,
      markCurrent: markCurrent,
      buildVersion: buildVersion,
      defaultLinkBoard: defaultLinkBoard,
      addLinkItem: addLinkItem,
      updateLinkItem: updateLinkItem,
      removeLinkItem: removeLinkItem,
      moveLinkItem: moveLinkItem,
      moveLinkGroup: moveLinkGroup,
      moneyMentions: moneyMentions,
      missingTable: missingTable,
      missingColumn: missingColumn,
      centerOf: centerOf
    }
  };
})();
