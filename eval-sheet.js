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
  var EVAL_PDF_MARGIN = 58;
  var EVAL_PDF_FONT = '"Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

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
      { id: 'inspect', label: '시진 표시', color: '#2563EB', shape: 'circle' },
      { id: 'tension', label: '촉진 긴장', color: '#B45309', shape: 'square' },
      { id: 'tender', label: '촉진 압통', color: '#B91C1C', shape: 'triangle' }
    ];
  }

  function evalMarkKind_(kind) {
    var list = evalMarkKinds_();
    for (var i = 0; i < list.length; i++) if (list[i].id === kind) return list[i];
    return list[0];
  }

  function evalPdfFont_(weight, px) {
    return String(weight) + ' ' + px + 'px ' + EVAL_PDF_FONT;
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

  function evalDrawMarkerShape_(ctx, shape, cx, cy, r) {
    ctx.beginPath();
    if (shape === 'square') {
      var s = r * 1.85;
      var rr = Math.max(2, r * 0.28);
      ctx.moveTo(cx - s / 2 + rr, cy - s / 2);
      ctx.arcTo(cx + s / 2, cy - s / 2, cx + s / 2, cy + s / 2, rr);
      ctx.arcTo(cx + s / 2, cy + s / 2, cx - s / 2, cy + s / 2, rr);
      ctx.arcTo(cx - s / 2, cy + s / 2, cx - s / 2, cy - s / 2, rr);
      ctx.arcTo(cx - s / 2, cy - s / 2, cx + s / 2, cy - s / 2, rr);
      ctx.closePath();
    } else if (shape === 'triangle') {
      ctx.moveTo(cx, cy - r * 1.05);
      ctx.lineTo(cx + r * 1.02, cy + r * 0.82);
      ctx.lineTo(cx - r * 1.02, cy + r * 0.82);
      ctx.closePath();
    } else {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
  }

  function evalDrawMarksOn_(ctx, marks, view, x, y, w, h) {
    var n = 0;
    (marks || []).forEach(function (m) {
      if (!m) return;
      n += 1;
      if (m.view !== view) return;
      var kind = evalMarkKind_(m.kind);
      var px = x + (Number(m.x) || 0) * w;
      var py = y + (Number(m.y) || 0) * h;
      var r = Math.max(8, Math.min(16, w * 0.032));
      ctx.fillStyle = kind.color;
      evalDrawMarkerShape_(ctx, kind.shape, px, py, r);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = evalPdfFont_(700, Math.max(11, Math.round(r * 0.95)));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), px, py + (kind.shape === 'triangle' ? r * 0.18 : 0.4));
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
        var glyph = document.createElement('span');
        glyph.textContent = k.shape === 'square' ? '■' : k.shape === 'triangle' ? '▲' : '●';
        glyph.style.color = k.color;
        glyph.style.marginRight = '4px';
        b.appendChild(glyph);
        b.appendChild(document.createTextNode(k.label));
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

  function evalPdfTheme_(mode) {
    if (mode === 'face') {
      return {
        main: '#E1671F', bg: '#FFF7ED', dark: '#A94D17', deep: '#873E13',
        brand: '리얼페이스', title: '얼굴 평가 리포트', blank: '얼굴 평가 양식'
      };
    }
    return {
      main: '#129F74', bg: '#ECFDF5', dark: '#0E7757', deep: '#0B5F46',
      brand: '리얼무브먼트', title: '움직임·자세 평가 리포트', blank: '움직임·자세 평가 양식'
    };
  }

  function evalRoundRect_(ctx, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function evalPdfCard_(ctx, x, y, w, h, opt) {
    opt = opt || {};
    ctx.save();
    evalRoundRect_(ctx, x, y, w, h, opt.r == null ? 14 : opt.r);
    ctx.fillStyle = opt.fill || '#FFFFFF';
    ctx.fill();
    if (opt.stroke !== false) {
      ctx.strokeStyle = opt.stroke || '#E5E7EB';
      ctx.lineWidth = opt.lineWidth || 1.5;
      ctx.stroke();
    }
    if (opt.bar) {
      ctx.fillStyle = opt.bar;
      ctx.fillRect(x + 1, y + 14, 7, Math.max(10, h - 28));
    }
    ctx.restore();
  }

  function evalPdfFooter_(ctx, page, total, opts) {
    opts = opts || {};
    var y = EVAL_PDF_H - (opts.safety === false ? 78 : 100);
    ctx.save();
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(EVAL_PDF_MARGIN, y);
    ctx.lineTo(EVAL_PDF_W - EVAL_PDF_MARGIN, y);
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#4B5563';
    ctx.font = evalPdfFont_(500, 18);
    ctx.fillText('이 기록은 평가 참고용이며 의학적 판단을 대신하지 않습니다.', EVAL_PDF_MARGIN, y + 12);
    if (opts.safety !== false) {
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(700, 18);
      ctx.fillText('하다가 불편하면 바로 멈추세요.', EVAL_PDF_MARGIN, y + 38);
    }
    ctx.fillStyle = '#4B5563';
    ctx.font = evalPdfFont_(600, 18);
    ctx.textAlign = 'right';
    ctx.fillText(String(page) + '/' + String(total), EVAL_PDF_W - EVAL_PDF_MARGIN, opts.safety === false ? y + 14 : y + 38);
    ctx.restore();
  }

  function evalPdfDropStop_(text) {
    return String(text || '').split(/\n+/).map(function (para) {
      return para.split(/(?<=다\.)\s+/).filter(function (sentence) {
        return sentence && !/바로 멈추/.test(sentence);
      }).join(' ');
    }).filter(Boolean).join('\n').trim();
  }

  function evalPdfMoveSmile_(hist, mov) {
    var smile = [];
    var rest = [];
    String(hist || '').split('\n').forEach(function (ln) {
      if (/스마일\s*스크린/.test(ln)) smile.push(ln);
      else rest.push(ln);
    });
    var movement = String(mov || '').trim();
    if (smile.length && !/스마일\s*스크린/.test(movement)) {
      movement = (movement ? movement + '\n' : '') + smile.join('\n');
    }
    return { hist: rest.join('\n').replace(/\n{2,}/g, '\n').trim(), mov: movement.trim() };
  }

  function evalPdfFindingBits_(text, limit) {
    var bits = [];
    String(text || '').split('\n').forEach(function (ln) {
      ln = ln.replace(/^[\s·■▸]+/, '').trim();
      if (!ln || /스마일\s*스크린/.test(ln)) return;
      var head = ln.indexOf(':') >= 0 ? ln.split(':')[0] : '';
      var val = ln.indexOf(':') >= 0 ? ln.split(':').slice(1).join(':').trim() : ln;
      var parts = val.split(/[/|]/).map(function (part) { return part.replace(/^[\s·]+|[\s·]+$/g, ''); }).filter(Boolean);
      if (!parts.length || bits.length >= limit) return;
      var bit = parts.slice(0, 2).join('·');
      var region = head.replace(/주변|부위|\([^)]*\)/g, '').replace(/^[\s·]+|[\s·]+$/g, '');
      if (region && /^(긴장|압통|좌우 차이|단단함)$/.test(bit)) bit = region + ' ' + bit;
      if (bits.indexOf(bit) < 0) bits.push(bit);
    });
    return bits;
  }

  function evalPdfGlance_(hist, insp, mov, palp) {
    var purpose = '';
    String(hist || '').split('\n').some(function (ln) {
      var t = ln.replace(/^[\s·]+/, '').trim();
      if (/방문 목적|목적/.test(t)) { purpose = t; return true; }
      return false;
    });
    if (!purpose) {
      purpose = String(hist || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean)[0] || '방문 목적을 함께 확인했습니다.';
      purpose = purpose.replace(/^[\s·]+/, '');
    }
    var checks = [];
    function take(text, n) {
      evalPdfFindingBits_(text, n).forEach(function (bit) {
        if (checks.length < 3 && checks.indexOf(bit) < 0) checks.push(bit);
      });
    }
    take(insp, 2);
    take(palp, 1);
    if (!checks.length) take(mov, 2);
    var line = purpose;
    if (checks.length) line += '  ·  주요 체크: ' + checks.join(', ');
    return line;
  }

  function evalPdfViewShort_(id, label) {
    if (id === 'latL') return '왼쪽(Lt)';
    if (id === 'latR') return '오른쪽(Rt)';
    return label || '';
  }

  function evalPdfChips_(ctx, x, y, maxX, labels, theme) {
    var cx = x;
    (labels || []).forEach(function (label) {
      label = evalScrubForbidden_(String(label || ''));
      if (!label) return;
      ctx.font = evalPdfFont_(600, 17);
      var w = ctx.measureText(label).width + 20;
      if (cx + w > maxX) return;
      evalRoundRect_(ctx, cx, y, w, 28, 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = theme.main;
      ctx.stroke();
      ctx.fillStyle = theme.deep;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx + 10, y + 14);
      cx += w + 8;
    });
    ctx.textBaseline = 'top';
  }

  function evalPdfFitLines_(ctx, text, maxW, maxLines) {
    var all = evalPdfWrap_(ctx, evalScrubForbidden_(text || ''), maxW).filter(function (ln) { return ln; });
    var lines = all.slice(0, maxLines);
    if (all.length > maxLines && lines.length) {
      var last = lines[lines.length - 1];
      lines[lines.length - 1] = (last.length > 1 ? last.slice(0, -1) : last) + '…';
    }
    return lines;
  }

  function evalSectionText_(model, re) {
    var hit = (model.sections || []).filter(function (s) { return re.test(String(s.title || '') + String(s.tier || '')); })[0];
    return hit && hit.text ? hit.text : '';
  }

  function evalPdfLegendMarks_(ctx, x, y) {
    var cx = x;
    evalMarkKinds_().forEach(function (k) {
      ctx.fillStyle = k.color;
      evalDrawMarkerShape_(ctx, k.shape, cx + 10, y + 11, 9);
      ctx.fill();
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(600, 17);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(k.label, cx + 24, y + 11);
      cx += 24 + ctx.measureText(k.label).width + 16;
    });
    ctx.textBaseline = 'top';
  }

  function evalPdfLegendBlank_(ctx, x, y) {
    var items = [
      { shape: 'circle', label: '시진 표시' },
      { shape: 'square', label: '촉진 긴장' },
      { shape: 'triangle', label: '촉진 압통' }
    ];
    var cx = x;
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = '#475569';
    ctx.fillStyle = '#1F2937';
    ctx.font = evalPdfFont_(600, 17);
    ctx.textBaseline = 'middle';
    items.forEach(function (item) {
      ctx.beginPath();
      evalDrawMarkerShape_(ctx, item.shape, cx + 10, y + 11, 8);
      ctx.stroke();
      ctx.fillText(item.label, cx + 24, y + 11);
      cx += 24 + ctx.measureText(item.label).width + 18;
    });
    ctx.textBaseline = 'top';
  }

  function evalPdfDrawLabeledFig_(ctx, view, marks, x, y, maxW, maxH) {
    var aspect = evalDiagramAspect_(view.id);
    var labelH = 22;
    var fw = maxW;
    var fh = fw / aspect;
    if (fh > maxH - labelH) {
      fh = Math.max(40, maxH - labelH);
      fw = fh * aspect;
    }
    var fx = x + Math.max(0, (maxW - fw) / 2);
    evalDrawFigure_(ctx, view.id, fx, y, fw, fh);
    evalDrawMarksOn_(ctx, marks, view.id, fx, y, fw, fh);
    ctx.fillStyle = '#4B5563';
    ctx.font = evalPdfFont_(600, 17);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(view.label, fx, y + fh + 3);
  }

  function evalPdfPlaceFigs_(ctx, x, y, w, h, views, marks) {
    if (!views || !views.length || w < 30 || h < 30) return;
    var pad = 16;
    x += pad;
    y += pad;
    w -= pad * 2;
    h -= pad * 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 4, y - 4, w + 8, h + 8);
    ctx.clip();
    if (views.length >= 5 && views[0].id === 'faceFront') {
      var rowGap = 14;
      var row1 = Math.round(h * 0.50);
      var row2 = h - row1 - rowGap;
      var gridW = Math.min(w * 0.34, (row1 - 8));
      evalPdfDrawLabeledFig_(ctx, views[0], marks, x, y, gridW, row1);
      var rightX = x + gridW + 18;
      var rightW = w - gridW - 18;
      var top = views.slice(1, 3);
      var slot = (rightW - 12) / Math.max(1, top.length);
      top.forEach(function (view, i) {
        evalPdfDrawLabeledFig_(ctx, view, marks, rightX + i * (slot + 12), y, slot, row1);
      });
      var bot = views.slice(3);
      var botSlot = (w - 16) / Math.max(1, bot.length);
      bot.forEach(function (view, i) {
        evalPdfDrawLabeledFig_(ctx, view, marks, x + i * (botSlot + 16), y + row1 + rowGap, botSlot, row2);
      });
      ctx.restore();
      return;
    }
    var gap = 18;
    var slotW = (w - gap * (views.length - 1)) / views.length;
    views.forEach(function (view, i) {
      evalPdfDrawLabeledFig_(ctx, view, marks, x + i * (slotW + gap), y, slotW, h);
    });
    ctx.restore();
  }

  function evalPaintReport_(model) {
    var theme = evalPdfTheme_(model.mode === 'face' ? 'face' : 'body');
    var page = evalPdfNewCanvas_();
    var ctx = page.ctx;
    var M = EVAL_PDF_MARGIN;
    var W = EVAL_PDF_W - M * 2;
    var gap = 12;
    var y = M;
    var headerH = 128;
    evalPdfCard_(ctx, M, y, W, headerH, { fill: theme.bg, bar: theme.main, r: 18, stroke: theme.main });
    ctx.font = evalPdfFont_(700, 17);
    var brandW = ctx.measureText(theme.brand).width + 22;
    evalRoundRect_(ctx, M + 24, y + 16, brandW, 28, 14);
    ctx.fillStyle = theme.dark;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(theme.brand, M + 35, y + 30);
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.main;
    ctx.font = evalPdfFont_(700, 34);
    ctx.fillText(theme.title, M + 24, y + 54);
    evalPdfChips_(ctx, M + 24, y + 96, M + W - 16, [
      model.name || '회원',
      model.when || '',
      model.sessionLabel || '초회',
      model.branch || ''
    ], theme);
    y += headerH + gap;

    var summaryH = 108;
    var smilePair = evalPdfMoveSmile_(evalSectionText_(model, /문진/), evalSectionText_(model, /움직임/));
    var glance = evalPdfGlance_(smilePair.hist, evalSectionText_(model, /시진/), smilePair.mov, evalSectionText_(model, /촉진/));
    evalPdfCard_(ctx, M, y, W, summaryH, { fill: theme.bg, r: 16, stroke: theme.main });
    ctx.fillStyle = theme.deep;
    ctx.font = evalPdfFont_(700, 18);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('한눈에 보기', M + 20, y + 12);
    ctx.font = evalPdfFont_(600, 17);
    ctx.textAlign = 'right';
    ctx.fillText('표시 ' + (model.marks || []).length + '곳', M + W - 20, y + 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1F2937';
    ctx.font = evalPdfFont_(500, 18);
    evalPdfFitLines_(ctx, glance, W - 40, 2).forEach(function (ln, i) {
      ctx.fillText(ln, M + 20, y + 42 + i * 24);
    });
    y += summaryH + gap;

    var guide = '';
    var guideTitle = '';
    if (model.audience !== 'instructor' && model.aiReport) {
      guide = evalPdfDropStop_(model.aiReport);
      guideTitle = '05  회원 안내';
    } else if (model.memo) {
      guide = model.memo;
      guideTitle = '05  추가 메모';
    }
    var guideH = guide ? 112 : 0;
    var footerTop = EVAL_PDF_H - 112;
    var sectionH = 156;
    var sectionTop = y;
    var diagramTop = sectionTop + sectionH * 2 + gap + gap;
    var diagramH = footerTop - diagramTop - (guideH ? guideH + gap : 0);
    if (diagramH < 220) {
      sectionH = 132;
      diagramTop = sectionTop + sectionH * 2 + gap + gap;
      diagramH = footerTop - diagramTop - (guideH ? guideH + gap : 0);
    }

    var cards = [
      { n: '01', title: '문진', sub: 'General', text: smilePair.hist },
      { n: '02', title: '시진', sub: 'General', text: evalSectionText_(model, /시진/) },
      { n: '03', title: '움직임', sub: 'General', text: smilePair.mov },
      { n: '04', title: '촉진', sub: 'Part', text: evalSectionText_(model, /촉진/) }
    ];
    var colW = (W - gap) / 2;
    cards.forEach(function (card, i) {
      var col = i % 2;
      var row = Math.floor(i / 2);
      var cx = M + col * (colW + gap);
      var cy = sectionTop + row * (sectionH + gap);
      evalPdfCard_(ctx, cx, cy, colW, sectionH, { r: 14 });
      ctx.beginPath();
      ctx.fillStyle = theme.dark;
      ctx.arc(cx + 30, cy + 28, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = evalPdfFont_(700, 16);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(card.n, cx + 30, cy + 28);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(700, 22);
      ctx.fillText(card.title, cx + 50, cy + 12);
      ctx.fillStyle = theme.deep;
      ctx.font = evalPdfFont_(600, 17);
      ctx.fillText(card.sub, cx + 50, cy + 38);
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(500, 18);
      var lines = evalPdfFitLines_(ctx, card.text || '기록 없음', colW - 36, 4);
      lines.forEach(function (ln, li) {
        ctx.fillText(ln, cx + 18, cy + 66 + li * 22);
      });
    });

    evalPdfCard_(ctx, M, diagramTop, W, Math.max(180, diagramH), { r: 16 });
    ctx.fillStyle = theme.deep;
    ctx.font = evalPdfFont_(700, 18);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('그림 표시', M + 18, diagramTop + 14);
    evalPdfLegendMarks_(ctx, M + 130, diagramTop + 12);
    var noteW = (model.marks || []).some(function (m) { return m && m.note; }) ? 268 : 0;
    var figX = M + 8;
    var figY = diagramTop + 46;
    var figW = W - 24 - (noteW ? noteW + 6 : 0);
    var figH = Math.max(120, diagramH - 58);
    evalPdfPlaceFigs_(ctx, figX, figY, figW, figH, evalMarkViews_(model.mode === 'face' ? 'face' : 'body'), model.marks || []);
    if (noteW) {
      var noteX = M + W - noteW + 4;
      var noteMax = noteW - 36;
      var ny = figY + 4;
      var num = 0;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      (model.marks || []).forEach(function (m) {
        if (!m) return;
        num += 1;
        if (!m.note || ny > figY + figH - 36) return;
        var kind = evalMarkKind_(m.kind);
        var views = evalMarkViews_('face').concat(evalMarkViews_('body'));
        var view = views.filter(function (v) { return v.id === m.view; })[0];
        var head = num + '  ' + evalPdfViewShort_(m.view, view && view.label) + ' · ' + kind.label;
        var body = evalScrubForbidden_(m.note);
        ctx.font = evalPdfFont_(500, 17);
        ctx.fillStyle = kind.color;
        evalDrawMarkerShape_(ctx, kind.shape, noteX + 8, ny + 8, 7);
        ctx.fill();
        ctx.fillStyle = '#1F2937';
        var headW = ctx.measureText(head).width;
        if (headW + 8 + ctx.measureText(body).width <= noteMax) {
          ctx.fillText(head + '  ' + body, noteX + 20, ny);
          ny += 22;
        } else {
          evalPdfFitLines_(ctx, head, noteMax, 2).forEach(function (ln) {
            ctx.fillText(ln, noteX + 20, ny);
            ny += 18;
          });
          evalPdfFitLines_(ctx, body, noteMax - 12, 2).forEach(function (ln) {
            ctx.fillText(ln, noteX + 32, ny);
            ny += 18;
          });
          ny += 6;
        }
      });
    }

    if (guide) {
      var gy = diagramTop + Math.max(180, diagramH) + gap;
      evalPdfCard_(ctx, M, gy, W, guideH, { fill: theme.bg, r: 16, stroke: theme.main });
      ctx.fillStyle = theme.deep;
      ctx.font = evalPdfFont_(700, 18);
      ctx.textAlign = 'left';
      ctx.fillText(guideTitle, M + 18, gy + 14);
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(500, 18);
      evalPdfFitLines_(ctx, guide, W - 36, 3).forEach(function (ln, i) {
        ctx.fillText(ln, M + 18, gy + 42 + i * 22);
      });
    }
    evalPdfFooter_(ctx, 1, 1);
    return [page.canvas];
  }

  function evalPdfCheckRow_(ctx, x, y, maxW, items, box) {
    box = box || 22;
    var cx = x;
    var cy = y;
    var rowH = box + 12;
    ctx.font = evalPdfFont_(500, 17);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1F2937';
    (items || []).forEach(function (label) {
      var tw = ctx.measureText(label).width;
      var need = box + 8 + tw + 14;
      if (cx > x && cx + need > x + maxW) {
        cx = x;
        cy += rowH;
      }
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.7;
      ctx.strokeRect(cx + 0.5, cy + 0.5, box, box);
      ctx.fillText(label, cx + box + 8, cy + box / 2 + 1);
      cx += need;
    });
    ctx.textBaseline = 'top';
    return cy + rowH;
  }

  function evalPdfGroupLabel_(ctx, x, y, text, theme) {
    ctx.fillStyle = theme.deep;
    ctx.font = evalPdfFont_(700, 17);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(text, x, y);
    return y + 22;
  }

  function evalPaintBlank_(kind) {
    var face = kind === 'face';
    var theme = evalPdfTheme_(face ? 'face' : 'body');
    var page = evalPdfNewCanvas_();
    var ctx = page.ctx;
    var M = EVAL_PDF_MARGIN;
    var W = EVAL_PDF_W - M * 2;
    var gap = 10;
    var y = M;
    evalRoundRect_(ctx, M, y, W, 52, 12);
    ctx.fillStyle = theme.main;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = evalPdfFont_(700, 26);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(theme.blank, M + 18, y + 26);
    ctx.font = evalPdfFont_(600, 16);
    ctx.textAlign = 'right';
    ctx.fillText(theme.brand, M + W - 18, y + 26);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    y += 62;

    evalPdfCard_(ctx, M, y, W, 72, { r: 12 });
    var fields = [['이름', 0], ['날짜', 1], ['회차', 0], ['지점', 1]];
    var colW = (W - 28) / 2;
    fields.forEach(function (field, i) {
      var col = i % 2;
      var row = Math.floor(i / 2);
      var fx = M + 16 + col * colW;
      var fy = y + 14 + row * 30;
      ctx.fillStyle = '#4B5563';
      ctx.font = evalPdfFont_(600, 17);
      ctx.fillText(field[0], fx, fy);
      var lw = ctx.measureText(field[0]).width + 10;
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(fx + lw, fy + 18);
      ctx.lineTo(fx + colW - 24, fy + 18);
      ctx.stroke();
    });
    y += 82;

    var footerTop = EVAL_PDF_H - 112;
    var left = M;
    var right = M + (W + gap) / 2;
    var half = (W - gap) / 2;

    function sectionHead(x, yy, n, title) {
      ctx.beginPath();
      ctx.fillStyle = theme.dark;
      ctx.arc(x + 14, yy + 12, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = evalPdfFont_(700, 16);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n, x + 14, yy + 12);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(700, 18);
      ctx.fillText(title, x + 30, yy);
      return yy + 28;
    }

    if (face) {
      var colTop = y;
      var ly = sectionHead(left, colTop, '01', '문진  ·  General');
      ly = evalPdfGroupLabel_(ctx, left, ly, '방문 목적', theme);
      ly = evalPdfCheckRow_(ctx, left, ly, half, ['얼굴 관리', '함께 볼 목적'], 22);
      ly = evalPdfGroupLabel_(ctx, left, ly, '개선 우선', theme);
      ly = evalPdfCheckRow_(ctx, left, ly, half, ['안면 비대칭', '얼굴 축소·붓기', '턱·목 라인', '전체 균형'], 22);
      ly = evalPdfGroupLabel_(ctx, left, ly, '스마일 스크린', theme);
      ly = evalPdfCheckRow_(ctx, left, ly, half, evalSmileOptions_(), 22);
      ly = evalPdfGroupLabel_(ctx, left, ly, '동반', theme);
      ly = evalPdfCheckRow_(ctx, left, ly, half, ['두통·어깨 결림', '턱·저작 불편', '특별히 없음'], 22);

      var ry = sectionHead(right, colTop, '02', '시진  ·  General');
      evalFaceInspectionGroups_().forEach(function (g) {
        ry = evalPdfGroupLabel_(ctx, right, ry, g.group, theme);
        if (g.sideChips) {
          ctx.font = evalPdfFont_(500, 17);
          ['Lt', 'Rt'].forEach(function (lab, i) {
            var bx = right + half - 108 + i * 54;
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 1.6;
            ctx.strokeRect(bx, ry - 20, 16, 16);
            ctx.fillStyle = '#1F2937';
            ctx.textBaseline = 'middle';
            ctx.fillText(lab, bx + 20, ry - 12);
          });
          ctx.textBaseline = 'top';
        }
        ry = evalPdfCheckRow_(ctx, right, ry, half, g.options, 22);
      });
      y = Math.max(ly, ry) + 8;
      y = sectionHead(left, y, '03', '움직임  ·  General');
      y = evalPdfGroupLabel_(ctx, left, y, '입 벌리기·다물기', theme);
      y = evalPdfCheckRow_(ctx, left, y, W, evalFaceOpenOptions_(), 22);
      y = evalPdfGroupLabel_(ctx, left, y, '씹기 · 호흡', theme);
      y = evalPdfCheckRow_(ctx, left, y, W, ['한쪽으로 씹는 습관', 'Lt', 'Rt'].concat(evalFaceBreathOptions_()), 22);
      y = sectionHead(left, y, '04', '촉진  ·  Part');
      evalFacePalpationRegionGroups_().forEach(function (g) {
        y = evalPdfGroupLabel_(ctx, left, y, g.group, theme);
        y = evalPdfCheckRow_(ctx, left, y, W, g.options, 22);
      });
      y = evalPdfGroupLabel_(ctx, left, y, '촉진 소견', theme);
      y = evalPdfCheckRow_(ctx, left, y, W, evalFacePalpationFindings_(), 22);
    } else {
      var top = y;
      var by = sectionHead(left, top, '01', '문진  ·  General');
      by = evalPdfGroupLabel_(ctx, left, by, '방문 목적', theme);
      by = evalPdfCheckRow_(ctx, left, by, half, ['불편감', '유연성 향상', '자세·체형 관리', '기능·체력 향상', '얼굴 관리', '예방·셀프 케어'], 22);
      by = evalPdfGroupLabel_(ctx, left, by, '생활 · 주의', theme);
      by = evalPdfCheckRow_(ctx, left, by, half, ['거의 없음', '가끔', '주 2~3회', '꾸준히', '수술·부상', '임신'], 22);
      by = evalPdfGroupLabel_(ctx, left, by, '불편감 문진 (OPQRST)', theme);
      ctx.font = evalPdfFont_(500, 17);
      ctx.fillStyle = '#4B5563';
      ['부위', '시기', '악화', '완화', '느낌', '정도'].forEach(function (lab) {
        ctx.fillText(lab, left, by);
        var tw = ctx.measureText(lab).width + 8;
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(left + tw, by + 16);
        ctx.lineTo(left + half - 8, by + 16);
        ctx.stroke();
        by += 26;
      });

      var sy = sectionHead(right, top, '02', '시진  ·  General');
      evalBodyInspectionGroups_().forEach(function (g) {
        sy = evalPdfGroupLabel_(ctx, right, sy, g.group, theme);
        sy = evalPdfCheckRow_(ctx, right, sy, half, g.options, 22);
      });
      y = Math.max(by, sy) + 6;
      y = sectionHead(left, y, '03', '움직임  ·  General');
      var results = evalMoveResultOptions_();
      var tableX = left;
      var labelW = 168;
      var cell = (W - labelW) / results.length;
      ctx.font = evalPdfFont_(700, 16);
      ctx.fillStyle = theme.deep;
      results.forEach(function (res, i) {
        ctx.fillText(res, tableX + labelW + i * cell, y);
      });
      y += 22;
      ctx.strokeStyle = theme.main;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(tableX, y);
      ctx.lineTo(tableX + W, y);
      ctx.stroke();
      y += 6;
      evalBodyMoveChecks_().forEach(function (action) {
        ctx.fillStyle = '#1F2937';
        ctx.font = evalPdfFont_(500, 17);
        ctx.fillText(action, tableX, y + 2);
        results.forEach(function (_, i) {
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1.6;
          ctx.strokeRect(tableX + labelW + i * cell, y, 18, 18);
        });
        y += 28;
      });
      y += 4;
      y = sectionHead(left, y, '04', '촉진  ·  Part');
      y = evalPdfCheckRow_(ctx, left, y, W, ['근 긴장', '관절 제한', '부종', '열감', '압통'], 22);
    }

    var memoH = 78;
    var diagramH = Math.max(150, footerTop - y - memoH - 8);
    evalPdfCard_(ctx, M, y, W, diagramH, { r: 14 });
    ctx.fillStyle = theme.deep;
    ctx.font = evalPdfFont_(700, 17);
    ctx.fillText(face ? '정면 · 두개골' : '전신 앞·뒤', M + 14, y + 10);
    evalPdfLegendBlank_(ctx, M + (face ? 160 : 140), y + 6);
    evalPdfPlaceFigs_(ctx, M + 12, y + 36, W - 24, diagramH - 46, evalMarkViews_(face ? 'face' : 'body'), []);
    y += diagramH + 8;
    evalPdfCard_(ctx, M, y, W, Math.max(56, footerTop - y), { r: 12, fill: '#F9FAFB' });
    ctx.fillStyle = theme.deep;
    ctx.font = evalPdfFont_(700, 17);
    ctx.fillText('메모', M + 14, y + 10);
    var lineY = y + 36;
    var limit = Math.min(y + Math.max(56, footerTop - y) - 14, footerTop - 8);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.15;
    while (lineY < limit) {
      ctx.beginPath();
      ctx.moveTo(M + 14, lineY);
      ctx.lineTo(M + W - 14, lineY);
      ctx.stroke();
      lineY += 22;
    }
    evalPdfFooter_(ctx, 1, 1, { safety: false });
    return [page.canvas];
  }

  function evalPaintCompare_(model) {
    var theme = evalPdfTheme_(model.mode === 'face' ? 'face' : 'body');
    var page = evalPdfNewCanvas_();
    var ctx = page.ctx;
    var M = EVAL_PDF_MARGIN;
    var W = EVAL_PDF_W - M * 2;
    evalPdfCard_(ctx, M, M, W, 96, { fill: theme.bg, bar: theme.main, r: 16, stroke: theme.main });
    ctx.fillStyle = theme.main;
    ctx.font = evalPdfFont_(700, 30);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(theme.title + '  비교', M + 22, M + 18);
    evalPdfChips_(ctx, M + 22, M + 58, M + W - 12, [model.name || '회원', model.when || '', '초회 · 최근', model.branch || ''], theme);
    var y = M + 112;
    ctx.fillStyle = '#4B5563';
    ctx.font = evalPdfFont_(500, 18);
    ctx.fillText('변화는 관찰만 적습니다. 단정하지 않습니다.', M, y);
    y += 28;
    (model.compareRows || []).forEach(function (row) {
      if (y > EVAL_PDF_H - 220) return;
      evalPdfCard_(ctx, M, y, W, 92, { r: 12 });
      ctx.fillStyle = theme.deep;
      ctx.font = evalPdfFont_(700, 17);
      ctx.fillText(evalScrubForbidden_(row.label || '') + '   ' + (row.change || ''), M + 14, y + 10);
      ctx.fillStyle = '#1F2937';
      ctx.font = evalPdfFont_(500, 17);
      ctx.fillText('초회  ' + evalScrubForbidden_(String(row.before || '—').split('\n')[0]), M + 14, y + 36);
      ctx.fillText('최근  ' + evalScrubForbidden_(String(row.after || '—').split('\n')[0]), M + 14, y + 60);
      y += 102;
    });
    if (model.mode) {
      var h = Math.max(160, EVAL_PDF_H - 120 - y);
      if (h > 180) {
        evalPdfCard_(ctx, M, y, W, h, { r: 14 });
        ctx.fillStyle = theme.deep;
        ctx.font = evalPdfFont_(700, 17);
        ctx.fillText('초회 · 최근 그림', M + 14, y + 10);
        var half = (W - 36) / 2;
        evalPdfPlaceFigs_(ctx, M + 12, y + 36, half, h - 48, evalMarkViews_(model.mode), model.beforeMarks || []);
        evalPdfPlaceFigs_(ctx, M + 24 + half, y + 36, half, h - 48, evalMarkViews_(model.mode), model.afterMarks || []);
      }
    }
    evalPdfFooter_(ctx, 1, 1);
    return [page.canvas];
  }

  function evalBuildBlankCanvases_(kind) {
    return evalPaintBlank_(kind === 'face' ? 'face' : 'body');
  }

  function evalBuildRecordCanvases_(model) {
    model = model || {};
    if (model.audience === 'blank' || model.blank) return evalPaintBlank_(model.mode === 'face' ? 'face' : 'body');
    if (model.compare) return evalPaintCompare_(model);
    return evalPaintReport_(model);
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
    evalPdfMoveSmile_: evalPdfMoveSmile_,
    evalPdfDropStop_: evalPdfDropStop_,
    evalPdfGlance_: evalPdfGlance_,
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
