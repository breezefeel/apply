'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const sheet = require('../eval-sheet.js');

assert.strictEqual(sheet.evalScrubForbidden_('얼굴 교정·관리'), '얼굴 관리·관리');
assert.strictEqual(sheet.evalScrubForbidden_('치료 후 유지'), '관리 후 유지');
assert.strictEqual(sheet.evalScrubForbidden_('통증이 있으면'), '불편함이 있으면');
assert.strictEqual(sheet.evalScrubForbidden_('진료와 완치'), '확인와');
assert.strictEqual(sheet.evalScrubForbidden_('경락 페이스리프트 더웰니스'), '얼굴 관리');
assert.strictEqual(sheet.evalScrubForbidden_('IFC 얼굴교정 과정'), 'IFC 얼굴교정 과정');

assert.strictEqual(sheet.evalAliasChipVal_('goal', sheet.evalLegacyWord_('pain')), '불편함');
assert.strictEqual(sheet.evalAliasChipVal_('insp_findings', '허리 · 요추전만'), '허리 · 허리 전만');
assert.strictEqual(sheet.evalAliasChipVal_('insp_findings', '목 · 앞틀어짐'), '목 · 앞으로 비틀린 모습');
assert.strictEqual(sheet.evalAliasChipVal_('goal', '자세·체형 ' + sheet.evalLegacyWord_('fix')), '자세·체형 관리');
assert.strictEqual(sheet.evalAliasChipVal_('prev_reason', sheet.evalLegacyWord_('treat') + ' 후 유지'), '병원 확인 후 관리');

assert.strictEqual(sheet.evalReevalSessionNo_(0), 1);
assert.strictEqual(sheet.evalReevalSessionNo_(7), 8);
assert.strictEqual(sheet.evalIsReevalSession_(7), true);
assert.strictEqual(sheet.evalReevalSessionNo_(8), 8);
assert.strictEqual(sheet.evalIsReevalSession_(8), true);
assert.strictEqual(sheet.evalIsReevalSession_(9), false);
assert.strictEqual(sheet.evalReevalSessionNo_(15), 16);
assert.strictEqual(sheet.evalIsReevalSession_(15), true);

assert.strictEqual(sheet.evalDiffPhrase_('목 기울어짐', '목 기울어짐'), '그대로');
assert.strictEqual(sheet.evalDiffPhrase_('목 기울어짐\n어깨', '목 기울어짐'), '줄어듦');
assert.strictEqual(sheet.evalDiffPhrase_('목', '목\n어깨'), '늘어둠');
assert.strictEqual(sheet.evalDiffPhrase_('', '턱 라인'), '새로 보임');
assert.strictEqual(sheet.evalDiffPhrase_('눈 높이', '입꼬리'), '줄어듦 · 새로 보임');

const lumbar = sheet.evalBodyInspectionGroups_().filter(function (g) { return g.group === '허리'; })[0];
assert.ok(lumbar.options.indexOf('허리 전만') >= 0);
assert.strictEqual(lumbar.options.indexOf('요추전만'), -1);
assert.ok(lumbar.options.indexOf('앞으로 비틀린 모습') >= 0);
assert.strictEqual(lumbar.options.indexOf('앞틀어짐'), -1);
assert.strictEqual(sheet.evalBodyMoveChecks_().length, 8);
assert.deepStrictEqual(sheet.evalMoveResultOptions_(), ['편함', '뻣뻣함', '불편함', '좌우 차이']);
assert.strictEqual(sheet.evalSmileOptions_().length, 7);
assert.deepStrictEqual(sheet.evalMarkViews_('face').map(function (v) { return v.id; }), ['faceFront', 'ant', 'post', 'latL', 'latR']);
assert.deepStrictEqual(sheet.evalMarkViews_('body').map(function (v) { return v.id; }), ['bodyFront', 'bodyBack']);
var markKinds = sheet.evalMarkKinds_();
assert.deepStrictEqual(markKinds.map(function (k) { return k.id + ':' + k.shape + ':' + k.color; }), [
  'inspect:circle:#2563EB',
  'tension:square:#B45309',
  'tender:triangle:#B91C1C'
]);
var pdfSrc = fs.readFileSync(path.join(__dirname, '..', 'eval-sheet.js'), 'utf8')
  .replace(/\/\* forbidden-scan:off \*\/[\s\S]*?\/\* forbidden-scan:on \*\//, '');
assert.strictEqual(/통증|치료|진료|완치|경락|페이스리프트|더웰니스|교정/.test(pdfSrc), false, 'PDF 문구에 금지어가 있습니다');
assert.ok(pdfSrc.indexOf('불편감 문진 (OPQRST)') >= 0);
assert.ok(pdfSrc.indexOf('하다가 불편하면 바로 멈추세요.') >= 0);
assert.ok(pdfSrc.indexOf('#129F74') >= 0 && pdfSrc.indexOf('#E1671F') >= 0);
var smile = sheet.evalPdfMoveSmile_('방문 목적: 얼굴 관리\n스마일 스크린: 입꼬리', '입 벌리기: 작음');
assert.strictEqual(smile.hist.indexOf('스마일'), -1);
assert.ok(smile.mov.indexOf('스마일 스크린: 입꼬리') >= 0);
assert.strictEqual(/바로 멈추/.test(sheet.evalPdfDropStop_('무리 없이 이어 갑니다. 바로 멈추세요.')), false);
assert.ok(sheet.evalPdfGlance_(
  '방문 목적: 얼굴 관리',
  '정면 좌우 차이: 눈 높이 / 입꼬리 높이',
  '',
  '턱 관절 주변: 압통'
).indexOf('주요 체크') >= 0);
['face-grid.png', 'skull-ant.png', 'skull-post.png', 'skull-lat-l.png', 'skull-lat-r.png', 'body-front.png', 'body-back.png'].forEach(function (name) {
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'eval-diagrams', name)), name);
});

const enc = new TextEncoder();
const jpeg = enc.encode('not-a-real-jpeg');
const blob = sheet.planBuildPdf([{ bytes: jpeg, w: 10, h: 10 }], 595.28, 841.89);
assert.strictEqual(blob.type, 'application/pdf');
blob.arrayBuffer().then(function (buf) {
  const text = new TextDecoder().decode(new Uint8Array(buf));
  assert.ok(text.indexOf('%PDF-1.4') === 0);
  assert.ok(text.indexOf('%%EOF') > 0);
  assert.strictEqual(sheet.evalPdfFileName_({ mode: 'face', compare: true }).indexOf('평가지_얼굴_'), 0);
  assert.ok(/_비교\.pdf$/.test(sheet.evalPdfFileName_({ mode: 'body', compare: true })));
  assert.ok(/평가지_움직임_\d{8}\.pdf$/.test(sheet.evalPdfFileName_({ mode: 'body', compare: false })));

  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(indexHtml.indexOf('eval-sheet.js') >= 0);
  assert.ok(indexHtml.indexOf('General (전반)') >= 0);
  assert.ok(indexHtml.indexOf('Part (부위)') >= 0);
  assert.ok(indexHtml.indexOf('평가지 PDF 받기') >= 0);
  assert.ok(indexHtml.indexOf('리얼페이스 프로그램') >= 0);
  assert.ok(indexHtml.indexOf('방문 목적') >= 0);
  assert.ok(indexHtml.indexOf('병원 확인 후 관리') >= 0);
  assert.strictEqual(indexHtml.indexOf('요추전만'), -1);
  assert.strictEqual(indexHtml.indexOf('IFC 얼굴 교정 프로그램'), -1);
  assert.strictEqual(indexHtml.indexOf('도수·충격파·고주파'), -1);
  assert.strictEqual(indexHtml.indexOf('비침습 치료'), -1);

  const evalStart = indexHtml.indexOf('<!-- 초회 평가 모달 -->');
  const evalEnd = indexHtml.indexOf('<!-- 다회차 출석 확인 -->');
  const jsStart = indexHtml.indexOf('var EVAL_INSPECTION_SECTION');
  const jsEnd = indexHtml.indexOf('async function submitFirstEval');
  const visible = indexHtml.slice(evalStart, evalEnd) + '\n' + indexHtml.slice(jsStart, jsEnd);
  const forbidden = /통증|치료|진료|완치|경락|페이스리프트|더웰니스|교정/;
  assert.strictEqual(forbidden.test(visible), false, '평가지 화면 문구에 금지어가 있습니다');

  const receipt = fs.readFileSync(path.join(__dirname, '..', '영수증.html'), 'utf8');
  assert.ok(receipt.indexOf('얼굴 평가 빈 양식 PDF') >= 0);
  assert.ok(receipt.indexOf('움직임·자세 평가 빈 양식 PDF') >= 0);
  assert.ok(receipt.indexOf("offerView === 'evalform'") >= 0);
  assert.ok(receipt.indexOf('downloadEvalBlankForm_') >= 0);

  const gas = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'instructorEvalSnapshot.gs'), 'utf8');
  assert.ok(gas.indexOf('instructorSaveEvalSnapshot') >= 0);
  assert.ok(gas.indexOf('EvalSnapshots') >= 0);
  console.log('eval-sheet tests ok');
}).catch(function (err) {
  console.error(err);
  process.exit(1);
});
