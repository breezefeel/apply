/**
 * 평가지 구조화 스냅샷 (칩, 그림 표시, 재평가).
 *
 * 이 파일은 저장소에만 있습니다. 라이브 웹앱(스크립트 ID
 * 1oGhoObowcEljUJg9wi0YLnnt6WQqOmPO8ED-yd65T7bKH71Zyz4GqxN5, 프로젝트명 「약수 신청서」)에
 * 아래 함수를 붙인 뒤 웹앱을 다시 배포해야 다른 기기에서도 칩·그림·재평가가 보입니다.
 * 배포 전에는 강사 브라우저 localStorage에만 남습니다.
 *
 * 기존 출석·결제·초회 평가 글 필드는 바꾸지 않습니다.
 * - submitInstructorFirstEval 이 성공한 뒤에 evalSnapshotSave_(body) 를 한 번 호출합니다.
 * - instructorGetFirstEval 응답의 eval 객체에 eval.evalSnapshot = evalSnapshotLoad_(phone) 를 붙입니다.
 * - doGet/doPost 의 action 분기 앞에 evalSnapshotHandle_(body) 를 두고, 값이 있으면 그대로 반환합니다.
 *
 * 시트 「EvalSnapshots」가 없으면 만듭니다.
 * 열: phone | name | suffix8 | updatedAt | json
 * 같은 phone 행이 있으면 json 만 갈아끼웁니다. 초회 평가 텍스트 열은 건드리지 않습니다.
 */

function evalSnapshotSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('EvalSnapshots');
  if (!sh) {
    sh = ss.insertSheet('EvalSnapshots');
    sh.getRange(1, 1, 1, 5).setValues([['phone', 'name', 'suffix8', 'updatedAt', 'json']]);
  }
  return sh;
}

function evalSnapshotPhone_(body) {
  return String((body && body.phone) || '').replace(/\D/g, '');
}

function evalSnapshotSave_(body) {
  if (!body) return;
  var raw = body.evalSnapshot;
  if (raw == null || raw === '') return;
  var phone = evalSnapshotPhone_(body);
  if (phone.length < 10) return;
  var json = typeof raw === 'string' ? raw : JSON.stringify(raw);
  var sh = evalSnapshotSheet_();
  var last = Math.max(sh.getLastRow(), 1);
  var phones = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  var row = 0;
  for (var i = 0; i < phones.length; i++) {
    if (String(phones[i][0] || '').replace(/\D/g, '') === phone) {
      row = i + 2;
      break;
    }
  }
  var values = [[
    phone,
    String(body.name || ''),
    String(body.suffix8 || ''),
    new Date().toISOString(),
    json
  ]];
  if (row) sh.getRange(row, 1, 1, 5).setValues(values);
  else sh.getRange(last + 1, 1, 1, 5).setValues(values);
}

function evalSnapshotLoad_(phone) {
  phone = String(phone || '').replace(/\D/g, '');
  if (phone.length < 10) return '';
  var sh = evalSnapshotSheet_();
  var last = sh.getLastRow();
  if (last < 2) return '';
  var rows = sh.getRange(2, 1, last - 1, 5).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][0] || '').replace(/\D/g, '') === phone) return String(rows[i][4] || '');
  }
  return '';
}

function evalSnapshotHandle_(body) {
  if (!body || body.action !== 'instructorSaveEvalSnapshot') return null;
  try {
    evalSnapshotSave_(body);
    return { ok: true, saved: true };
  } catch (err) {
    return { ok: false, message: String(err && err.message || err) };
  }
}
