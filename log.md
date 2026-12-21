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

## 2026-12-20 — 후보 AI 요약·번역 요청·연/월/일 나무

**시작**
- Tier: 3 (새 외부 서비스 Claude API, 후보 데이터 필드 추가, 보안 규칙 변경, 1시간마다 자동 작업)
- 목표: 교사가 후보를 하나하나 읽지 않고 요약으로 고를 수 있게, 외국어 글은 요청하면 전문 번역, 새 후보·사설 관리를 연→월→일 나무로
- 사용자 선택: Claude API / 전문 번역은 '번역 요청'한 글만 / 1시간마다 확인 / 나무는 교사 '새 후보'·'사설 관리'
- 사용자 추가 요청: 한 번 가져온 사설은 다시 읽지 않고 새 글만
- 완료 기준: 새 글만 요약, 이미 있는 후보는 건너뜀, 번역 요청 → 1시간 안에 채워짐 → 가져오기 시 본문에 번역
- 회귀 위험: 기존 후보 가져오기·숨기기, 사설 관리 목록(수정·제출물·세기 버튼), 보안 규칙의 후보 상태 변경

**완료**
- 변경 파일: scripts/ai.mjs(새), scripts/collect.mjs, scripts/sources.mjs, .github/workflows/collect.yml, firestore.rules, js/api.js, js/archive.js, js/teacher.js, css/style.css, tests/*, README.md, DATA_MODEL.md, AGENTS.md, TEST_PLAN.md
- 확인한 것:
  - `npm test` → 38/38 통과 (본문 뽑기, AI 답 검사, 프롬프트에 '지시 아님' 표시, API 오류에 키 미노출, 값 변환, 연·월·일 묶기)
  - `python3 tests/ui_test.py` → 100/100 통과 (나무 펼침·접힘 유지·검색 시 전체 펼침, 요약·한국어 제목·원제, 요약 대기, 번역 요청 저장·다시 읽지 않음, 가져오기 시 번역이 본문에)
  - 가짜 네트워크로 수집기 흐름 시뮬레이션: 첫 수집 3건 중 2건 요약, 다음 날 "이미 있는 후보 3건 건너뜀"·AI 호출 0, 번역 요청 처리, 빈 대기열은 읽기 1회, 접속 실패 글은 3번 시도 후 포기, 서비스 계정 없을 때 1시간 작업은 실패 없이 알림만, backfill
  - GitHub Actions 시험 실행(run 50628094813): 실제 29건 모두 본문 추출 성공 (전자신문 1,161~1,349자, 중국 교육부 657~4,402자, The Conversation 972~7,473자, OECD 4,083~4,602자)
  - 사용자가 실제 수집 실행(run 50625863807): Firestore에 새 후보 29건 생성 → REST 쓰기 확인됨
- 확인하지 못한 것: 실제 Claude API 호출(키 없음), 실제 Firestore의 batchGet·runQuery·PATCH(updateMask로 필드 삭제), 보안 규칙 테스트 실행(에뮬레이터 내려받기 막힘)
- 남은 위험·후속 작업: AI 요약·번역 오류 가능(화면에 '원문 확인 필요' 표시), API 비용(하루 요약 40건·번역 5건/회 상한, 콘솔 월 한도 권장), 사이트 구조 변경 시 본문 추출 실패(요약 없이 '읽지 못함' 표시)
- 다음 세션 인계: 사용자가 ANTHROPIC_API_KEY 등록 → 규칙 다시 게시 → mode=backfill 한 번 실행하면 기존 29건에 요약이 채워짐. 그 실행 기록으로 실제 API 동작을 확인할 것

## 2026-12-20 — AI를 Claude API에서 Gemini API로 변경

**시작**
- Tier: 3 (외부 AI 서비스 교체, 비밀값 이름 변경)
- 목표: 사용자 요청 — Claude API 대신 Gemini API로 요약·번역
- 완료 기준: GEMINI_API_KEY만 등록하면 요약·번역이 동작, 기존 흐름(새 글만, 번역 요청, backfill) 그대로
- 회귀 위험: 요약·번역 흐름, 비밀값 이름

**완료**
- 변경 파일: scripts/ai.mjs(callGemini·listModels·pickModel), scripts/collect.mjs, .github/workflows/collect.yml(GEMINI_API_KEY, vars.GEMINI_MODEL), tests/collector.test.mjs, README.md, AGENTS.md
- 키는 주소가 아닌 `x-goog-api-key` 헤더로 보냄(로그·오류에 안 남게). 모델은 변수 GEMINI_MODEL 또는 models.list에서 최신 `gemini-N.M-flash` 자동 선택(공식 문서 예시와 가격표의 모델 이름이 서로 달라 하나로 고정하지 않음)
- 확인한 것: `npm test` → 39/39 통과(요청 모양, 생각(thought) 부분 제외, 차단·빈 응답·잘림 처리, 오류에 키 미노출, 모델 고르기), 가짜 네트워크 시뮬레이션(수집·다음 날 건너뜀·번역 요청·모델 지정)
- 확인하지 못한 것: 실제 Gemini API 호출(키 없음), 무료 등급 실제 한도
- 남은 위험: 무료 등급은 보낸 내용이 Google 제품 개선에 쓰일 수 있음(공개 기사만 보냄), 무료 한도 초과 시 429 → 1시간마다 최대 3번 재시도 후 포기
- 다음 세션 인계: 사용자가 GEMINI_API_KEY 등록 → 시험 실행(키 있으면 요약 2건 시험, 모델 이름 출력)으로 실제 동작 확인 → backfill

## 2026-12-21 — 사설별 AI 분석 공간, 학생 로그아웃

**시작**
- Tier: 3 (새 컬렉션·하위 문서, 보안 규칙 변경, 사설 필드 hasAnalysis 추가)
- 목표: 교사가 사설마다 AI 분석(주장·근거 정리)을 올리고 학생이 확인. 학생 화면 로그아웃 버튼
- 사용자 선택: 공개 시점 = 제출 뒤(마감 뒤에는 모두) / 붙여 넣기 + Gemini 초안 / 간단한 서식 지원 / 로그아웃 = 경고 후 로그아웃
- 완료 기준: 제출 전 학생은 화면·서버 모두에서 분석을 못 읽음, 제출하면 열림, 표·제목·목록이 보임, HTML·스크립트는 글자로만
- 회귀 위험: 사설 저장(validEditorial에 hasAnalysis 추가), 사설 삭제(분석·초안 함께 삭제), 학생 제출 흐름

**완료**
- 변경 파일: firestore.rules, js/api.js, js/markdown.js(새), js/student.js, js/teacher.js, css/style.css, scripts/ai.mjs, scripts/collect.mjs, tests/*, README.md, DATA_MODEL.md, TEST_PLAN.md
- 확인한 것:
  - `npm test` → 42/42 통과 (서식 변환과 XSS 차단, 분석 프롬프트, 코드 블록 벗기기)
  - `python3 tests/ui_test.py` → 114/114 통과 (초안 넣기·미리보기·저장·hasAnalysis 표시, 초안 요청, 제출 전 자물쇠·직접 읽기 거부, 제출 뒤 열기 읽기 1회·다시 열기 0회, 로그아웃 경고·내 임시 저장본만 삭제)
  - 가짜 네트워크로 수집기 초안 생성(코드 블록 벗김, 삭제된 사설은 포기) 확인
- 확인하지 못한 것: 보안 규칙 테스트 실행(에뮬레이터 막힘, 테스트는 작성함), 실제 Gemini 초안(키 없음)
- 남은 위험: 마감이 없는 사설은 제출하지 않은 학생에게 분석이 계속 안 보임(의도). 학생 로그아웃은 되돌릴 수 없음(경고로 안내)
- 다음 세션 인계: 사용자가 firestore.rules 다시 게시해야 함(게시 전에는 분석 저장이 권한 오류)

## 2026-12-21 — Gemini 분석 초안을 학생용 형식으로

**시작**
- Tier: 1~2 (AI 지시문만 변경, 데이터·규칙 변경 없음)
- 목표: 교사가 승인한 학생용 분석 형식(전자신문 「AI 안전과 신뢰는 동의어다」 예시)으로 Gemini 초안이 나오게
- 회귀 위험: 초안 정리(parseAnalysis)

**완료**
- 변경 파일: scripts/ai.mjs(ANALYSIS_TEMPLATE, analysisPrompt), tests/collector.test.mjs, README.md
- 확인한 것: `npm test` → 42/42 통과 (제목 6개 순서, 근거 표 머리, 논증 구조 코드 블록, '~해요' 말투·교사용 말 금지·답 알려 주지 않기 지시, 바깥 코드 블록만 벗기고 안쪽 그림은 유지)
- 확인하지 못한 것: 실제 Gemini가 형식을 얼마나 잘 따르는지(키 없음)
- 남은 위험: AI가 형식을 일부 어길 수 있음 → 교사가 미리보기로 확인 후 저장

## 2026-12-21 — 휴대폰에서 AI 분석 읽기 편하게

**시작**
- Tier: 2 (화면 표시 방식 변경, 데이터·규칙 변경 없음)
- 목표: 휴대폰에서 표·논증 구조 그림을 옆으로 밀지 않고 읽기
- 회귀 위험: 컴퓨터 화면의 표 모양, 교사 미리보기

**완료**
- 변경 파일: js/markdown.js(표 칸에 data-label), css/style.css(600px 이하에서 표를 항목별 카드로, 그림은 줄바꿈), tests/unit.test.mjs, tests/ui_test.py
- 확인한 것: `npm test` → 42/42, `python3 tests/ui_test.py` → 116/116 (휴대폰에서 AI 분석 표·그림이 화면 밖으로 넘치지 않음, 표 머리 숨기고 칸 이름 표시), 학생용 분석 전체를 390px 폭으로 그려 눈으로 확인
- 남은 위험: 논증 구조 그림의 긴 줄은 휴대폰에서 줄바꿈되어 들여쓰기 정렬이 조금 흐트러짐(내용은 모두 보임)

## 2026-12-21 — Gemini 붐빔(503) 때 다른 모델로, 분석 칸 빈 상태 표시

**시작**
- Tier: 2
- 목표: 실제 실행(run 50755033538)에서 gemini-3.8-flash가 503(수요 과다)으로 분석 초안 실패 → 다른 flash 모델로 넘어가게. 교사가 분석 칸의 회색 예시를 저장된 내용으로 착각한 문제 해결

**완료**
- 변경 파일: scripts/ai.mjs(rankModels, isBusyError), scripts/collect.mjs(gen: 429·5xx면 다음 모델, 최대 3개), js/teacher.js(빈 칸 안내 문구), tests/collector.test.mjs
- 확인한 것: `npm test` → 43/43, `python3 tests/ui_test.py` → 116/116, 가짜 네트워크에서 첫 모델 503 → 둘째 모델로 초안 완료
- 실제 확인: 사용자 GEMINI_API_KEY 등록됨(gemini-3.8-flash 선택, 12/21 06:44 KST 실행에서 번역 2건 완료)
- 남은 위험: GitHub 매시 일정이 자주 건너뛰어짐(10시간에 4번 실행) → '1시간 안에'가 늦어질 수 있음

## 2026-12-21 — 학생 화면 위쪽에 'AI 분석 보기' 바로가기, Gemini 시간 초과 시 다음 모델

**시작**
- Tier: 2
- 목표: 학생이 긴 사설 맨 아래의 AI 분석 칸을 찾지 못함(사용자 보고) → 위쪽에 바로가기. 실제 실행(run 직후 확인)에서 분석 초안이 240초 시간 초과로 실패 → 시간 초과도 다음 모델로

**완료**
- 변경 파일: js/student.js(#aiJump), scripts/ai.mjs(시간 초과를 알아보기 쉬운 오류로, isBusyError에 포함), scripts/collect.mjs(초안 제한 시간 300초), tests/*
- 확인한 것: `npm test` → 43/43, `python3 tests/ui_test.py` → 118/118 (제출 전 바로가기 없음, 제출 뒤 바로가기 → 분석 열림)
- 실제 확인: 교사 화면에 'AI 분석' 표시(저장 성공), 학생 홈 화면 확인
