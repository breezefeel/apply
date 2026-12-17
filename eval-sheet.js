/* 강사앱 평가지 — 문구 정리, 그림 표시, 비교, PDF.
   planBuildPdf / planJpegBytes / planDownloadBlob 는 영수증.html 과 같은 구현이다.
   화면·PDF에 금지어를 남기지 않기 위해 회원에게 나가는 문장은 evalScrubForbidden_ 를 거친다. */
(function (factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    Object.keys(api).forEach(function (k) { window[k] = api[k]; });
  }
})(function () {
  var EVAL_PDF_W = 1240;
  var EVAL_PDF_H = 1754;
  var EVAL_PDF_MARGIN = 71;

  function evalLegacyWord_(key) {
    var map = {
      pain: '\uD1B5\uC99D',
      treat: '\uCE58\uB8CC',
      fix: '\uAD50\uC815',
      clinic: '\uC9C4\uB8CC',
      cure: '\uC644\uCE58',
      meridian: '\uACBD\uB77D',
      lift: '\uD398\uC774\uC2A4\uB9AC\uD504\uD2B8',
      brand: '\uB354\uC6F0\uB2C8\uC2A4'
    };
    return map[key] || '';
  }

  /* forbidden-scan:off */
  function evalScrubForbidden_(text) {
    var s = String(text == null ? '' : text);
    var holds = [];
    s = s.replace(/IFC\s*얼굴\s*교정|국제얼굴교정학회|얼굴교정학회/g, function (m) {
      holds.push(m);
      return '\u0001' + (holds.length - 1) + '\u0001';
    });
    s = s.replace(/페이스리프트/g, '얼굴 관리');
    s = s.replace(/더웰니스/g, '');
    s = s.replace(/완치/g, '');
    s = s.replace(/진료/g, '확인');
    s = s.replace(/치료/g, '관리');
    s = s.replace(/통증/g, '불편함');
    s = s.replace(/경락/g, '');
    s = s.replace(/교정/g, '관리');
    s = s.replace(/\u0001(\d+)\u0001/g, function (_, i) { return holds[Number(i)] || ''; });
    return s.replace(/[ \t]{2,}/g, ' ').replace(/\s+\n/g, '\n').trim();
  }
  /* forbidden-scan:on */

  function evalAliasChipVal_(sec, val) {
    var raw = String(val == null ? '' : val);
    var pain = evalLegacyWord_('pain');
    var fix = evalLegacyWord_('fix');
    var treat = evalLegacyWord_('treat');
    var map = {
      '\uC55E\uD2C0\uC5B4\uC9D0': '앞으로 비틀린 모습',
      '\uC694\uCD94\uC804\uB9CC': '허리 전만',
      '\uCC99\uCD94 \uCE21\uB9CC \uC758\uC2EC': '척추가 옆으로 휜 모습'
    };
    map['\uC790\uC138\u00B7\uCCB4\uD615 ' + fix] = '자세·체형 관리';
    map['\uC5BC\uAD74 ' + fix + '\u00B7\uAD00\uB9AC'] = '얼굴 관리';
    map[treat + ' \uD6C4 \uC720\uC9C0'] = '병원 확인 후 관리';
    map['\uC608\uBC29\u00B7\uC2B5\uAD00 ' + fix] = '예방·습관 만들기';
    map[pain + ' \uC7AC\uBC1C \uAC71\uC815'] = '불편함 재발 걱정';
    if ((sec === 'goal' || sec === 'mov_pattern' || sec === 'pattern') && raw === pain) return '불편함';
    if (map[raw]) return map[raw];
    var m = raw.match(/^(.*?) · (.*)$/);
    if (m && map[m[2]]) return m[1] + ' · ' + map[m[2]];
    if (m && (sec === 'mov_pattern' || sec === 'pattern') && m[2] === pain) return m[1] + ' · 불편함';
    return raw;
  }

  function evalReevalSessionNo_(attend) {
    attend = parseInt(attend, 10) || 0;
    if (attend > 0 && attend % 8 === 0) return attend;
    return attend + 1;
  }

  function evalIsReevalSession_(attend) {
    var n = evalReevalSessionNo_(attend);
    return n >= 8 && n % 8 === 0;
  }

  function evalDiffPhrase_(beforeText, afterText) {
    function lines(t) {
      var seen = {};
      return String(t || '').split('\n').map(function (s) { return s.trim(); }).filter(function (s) {
        if (!s || seen[s]) return false;
        seen[s] = 1;
        return true;
      });
    }
    var b = lines(beforeText);
    var a = lines(afterText);
    var bMap = {};
    var aMap = {};
    b.forEach(function (x) { bMap[x] = 1; });
    a.forEach(function (x) { aMap[x] = 1; });
    var onlyB = b.filter(function (x) { return !aMap[x]; });
    var onlyA = a.filter(function (x) { return !bMap[x]; });
    if (!b.length && !a.length) return '';
    if (!onlyB.length && !onlyA.length) return '그대로';
    if (onlyB.length && !onlyA.length) return '줄어듦';
    if (!onlyB.length && onlyA.length) return b.length ? '늘어둠' : '새로 보임';
    return '줄어듦 · 새로 보임';
  }

  function evalBuildCompareRows_(pairs) {
    return (pairs || []).map(function (row) {
      return {
        label: row.label || '',
        before: evalScrubForbidden_(row.before || ''),
        after: evalScrubForbidden_(row.after || ''),
        change: row.change || evalDiffPhrase_(row.before, row.after)
      };
    }).filter(function (row) { return row.before || row.after; });
  }

  function evalSmileOptions_() {
    return [
      '입술이 벌어진 채 휴식',
      '좌우 스마일 높이·볼륨 다름',
      '스마일 때 턱이 앞·옆으로',
      '혀가 바닥에 깔림',
      '입으로 숨·어깨 들림',
      '표정 때 목·두피가 따라옴',
      '스마일 때 호흡이 멈춤'
    ];
  }

  function evalBodyInspectionGroups_() {
    return [
      { group: '목', sideChips: true, options: ['거북목', '일자목', '기울어짐', '앞으로 비틀린 모습'] },
      { group: '어깨', sideChips: true, options: ['라운드 숄더', '내려감', '앞으로 비틀린 모습'] },
      { group: '등', options: ['굽은 등', 'Lt 좁아짐', 'Rt 좁아짐', '척추가 옆으로 휜 모습', '앞으로 비틀린 모습'] },
      { group: '허리', options: ['허리 전만', 'Lt 좁아짐', 'Rt 좁아짐', '앞으로 비틀린 모습'] },
      { group: '골반', options: ['골반 틀어짐', 'Lt 낮음', 'Rt 낮음', '앞으로 비틀린 모습'] },
      { group: '무릎·다리', options: ['오다리', 'X자 다리'] }
    ];
  }

  function evalBodyMoveChecks_() {
    return ['서 있는 자세', '걷기', '앞으로 숙이기', '뒤로 젖히기', '쪼그려 앉기', '한 발 서기', '팔 들어 올리기', '목 돌리기'];
  }

  function evalMoveResultOptions_() {
    return ['편함', '뻣뻣함', '불편함', '좌우 차이'];
  }

  function evalFaceInspectionGroups_() {
    return [
      { group: '정면 좌우 차이', sideChips: true, options: ['눈 높이', '눈썹 높이', '광대 높이', '입꼬리 높이', '턱 끝 치우침', '코 방향', '귀 높이'] },
      { group: '측면·라인', options: ['턱 라인', '목 앞 각도', '고개 내밈'] },
      { group: '피부·붓기', options: ['눈 밑 붓기', '볼 붓기', '턱 밑 붓기'] },
      { group: '자세 연결', sideChips: true, options: ['목 기울어짐', '어깨 높이 차이'] }
    ];
  }

  function evalFaceOpenOptions_() {
    return ['턱이 앞·옆으로 치우침', '소리', '벌림 범위 작음'];
  }

  function evalFaceBreathOptions_() {
    return ['입으로 숨', '어깨 들림'];
  }

  function evalFacePalpationRegionGroups_() {
    return [
      { group: '얼굴', options: ['이마', '관자(측두근)', '광대 주변', '볼(교근)', '턱 관절 주변', '턱 밑'] },
      { group: '머리·목', options: ['두피', '목 앞', '목 옆·뒤', '쇄골 위'] }
    ];
  }

  function evalFacePalpationFindings_() {
    return ['긴장', '단단함', '붓기', '압통', '좌우 차이'];
  }

  var EVAL_DIAGRAM_SRC = {
    faceFront: 'eval-diagrams/face-grid.png',
    ant: 'eval-diagrams/skull-ant.png',
    post: 'eval-diagrams/skull-post.png',
    latL: 'eval-diagrams/skull-lat-l.png',
    latR: 'eval-diagrams/skull-lat-r.png',
    bodyFront: 'eval-diagrams/body-front.png',
    bodyBack: 'eval-diagrams/body-back.png'
  };
  var EVAL_DIAGRAM_ASPECT = {
    faceFront: 1090 / 1267,
    ant: 930 / 979,
    post: 1180 / 985,
    latL: 1158 / 903,
    latR: 1142 / 898,
    bodyFront: 606 / 1257,
    bodyBack: 610 / 1262
  };
  var _evalDiagramImgs = {};

  function evalLoadDiagrams_() {
    if (typeof Image === 'undefined') return Promise.resolve();
    return Promise.all(Object.keys(EVAL_DIAGRAM_SRC).map(function (id) {
      var prev = _evalDiagramImgs[id];
      if (prev && prev.complete && prev.naturalWidth) return Promise.resolve(prev);
      if (prev && prev._evalReady) return prev._evalReady;
      var img = prev || new Image();
      _evalDiagramImgs[id] = img;
      img._evalReady = new Promise(function (resolve) {
        function done() { resolve(img.naturalWidth ? img : null); }
        if (img.complete && img.naturalWidth) { done(); return; }
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', function () { resolve(null); }, { once: true });
        if (!img.getAttribute('src')) img.src = EVAL_DIAGRAM_SRC[id];
      });
      return img._evalReady;
    }));
  }

  function evalDiagramImg_(view) {
    var img = _evalDiagramImgs[view];
    if (img && img.complete && img.naturalWidth) return img;
    return null;
  }

  function evalDiagramAspect_(view) {
    var img = evalDiagramImg_(view);
    if (img) return img.naturalWidth / img.naturalHeight;
    return EVAL_DIAGRAM_ASPECT[view] || 0.8;
  }

  function evalMarkViews_(mode) {
    if (mode === 'face') {
      return [
        { id: 'faceFront', label: '정면' },
        { id: 'ant', label: '두개골 앞' },
        { id: 'post', label: '두개골 뒤' },
        { id: 'latL', label: '왼쪽 (회원 Lt)' },
        { id: 'latR', label: '오른쪽 (회원 Rt)' }
      ];
    }
    return [
      { id: 'bodyFront', label: '앞' },
      { id: 'bodyBack', label: '뒤' }
    ];
  }

  function evalMarkKinds_() {
    return [
      { id: 'inspect', label: '시진 표시', color: '#7c3aed' },
      { id: 'tension', label: '촉진 긴장', color: '#d97706' },
      { id: 'tender', label: '촉진 압통', color: '#c2410c' }
    ];
  }

  function evalMarkColor_(kind) {
    var hit = evalMarkKinds_().filter(function (k) { return k.id === kind; })[0];
    return hit ? hit.color : '#7c3aed';
  }

  function evalDrawFigure_(ctx, view, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    var img = evalDiagramImg_(view);
    if (img) ctx.drawImage(img, x, y, w, h);
    else {
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
    ctx.restore();
  }

  function evalDrawMarksOn_(ctx, marks, view, x, y, w, h) {
    var n = 0;
    (marks || []).forEach(function (m) {
      if (!m || m.view !== view) return;
      n += 1;
      var px = x + (Number(m.x) || 0) * w;
      var py = y + (Number(m.y) || 0) * h;
      ctx.beginPath();
      ctx.fillStyle = evalMarkColor_(m.kind);
      ctx.arc(px, py, Math.max(5, w * 0.035), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 ' + Math.max(9, Math.round(w * 0.07)) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), px, py + 0.5);
    });
  }

  function evalMountMarkBoard(root, opts) {
    if (!root || !opts) return;
    opts = opts || {};
    var views = opts.views || [];
    var kind = opts.defaultKind || 'inspect';
    root.innerHTML = '';
    var bar = document.createElement('div');
    bar.className = 'eval-mark-kinds';
    if (!opts.readOnly) {
      evalMarkKinds_().forEach(function (k) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'eval-mark-kind' + (k.id === kind ? ' on' : '');
        b.textContent = k.label;
        b.style.borderColor = k.color;
        b.addEventListener('click', function () {
          kind = k.id;
          Array.prototype.forEach.call(bar.children, function (el) {
            el.classList.toggle('on', el === b);
          });
        });
        bar.appendChild(b);
      });
      root.appendChild(bar);
    }
    var grid = document.createElement('div');
    grid.className = 'eval-mark-views' + (views.length > 2 ? ' is-four' : ' is-two');
    var canvases = [];
    views.forEach(function (view) {
      var cell = document.createElement('div');
      cell.className = 'eval-mark-cell' + (view.id === 'faceFront' ? ' is-wide' : '');
      var canvas = document.createElement('canvas');
      var aspect = evalDiagramAspect_(view.id);
      canvas.width = aspect >= 1 ? 900 : Math.round(900 * aspect);
      canvas.height = aspect >= 1 ? Math.round(900 / aspect) : 900;
      canvas.dataset.view = view.id;
      var cap = document.createElement('div');
      cap.className = 'eval-mark-cap';
      cap.textContent = view.label;
      cell.appendChild(canvas);
      cell.appendChild(cap);
      grid.appendChild(cell);
      canvases.push(canvas);
      if (!opts.readOnly) {
        canvas.addEventListener('click', function (ev) {
          var rect = canvas.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          var x = (ev.clientX - rect.left) / rect.width;
          var y = (ev.clientY - rect.top) / rect.height;
          var marks = (opts.getMarks ? opts.getMarks() : []).slice();
          var hit = -1;
          marks.forEach(function (m, i) {
            if (!m || m.view !== view.id) return;
            var dx = (m.x - x) * rect.width;
            var dy = (m.y - y) * rect.height;
            if (dx * dx + dy * dy <= 144) hit = i;
          });
          if (hit >= 0) marks.splice(hit, 1);
          else marks.push({ view: view.id, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), kind: kind, note: '' });
          if (opts.setMarks) opts.setMarks(marks);
        });
      }
    });
    root.appendChild(grid);
    var notes = document.createElement('div');
    notes.className = 'eval-mark-notes';
    root.appendChild(notes);

    function redraw() {
      var marks = opts.getMarks ? (opts.getMarks() || []) : [];
      canvases.forEach(function (canvas) {
        var view = canvas.dataset.view;
        var aspect = evalDiagramAspect_(view);
        canvas.width = aspect >= 1 ? 900 : Math.max(1, Math.round(900 * aspect));
        canvas.height = aspect >= 1 ? Math.max(1, Math.round(900 / aspect)) : 900;
        var g = canvas.getContext('2d');
        g.clearRect(0, 0, canvas.width, canvas.height);
        evalDrawFigure_(g, view, 0, 0, canvas.width, canvas.height);
        evalDrawMarksOn_(g, marks, view, 0, 0, canvas.width, canvas.height);
      });
      notes.innerHTML = '';
      var count = 0;
      marks.forEach(function (m, idx) {
        if (!m) return;
        count += 1;
        var row = document.createElement('label');
        row.className = 'eval-mark-note';
        var viewLabel = (views.filter(function (v) { return v.id === m.view; })[0] || {}).label || m.view;
        var kindLabel = (evalMarkKinds_().filter(function (k) { return k.id === m.kind; })[0] || {}).label || '';
        var cap = document.createElement('span');
        cap.textContent = count + '. ' + viewLabel + ' · ' + kindLabel;
        var input = document.createElement('input');
        input.type = 'text';
        input.value = m.note || '';
        input.placeholder = '짧은 메모';
        input.disabled = !!opts.readOnly;
        input.addEventListener('input', function () {
          var next = (opts.getMarks ? opts.getMarks() : []).slice();
          if (next[idx]) next[idx] = Object.assign({}, next[idx], { note: input.value });
          if (opts.setMarks) opts.setMarks(next, { skipRedraw: true });
        });
        row.appendChild(cap);
        row.appendChild(input);
        notes.appendChild(row);
      });
      if (!count) {
        var empty = document.createElement('p');
        empty.className = 'eval-hist-hint';
        empty.textContent = opts.readOnly ? '표시한 점이 없습니다.' : '그림을 누르면 점이 찍히고, 같은 점을 다시 누르면 지워집니다.';
        notes.appendChild(empty);
      }
    }
    if (opts.register) opts.register(redraw);
    redraw();
    evalLoadDiagrams_().then(redraw);
  }

  function planBuildPdf(images, pageW, pageH) {
    var enc = new TextEncoder();
    var parts = [];
    var pos = 0;
    function add(data) {
      if (typeof data === 'string') data = enc.encode(data);
      parts.push(data);
      pos += data.length;
    }
    var xref = [];
    function startObj(n) { xref[n] = pos; }
    add('%PDF-1.4\n');
    var kids = images.map(function (_, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    startObj(1);
    add('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    startObj(2);
    add('2 0 obj\n<< /Type /Pages /Count ' + images.length + ' /Kids [' + kids + '] >>\nendobj\n');
    images.forEach(function (im, i) {
      var pageN = 3 + i * 3;
      var contentN = pageN + 1;
      var imageN = pageN + 2;
      var content = 'q ' + pageW.toFixed(2) + ' 0 0 ' + pageH.toFixed(2) + ' 0 0 cm /Im0 Do Q\n';
      startObj(pageN);
      add(pageN + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageW.toFixed(2) + ' ' + pageH.toFixed(2) + '] /Contents ' + contentN + ' 0 R /Resources << /XObject << /Im0 ' + imageN + ' 0 R >> >> >>\nendobj\n');
      startObj(contentN);
      add(contentN + ' 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream\nendobj\n');
      startObj(imageN);
      if (im.cmyk) {
        add(imageN + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode /Length ' + im.cmyk.length + ' >>\nstream\n');
        add(im.cmyk);
      } else {
        add(imageN + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>\nstream\n');
        add(im.bytes);
      }
      add('\nendstream\nendobj\n');
    });
    var xrefPos = pos;
    var max = 2 + images.length * 3;
    var xrefStr = 'xref\n0 ' + (max + 1) + '\n0000000000 65535 f \n';
    for (var n = 1; n <= max; n++) xrefStr += String(xref[n]).padStart(10, '0') + ' 00000 n \n';
    add(xrefStr);
    add('trailer\n<< /Size ' + (max + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF');
    var total = 0;
    parts.forEach(function (p) { total += p.length; });
    var out = new Uint8Array(total);
    var o = 0;
    parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return new Blob([out], { type: 'application/pdf' });
  }

  function planJpegBytes(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('jpeg')); return; }
        blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }, reject);
      }, 'image/jpeg', 0.92);
    });
  }

  function planDownloadBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function evalPdfNewCanvas_() {
    var c = document.createElement('canvas');
    c.width = EVAL_PDF_W;
    c.height = EVAL_PDF_H;
    var g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, EVAL_PDF_W, EVAL_PDF_H);
    g.textBaseline = 'top';
    return { canvas: c, ctx: g };
  }

  function evalPdfWrap_(ctx, text, maxW) {
    var lines = [];
    String(evalScrubForbidden_(text) || '').split('\n').forEach(function (para) {
      if (!para) { lines.push(''); return; }
      var line = '';
      for (var i = 0; i < para.length; i++) {
        var ch = para.charAt(i);
        if (line && ctx.measureText(line + ch).width > maxW) {
          lines.push(line);
          line = ch.trim() ? ch : '';
        } else line += ch;
      }
      lines.push(line);
    });
    return lines;
  }

  function evalPdfPager_(model) {
    var pages = [];
    var current = evalPdfNewCanvas_();
    pages.push(current.canvas);
    var ctx = current.ctx;
    var y = EVAL_PDF_MARGIN;
    var pageNo = 1;
    var innerW = EVAL_PDF_W - EVAL_PDF_MARGIN * 2;
    function footer(g, n, total) {
      var fy = EVAL_PDF_H - EVAL_PDF_MARGIN + 8;
      g.fillStyle = '#64748b';
      g.font = '500 16px sans-serif';
      g.textAlign = 'left';
      var safe = '하다가 불편하면 바로 멈추세요.';
      var note = model && model.mode === 'face'
        ? '이 기록은 얼굴 평가 참고용이며 의학적 판단을 대신하지 않습니다.'
        : '이 기록은 움직임·자세 평가 참고용이며 의학적 판단을 대신하지 않습니다.';
      g.fillText(note, EVAL_PDF_MARGIN, fy - 22);
      g.fillStyle = '#0f172a';
      g.font = '700 18px sans-serif';
      g.fillText(safe, EVAL_PDF_MARGIN, fy);
      g.fillStyle = '#64748b';
      g.font = '500 16px sans-serif';
      g.textAlign = 'right';
      g.fillText(String(n) + (total ? ' / ' + total : ''), EVAL_PDF_W - EVAL_PDF_MARGIN, fy);
      g.textAlign = 'left';
    }
    function header() {
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 28px sans-serif';
      var title = evalScrubForbidden_(model.title || '평가 기록');
      ctx.fillText(title, EVAL_PDF_MARGIN, y);
      y += 36;
      ctx.fillStyle = '#475569';
      ctx.font = '500 18px sans-serif';
      var meta = [model.brand || '', model.when || '', model.sessionLabel || '', model.branch || ''].filter(Boolean).join('  ·  ');
      ctx.fillText(evalScrubForbidden_(meta), EVAL_PDF_MARGIN, y);
      y += 28;
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 20px sans-serif';
      var who = model.name || '';
      if (model.audience === 'instructor' && model.phone) who += (who ? '  ·  ' : '') + model.phone;
      if (who) {
        ctx.fillText(evalScrubForbidden_(who), EVAL_PDF_MARGIN, y);
        y += 28;
      }
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(EVAL_PDF_MARGIN, y);
      ctx.lineTo(EVAL_PDF_W - EVAL_PDF_MARGIN, y);
      ctx.stroke();
      y += 16;
    }
    header();
    function need(h) {
      if (y + h <= EVAL_PDF_H - EVAL_PDF_MARGIN - 64) return;
      var next = evalPdfNewCanvas_();
      pages.push(next.canvas);
      ctx = next.ctx;
      y = EVAL_PDF_MARGIN;
      pageNo += 1;
      header();
    }
    function textBlock(label, body, size) {
      body = evalScrubForbidden_(body || '');
      if (!body) return;
      ctx.font = '800 20px sans-serif';
      need(28);
      ctx.fillStyle = '#1e3a8a';
      ctx.textAlign = 'left';
      ctx.fillText(label, EVAL_PDF_MARGIN, y);
      y += 28;
      ctx.font = '500 ' + (size || 18) + 'px sans-serif';
      ctx.fillStyle = '#0f172a';
      evalPdfWrap_(ctx, body, innerW).forEach(function (line) {
        need(24);
        ctx.fillText(line || ' ', EVAL_PDF_MARGIN, y);
        y += 24;
      });
      y += 10;
    }
    function figures(title, views, marks, maxW, maxH) {
      if (!views || !views.length) return;
      maxW = maxW || 220;
      maxH = maxH || 220;
      var gap = 12;
      var sized = views.map(function (view) {
        var aspect = evalDiagramAspect_(view.id);
        var w = maxW;
        var h = w / aspect;
        if (h > maxH) {
          h = maxH;
          w = h * aspect;
        }
        return { view: view, w: w, h: h };
      });
      need(32);
      ctx.fillStyle = '#1e3a8a';
      ctx.font = '800 18px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(title, EVAL_PDF_MARGIN, y);
      y += 24;
      var x = EVAL_PDF_MARGIN;
      var rowH = 0;
      sized.forEach(function (item) {
        if (x > EVAL_PDF_MARGIN && x + item.w > EVAL_PDF_W - EVAL_PDF_MARGIN) {
          y += rowH + 20;
          x = EVAL_PDF_MARGIN;
          rowH = 0;
        }
        need(item.h + 22);
        evalDrawFigure_(ctx, item.view.id, x, y, item.w, item.h);
        evalDrawMarksOn_(ctx, marks, item.view.id, x, y, item.w, item.h);
        ctx.fillStyle = '#475569';
        ctx.font = '600 13px sans-serif';
        ctx.fillText(item.view.label, x, y + item.h + 3);
        if (item.h > rowH) rowH = item.h;
        x += item.w + gap;
      });
      y += rowH + 28;
      var noteLines = [];
      var n = 0;
      (marks || []).forEach(function (m) {
        if (!m) return;
        n += 1;
        var viewLabel = (views.filter(function (v) { return v.id === m.view; })[0] || {}).label || m.view;
        var kindLabel = (evalMarkKinds_().filter(function (k) { return k.id === m.kind; })[0] || {}).label || '';
        if (m.note) noteLines.push(n + '. ' + viewLabel + ' · ' + kindLabel + ' — ' + m.note);
      });
      if (noteLines.length) textBlock('표시 메모', noteLines.join('\n'), 16);
    }
    return {
      textBlock: textBlock,
      figures: figures,
      need: need,
      line: function (t, size, color) {
        ctx.font = '500 ' + (size || 18) + 'px sans-serif';
        ctx.fillStyle = color || '#0f172a';
        evalPdfWrap_(ctx, t, innerW).forEach(function (line) {
          need(24);
          ctx.fillText(line, EVAL_PDF_MARGIN, y);
          y += 24;
        });
      },
      finish: function () {
        pages.forEach(function (c, i) {
          footer(c.getContext('2d'), i + 1, pages.length);
        });
        return pages;
      }
    };
  }

  function evalBlankChecks_(groups) {
    var lines = [];
    (groups || []).forEach(function (g) {
      if (typeof g === 'string') {
        lines.push('□ ' + g);
        return;
      }
      var opts = (g.options || []).map(function (o) { return '□ ' + o; }).join('   ');
      var side = g.sideChips ? '    □ Lt  □ Rt' : '';
      lines.push((g.group || g.label || '') + (opts ? '  ' + opts : '') + side);
    });
    return lines.join('\n');
  }

  function evalBuildBlankCanvases_(kind) {
    var face = kind === 'face';
    var model = {
      audience: 'blank',
      mode: face ? 'face' : 'body',
      title: face ? '얼굴 평가 기록 (빈 양식)' : '움직임·자세 평가 기록 (빈 양식)',
      brand: face ? '리얼페이스' : '리얼무브먼트',
      when: '날짜 ______',
      sessionLabel: '회차 ______',
      branch: '지점 ______',
      name: '이름 ______'
    };
    var pager = evalPdfPager_(model);
    if (face) {
      pager.textBlock('General (전반)  ① 문진', [
        '방문 목적  □ 얼굴 관리  □ 함께 볼 목적 ______',
        '개선 우선  □ 안면 비대칭  □ 얼굴 축소·붓기  □ 턱·목 라인  □ 전체 균형',
        '스마일 스크린 (10단계 운동 기준)',
        evalBlankChecks_(evalSmileOptions_().map(function (s) { return { group: '', options: [s] }; })),
        '동반  □ 두통·어깨 결림  □ 턱·저작 불편  □ 특별히 없음',
        '그 외 사항 ________________________________'
      ].join('\n'));
      pager.textBlock('② 시진', evalBlankChecks_(evalFaceInspectionGroups_()));
      pager.textBlock('③ 움직임', [
        '스마일 스크린은 문진과 같은 기록입니다.',
        '입 벌리기·다물기  ' + evalBlankChecks_([{ group: '', options: evalFaceOpenOptions_() }]),
        '씹기  □ 한쪽으로 씹는 습관    □ Lt  □ Rt',
        '호흡  ' + evalBlankChecks_([{ group: '', options: evalFaceBreathOptions_() }])
      ].join('\n'));
      pager.textBlock('Part (부위)  ④ 촉진', evalBlankChecks_(evalFacePalpationRegionGroups_()) + '\n소견  ' + evalBlankChecks_([{ group: '', options: evalFacePalpationFindings_() }]));
      var faceViews = evalMarkViews_('face');
      pager.figures('정면', faceViews.filter(function (v) { return v.id === 'faceFront'; }), [], 210, 190);
      pager.figures('두개골', faceViews.filter(function (v) { return v.id !== 'faceFront'; }), [], 230, 145);
      pager.textBlock('메모', '________________________________\n________________________________');
    } else {
      pager.textBlock('General (전반)  ① 문진', [
        '방문 목적  □ 불편함  □ 유연성 향상  □ 자세·체형 관리  □ 기능·체력 향상  □ 얼굴 관리  □ 예방·셀프 케어',
        '유연성  불편 부위 ______    불편 시기 ______',
        '자세  먼저 볼 부위 ______    생활 패턴 ______',
        '기능  목표 동작 ______    활동 수준 ______',
        '예방  관리 이유  □ 불편함 재발 걱정  □ 병원 확인 후 관리  □ 예방·습관 만들기  □ 스스로 관리 배우기',
        '생활  운동 경험 ______    운동 시 주의 ______    하고 싶은 움직임 ______',
        '불편함 문진 (OPQRST)  부위 ______  시기 ______  악화 ______  완화 ______',
        '느낌 ______  범위 ______  정도 ______  시간 ______',
        '그 외 사항 ________________________________'
      ].join('\n'));
      pager.textBlock('② 시진', evalBlankChecks_(evalBodyInspectionGroups_()));
      pager.textBlock('③ 움직임  확인한 동작', evalBodyMoveChecks_().map(function (a) {
        return a + '  □ 편함  □ 뻣뻣함  □ 불편함  □ 좌우 차이';
      }).join('\n') + '\n문제 포인트 ______\n문제 동작 ______');
      pager.textBlock('Part (부위)  ④ 촉진', '부위 ______\n소견  □ 근막 점착  □ 근 긴장  □ 관절 제한  □ 부종  □ 열감');
      pager.figures('전신 앞·뒤', evalMarkViews_('body'), [], 240, 300);
      pager.textBlock('메모', '________________________________\n________________________________');
    }
    return pager.finish();
  }

  function evalBuildRecordCanvases_(model) {
    model = model || {};
    var pager = evalPdfPager_(model);
    if (model.compare) {
      pager.line('초회와 최근 재평가를 나란히 둔 기록입니다. 변화는 관찰 표현만 적습니다.', 18, '#475569');
      if (model.smileCount) {
        pager.line('스마일 스크린 항목 수    초회 ' + model.smileCount.before + '    최근 ' + model.smileCount.after, 18, '#0f172a');
      }
      (model.compareRows || []).forEach(function (row) {
        pager.textBlock(row.label + '  ·  ' + (row.change || ''), '초회\n' + (row.before || '—') + '\n\n최근\n' + (row.after || '—'));
      });
      if (model.visitFlow) pager.textBlock('회차 불편 부위', model.visitFlow);
      var views = evalMarkViews_(model.mode);
      if ((model.beforeMarks && model.beforeMarks.length) || (model.afterMarks && model.afterMarks.length)) {
        pager.figures('초회 그림', views, model.beforeMarks || [], model.mode === 'face' ? 200 : 220, model.mode === 'face' ? 150 : 260);
        pager.figures('최근 그림', views, model.afterMarks || [], model.mode === 'face' ? 200 : 220, model.mode === 'face' ? 150 : 260);
      }
    } else {
      (model.sections || []).forEach(function (sec) {
        if (sec && sec.text) pager.textBlock((sec.tier ? sec.tier + '  ' : '') + sec.title, sec.text);
      });
      var views2 = evalMarkViews_(model.mode);
      if (model.marks && model.marks.length) {
        pager.figures(model.mode === 'face' ? '얼굴 · 두개골' : '전신 앞·뒤', views2, model.marks, model.mode === 'face' ? 210 : 240, model.mode === 'face' ? 160 : 280);
      }
      if (model.audience === 'instructor') {
        if (model.memo) pager.textBlock('추가 메모', model.memo);
        if (model.recommendation) pager.textBlock('프로그램 추천', model.recommendation);
      }
    }
    if (model.audience === 'member' && model.aiReport) {
      pager.textBlock('회원 안내', model.aiReport);
    }
    return pager.finish();
  }

  function evalPdfFileName_(model) {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var kind = model && model.mode === 'face' ? '얼굴' : '움직임';
    var cmp = model && model.compare ? '_비교' : '';
    return '평가지_' + kind + '_' + y + m + day + cmp + '.pdf';
  }

  async function evalCanvasesToPdfBlob_(canvases) {
    var images = [];
    for (var i = 0; i < canvases.length; i++) {
      var bytes = await planJpegBytes(canvases[i]);
      images.push({ bytes: bytes, w: canvases[i].width, h: canvases[i].height });
    }
    return planBuildPdf(images, 595.28, 841.89);
  }

  async function evalDownloadRecordPdf_(model) {
    await evalLoadDiagrams_();
    var canvases = evalBuildRecordCanvases_(model);
    var blob = await evalCanvasesToPdfBlob_(canvases);
    planDownloadBlob(blob, evalPdfFileName_(model));
    return blob;
  }

  async function evalDownloadBlankForm_(kind) {
    await evalLoadDiagrams_();
    var canvases = evalBuildBlankCanvases_(kind);
    var blob = await evalCanvasesToPdfBlob_(canvases);
    var name = kind === 'face' ? '평가지_얼굴_빈양식.pdf' : '평가지_움직임_빈양식.pdf';
    planDownloadBlob(blob, name);
    return blob;
  }

  return {
    evalLegacyWord_: evalLegacyWord_,
    evalScrubForbidden_: evalScrubForbidden_,
    evalAliasChipVal_: evalAliasChipVal_,
    evalReevalSessionNo_: evalReevalSessionNo_,
    evalIsReevalSession_: evalIsReevalSession_,
    evalDiffPhrase_: evalDiffPhrase_,
    evalBuildCompareRows_: evalBuildCompareRows_,
    evalSmileOptions_: evalSmileOptions_,
    evalBodyInspectionGroups_: evalBodyInspectionGroups_,
    evalBodyMoveChecks_: evalBodyMoveChecks_,
    evalMoveResultOptions_: evalMoveResultOptions_,
    evalFaceInspectionGroups_: evalFaceInspectionGroups_,
    evalFaceOpenOptions_: evalFaceOpenOptions_,
    evalFaceBreathOptions_: evalFaceBreathOptions_,
    evalFacePalpationRegionGroups_: evalFacePalpationRegionGroups_,
    evalFacePalpationFindings_: evalFacePalpationFindings_,
    evalLoadDiagrams_: evalLoadDiagrams_,
    evalMarkViews_: evalMarkViews_,
    evalMarkKinds_: evalMarkKinds_,
    evalDrawFigure_: evalDrawFigure_,
    evalMountMarkBoard: evalMountMarkBoard,
    planBuildPdf: planBuildPdf,
    planJpegBytes: planJpegBytes,
    planDownloadBlob: planDownloadBlob,
    evalBuildBlankCanvases_: evalBuildBlankCanvases_,
    evalBuildRecordCanvases_: evalBuildRecordCanvases_,
    evalDownloadRecordPdf_: evalDownloadRecordPdf_,
    evalDownloadBlankForm_: evalDownloadBlankForm_,
    evalPdfFileName_: evalPdfFileName_,
    EVAL_PDF_W: EVAL_PDF_W,
    EVAL_PDF_H: EVAL_PDF_H
  };
});
