'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const receiptPath = path.join(__dirname, '..', '영수증.html');
const receipt = fs.readFileSync(receiptPath, 'utf8');
const SMS_WAY = 'https://blog.naver.com/allenjoy/224307689748';

function extractBraces(src, openAt) {
  let depth = 0;
  for (let i = openAt; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(openAt, i + 1);
    }
  }
  throw new Error('unclosed brace');
}

function extractFunction(src, name) {
  const sig = 'function ' + name + '(';
  const start = src.indexOf(sig);
  assert.ok(start !== -1, name + ' 함수가 있어야 한다');
  const brace = src.indexOf('{', start);
  return src.slice(start, brace) + extractBraces(src, brace);
}

const branchSig = 'var BRANCH = ';
const branchAt = receipt.indexOf(branchSig);
assert.ok(branchAt !== -1, 'BRANCH 데이터가 있어야 한다');
const branchOpen = receipt.indexOf('{', branchAt);
const BRANCH = new Function('return ' + extractBraces(receipt, branchOpen) + ';')();

const startMark = '/* academy-sms:start */';
const endMark = '/* academy-sms:end */';
const start = receipt.indexOf(startMark);
const end = receipt.indexOf(endMark);
assert.ok(start !== -1 && end > start, '수강생 문자 구간이 있어야 한다');
const block = receipt.slice(start + startMark.length, end);
assert.strictEqual(block.indexOf('0507'), -1);
assert.strictEqual(block.indexOf('하루 동안'), -1);
assert.strictEqual(block.indexOf('하루동안'), -1);

const api = new Function(
  extractFunction(receipt, 'academyWeekNotice_') + '\n' + block +
    '\nreturn { academySmsCourses_, academySmsBranchWay_, academyStudentTemplates_, academyWeekNotice_ };'
)();

function byId(list, id) {
  const hit = list.filter(function (t) { return t.id === id; })[0];
  assert.ok(hit, '템플릿 ' + id);
  return hit;
}

function labels(list) {
  return list.map(function (t) { return t.label; });
}

const oneday = api.academyStudentTemplates_('real', 'oneday', BRANCH, SMS_WAY);
const week = byId(oneday, 'week').text;
assert.ok(week.indexOf('Re:Al 원데이 패시브 스트레칭 수업이 1주일 앞으로 다가왔습니다.') !== -1);
assert.ok(week.indexOf('일정: 12월 13일(일) 10:00–17:00') !== -1);
assert.ok(week.indexOf('장소: 리얼무브먼트 약수점') !== -1);
assert.ok(week.indexOf('오시는 길') !== -1);
assert.ok(week.indexOf('주소: ' + BRANCH.yaksu.where) !== -1);
assert.ok(week.indexOf('주차: ' + BRANCH.yaksu.parking.replace('\n', ' ')) !== -1);
assert.ok(week.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(week.indexOf(SMS_WAY), -1);
assert.strictEqual(week.indexOf('Re:Al 움직임'), -1);
assert.strictEqual(week.indexOf('하루 동안'), -1);

const onedayUnpaid = byId(oneday, 'unpaid').text;
assert.ok(onedayUnpaid.indexOf('Re:Al 원데이 패시브 스트레칭') !== -1);
assert.ok(onedayUnpaid.indexOf('12월 13일(일) 10:00–17:00') !== -1);
assert.strictEqual(onedayUnpaid.indexOf('정규과정'), -1);
assert.strictEqual(onedayUnpaid.indexOf('하루 동안'), -1);
assert.strictEqual(byId(oneday, 'feedback').text.indexOf('종합시험'), -1);

const d3 = byId(oneday, 'd3').text;
assert.ok(d3.indexOf('일정: 12월 13일(일) 10:00–17:00') !== -1);
assert.ok(d3.indexOf('주소: ' + BRANCH.yaksu.where) !== -1);
assert.ok(d3.indexOf('주차: ' + BRANCH.yaksu.parking.replace('\n', ' ')) !== -1);
assert.ok(d3.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(d3.indexOf(SMS_WAY), -1);

const d1 = byId(oneday, 'd1');
assert.strictEqual(d1.label, '하루 전');
assert.ok(d1.text.indexOf('내일 수업입니다.') !== -1);
assert.ok(d1.text.indexOf('일정: 12월 13일(일) 10:00–17:00') !== -1);
assert.ok(d1.text.indexOf('장소: 리얼무브먼트 약수점') !== -1);
assert.ok(d1.text.indexOf('준비물: 움직이기 편한 복장') !== -1);
assert.ok(d1.text.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(d1.text.indexOf('하루 동안'), -1);

assert.deepStrictEqual(labels(oneday), ['등록 전', '1주 전 영상', '3일 전', '하루 전', '다음 날', '2회 전', '3회 전', '리뷰 부탁']);

const regular = api.academyStudentTemplates_('real', 'regular', BRANCH, SMS_WAY);
assert.ok(byId(regular, 'unpaid').text.indexOf('2026년 마지막 정규과정은 12월 시작, 3일입니다.') !== -1);
assert.ok(byId(regular, 'week').text.indexOf('Re:Al 움직임 수업이 1주일 앞으로 다가왔습니다.') !== -1);
assert.ok(byId(regular, 'week').text.indexOf('일정: 6월 · 12월 시작 · 10:00–17:00') !== -1);
assert.ok(byId(regular, 'week').text.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(byId(regular, 'week').text.indexOf(SMS_WAY), -1);
assert.ok(byId(regular, 'd3').text.indexOf('움직이기 편한 복장으로 오시면 됩니다.') !== -1);
assert.ok(byId(regular, 'feedback').text.indexOf('종합시험') !== -1);
assert.ok(byId(regular, 'day2').text.indexOf('안녕하세요. Re:Al 움직임입니다.') !== -1);
assert.deepStrictEqual(labels(regular), ['등록 전', '1주 전 영상', '3일 전', '하루 전', '다음 날', '2회 전', '3회 전', '종합시험안내 및 리뷰 부탁']);

const cmt = api.academyStudentTemplates_('cmt', 'fall', BRANCH, SMS_WAY);
assert.ok(byId(cmt, 'week').text.indexOf('CMT 임상도수치료 수업이 1주일 앞으로 다가왔습니다.') !== -1);
assert.ok(byId(cmt, 'week').text.indexOf('일정: 9월 시작 · 09:00–18:00') !== -1);
assert.ok(byId(cmt, 'week').text.indexOf('장소: 삼육보건대학교 (서울 동대문구)') !== -1);
assert.ok(byId(cmt, 'week').text.indexOf('교육장 오는길') !== -1);
assert.ok(byId(cmt, 'week').text.indexOf(SMS_WAY) !== -1);
assert.strictEqual(byId(cmt, 'week').text.indexOf('주소:'), -1);
assert.ok(byId(cmt, 'd3').text.indexOf('오는 길') !== -1);
assert.ok(byId(cmt, 'd3').text.indexOf(SMS_WAY) !== -1);
assert.ok(byId(cmt, 'd1').text.indexOf('준비물: 실습 복장, 필기도구, 개인 수건') !== -1);
assert.ok(byId(cmt, 'unpaid').text.indexOf('2026년 마지막 과정은 9월 시작, 6일입니다.') !== -1);
const cmtSpring = api.academyStudentTemplates_('cmt', 'spring', BRANCH, SMS_WAY);
assert.ok(byId(cmtSpring, 'week').text.indexOf('일정: 3월 시작 · 09:00–18:00') !== -1);

const ifc = api.academyStudentTemplates_('ifc', 'fall', BRANCH, SMS_WAY);
assert.ok(byId(ifc, 'week').text.indexOf('IFC 얼굴교정 수업이 1주일 앞으로 다가왔습니다.') !== -1);
assert.ok(byId(ifc, 'week').text.indexOf('일정: 11월 8·22·29일(일요일) 10:00–17:00') !== -1);
assert.ok(byId(ifc, 'week').text.indexOf('https://cafe.naver.com/ifc/52') !== -1);
assert.ok(byId(ifc, 'week').text.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(byId(ifc, 'week').text.indexOf(SMS_WAY), -1);
assert.ok(byId(ifc, 'd3').text.indexOf('준비물: 실습 복장, 필기도구, 개인 수건') !== -1);
assert.ok(byId(ifc, 'd3').text.indexOf('얼굴 실습이 있어 화장은 지우고 오시면 편합니다.') !== -1);
assert.ok(byId(ifc, 'd3').text.indexOf('지도: ' + BRANCH.yaksu.map) !== -1);
assert.strictEqual(byId(ifc, 'd3').text.indexOf(SMS_WAY), -1);
assert.ok(byId(ifc, 'anatomy').text.indexOf('https://cafe.naver.com/ifc/51') !== -1);
assert.ok(byId(ifc, 'twoWeek').text.indexOf('https://cafe.naver.com/ifc/127') !== -1);
assert.ok(byId(ifc, 'unpaid').text.indexOf('2026년 마지막 과정은 11월 8·22·29일입니다.') !== -1);
assert.ok(byId(ifc, 'day2').text.indexOf('다음 수업은 25분 수기 시퀀스입니다.') !== -1);
assert.deepStrictEqual(labels(ifc), ['등록 전', '3주 전 해부학', '2주 전 과제', '1주 전 영상', '3일 전', '하루 전', '다음 날', '2회 전', '3회 전', '종합시험안내 및 리뷰 부탁']);
const ifcSpring = api.academyStudentTemplates_('ifc', 'spring', BRANCH, SMS_WAY);
assert.ok(byId(ifcSpring, 'd1').text.indexOf('일정: 4월 시작 · 10:00–17:00') !== -1);

const faq = api.academyWeekNotice_('Re:Al 움직임', 'https://cafe.naver.com/koreaposture/359');
assert.ok(faq.indexOf('Re:Al 움직임 수업이 1주일 앞으로 다가왔습니다.') !== -1);
assert.strictEqual(faq.indexOf('일정:'), -1);
assert.ok(faq.indexOf('교육장 오는길') !== -1);
assert.ok(faq.indexOf(SMS_WAY) !== -1);

assert.ok(receipt.indexOf('id="btnSmsCopy">복사</button>') !== -1);
assert.ok(receipt.indexOf("closest('#btnSmsCopy')") !== -1);
assert.ok(receipt.indexOf('copyText') !== -1);
assert.ok(receipt.indexOf("action: 'academySendNoticeSms'") !== -1);
assert.ok(receipt.indexOf('data-sms-course') !== -1);

const courses = api.academySmsCourses_('real');
assert.deepStrictEqual(courses.map(function (c) { return c.id; }), ['oneday', 'regular']);
assert.strictEqual(api.academySmsBranchWay_('', BRANCH), null);
assert.ok(api.academySmsBranchWay_('yaksu', BRANCH).join('\n').indexOf(BRANCH.yaksu.map) !== -1);
assert.ok(api.academySmsBranchWay_('incheon', BRANCH).join('\n').indexOf(BRANCH.incheon.where) !== -1);
