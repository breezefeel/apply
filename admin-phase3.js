/* 관리지원 3단계: 미예약 주간 비교, 문자 예약·실패 재발송 보조, 세금 요약 묶음.
   새 표가 없어도 기기 저장으로 동작합니다. 주민등록번호·계좌번호는 저장하거나 출력하지 않습니다.
   문자 실제 발송은 이 파일이 하지 않습니다. */
(function () {
  var URL = 'https://zjjziazvnhbkyygrtoxs.supabase.co';
  var KEY = 'sb_publishable_wohPCoYeIohjOW0KulBAvw_5qSTVV5F';
  var LOCAL = 'rm_unbooked_weeks';
  var KEEP = 16;
  var clientPromise = null;
  var tableReady = true;
  var weeks = [];
  var lastSource = 'local';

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
  function digits(raw) {
    return String(raw || '').replace(/\D/g, '');
  }
  function phoneText(raw) {
    var d = digits(raw);
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d || String(raw || '');
  }
  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function missingTable(err) {
    var code = String((err && err.code) || '');
    var msg = String((err && (err.message || err.details)) || err || '');
    return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist|unbooked_weeks/i.test(msg);
  }
  function session() {
    return sb().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      return r && r.data && r.data.session;
    }).catch(function () { return null; });
  }

  function kstParts(date) {
    var d = date instanceof Date ? date : new Date(date);
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(d);
    var map = {};
    parts.forEach(function (p) { map[p.type] = p.value; });
    var hour = parseInt(map.hour, 10);
    if (hour === 24) hour = 0;
    return {
      y: parseInt(map.year, 10),
      m: parseInt(map.month, 10),
      d: parseInt(map.day, 10),
      h: hour,
      min: parseInt(map.minute, 10)
    };
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function weekKeyFromYmd(y, m, d) {
    var utc = new Date(Date.UTC(y, m - 1, d));
    var day = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - day);
    var year = utc.getUTCFullYear();
    var yearStart = new Date(Date.UTC(year, 0, 1));
    var week = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
    return year + '-W' + pad2(week);
  }
  function weekKey(date) {
    var p = kstParts(date || new Date());
    return weekKeyFromYmd(p.y, p.m, p.d);
  }
  function mondayOfWeek(key) {
    var m = String(key || '').match(/^(\d{4})-W(\d{2})$/);
    if (!m) return null;
    var year = parseInt(m[1], 10);
    var week = parseInt(m[2], 10);
    var jan4 = new Date(Date.UTC(year, 0, 4));
    var day = jan4.getUTCDay() || 7;
    var monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
    return monday;
  }
  function prevWeekKey(key) {
    var mon = mondayOfWeek(key);
    if (!mon) return '';
    mon.setUTCDate(mon.getUTCDate() - 7);
    return weekKeyFromYmd(mon.getUTCFullYear(), mon.getUTCMonth() + 1, mon.getUTCDate());
  }
  function centerOf(raw) {
    var s = String(raw || '');
    if (/인천|작전|incheon/i.test(s)) return 'incheon';
    if (/약수|yaksu/i.test(s)) return 'yaksu';
    return '';
  }
  function branchLabel(code) {
    if (code === 'incheon') return '인천';
    if (code === 'yaksu') return '약수';
    return String(code || '');
  }
  function memberKey(row) {
    var branch = centerOf(row && row.branch) || String((row && row.branch) || '');
    var phone = digits(row && row.phone);
    var name = String((row && row.name) || '').trim();
    if (phone) return branch + '|' + phone;
    return branch + '|' + name;
  }
  function snapshotRows(rows) {
    return (rows || []).map(function (row) {
      row = row || {};
      var unbooked = parseInt(row.unbooked, 10);
      if (!isFinite(unbooked)) unbooked = 0;
      var item = {
        key: memberKey(row),
        name: String(row.name || '').trim(),
        phone: phoneText(row.phone),
        instructor: String(row.instructor || '').trim(),
        branch: centerOf(row.branch) || String(row.branch || '').trim(),
        remain: row.remain == null ? '' : row.remain,
        reserved: row.reserved == null ? '' : row.reserved,
        unbooked: unbooked,
        gap: unbooked > 0
      };
      return item;
    }).filter(function (row) { return row.name || row.phone; });
  }
  function gapRows(rows, instructor) {
    return (rows || []).filter(function (row) {
      if (!row || !row.gap) return false;
      if (instructor && String(row.instructor || '') !== instructor) return false;
      return true;
    });
  }
  function diffWeeks(currentRows, previousRows) {
    var cur = gapRows(currentRows);
    var prev = gapRows(previousRows);
    var prevMap = {};
    var curMap = {};
    prev.forEach(function (row) { if (row.key) prevMap[row.key] = row; });
    cur.forEach(function (row) { if (row.key) curMap[row.key] = row; });
    return {
      added: cur.filter(function (row) { return !prevMap[row.key]; }),
      kept: cur.filter(function (row) { return !!prevMap[row.key]; }),
      resolved: prev.filter(function (row) { return !curMap[row.key]; }),
      current: cur.length,
      previous: prev.length
    };
  }
  function csvCell(value) {
    var s = String(value == null ? '' : value);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function unbookedCsv(rows, instructor) {
    var list = gapRows(rows, instructor);
    var lines = [['강사', '회원', '연락처', '지점', '남은횟수', '예약횟수', '미예약횟수'].map(csvCell).join(',')];
    list.forEach(function (row) {
      lines.push([
        row.instructor || '',
        row.name || '',
        row.phone || '',
        branchLabel(row.branch),
        row.remain,
        row.reserved,
        row.unbooked
      ].map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }
  function unbookedClipboard(rows, instructor) {
    var list = gapRows(rows, instructor);
    var order = [];
    var groups = {};
    list.forEach(function (row) {
      var name = row.instructor || '담당 없음';
      if (!groups[name]) {
        groups[name] = [];
        order.push(name);
      }
      groups[name].push(row);
    });
    if (!order.length) return '미예약 회원이 없습니다.';
    return order.map(function (name) {
      var lines = groups[name].map(function (row) {
        return (row.name || '이름 없음') + ' ' + (row.phone || '') + ' · 미예약 ' + row.unbooked;
      });
      return '[' + name + ']\n' + lines.join('\n');
    }).join('\n\n');
  }

  function localWeeks() {
    var list = readJson(LOCAL, []);
    return Array.isArray(list) ? list : [];
  }
  function setLocalWeeks(list) {
    var next = (list || []).slice().sort(function (a, b) {
      return String(b.saved_at || '').localeCompare(String(a.saved_at || ''));
    }).slice(0, KEEP * 2);
    writeJson(LOCAL, next);
    weeks = next;
    return next;
  }
  function upsertLocal(entry) {
    var list = localWeeks().filter(function (row) {
      return !(row && row.week_key === entry.week_key && row.branch === entry.branch);
    });
    list.push(entry);
    return setLocalWeeks(list);
  }
  function findWeek(week, branch) {
    var list = weeks.length ? weeks : localWeeks();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].week_key === week && list[i].branch === branch) return list[i];
    }
    return null;
  }
  function mergeWeeks(remote, local) {
    var map = {};
    (local || []).forEach(function (row) {
      if (!row || !row.week_key) return;
      map[row.week_key + '|' + row.branch] = row;
    });
    (remote || []).forEach(function (row) {
      if (!row || !row.week_key) return;
      var id = row.week_key + '|' + row.branch;
      var prev = map[id];
      if (!prev || String(row.saved_at || '') >= String(prev.saved_at || '')) map[id] = row;
    });
    return Object.keys(map).map(function (id) { return map[id]; });
  }

  function loadWeeks() {
    var local = localWeeks();
    weeks = local;
    return session().then(function (sess) {
      if (!sess || !tableReady) {
        lastSource = 'local';
        return { source: 'local', fallback: !tableReady || !sess, rows: local };
      }
      return sb().then(function (c) {
        return c.from('unbooked_weeks').select('week_key,branch,saved_at,rows').order('saved_at', { ascending: false }).limit(KEEP * 2);
      }).then(function (res) {
        if (res.error) {
          if (missingTable(res.error)) {
            tableReady = false;
            lastSource = 'local';
            return { source: 'local', fallback: true, rows: local };
          }
          throw res.error;
        }
        var remote = (res.data || []).map(function (row) {
          return {
            week_key: row.week_key,
            branch: row.branch,
            saved_at: row.saved_at,
            rows: snapshotRows(row.rows || [])
          };
        });
        weeks = setLocalWeeks(mergeWeeks(remote, local));
        lastSource = 'server';
        return { source: 'server', rows: weeks };
      });
    }).catch(function () {
      lastSource = 'local';
      weeks = local;
      return { source: 'local', fallback: true, rows: local };
    });
  }

  function saveWeek(branch, rows, when) {
    var code = centerOf(branch) || String(branch || '');
    var entry = {
      week_key: weekKey(when || new Date()),
      branch: code,
      saved_at: new Date().toISOString(),
      rows: snapshotRows(rows)
    };
    upsertLocal(entry);
    return session().then(function (sess) {
      if (!sess || !tableReady) {
        lastSource = 'local';
        return { local: true, fallback: !tableReady, entry: entry };
      }
      return sb().then(function (c) {
        return c.from('unbooked_weeks').upsert({
          week_key: entry.week_key,
          branch: entry.branch,
          saved_at: entry.saved_at,
          rows: entry.rows
        }, { onConflict: 'week_key,branch' });
      }).then(function (res) {
        if (res && res.error) {
          if (missingTable(res.error)) {
            tableReady = false;
            lastSource = 'local';
            return { local: true, fallback: true, entry: entry };
          }
          throw res.error;
        }
        lastSource = 'server';
        return { ok: true, entry: entry };
      });
    }).catch(function () {
      lastSource = 'local';
      return { local: true, fallback: true, entry: entry };
    });
  }

  function captureWeeks(rawRows, when) {
    var all = rawRows || [];
    var jobs = ['yaksu', 'incheon'].map(function (branch) {
      var subset = all.filter(function (row) { return centerOf(row && row.branch) === branch; });
      return saveWeek(branch, subset, when);
    });
    return Promise.all(jobs).then(function (results) {
      return loadWeeks().then(function () { return results; });
    });
  }

  function peopleLine(list) {
    if (!list.length) return '없음';
    return list.map(function (row) {
      var name = esc(row.name || '이름 없음');
      return row.instructor ? (name + ' (' + esc(row.instructor) + ')') : name;
    }).join(', ');
  }
  function weekCompareHtml(branch, rawRows, instructor) {
    var code = centerOf(branch) || String(branch || '');
    var currentKey = weekKey(new Date());
    var previousKey = prevWeekKey(currentKey);
    var currentSnap = snapshotRows((rawRows || []).filter(function (row) {
      return !code || centerOf(row && row.branch) === code;
    }));
    var stored = findWeek(currentKey, code);
    if (stored && stored.rows && stored.rows.length) currentSnap = stored.rows;
    if (instructor) {
      currentSnap = currentSnap.filter(function (row) { return String(row.instructor || '') === instructor; });
    }
    var prevSnap = findWeek(previousKey, code);
    var prevRows = prevSnap ? (prevSnap.rows || []) : [];
    if (instructor) {
      prevRows = prevRows.filter(function (row) { return String(row.instructor || '') === instructor; });
    }
    var diff = diffWeeks(currentSnap, prevRows);
    var sourceNote = lastSource === 'server'
      ? '이번 주 목록을 서버에 저장했습니다.'
      : '표가 없거나 로그인 전이라 이번 주 목록을 이 기기에 저장했습니다.';
    var head = '<div class="unbooked-week-hd"><b>주간 비교 · ' + esc(currentKey) + '</b><small>' + esc(sourceNote) + '</small></div>';
    var actions = '<div class="unbooked-week-actions">' +
      '<button type="button" class="btn btn-ghost" data-unbooked-copy>강사별 목록 복사</button>' +
      '<button type="button" class="btn btn-ghost" data-unbooked-csv>CSV 다운로드</button>' +
      '</div>';
    if (!prevSnap) {
      return head +
        '<p class="unbooked-week-note">직전 주(' + esc(previousKey) + ') 기록이 없습니다. 다음 주에 신규·해결·유지를 비교합니다. 이번 주 미예약 ' + gapRows(currentSnap).length + '명.</p>' +
        actions;
    }
    return head +
      '<div class="unbooked-week-grid">' +
        '<div class="unbooked-week-card is-new"><b>신규 미예약</b><strong>' + diff.added.length + '</strong><span>' + peopleLine(diff.added) + '</span></div>' +
        '<div class="unbooked-week-card is-done"><b>해결된 인원</b><strong>' + diff.resolved.length + '</strong><span>' + peopleLine(diff.resolved) + '</span></div>' +
        '<div class="unbooked-week-card is-keep"><b>유지 인원</b><strong>' + diff.kept.length + '</strong><span>' + peopleLine(diff.kept) + '</span></div>' +
      '</div>' +
      '<p class="unbooked-week-note">직전 주 ' + esc(previousKey) + ' 미예약 ' + diff.previous + '명 · 이번 주 ' + diff.current + '명</p>' +
      actions;
  }
  function paintWeek(branch, rawRows, instructor) {
    var box = document.getElementById('unbookedWeek');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = weekCompareHtml(branch, rawRows, instructor);
  }

  function failedPeople(row) {
    row = row || {};
    var failed = row.failed || [];
    var people = row.recipients || [];
    if (!failed.length) return [];
    var direct = [];
    var tails = [];
    failed.forEach(function (item) {
      if (item == null) return;
      if (typeof item === 'string' || typeof item === 'number') {
        var raw = digits(item);
        if (raw.length >= 8) direct.push({ name: '', phone: raw });
        else if (raw) tails.push(raw);
        return;
      }
      var phone = digits(item.phone || item.to || item.number || '');
      var name = String(item.name || '').trim();
      if (phone.length >= 8) {
        direct.push({ name: name, phone: phone });
        return;
      }
      var tail = digits(item.phoneTail || item.tail || item.phone || '');
      if (tail) tails.push(tail);
    });
    var out = [];
    var seen = {};
    function add(person) {
      var phone = digits(person && person.phone);
      if (!phone || seen[phone]) return;
      seen[phone] = true;
      var name = String((person && person.name) || '').trim();
      if (!name) {
        people.forEach(function (p) {
          if (digits(p && p.phone) === phone) name = String((p && p.name) || '').trim();
        });
      }
      out.push({ name: name, phone: phone });
    }
    direct.forEach(add);
    if (tails.length) {
      people.forEach(function (p) {
        var phone = digits(p && p.phone);
        var hit = tails.some(function (tail) { return phone.slice(-tail.length) === tail; });
        if (hit) add({ name: p && p.name, phone: phone });
      });
    }
    return out;
  }

  function isQuietHour(date) {
    var p = kstParts(date || new Date());
    return p.h >= 21 || p.h < 8;
  }
  function nextAllowedKst(date) {
    var src = date instanceof Date ? date : new Date(date || Date.now());
    if (!isQuietHour(src)) return src;
    var p = kstParts(src);
    var y = p.y;
    var m = p.m;
    var d = p.d;
    if (p.h >= 21) {
      var next = new Date(Date.UTC(y, m - 1, d + 1));
      y = next.getUTCFullYear();
      m = next.getUTCMonth() + 1;
      d = next.getUTCDate();
    }
    return new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  }
  function formatKst(date) {
    var p = kstParts(date);
    return p.y + '-' + pad2(p.m) + '-' + pad2(p.d) + ' ' + pad2(p.h) + ':' + pad2(p.min) + ' KST';
  }
  function toDatetimeLocal(date) {
    var p = kstParts(date);
    return p.y + '-' + pad2(p.m) + '-' + pad2(p.d) + 'T' + pad2(p.h) + ':' + pad2(p.min);
  }
  function parseDatetimeLocal(value) {
    var m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5], 0));
  }
  function reservePayload(input) {
    input = input || {};
    var at = input.reserveAt instanceof Date ? input.reserveAt : parseDatetimeLocal(input.reserveAt);
    var phones = (input.phones || []).map(digits).filter(Boolean);
    var body = {
      action: 'academySendNoticeSms',
      text: String(input.text || ''),
      phones: phones,
      course: String(input.course || ''),
      reserveAt: at ? at.toISOString() : '',
      reserveAtKst: at ? formatKst(at) : ''
    };
    var text = [
      '예약 발송 안내 (이 화면은 즉시 발송만 연결되어 있습니다. 아래 내용을 복사해 솔라피에서 예약하세요.)',
      '예약 시각: ' + (body.reserveAtKst || '없음'),
      '과정: ' + (body.course || ''),
      '받는 번호: ' + phones.map(phoneText).join(', '),
      '',
      body.text,
      '',
      JSON.stringify(body)
    ].join('\n');
    return { body: body, text: text };
  }

  var SECRET_KEY = /rrn|resident|account|bank|주민|계좌/i;
  function stripSecrets(value, depth) {
    depth = depth || 0;
    if (value == null || depth > 6) return value;
    if (Array.isArray(value)) return value.map(function (item) { return stripSecrets(item, depth + 1); });
    if (typeof value !== 'object') return value;
    var out = {};
    Object.keys(value).forEach(function (key) {
      if (SECRET_KEY.test(key)) return;
      out[key] = stripSecrets(value[key], depth + 1);
    });
    return out;
  }
  function money(n) {
    var v = Math.round(Number(n) || 0);
    return v;
  }
  function taxBundle(input) {
    input = stripSecrets(input || {});
    var rows = (input.rows || []).map(function (row) {
      row = stripSecrets(row || {});
      return {
        name: String(row.name || '').trim() || '(이름 없음)',
        job: String(row.job || '').trim(),
        amount: money(row.amount),
        income: money(row.income),
        local: money(row.local),
        net: money(row.net)
      };
    });
    var amount = 0;
    var income = 0;
    var local = 0;
    var net = 0;
    rows.forEach(function (row) {
      amount += row.amount;
      income += row.income;
      local += row.local;
      net += row.net;
    });
    var close = input.close || {};
    return {
      ym: String(input.ym || ''),
      payerName: String(input.payerName || ''),
      bizNo: String(input.bizNo || ''),
      payerTab: String(input.payerTab || ''),
      dueWithhold: String(input.dueWithhold || ''),
      dueSimple: String(input.dueSimple || ''),
      count: rows.length,
      amount: amount,
      income: income,
      local: local,
      net: net,
      rows: rows,
      close: {
        withhold: !!close.withhold,
        simple: !!close.simple,
        wetax: !!close.wetax,
        withholdAt: String(close.withholdAt || ''),
        simpleAt: String(close.simpleAt || ''),
        wetaxAt: String(close.wetaxAt || '')
      }
    };
  }
  function won(n) {
    return money(n).toLocaleString('ko-KR') + '원';
  }
  function closeText(done, at) {
    return done ? ('완료' + (at ? ' · ' + at : '')) : '미완료';
  }
  function taxBundleCsv(bundle) {
    bundle = taxBundle(bundle);
    var rows = [
      ['구분', '항목', '값'],
      ['지급연월', '지급연월', bundle.ym],
      ['상호', '상호', bundle.payerName],
      ['상호', '사업자등록번호', bundle.bizNo],
      ['원천세', '인원', bundle.count],
      ['원천세', '총지급액', bundle.amount],
      ['원천세', '소득세', bundle.income],
      ['원천세', '지방소득세', bundle.local],
      ['원천세', '마감', closeText(bundle.close.withhold, bundle.close.withholdAt)],
      ['원천세', '마감일', bundle.dueWithhold],
      ['간이지급', '마감', closeText(bundle.close.simple, bundle.close.simpleAt)],
      ['간이지급', '마감일', bundle.dueSimple],
      ['위택스', '과세표준', bundle.income],
      ['위택스', '특별징수세액', bundle.local],
      ['위택스', '마감', closeText(bundle.close.wetax, bundle.close.wetaxAt)],
      ['간이지급', '성명', '업종', '지급액', '소득세', '지방소득세', '실지급액']
    ];
    bundle.rows.forEach(function (row) {
      rows.push(['간이지급', row.name, row.job, row.amount, row.income, row.local, row.net]);
    });
    return '\uFEFF' + rows.map(function (line) {
      return line.map(csvCell).join(',');
    }).join('\r\n');
  }
  function taxBundleHtml(bundle) {
    bundle = taxBundle(bundle);
    var people = bundle.rows.map(function (row) {
      return '<tr><td>' + esc(row.name) + '</td><td>' + esc(row.job || '—') + '</td><td>' + won(row.amount) + '</td><td>' + won(row.income) + '</td><td>' + won(row.local) + '</td><td>' + won(row.net) + '</td></tr>';
    }).join('') || '<tr><td colspan="6">이 달 지급 내역이 없습니다.</td></tr>';
    return '<h1>세금 신고 요약</h1>' +
      '<p class="sub">' + esc(bundle.payerTab || bundle.payerName) + ' · 지급연월 ' + esc(bundle.ym || '—') + ' · 확인용이며 공식 신고서가 아닙니다. 주민등록번호와 계좌번호는 넣지 않습니다.</p>' +
      '<table><tbody>' +
        '<tr><th>상호</th><td>' + esc(bundle.payerName || '—') + '</td></tr>' +
        '<tr><th>사업자등록번호</th><td>' + esc(bundle.bizNo || '—') + '</td></tr>' +
        '<tr><th>원천세 인원</th><td>' + bundle.count + '명</td></tr>' +
        '<tr><th>총지급액</th><td>' + won(bundle.amount) + '</td></tr>' +
        '<tr><th>소득세</th><td>' + won(bundle.income) + '</td></tr>' +
        '<tr><th>지방소득세</th><td>' + won(bundle.local) + '</td></tr>' +
        '<tr><th>원천세 마감</th><td>' + esc(closeText(bundle.close.withhold, bundle.close.withholdAt)) + ' · ' + esc(bundle.dueWithhold || '—') + '</td></tr>' +
        '<tr><th>간이지급 마감</th><td>' + esc(closeText(bundle.close.simple, bundle.close.simpleAt)) + ' · ' + esc(bundle.dueSimple || '—') + '</td></tr>' +
        '<tr><th>위택스 과세표준</th><td>' + won(bundle.income) + '</td></tr>' +
        '<tr><th>위택스 특별징수세액</th><td>' + won(bundle.local) + '</td></tr>' +
        '<tr><th>위택스 마감</th><td>' + esc(closeText(bundle.close.wetax, bundle.close.wetaxAt)) + '</td></tr>' +
      '</tbody></table>' +
      '<h2>간이지급명세서 요약</h2>' +
      '<table><thead><tr><th>성명</th><th>업종</th><th>지급액</th><th>소득세</th><th>지방소득세</th><th>실지급액</th></tr></thead><tbody>' + people + '</tbody></table>';
  }

  window.AdminPhase3 = {
    weekKey: weekKey,
    prevWeekKey: prevWeekKey,
    snapshotRows: snapshotRows,
    diffWeeks: diffWeeks,
    unbookedCsv: unbookedCsv,
    unbookedClipboard: unbookedClipboard,
    saveWeek: saveWeek,
    loadWeeks: loadWeeks,
    captureWeeks: captureWeeks,
    paintWeek: paintWeek,
    weekCompareHtml: weekCompareHtml,
    failedPeople: failedPeople,
    isQuietHour: isQuietHour,
    nextAllowedKst: nextAllowedKst,
    formatKst: formatKst,
    toDatetimeLocal: toDatetimeLocal,
    parseDatetimeLocal: parseDatetimeLocal,
    reservePayload: reservePayload,
    taxBundle: taxBundle,
    taxBundleCsv: taxBundleCsv,
    taxBundleHtml: taxBundleHtml,
    source: function () { return lastSource; },
    _test: {
      setWeeks: function (list) { weeks = list || []; setLocalWeeks(weeks); },
      setTableReady: function (on) { tableReady = !!on; },
      localWeeks: localWeeks,
      findWeek: findWeek,
      kstParts: kstParts,
      centerOf: centerOf
    }
  };
})();
