/* 관리지원 발급·자료 이력. 문자 기록과 같은 Supabase, 팀 로그인만 서버에 읽고 씁니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var OUTBOX = 'rm_issue_history_outbox';
  var DELETES = 'rm_issue_history_deletes';
  var HIDES = 'rm_issue_history_hides';
  var RESTORES = 'rm_issue_history_restores';
  var CACHE = 'rm_issue_history_cache';
  var KINDS = {
    receipt: 1, certificate: 1, poster: 1, proposal: 1,
    price: 1, brochure: 1, sign: 1, plaque: 1
  };
  var ACTIONS = { print: 1, png: 1, pdf: 1, save: 1 };
  var SENSITIVE = /^(rrn|resident|account|bank|docRrn|docPhone|docAccount|주민|계좌)/i;
  var SELECT_COLS = 'id,issued_at,kind,center,course,org_id,title,recipient,issue_date,doc_no,amount,action,snapshot';
  var ACTOR_KEY = 'rm_work_actor';
  var ACTORS = { '준규 님': 1, '운영이': 1 };
  var clientPromise = null;
  var rows = [];
  var mounts = [];
  var lastSig = '';
  var lastAt = 0;
  var deletedAtReady = true;
  var workColsReady = true;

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
  function hides() { return readJson(HIDES, []) || []; }
  function setHides(list) { writeJson(HIDES, (list || []).slice(-80)); }
  function restores() { return readJson(RESTORES, []) || []; }
  function setRestores(list) { writeJson(RESTORES, (list || []).slice(-80)); }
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
  function missingDeletedAt(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details || err.hint)) || err || '');
    if (/actor|work_status/i.test(msg) && !/deleted_at/i.test(msg)) return false;
    return code === '42703' || code === 'PGRST204' || /deleted_at/i.test(msg);
  }
  function missingWorkCols(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details || err.hint)) || err || '');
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
  function workOf(row) {
    var snap = row && row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {};
    return {
      actor: normalizeActor(row && row.actor) || normalizeActor(snap.actor) || '',
      work_status: normalizeStatus((row && row.work_status) || snap.work_status || 'draft')
    };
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
  function isHidden(row) {
    return !!(row && row.deleted_at);
  }
  function hideStamp(id) {
    var list = hides();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i].deleted_at || true;
    }
    if (deletes().indexOf(id) >= 0) return true;
    return '';
  }
  function wireRow(row) {
    var out = {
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
    if (deletedAtReady && row.deleted_at) out.deleted_at = row.deleted_at;
    if (workColsReady) {
      var work = workOf(row);
      out.actor = work.actor || currentActor();
      out.work_status = work.work_status;
    }
    return out;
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
  function migrateLegacyDeletes() {
    var gone = deletes();
    if (!gone.length) return;
    var list = hides();
    var seen = {};
    list.forEach(function (item) { if (item && item.id) seen[item.id] = true; });
    gone.forEach(function (id) {
      if (!id || seen[id]) return;
      list.push({ id: id, deleted_at: new Date().toISOString() });
      seen[id] = true;
    });
    setHides(list);
    setDeletes([]);
  }

  var flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = Promise.resolve().then(flushOnce).then(function (uploaded) {
      flushing = null;
      var stillHide = deletedAtReady && hides().length;
      if (uploaded && (outbox().length || stillHide || restores().length || deletes().length)) return flush();
    }, function (err) {
      flushing = null;
      throw err;
    });
    return flushing;
  }
  function applyHide(c, item) {
    var id = item && item.id;
    var at = (item && item.deleted_at) || new Date().toISOString();
    if (!id) return Promise.resolve();
    if (!deletedAtReady) return Promise.resolve({ skipped: true });
    return c.from('issue_history').update({ deleted_at: at }).eq('id', id).then(function (res) {
      if (res.error && missingDeletedAt(res.error)) {
        deletedAtReady = false;
        return { skipped: true };
      }
      if (res.error) throw res.error;
    });
  }
  function applyRestore(c, id) {
    if (!id) return Promise.resolve();
    if (!deletedAtReady) return Promise.resolve();
    return c.from('issue_history').update({ deleted_at: null }).eq('id', id).then(function (res) {
      if (res.error && missingDeletedAt(res.error)) {
        deletedAtReady = false;
        return;
      }
      if (res.error) throw res.error;
    });
  }
  function flushOnce() {
    migrateLegacyDeletes();
    var pending = stampIds(outbox());
    var hidden = hides();
    var back = restores();
    if (!pending.length && !hidden.length && !back.length) return Promise.resolve(false);
    return session().then(function (sess) {
      if (!sess) return false;
      return sb().then(function (c) {
        var chain = Promise.resolve();
        if (pending.length) {
          chain = chain.then(function () {
            var write = c.from('issue_history');
            var payload = pending.map(wireRow);
            var op = write.upsert
              ? write.upsert(payload, { onConflict: 'id', ignoreDuplicates: true })
              : write.insert(payload);
            return op.then(function (res) {
              if (res.error && missingWorkCols(res.error)) {
                workColsReady = false;
                var workRetry = c.from('issue_history');
                var workPlain = pending.map(function (row) {
                  var copy = wireRow(row);
                  delete copy.actor;
                  delete copy.work_status;
                  return copy;
                });
                return (workRetry.upsert
                  ? workRetry.upsert(workPlain, { onConflict: 'id', ignoreDuplicates: true })
                  : workRetry.insert(workPlain));
              }
              return res;
            }).then(function (res) {
              if (res.error && missingDeletedAt(res.error)) {
                deletedAtReady = false;
                var retry = c.from('issue_history');
                var plain = pending.map(function (row) {
                  var copy = wireRow(row);
                  delete copy.deleted_at;
                  return copy;
                });
                return (retry.upsert
                  ? retry.upsert(plain, { onConflict: 'id', ignoreDuplicates: true })
                  : retry.insert(plain));
              }
              return res;
            }).then(function (res) {
              if (res.error) throw res.error;
              var sent = {};
              pending.forEach(function (row) { if (row && row.id) sent[row.id] = true; });
              setOutbox(outbox().filter(function (row) { return !row || !sent[row.id]; }));
            });
          });
        }
        hidden.forEach(function (item) {
          chain = chain.then(function () { return applyHide(c, item); });
        });
        if (hidden.length) {
          chain = chain.then(function () {
            if (deletedAtReady) setHides([]);
          });
        }
        back.forEach(function (id) {
          chain = chain.then(function () { return applyRestore(c, id); });
        });
        if (back.length) {
          chain = chain.then(function () { setRestores([]); });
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
    var actor = normalizeActor(entry.actor) || normalizeActor(snapshot.actor) || currentActor();
    var workStatus = normalizeStatus(entry.work_status || snapshot.work_status || 'draft');
    snapshot.actor = actor;
    snapshot.work_status = workStatus;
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
      snapshot: snapshot,
      actor: actor,
      work_status: workStatus,
      deleted_at: entry.deleted_at || null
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
  function markHidden(id, at) {
    id = String(id || '');
    if (!id) return;
    var stamp = at || new Date().toISOString();
    setCache(cache().map(function (row) {
      if (row && row.id === id) return Object.assign({}, row, { deleted_at: stamp });
      return row;
    }));
    setOutbox(outbox().map(function (row) {
      if (row && row.id === id) return Object.assign({}, row, { deleted_at: stamp });
      return row;
    }));
    rows = rows.map(function (row) {
      if (row && row.id === id) return Object.assign({}, row, { deleted_at: stamp });
      return row;
    });
    var pending = outbox().some(function (row) { return row && row.id === id && row.pending !== false; });
    var onlyLocal = outbox().some(function (row) { return row && row.id === id; }) &&
      !cache().some(function (row) { return row && row.id === id && !row.pending; });
    if (!onlyLocal) {
      var list = hides().filter(function (item) { return item && item.id !== id; });
      list.push({ id: id, deleted_at: stamp });
      setHides(list);
    }
    setRestores(restores().filter(function (got) { return got !== id; }));
    return pending;
  }
  function remove(id) {
    id = String(id || '');
    if (!id) return Promise.resolve({ ok: false });
    markHidden(id);
    paintAll();
    return flush().then(function () {
      return load();
    }).then(function () {
      paintAll();
      return { ok: true, hidden: true };
    }).catch(function () {
      paintAll();
      return { queued: true, hidden: true };
    });
  }
  function restore(id) {
    id = String(id || '');
    if (!id) return Promise.resolve({ ok: false });
    setHides(hides().filter(function (item) { return !item || item.id !== id; }));
    setCache(cache().map(function (row) {
      if (row && row.id === id) {
        var copy = Object.assign({}, row);
        delete copy.deleted_at;
        return copy;
      }
      return row;
    }));
    setOutbox(outbox().map(function (row) {
      if (row && row.id === id) {
        var copy = Object.assign({}, row);
        delete copy.deleted_at;
        return copy;
      }
      return row;
    }));
    rows = rows.map(function (row) {
      if (row && row.id === id) {
        var copy = Object.assign({}, row);
        delete copy.deleted_at;
        return copy;
      }
      return row;
    });
    var gone = restores();
    if (gone.indexOf(id) < 0) gone.push(id);
    setRestores(gone);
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

  function applyLocalFlags(row) {
    if (!row || !row.id) return row;
    if (restores().indexOf(row.id) >= 0) {
      var live = Object.assign({}, row);
      delete live.deleted_at;
      return live;
    }
    var stamp = hideStamp(row.id);
    if (stamp) return Object.assign({}, row, { deleted_at: stamp === true ? (row.deleted_at || new Date().toISOString()) : stamp });
    return row;
  }

  function mergeRows(serverRows) {
    migrateLegacyDeletes();
    var seen = {};
    var list = [];
    (serverRows || []).forEach(function (r) {
      if (!r || !r.id || seen[r.id]) return;
      seen[r.id] = true;
      list.push(applyLocalFlags(r));
    });
    outbox().forEach(function (r) {
      if (!r || (r.id && seen[r.id])) return;
      if (r.id) seen[r.id] = true;
      list.push(applyLocalFlags(Object.assign({}, r, { pending: true })));
    });
    cache().forEach(function (r) {
      if (!r || (r.id && seen[r.id])) return;
      if (r.id) seen[r.id] = true;
      list.push(applyLocalFlags(r));
    });
    list.sort(function (a, b) {
      return String(b.issued_at || '').localeCompare(String(a.issued_at || ''));
    });
    setCache(list.filter(function (r) { return r && !r.pending; }).concat(
      list.filter(function (r) { return r && r.pending; })
    ));
    return list;
  }

  function fetchRows(c, withDeleted) {
    var cols = SELECT_COLS;
    if (workColsReady) cols += ',actor,work_status';
    if (withDeleted) cols += ',deleted_at';
    return c.from('issue_history')
      .select(cols)
      .order('issued_at', { ascending: false })
      .limit(200);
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
        return fetchRows(c, deletedAtReady).then(function (res) {
          if (res.error && missingWorkCols(res.error)) {
            workColsReady = false;
            return fetchRows(c, deletedAtReady);
          }
          return res;
        }).then(function (res) {
          if (res.error && missingDeletedAt(res.error)) {
            deletedAtReady = false;
            return fetchRows(c, false);
          }
          return res;
        });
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
      if (mount.showDeleted ? !isHidden(r) : isHidden(r)) return false;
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
      var pending = outbox().length + hides().length + restores().length;
      var list = visibleRows(mount);
      var hiddenCount = rows.filter(function (r) {
        if (!r || !isHidden(r)) return false;
        if ((mount.kinds || []).length && mount.kinds.indexOf(r.kind) < 0) return false;
        return true;
      }).length;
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
          '<button type="button" class="issue-history-chip' + (mount.showDeleted ? ' is-on' : '') + '" data-issue-deleted title="' +
            (mount.showDeleted ? '숨긴 항목 닫기' : '삭제됨 보기(숨긴 항목)') + '">' +
            (mount.showDeleted ? '숨긴 항목 닫기' : '삭제됨 보기') +
            (hiddenCount ? ' · ' + hiddenCount : '') +
          '</button>' +
          (sess ? '<button type="button" class="issue-history-chip" data-issue-logout>로그아웃</button>' : '') +
        '</div>';
      var note = pending ? '<p class="cert-note">이 기기에 아직 올리지 못한 기록 ' + pending + '건이 있습니다.</p>' : '';
      var login = sess ? '' : loginHtml(pending);
      if (!list.length) {
        body.innerHTML = login + tools + note + '<p class="cert-note">' +
          (mount.showDeleted ? '숨긴 기록이 없습니다.' : '아직 발급·저장 기록이 없습니다.') + '</p>';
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
          r.pending ? '이 기기' : '',
          isHidden(r) ? '숨김' : ''
        ].filter(function (part) { return part && part !== 'null' && part !== 'undefined'; }).join(' · ');
        var title = r.recipient || r.title || kindText(r.kind);
        var sub = r.recipient && r.title ? r.title : '';
        var work = workOf(r);
        var actorOpts = ['', '준규 님', '운영이'].map(function (name) {
          return '<option value="' + esc(name) + '"' + (name === work.actor ? ' selected' : '') + '>' + esc(name || '작업자') + '</option>';
        }).join('');
        var statusOpts = [
          ['draft', '초안'],
          ['review', '준규 님 확인'],
          ['done', '완료']
        ].map(function (pair) {
          return '<option value="' + pair[0] + '"' + (pair[0] === work.work_status ? ' selected' : '') + '>' + pair[1] + '</option>';
        }).join('');
        return '<article class="issue-history-item' + (isHidden(r) ? ' is-hidden' : '') + '" data-issue-id="' + esc(r.id) + '">' +
          '<button type="button" class="issue-history-sum" data-issue-load="' + esc(r.id) + '">' +
            '<b>' + esc(title) + '</b>' +
            (sub ? '<span>' + esc(sub) + '</span>' : '') +
            '<small>' + esc(meta) + '</small>' +
          '</button>' +
          '<div class="work-badges" data-issue-work="' + esc(r.id) + '">' +
            '<span class="work-badge work-badge-actor">' + esc(work.actor || '미지정') + '</span>' +
            '<span class="work-badge work-badge-status is-' + esc(work.work_status) + '">' + esc(statusLabel(work.work_status)) + '</span>' +
            '<select class="work-select" data-work-actor aria-label="작업자">' + actorOpts + '</select>' +
            '<select class="work-select" data-work-status aria-label="상태">' + statusOpts + '</select>' +
          '</div>' +
          '<div class="issue-history-actions">' +
            '<button type="button" class="btn btn-ghost" data-issue-load="' + esc(r.id) + '">불러오기</button>' +
            (mount.reissue && (r.kind === 'receipt' || r.kind === 'certificate') && !isHidden(r)
              ? '<button type="button" class="btn btn-ghost" data-issue-reissue="' + esc(r.id) + '">오늘 날짜로 재발행</button>'
              : '') +
            (isHidden(r)
              ? '<button type="button" class="btn btn-ghost" data-issue-restore="' + esc(r.id) + '">복구</button>'
              : '<button type="button" class="btn btn-ghost" data-issue-del="' + esc(r.id) + '">삭제</button>') +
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
      if (e.target.closest('[data-issue-deleted]')) {
        mount.showDeleted = !mount.showDeleted;
        paintMount(mount);
        return;
      }
      var restoreBtn = e.target.closest('[data-issue-restore]');
      if (restoreBtn) {
        mount.showDeleted = false;
        restore(restoreBtn.getAttribute('data-issue-restore'));
        return;
      }
      var del = e.target.closest('[data-issue-del]');
      if (del) {
        if (!window.confirm('이 발급·자료 기록을 숨길까요?\n나중에 「삭제됨 보기」에서 복구할 수 있습니다.')) return;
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
    root.addEventListener('change', function (e) {
      var box = e.target && e.target.closest && e.target.closest('[data-issue-work]');
      if (!box) return;
      var actorSel = box.querySelector('[data-work-actor]');
      var statusSel = box.querySelector('[data-work-status]');
      setWork(box.getAttribute('data-issue-work'), {
        actor: actorSel ? actorSel.value : '',
        work_status: statusSel ? statusSel.value : 'draft'
      });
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

  function parseReceiptNo(docNo) {
    var s = String(docNo || '').trim();
    var m = s.match(/^([A-Za-z]+)-(\d{8})(?:-(\d{1,3}))?$/);
    if (!m) return null;
    return {
      prefix: m[1].toUpperCase(),
      ymd: m[2],
      seq: m[3] ? parseInt(m[3], 10) : 1,
      legacy: !m[3]
    };
  }
  function receiptRowsForSeq(list, prefix, ymd, orgId) {
    var max = 0;
    (list || rows).forEach(function (r) {
      if (!r || r.kind !== 'receipt') return;
      if (orgId && r.org_id && String(r.org_id) !== String(orgId)) return;
      var parsed = parseReceiptNo(r.doc_no);
      if (parsed && parsed.prefix === String(prefix || '').toUpperCase() && parsed.ymd === ymd) {
        if (parsed.seq > max) max = parsed.seq;
        return;
      }
      var day = String(r.issue_date || '').replace(/-/g, '');
      if (day === ymd && (!orgId || !r.org_id || String(r.org_id) === String(orgId))) {
        if (max < 1) max = 1;
      }
    });
    return max;
  }
  function nextReceiptNo(prefix, ymd, orgId, list) {
    var day = String(ymd || '').replace(/-/g, '');
    var head = String(prefix || '').toUpperCase();
    if (!head || !/^\d{8}$/.test(day)) return head && day ? (head + '-' + day) : '';
    var next = receiptRowsForSeq(list, head, day, orgId) + 1;
    return head + '-' + day + '-' + String(next).padStart(2, '0');
  }
  function payDateOf(row) {
    var snap = (row && row.snapshot) || {};
    return parseDate(snap.payDate) || parseDate(row && row.issue_date) || '';
  }
  function findDuplicateReceipts(query) {
    query = query || {};
    var name = String(query.recipient || '').trim();
    var amount = parseAmount(query.amount);
    var payDate = parseDate(query.payDate);
    if (!name || amount == null || !payDate) return [];
    return rows.filter(function (r) {
      if (!r || r.kind !== 'receipt' || isHidden(r)) return false;
      if (query.orgId && r.org_id && String(r.org_id) !== String(query.orgId)) return false;
      if (String(r.recipient || '').trim() !== name) return false;
      if (parseAmount(r.amount) !== amount) return false;
      return payDateOf(r) === payDate;
    });
  }

  function applyWork(item, id, actor, status) {
    if (!item || item.id !== id) return item;
    var snap = Object.assign({}, item.snapshot || {}, { actor: actor, work_status: status });
    return Object.assign({}, item, { actor: actor, work_status: status, snapshot: snap });
  }
  function setWork(id, patch) {
    id = String(id || '');
    if (!id || !findRow(id)) return Promise.resolve({ ok: false });
    var actor = normalizeActor(patch && patch.actor);
    var status = normalizeStatus(patch && patch.work_status);
    rows = rows.map(function (row) { return applyWork(row, id, actor, status); });
    setCache(cache().map(function (row) { return applyWork(row, id, actor, status); }));
    setOutbox(outbox().map(function (row) { return applyWork(row, id, actor, status); }));
    paintAll();
    if (window.OpsTrack && OpsTrack.paintLog) { try { OpsTrack.paintLog(); } catch (ePaint) {} }
    return session().then(function (sess) {
      if (!sess) return { queued: true };
      return sb().then(function (c) {
        var live = findRow(id);
        var snap = live && live.snapshot ? live.snapshot : { actor: actor, work_status: status };
        function write(cols) {
          var body = cols ? { actor: actor, work_status: status, snapshot: snap } : { snapshot: snap };
          return c.from('issue_history').update(body).eq('id', id);
        }
        return write(workColsReady).then(function (res) {
          if (res.error && missingWorkCols(res.error)) {
            workColsReady = false;
            return write(false);
          }
          return res;
        });
      }).then(function (res) {
        if (res && res.error) return { queued: true };
        return { ok: true };
      });
    }).catch(function () { return { queued: true }; });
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
      org: '',
      showDeleted: false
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
    restore: restore,
    setWork: setWork,
    mount: mount,
    refresh: refresh,
    load: load,
    rows: function () { return rows.slice(); },
    nextReceiptNo: nextReceiptNo,
    findDuplicateReceipts: findDuplicateReceipts,
    parseReceiptNo: parseReceiptNo,
    _test: {
      buildRow: buildRow,
      stripSensitive: stripSensitive,
      mergeRows: mergeRows,
      outbox: outbox,
      cache: cache,
      deletes: deletes,
      hides: hides,
      restores: restores,
      parseReceiptNo: parseReceiptNo,
      nextReceiptNo: nextReceiptNo,
      findDuplicateReceipts: findDuplicateReceipts,
      setRows: function (list) { rows = list || []; },
      setWork: setWork,
      workOf: workOf,
      normalizeStatus: normalizeStatus
    }
  };
})();
