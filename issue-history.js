/* 관리지원 발급·자료 이력. 문자 기록과 같은 Supabase, 팀 로그인만 서버에 읽고 씁니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var OUTBOX = 'rm_issue_history_outbox';
  var DELETES = 'rm_issue_history_deletes';
  var CACHE = 'rm_issue_history_cache';
  var KINDS = {
    receipt: 1, certificate: 1, poster: 1, proposal: 1,
    price: 1, brochure: 1, sign: 1, plaque: 1
  };
  var ACTIONS = { print: 1, png: 1, pdf: 1, save: 1 };
  var SENSITIVE = /^(rrn|resident|account|bank|docRrn|docPhone|docAccount|주민|계좌)/i;
  var clientPromise = null;
  var rows = [];
  var mounts = [];
  var lastSig = '';
  var lastAt = 0;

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
  function whenText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function kindText(kind) {
    if (kind === 'receipt') return '영수증';
    if (kind === 'certificate') return '수료증';
    if (kind === 'poster') return '포스터';
    if (kind === 'proposal') return '제안서';
    if (kind === 'price') return '가격표';
    if (kind === 'brochure') return '브로셔';
    if (kind === 'sign') return '입간판';
    if (kind === 'plaque') return '현판';
    return kind || '';
  }
  function actionText(action) {
    if (action === 'print') return '인쇄';
    if (action === 'png') return 'PNG';
    if (action === 'pdf') return 'PDF';
    return '저장';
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
    try {
      if (val == null || (Array.isArray(val) && !val.length)) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }
  function outbox() { return readJson(OUTBOX, []) || []; }
  function setOutbox(list) { writeJson(OUTBOX, (list || []).slice(-80)); }
  function deletes() { return readJson(DELETES, []) || []; }
  function setDeletes(list) { writeJson(DELETES, (list || []).slice(-80)); }
  function cache() { return readJson(CACHE, []) || []; }
  function setCache(list) { writeJson(CACHE, (list || []).slice(0, 200)); }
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
    return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist|issue_history/i.test(msg);
  }
  function stripSensitive(value, depth) {
    depth = depth || 0;
    if (value == null || depth > 8) return value;
    if (Array.isArray(value)) {
      return value.map(function (item) { return stripSensitive(item, depth + 1); });
    }
    if (typeof value !== 'object') {
      if (typeof value === 'string' && value.indexOf('data:') === 0 && value.length > 400) return '';
      return value;
    }
    var out = {};
    Object.keys(value).forEach(function (key) {
      if (SENSITIVE.test(key) || /주민등록|계좌번호/.test(key)) return;
      out[key] = stripSensitive(value[key], depth + 1);
    });
    return out;
  }
  function parseAmount(raw) {
    if (raw == null || raw === '') return null;
    var n = parseInt(String(raw).replace(/[^\d]/g, ''), 10);
    return isNaN(n) ? null : n;
  }
  function parseDate(raw) {
    var s = String(raw || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  }
  function wireRow(row) {
    return {
      id: row.id,
      issued_at: row.issued_at,
      kind: row.kind,
      center: row.center || '',
      course: row.course || '',
      org_id: row.org_id || '',
      title: row.title || '',
      recipient: row.recipient || '',
      issue_date: row.issue_date || null,
      doc_no: row.doc_no || '',
      amount: row.amount == null ? null : row.amount,
      action: row.action || 'save',
      snapshot: row.snapshot || {}
    };
  }
  function session() {
    return sb().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      return r && r.data && r.data.session;
    });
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

  var flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = Promise.resolve().then(flushOnce).then(function (uploaded) {
      flushing = null;
      if (uploaded && (outbox().length || deletes().length)) return flush();
    }, function (err) {
      flushing = null;
      throw err;
    });
    return flushing;
  }
  function flushOnce() {
    var pending = stampIds(outbox());
    var gone = deletes();
    if (!pending.length && !gone.length) return Promise.resolve(false);
    return session().then(function (sess) {
      if (!sess) return false;
      return sb().then(function (c) {
        var chain = Promise.resolve();
        if (pending.length) {
          chain = chain.then(function () {
            var write = c.from('issue_history');
            var op = write.upsert
              ? write.upsert(pending.map(wireRow), { onConflict: 'id', ignoreDuplicates: true })
              : write.insert(pending.map(wireRow));
            return op.then(function (res) {
              if (res.error) throw res.error;
              var sent = {};
              pending.forEach(function (row) { if (row && row.id) sent[row.id] = true; });
              setOutbox(outbox().filter(function (row) { return !row || !sent[row.id]; }));
            });
          });
        }
        if (gone.length) {
          chain = chain.then(function () {
            return c.from('issue_history').delete().in('id', gone).then(function (res) {
              if (res.error) throw res.error;
              setDeletes([]);
            });
          });
        }
        return chain.then(function () { return true; });
      });
    });
  }

  function buildRow(entry) {
    entry = entry || {};
    var kind = KINDS[entry.kind] ? entry.kind : 'receipt';
    var action = ACTIONS[entry.action] ? entry.action : 'save';
    var snapshot = stripSensitive(entry.snapshot || {});
    return {
      id: entry.id || newId(),
      issued_at: entry.issued_at || new Date().toISOString(),
      kind: kind,
      center: String(entry.center || ''),
      course: String(entry.course || ''),
      org_id: String(entry.org_id || ''),
      title: String(entry.title || ''),
      recipient: String(entry.recipient || ''),
      issue_date: parseDate(entry.issue_date),
      doc_no: String(entry.doc_no || ''),
      amount: parseAmount(entry.amount),
      action: action,
      snapshot: snapshot
    };
  }
  function remember(row) {
    var list = cache().filter(function (item) { return item && item.id !== row.id; });
    list.unshift(row);
    setCache(list);
  }
  function record(entry) {
    try {
      var row = buildRow(entry);
      var sig = [row.kind, row.action, row.doc_no, row.recipient, row.title, JSON.stringify(row.snapshot)].join('|');
      var now = Date.now();
      if (sig === lastSig && now - lastAt < 2500) {
        return Promise.resolve({ skipped: true, id: row.id });
      }
      lastSig = sig;
      lastAt = now;
      var q = outbox();
      q.push(row);
      setOutbox(q);
      remember(row);
      paintAll();
      return flush().then(function () {
        return load();
      }).then(function () {
        paintAll();
        var still = outbox().some(function (item) { return item && item.id === row.id; });
        return still ? { queued: true, id: row.id } : { ok: true, id: row.id };
      }).catch(function () {
        paintAll();
        return { queued: true, id: row.id };
      });
    } catch (e) {
      return Promise.resolve({ queued: true });
    }
  }
  function remove(id) {
    id = String(id || '');
    if (!id) return Promise.resolve({ ok: false });
    setCache(cache().filter(function (row) { return !row || row.id !== id; }));
    var pending = outbox();
    var wasPending = pending.some(function (row) { return row && row.id === id; });
    setOutbox(pending.filter(function (row) { return !row || row.id !== id; }));
    rows = rows.filter(function (row) { return !row || row.id !== id; });
    if (!wasPending) {
      var gone = deletes();
      if (gone.indexOf(id) < 0) gone.push(id);
      setDeletes(gone);
    }
    paintAll();
    return flush().then(function () {
      return load();
    }).then(function () {
      paintAll();
      return { ok: true };
    }).catch(function () {
      paintAll();
      return { queued: true };
    });
  }

  function mergeRows(serverRows) {
    var seen = {};
    var gone = {};
    deletes().forEach(function (id) { gone[id] = true; });
    var list = [];
    (serverRows || []).forEach(function (r) {
      if (!r || !r.id || gone[r.id] || seen[r.id]) return;
      seen[r.id] = true;
      list.push(r);
    });
    outbox().forEach(function (r) {
      if (!r || (r.id && (seen[r.id] || gone[r.id]))) return;
      if (r.id) seen[r.id] = true;
      list.push(Object.assign({}, r, { pending: true }));
    });
    cache().forEach(function (r) {
      if (!r || (r.id && (seen[r.id] || gone[r.id]))) return;
      if (r.id) seen[r.id] = true;
      list.push(r);
    });
    list.sort(function (a, b) {
      return String(b.issued_at || '').localeCompare(String(a.issued_at || ''));
    });
    setCache(list.filter(function (r) { return r && !r.pending; }).concat(
      list.filter(function (r) { return r && r.pending; })
    ));
    return list;
  }

  function load() {
    return flush().catch(function () {}).then(function () {
      return session();
    }).then(function (sess) {
      if (!sess) {
        rows = mergeRows([]);
        return;
      }
      return sb().then(function (c) {
        return c.from('issue_history')
          .select('id,issued_at,kind,center,course,org_id,title,recipient,issue_date,doc_no,amount,action,snapshot')
          .order('issued_at', { ascending: false })
          .limit(200);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            rows = mergeRows([]);
            return;
          }
          throw res.error;
        }
        rows = mergeRows(res.data || []);
      });
    }).catch(function () {
      rows = mergeRows([]);
    });
  }

  function visibleRows(mount) {
    var kinds = mount.kinds || [];
    var q = String(mount.query || '').trim().toLowerCase();
    var org = String(mount.org || '').trim().toLowerCase();
    return rows.filter(function (r) {
      if (!r) return false;
      if (kinds.length && kinds.indexOf(r.kind) < 0) return false;
      if (org && String(r.org_id || '').toLowerCase() !== org && String(r.center || '').toLowerCase() !== org) return false;
      if (!q) return true;
      var hay = [r.recipient, r.title, r.doc_no, r.org_id, r.center, r.course, kindText(r.kind)].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  function loginHtml(pending) {
    return '<form class="issue-history-login" data-issue-login>' +
      '<p class="cert-note">기록을 서버에 맞추려면 플래너와 같은 팀 계정으로 로그인하세요. 로그인 전 발급·저장은 이 기기에 모아 두었다가 함께 올립니다.' +
      (pending ? ' 기다리는 기록 ' + pending + '건.' : '') + '</p>' +
      '<input type="email" data-issue-email placeholder="팀 이메일" autocomplete="username">' +
      '<input type="password" data-issue-pass placeholder="비밀번호" autocomplete="current-password">' +
      '<button type="submit" class="btn btn-ghost">기록 맞추기</button>' +
      '<p class="cert-note" data-issue-msg></p>' +
    '</form>';
  }

  function paintMount(mount) {
    var body = document.getElementById(mount.id);
    if (!body) return;
    session().then(function (sess) {
      var pending = outbox().length + deletes().length;
      var list = visibleRows(mount);
      var tools =
        '<div class="issue-history-tools">' +
          '<input type="search" class="issue-history-search" data-issue-search placeholder="회원명·기관·제목 검색" value="' + esc(mount.query || '') + '">' +
          (mount.orgFilter
            ? '<select class="issue-history-org" data-issue-org>' +
                '<option value="">기관 전체</option>' +
                '<option value="incheon"' + (mount.org === 'incheon' ? ' selected' : '') + '>인천</option>' +
                '<option value="yaksu"' + (mount.org === 'yaksu' ? ' selected' : '') + '>약수</option>' +
                '<option value="hbw"' + (mount.org === 'hbw' ? ' selected' : '') + '>홀리스틱</option>' +
                '<option value="tree"' + (mount.org === 'tree' ? ' selected' : '') + '>힐링트리</option>' +
              '</select>'
            : '') +
          (sess ? '<button type="button" class="issue-history-chip" data-issue-logout>로그아웃</button>' : '') +
        '</div>';
      var note = pending ? '<p class="cert-note">이 기기에 아직 올리지 못한 기록 ' + pending + '건이 있습니다.</p>' : '';
      var login = sess ? '' : loginHtml(pending);
      if (!list.length) {
        body.innerHTML = login + tools + note + '<p class="cert-note">아직 발급·저장 기록이 없습니다.</p>';
        return;
      }
      body.innerHTML = login + tools + note + list.map(function (r) {
        var meta = [
          whenText(r.issued_at),
          kindText(r.kind),
          r.doc_no,
          r.issue_date,
          r.org_id || r.center || r.course,
          actionText(r.action),
          r.pending ? '이 기기' : ''
        ].filter(function (part) { return part && part !== 'null' && part !== 'undefined'; }).join(' · ');
        var title = r.recipient || r.title || kindText(r.kind);
        var sub = r.recipient && r.title ? r.title : '';
        return '<article class="issue-history-item" data-issue-id="' + esc(r.id) + '">' +
          '<button type="button" class="issue-history-sum" data-issue-load="' + esc(r.id) + '">' +
            '<b>' + esc(title) + '</b>' +
            (sub ? '<span>' + esc(sub) + '</span>' : '') +
            '<small>' + esc(meta) + '</small>' +
          '</button>' +
          '<div class="issue-history-actions">' +
            '<button type="button" class="btn btn-ghost" data-issue-load="' + esc(r.id) + '">불러오기</button>' +
            (mount.reissue && (r.kind === 'receipt' || r.kind === 'certificate')
              ? '<button type="button" class="btn btn-ghost" data-issue-reissue="' + esc(r.id) + '">오늘 날짜로 재발행</button>'
              : '') +
            '<button type="button" class="btn btn-ghost" data-issue-del="' + esc(r.id) + '">삭제</button>' +
          '</div>' +
        '</article>';
      }).join('');
    }).catch(function (err) {
      var msg = String((err && err.message) || err || '');
      if (/issue_history|schema cache|does not exist|42P01/i.test(msg)) {
        msg = '기록 표가 아직 없습니다. supabase/issue-history.sql 을 한 번 실행해 주세요.';
      }
      body.innerHTML = '<p class="cert-note">' + esc(msg || '기록을 불러오지 못했습니다.') + '</p>';
    });
  }
  function paintAll() {
    mounts.forEach(paintMount);
  }
  function findRow(id) {
    for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].id === id) return rows[i];
    var cached = cache();
    for (var j = 0; j < cached.length; j++) if (cached[j] && cached[j].id === id) return cached[j];
    return null;
  }
  function bindMount(mount) {
    var root = document.getElementById(mount.root || mount.id);
    if (!root || root._issueBound) return;
    root._issueBound = true;
    root.addEventListener('click', function (e) {
      if (e.target.closest('[data-issue-logout]')) {
        sb().then(function (c) { return c.auth.signOut(); }).then(refresh);
        return;
      }
      var del = e.target.closest('[data-issue-del]');
      if (del) {
        remove(del.getAttribute('data-issue-del'));
        return;
      }
      var reissue = e.target.closest('[data-issue-reissue]');
      if (reissue) {
        var again = findRow(reissue.getAttribute('data-issue-reissue'));
        if (again && typeof mount.onRestore === 'function') mount.onRestore(again, { reissue: true });
        else if (again && window.IssueHistoryApp && window.IssueHistoryApp.restore) {
          window.IssueHistoryApp.restore(again, { reissue: true });
        }
        return;
      }
      var loadBtn = e.target.closest('[data-issue-load]');
      if (!loadBtn) return;
      var row = findRow(loadBtn.getAttribute('data-issue-load'));
      if (row && typeof mount.onRestore === 'function') mount.onRestore(row, { reissue: false });
      else if (row && window.IssueHistoryApp && window.IssueHistoryApp.restore) {
        window.IssueHistoryApp.restore(row, { reissue: false });
      }
    });
    root.addEventListener('input', function (e) {
      if (e.target && e.target.matches && e.target.matches('[data-issue-search]')) {
        mount.query = e.target.value;
        paintMount(mount);
        var again = document.getElementById(mount.id);
        var box = again && again.querySelector('[data-issue-search]');
        if (box) {
          box.focus();
          try { box.setSelectionRange(box.value.length, box.value.length); } catch (err) {}
        }
      }
    });
    root.addEventListener('change', function (e) {
      if (e.target && e.target.matches && e.target.matches('[data-issue-org]')) {
        mount.org = e.target.value;
        paintMount(mount);
      }
    });
    root.addEventListener('submit', function (e) {
      var form = e.target.closest('[data-issue-login]');
      if (!form) return;
      e.preventDefault();
      var email = (form.querySelector('[data-issue-email]') || {}).value || '';
      var pass = (form.querySelector('[data-issue-pass]') || {}).value || '';
      var msg = form.querySelector('[data-issue-msg]');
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
    });
  }

  function refresh() {
    return load().then(paintAll, paintAll);
  }
  function mount(id, opts) {
    opts = opts || {};
    var item = {
      id: id,
      root: opts.root || id,
      kinds: opts.kinds || [],
      reissue: !!opts.reissue,
      orgFilter: !!opts.orgFilter,
      onRestore: opts.onRestore,
      query: '',
      org: ''
    };
    mounts = mounts.filter(function (m) { return m.id !== id; });
    mounts.push(item);
    bindMount(item);
    refresh();
    return item;
  }

  rows = mergeRows([]);
  window.IssueHistory = {
    record: record,
    remove: remove,
    mount: mount,
    refresh: refresh,
    load: load,
    rows: function () { return rows.slice(); },
    _test: {
      buildRow: buildRow,
      stripSensitive: stripSensitive,
      mergeRows: mergeRows,
      outbox: outbox,
      cache: cache,
      deletes: deletes
    }
  };
})();
