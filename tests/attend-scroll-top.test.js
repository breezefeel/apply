'use strict';

/**
 * 출석 자동 스크롤 정리 테스트
 *  - 남기는 자동 스크롤은 「↑ 위로 올리기」·보드 초기화의 scrollToMemberSection() 하나뿐이다.
 *  - 삭제: 카운트다운 막대 중앙 이동(1), 출석 완료 후 「다음 예약」 이동(2),
 *          고정 프로그램 불러오기 후 목록 이동(4-a), 평가 모달 포커스 이동(4-b).
 *  - 추가: 출석 처리를 시작할 때 페이지 맨 위(헤더·회원 카드)로 올린다.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function extractFunction(source, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = re.exec(source);
  assert.ok(match, name + ' 함수가 index.html에 있어야 한다');
  const brace = source.indexOf('{', match.index);
  let depth = 0;
  let quote = '';
  for (let i = brace; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '/') {
      const nl = source.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      assert.ok(end !== -1, name + ' 블록 주석이 닫혀야 한다');
      i = end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  assert.fail(name + ' 함수 본문을 찾지 못했다');
}

(function () {
  // 1) 삭제한 자동 스크롤 흔적이 남아 있지 않다
  [
    'scrollAttendCountdownToViewportCenter_',
    'scheduleAttendNextBookingScrollOnce_',
    'scrollNextBookingBlockToViewportBottom_',
    'armAttendNextBookingScrollOnce_',
    'cancelAttendNextBookingScroll_',
    'markProgrammaticAttendScroll_',
    'noteAttendUserMovedScroll_',
    'bindAttendUserScrollCancel_',
    'onAttendPageScroll_',
  ].forEach(function (name) {
    assert.ok(html.indexOf(name) < 0, name + ' 관련 코드가 모두 제거되어야 한다');
  });

  // 2) 남길 것: scrollToMemberSection (「↑ 위로 올리기」·보드 초기화)
  const memberScrollSrc = extractFunction(html, 'scrollToMemberSection');
  assert.ok(memberScrollSrc.includes("getElementById('memberChips')"), '회원 카드로 이동');
  assert.ok(memberScrollSrc.includes("scrollIntoView({ behavior: 'smooth', block: 'start' })"));
  assert.ok(html.includes('id="sessionAttendScrollBtn" onclick="scrollToMemberSection()"'), '위로 올리기 버튼 연결 유지');
  assert.ok(html.includes('scrollToMemberSection();\n      } catch (ignoreScroll) {}'), '보드 초기화 시 이동 유지');

  // 3) 추가: 출석 시작 시 페이지 맨 위로
  const pageTopSrc = extractFunction(html, 'scrollAttendToPageTop_');
  assert.ok(/window\.scrollTo\(\{\s*top:\s*0,\s*behavior:\s*'smooth'\s*\}\)/.test(pageTopSrc), '맨 위(top 0)로 smooth 스크롤');
  const execSrc = extractFunction(html, 'executeCompleteSession');
  assert.ok(execSrc.includes('scrollAttendToPageTop_()'), '출석 처리 시작 지점에서 맨 위로 이동');
  assert.ok(execSrc.indexOf('scrollAttendToPageTop_()') < execSrc.indexOf('showAttendProcessing('), '처리 시작 직후 이동');

  // 4) 4번-a: 고정 프로그램 슬롯 불러오기 후 목록으로 이동하지 않는다
  assert.ok(html.indexOf('pinnedProgramPlanList') >= 0, '목록 자체는 유지');
  assert.ok(!/getElementById\('pinnedProgramPlanList'\)[\s\S]{0,80}scrollIntoView/.test(html), '슬롯 불러오기 후 scrollIntoView 제거');

  // 5) 4번-b: 평가 모달 포커스 시 scrollIntoView 없이 뷰포트 보정만 유지
  const focusSrc = extractFunction(html, 'onEvalModalFocusIn_');
  assert.ok(!focusSrc.includes('scrollIntoView'), '포커스 시 scrollIntoView 제거');
  assert.ok(focusSrc.includes('syncEvalModalViewport_()'), '뷰포트 높이 보정 유지');
  assert.ok(extractFunction(html, 'syncEvalModalViewport_').includes("visualViewport"), '뷰포트 보정 구현 유지');

  console.log('attend-scroll-top.test.js 통과');
})();
