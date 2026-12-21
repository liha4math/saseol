# 데이터 모델

모든 데이터는 Firestore에 있어요. 접근 권한은 `firestore.rules`가 정해요. 이 영역의 변경은 모두 Tier 3로 다뤄요.

## 컬렉션

### `teachers/{uid}` — 교사 명단
- 콘솔에서만 만들어요. 앱에서는 아무도 쓸 수 없어요.
- 필드: 자유 (예: `name`)

### `users/{uid}` — 학생 가입 정보 (개인정보)
| 필드 | 타입 | 설명 |
|---|---|---|
| school | string (1~30자) | 학교 |
| grade | int 1~3 | 학년 |
| classNo | int 1~20 | 반 |
| number | int 1~50 | 번호 |
| name | string (1~20자) | 이름 |
| classKey | string | `"학년-반"` (예: `"1-3"`), grade·classNo에서 계산 |
| status | `pending` / `approved` / `suspended` | 학생은 `pending`으로만 만들 수 있음 |
| createdAt, statusAt | timestamp | 신청·상태 변경 시각 |

### `candidates/{id}` — 사설 후보 (자동 수집)
- 만드는 곳: GitHub Actions 수집기(`scripts/collect.mjs`, 서비스 계정). 앱에서는 만들거나 지울 수 없음
- id: 원문 URL의 SHA-1 앞 24자 (같은 글 중복 방지)
- 필드: sourceId, sourceName, region, origLang, bodyKind, license, title, url, publishedOn, publishedMonth, status(`new`/`imported`/`dismissed`), fetchedAt, editorialId·handledAt(교사가 처리할 때)
- AI 필드 (수집기만 씀, 모두 선택):
  - titleKo(한국어 제목), summary(≤1,800자, 줄바꿈으로 '핵심 주장/· 근거/수업 메모'), summaryModel, summarizedAt, summaryNote(본문을 못 읽어 요약하지 않은 이유)
  - translation(≤30,000자, 문단은 빈 줄), translationCut(뒷부분 잘림), translationModel, translatedAt
  - aiTask(`summary`/`translate`, 처리 대기열. 끝나면 지움), aiTries, aiError, aiRequestedAt
- 읽기: 교사만 / 수정: 교사가 (가) status·editorialId·handledAt만, 또는 (나) 외국어(origLang≠ko)이고 아직 번역이 없는 후보에 `aiTask='translate'`·`aiRequestedAt`만
- 원문 본문은 저장하지 않음 (요약·번역에 쓰고 버림)
- 대기열 조회는 단일 필드 `aiTask in [...]` 이라 복합 색인이 필요 없음

### `editorials/{eid}/analysis/main` — AI 분석 (교사가 올림)
- 필드: text(1~20,000자, 간단한 마크다운), updatedAt
- 읽기: 교사 / 승인된 학생 중 **이 사설에 답을 제출한 학생**, 또는 **마감이 지난 공개 사설**이면 승인된 학생 모두 (마감이 없는 사설은 제출한 학생만)
- 쓰기: 교사만 (`main` 문서 하나만, text·updatedAt만)
- 사설 문서의 `hasAnalysis`(bool, 선택)로 학생 화면이 읽기 전에 분석이 있는지 안다. 저장·삭제할 때 함께 바꾼다(writeBatch)

### `analysisDrafts/{eid}` — Gemini 분석 초안 (교사 전용)
- 필드: status(`requested`/`done`/`failed`), requestedAt, draft(≤20,000자), draftModel, doneAt, draftCut, aiTries, error
- 교사: 읽기·삭제, 그리고 `status='requested'`·`requestedAt`만 쓰기(사설이 있을 때). 초안 내용은 수집기(서비스 계정)만 씀
- 학생은 접근 불가. 교사가 확인·수정해 `analysis/main`에 저장해야 학생에게 보임

### `meta/archive` — 보관함 색인
- `months`: `{ "YYYY-MM": 공개 사설 편수 }`, `updatedAt`
- 교사 화면이 사설 목록을 불러올 때 실제 사설과 비교해 달라졌으면 다시 씀. 학생은 이 문서 1개로 연·월 목록을 그림.
- 읽기: 승인된 학생·교사 / 쓰기: 교사

### `editorials/{eid}` — 사설
- 읽기: 교사, 또는 승인된 학생 + `published == true` (반과 무관, 보관함)
- 쓰기 활동(submissions·answers·comments): `classes`에 내 반이 있을 때만

| 필드 | 타입 | 설명 |
|---|---|---|
| title | string ≤200 | 제목 |
| source, sourceUrl | string | 출처, 원문 링크(http/https만 링크로 표시) |
| body | string ≤30,000 | 본문 (줄바꿈 = 문단). 제출물이 생기면 화면에서 수정 잠금 |
| classes | string[] | **활동 배정 반** `classKey` 목록 (비면 읽기 전용) |
| published | bool | 보관함 공개 여부 |
| publishedOn | `"YYYY-MM-DD"` | 신문 게재일 (v2, 선택) |
| publishedMonth, publishedYear | `"YYYY-MM"`, `"YYYY"` | 게재일에서 계산, 월·연 조회용 |
| region | `domestic` / `china` / `overseas` | 구분 (없으면 국내로 표시) |
| origLang | `ko` / `zh` / `en` / `etc` | 원문 언어 |
| bodyKind | `excerpt` / `translation` / `summary` / `full` | 본문 종류 (없으면 발췌로 표시) |
| original | string ≤30,000 | 원문 병기 (읽기 전용 표시) |
| author, license | string ≤100 | 필자, 이용 근거 |
| setName | string ≤60 | 비교 세트 이름 |
| dueAt | timestamp \| null | 마감 (없으면 null) |
| createdAt, updatedAt | timestamp | |

### `editorials/{eid}/submissions/{uid}` — 교사용 원본 답안 (이름 포함)
| 필드 | 설명 |
|---|---|
| uid, name, number, classKey | 제출자 (보안 규칙이 가입 정보와 같은지 확인) |
| highlights | `[{start, end, type: "claim"\|"evidence", text}]` 최대 40개. 위치는 본문 전체 기준 글자 위치 |
| claim, evidence, counter, counterEvidence, reason | string 1~2000자 |
| stance | `agree` / `disagree` / `partial` |
| submittedAt | timestamp (다시 제출하면 갱신) |
| feedback, feedbackAt | 교사만 쓰기 |

### `editorials/{eid}/answers/{uid}` — 친구 공유용 답안 (이름 없음)
- submissions와 한 번에(batch) 저장. 이름·번호·표시는 넣지 않음.
- 필드: classKey, claim, evidence, counter, counterEvidence, stance, reason, submittedAt
- 읽기: 같은 반이고 본인이 이미 제출한 학생, 교사

### `editorials/{eid}/answers/{uid}/comments/{cid}` — 댓글
- 필드: authorUid, text(1~300자), createdAt
- 학생 화면에는 작성자 대신 "나 / 글쓴이 / 친구 N"으로 표시. 교사 화면에는 실명.
- 수정 불가, 삭제는 본인·교사.

## 개인정보 항목

| 항목 | 목적 | 보관 |
|---|---|---|
| 학교, 학년, 반, 번호, 이름 | 학생 확인·승인, 반별 사설 공개, 교사의 답안 확인 | 학기(학년도) 종료 후 교사가 삭제 *(보관 기간은 학교 기준으로 정해 주세요)* |
| 답안·댓글 | 수업 활동, 피드백, 기록 참고 | 위와 같음 |

- 이메일, 전화번호, 비밀번호는 받지 않아요. 학생 로그인은 익명 계정이에요.
- 개인정보는 로그·URL·오류 메시지에 남기지 않아요.
- 친구 화면에는 이름을 보내지 않아요 (`answers`에 이름 필드가 없음).
- 적용되는 법령(개인정보 보호법)의 요구사항은 학교 지침으로 확인해 주세요.

## 삭제 처리
- 학생 가입 정보: 교사 화면 → 가입 승인 → 삭제
- 제출물·댓글: 현재는 Firebase 콘솔에서 삭제 (화면 기능 없음 — 후속 과제)
