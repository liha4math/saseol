# 작업 기록

## 2026-12-20 — 사설 읽기·논증 쓰기 학습 도구 1차 구현

**시작**
- Tier: 3 (새 프로젝트, 가입·권한·개인정보·보안 규칙 포함)
- 목표: 교사가 사설을 올리면 학생이 주장·근거를 표시하고, 반론·입장·이유를 써서 제출하고, 친구 글을 읽고 댓글을 다는 웹앱
- 완료 기준: 스펙 수용 기준 5개 (사설 등록→학생 목록 표시 / 드래그 표시 / 빈 칸 안내·내용 유지 / 제출물·피드백은 본인만 / 서버 규칙으로 본인 답안만)
- 회귀 위험: 없음 (새 프로젝트). Func 사이트와는 별도 Firebase 프로젝트 권장
- 사용자 선택: GitHub Pages + Firebase 새 사이트 / 표시·입장+이유·친구 댓글 / 피드백·CSV·마감·공개 설정 / AI 피드백은 1차 제외
- 반론 단계는 질문 답에서 빠졌지만 처음 요청("반론을 제기하고")에 있어서 포함함

**완료**
- 변경 파일: 전체 새로 작성 (index.html, teacher.html, css/, js/, firestore.rules, firestore.indexes.json, firebase.json, tests/, 문서)
- 확인한 것:
  - `npm test` → 단위 테스트 11/11 통과 (하이라이트 위치·겹침·본문 불일치, CSV 이스케이프·수식 주입 방지)
  - `python3 tests/ui_test.py` → 화면 흐름 40/40 통과 (가짜 백엔드: 교사 등록·승인, 학생 가입·표시·임시 저장 복원·제출 실패 시 내용 유지·제출·친구 글 익명·댓글, 피드백, CSV, 본문 잠김, 마감 후 읽기 전용, 휴대폰 화면 잘림 없음)
  - `node --check` 로 모든 JS 문법 확인
- 확인하지 못한 것:
  - **보안 규칙 실행 테스트** (`tests/rules.test.mjs` 작성만 함). 작업 환경에서 Firestore 에뮬레이터를 내려받을 수 없었음 → 로컬에서 `npm run test:rules` 필요
  - 실제 Firebase 연결 (설정값이 없음). 특히 학생 사설 목록 조회(published + classes array-contains)가 규칙·색인과 맞게 동작하는지
  - 실제 휴대폰 터치 드래그 표시 (데스크톱·모바일 크기 에뮬레이션에서만 확인)
- 남은 위험·후속 작업:
  - 기기를 바꾸면 재가입 (익명 로그인 한계)
  - 제출물·댓글 일괄 삭제 화면 없음, 관리자 행위자 기록 없음
- 다음 세션 인계: 실제 Firebase 연결 후 `npm run test:rules` 실행 결과와 TEST_PLAN.md 1~13 확인부터. 규칙 수정 시 rules.test.mjs 함께 수정.

## 2026-12-20 — 사설 보관함(연/월/일) + 구분·출처·원문·세트·복제방지

**시작**
- Tier: 3 (데이터 구조·보안 규칙 변경, 기존 사설 호환)
- 목표: 사설을 게재일로 쌓아 최신·연→월→일 보관함으로 계속 보게 하고, 기획안 1·2단계(구분, 출처 카드·경고 문구·복제방지, 번역본+원문 병기, 비교 세트)를 함께 넣는다
- 사용자 선택: 교사 직접 등록 / 보관함은 승인 학생 전체, 활동은 배정 반만 / 본문 계속 보관(승인 학생만) / 1·2단계 4가지 모두
- 완료 기준: 최신순 첫 화면, 연→월 보관함 일별 묶음, 구분·검색 필터, 마감 후에도 본문·내 답안 보기, 반이 바뀌어도 지난 사설 보기
- 회귀 위험: 기존 사설(새 항목 없음) 표시·수정, 학생 제출·친구 글·댓글 권한, 보안 규칙 변경

**완료**
- 변경 파일: js/archive.js(새), js/api.js, js/student.js, js/teacher.js, css/style.css, firestore.rules, firestore.indexes.json, tests/(unit·ui·rules·mock), README.md, DATA_MODEL.md, TEST_PLAN.md, DOMAIN_RULES.md
- 확인한 것:
  - `npm test` → 18/18 통과 (보관함 날짜 검증·묶음·색인·필터 7개 추가)
  - `python3 tests/ui_test.py` → 65/65 통과 (최신 화면, 구분·검색, 연→월→일, 연도 전체 찾기, 배정 안 된 사설 읽기 전용, 원문 보기, 복사 막힘, 세트 링크, 게재일 채우기, 색인 갱신·삭제 반영, 기존 흐름 전부)
  - `node --check` 전체 JS
- 고친 기존 버그: 교사 사설 삭제 버튼이 확인 뒤 오류로 동작하지 않던 문제 (await 뒤 `ev.currentTarget`이 null)
- 확인하지 못한 것: 보안 규칙 실행 테스트(`tests/rules.test.mjs`에 보관함·색인·새 항목·배정 반 제출 케이스 추가, 에뮬레이터 다운로드가 여전히 막힘), 실제 Firebase에서 새 복합 색인(published+publishedOn) 동작
- 남은 위험·후속 작업: 화면 캡처는 막을 수 없음, 보관함 본문 장기 보관의 저작권 판단은 학교 확인 필요, 학년도 전환(학생 반 정보 갱신) 기능 없음
- 다음 세션 인계: 배포 전 `npm run test:rules`, 콘솔에 복합 색인 2개, 1차 데이터가 있으면 '등록일로 게재일 채우기'

## 2026-12-20 — 배포 준비: GitHub 저장소·Firebase 연결, 교사 계정 제한

**시작**
- Tier: 3 (인증·보안 규칙 변경)
- 목표: liha4math/saseol 저장소에 올리고 Firebase(saseol) 설정 연결. 교사 로그인은 등록된 계정(사용자가 지정한 2개)만, 다른 계정은 로그인해도 쓸 수 없게
- 완료 기준: 등록 안 된 Google 계정은 교사 화면에서 즉시 로그아웃 + 규칙상 권한 없음, Google 계정은 학생 신청 불가

**완료**
- 변경 파일: js/config.js(Firebase 설정값), js/teacher.js(미등록 계정 자동 로그아웃, 등록용 UID 안내), firestore.rules(isTeacher=Google+teachers, 학생 가입=익명만), tests/(ui·rules·mock), css, README.md, DOMAIN_RULES.md
- 확인한 것: `npm test` 18/18, `python3 tests/ui_test.py` 69/69 (미등록 계정 거부 4개 추가), GitHub 원격 main = 로컬 커밋
- 확인하지 못한 것: 규칙 실행 테스트(에뮬레이터 차단 지속), 실제 Google 로그인·Firebase 동작(Pages 미활성)
- 남은 위험: Spark 요금제에서는 Google 로그인 시도 자체를 막지 못함(인증 사용자 목록에 남음, 권한은 없음)
- 다음 세션 인계: Pages 활성화 여부 사용자 답 대기, 바뀐 firestore.rules를 콘솔에 다시 게시해야 함, 교사 2계정 UID를 teachers에 등록

## 2026-12-20 — Firestore 읽기·쓰기 절약

**시작**
- Tier: 3 (보안 규칙에 재제출 간격 추가, 색인 추가)
- 목표: 학생·사설이 늘어도 하루 무료 한도(읽기 5만·쓰기 2만)를 넘지 않게
- 발견한 문제: 첫 화면 복귀마다 최신 30편 재조회, '우리 반 활동'이 누적 전체 조회, 교사 화면이 열 때마다 모든 사설+사설별 제출 수 조회, 승인할 때마다 전체 명단 재조회, 재제출 횟수 제한 없음

**완료**
- 변경 파일: js/cache.js(새), js/api.js(listLatest 페이지, listMyEditorials 최근 n편, listPendingUsers), js/student.js, js/teacher.js, firestore.rules(재제출 10초), firestore.indexes.json(색인 3번), tests/, README.md, AGENTS.md, TEST_PLAN.md
- 확인한 것: `npm test` 21/21, `python3 tests/ui_test.py` 77/77
  - 가짜 백엔드 읽기 수: 학생 첫 화면 8, 사설 첫 열기 3, 목록 왕복 후 같은 사설 다시 열기 0, 교사 탭 왕복 1(대기 명단), 2명 승인 1
  - 최신 '더 보기' 12편씩·중복 없음, 10초 안 재제출 막힘(가짜 백엔드)
- 확인하지 못한 것: 규칙 실행 테스트(에뮬레이터 차단), 실제 Firestore에서 documentId 정렬 커서와 색인 3번
- 남은 위험: 댓글은 횟수 제한 없음(300자 제한만), 교사가 다른 기기에서 바꾼 내용은 '새로고침'이 필요

## 2026-12-20 — 사설 후보 자동 수집

**시작**
- Tier: 3 (새 컬렉션·보안 규칙, 서비스 계정, 자동 작업)
- 사용자 선택: 후보 목록만 자동(제목·날짜·링크) / 전자신문 사설·중국 교육부·The Conversation 교육·OECD 교육 블로그 / 매일 아침 자동 + 수동 실행
- 하지 않을 것: 본문 자동 복사, 자동 번역

**완료**
- 변경 파일: scripts/sources.mjs·collect.mjs(새, 추가 패키지 없음: Node 20 fetch·crypto + Firestore REST), .github/workflows/collect.yml(새), js/api.js·teacher.js(새 후보 탭, 가져오기→입력창 채움), firestore.rules(candidates), tests/(collector·ui·rules·mock), README, DATA_MODEL, AGENTS, TEST_PLAN
- 확인한 것: `npm test` 29/29 (파서 8개: 흉내 낸 페이지), `python3 tests/ui_test.py` 88/88 (후보 표시·필터·가져오기 채움·imported 표시·숨기기·30일 지난 후보 숨기기·이미 있는 글 표시)
- GitHub Actions 시험 실행(dry_run) 3회: 실제 페이지에서 전자신문 13건(최근 21일 13), 중국 교육부 7건(3), The Conversation 25건(11), OECD 10건(2) 수집 확인. 전자신문은 1·2회차에 GitHub 서버에서 접속 시간 초과(UND_ERR_CONNECT_TIMEOUT) → 구글 뉴스 RSS 대체 경로 추가, 3회차는 직접 접속 성공
- 확인하지 못한 것: Firestore REST 쓰기(서비스 계정 미설정), 구글 뉴스 대체 경로의 실제 응답(3회차엔 직접 접속이 돼서 쓰이지 않음), 규칙 실행 테스트
- 남은 위험: 출처 사이트 구조 변경 시 0건, 중국 사이트가 해외(GitHub 서버)에서 막힐 수 있음
