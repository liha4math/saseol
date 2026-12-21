// 보안 규칙 테스트 — Firestore 에뮬레이터가 필요하다 (Java 필요).
// 실행: npm run test:rules
import test, { before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, getDocs,
  serverTimestamp, Timestamp, writeBatch, orderBy, limit,
} from "firebase/firestore";

let env;
const EID = "ed1";
const OLD = "edOld";

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-saseol",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
});
after(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "teachers/t1"), { name: "교사" });
    const u = (classKey, number, name, status) => ({
      school: "수일고", grade: Number(classKey[0]), classNo: Number(classKey.slice(2)), number, name, classKey, status, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, "users/a"), u("1-3", 7, "김하늘", "approved"));
    await setDoc(doc(db, "users/b"), u("1-3", 12, "이바다", "approved"));
    await setDoc(doc(db, "users/c"), u("1-4", 1, "박산", "approved"));
    await setDoc(doc(db, "users/p"), u("1-3", 20, "대기생", "pending"));
    const ed = (published, dueAt) => ({
      title: "제목", source: "", sourceUrl: "", body: "본문입니다.", classes: ["1-3"], published, dueAt,
      createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, `editorials/${EID}`), ed(true, Timestamp.fromMillis(Date.now() + 86400000)));
    await setDoc(doc(db, `editorials/${OLD}`), ed(true, Timestamp.fromMillis(Date.now() - 60000)));
    await setDoc(doc(db, "editorials/hidden"), ed(false, null));
  });
});

// 교사(t로 시작)는 Google 로그인, 학생은 익명 로그인으로 흉내 낸다.
const provider = (uid) => (uid.startsWith("t") || uid.startsWith("g") ? "google.com" : "anonymous");
const as = (uid, p = provider(uid)) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: p } }).firestore();
const answer = (over = {}) => ({
  uid: "a", name: "김하늘", number: 7, classKey: "1-3", highlights: [],
  claim: "주장", evidence: "근거", counter: "반론", counterEvidence: "반론근거", stance: "agree", reason: "이유",
  submittedAt: serverTimestamp(), ...over,
});
const shared = (over = {}) => ({
  classKey: "1-3", claim: "주장", evidence: "근거", counter: "반론", counterEvidence: "반론근거", stance: "agree", reason: "이유",
  submittedAt: serverTimestamp(), ...over,
});
/** 재제출 간격(10초) 테스트용: 이전 제출 시각을 1분 전으로 돌린다. */
async function age(uid, eid = EID) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const past = Timestamp.fromMillis(Date.now() - 60000);
    await updateDoc(doc(db, `editorials/${eid}/submissions/${uid}`), { submittedAt: past });
    await updateDoc(doc(db, `editorials/${eid}/answers/${uid}`), { submittedAt: past });
  });
}

async function submitAs(uid, a = {}, s = {}, eid = EID) {
  const db = as(uid);
  const b = writeBatch(db);
  b.set(doc(db, `editorials/${eid}/submissions/${uid}`), answer({ uid, ...a }), { merge: true });
  b.set(doc(db, `editorials/${eid}/answers/${uid}`), shared(s));
  return b.commit();
}

test("가입: 대기 상태로만 신청 가능, 스스로 승인 불가", async () => {
  const db = as("new1");
  const base = { school: "수일고", grade: 1, classNo: 3, number: 5, name: "새학생", classKey: "1-3", createdAt: serverTimestamp() };
  await assertFails(setDoc(doc(db, "users/new1"), { ...base, status: "approved" }));
  await assertFails(setDoc(doc(db, "users/new1"), { ...base, classKey: "2-3", status: "pending" }));
  await assertFails(setDoc(doc(db, "users/other"), { ...base, status: "pending" }));
  await assertSucceeds(setDoc(doc(db, "users/new1"), { ...base, status: "pending" }));
  await assertFails(updateDoc(doc(db, "users/new1"), { status: "approved" }));
  await assertSucceeds(deleteDoc(doc(db, "users/new1"))); // 대기 중 취소는 가능
});

test("가입 정보: 본인과 교사만 읽기, 승인된 학생은 스스로 삭제 불가", async () => {
  await assertSucceeds(getDoc(doc(as("a"), "users/a")));
  await assertFails(getDoc(doc(as("a"), "users/b")));
  await assertFails(getDocs(collection(as("a"), "users")));
  await assertSucceeds(getDocs(collection(as("t1"), "users")));
  await assertFails(deleteDoc(doc(as("a"), "users/a")));
  await assertSucceeds(updateDoc(doc(as("t1"), "users/p"), { status: "approved", statusAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("t1"), "users/p"), { name: "바꿈" }));
});

test("교사 명단은 아무도 쓸 수 없다", async () => {
  await assertFails(setDoc(doc(as("a"), "teachers/a"), { name: "x" }));
  await assertFails(setDoc(doc(as("t1"), "teachers/x"), { name: "x" }));
  await assertSucceeds(getDoc(doc(as("t1"), "teachers/t1")));
});

test("사설 읽기(보관함): 승인 + 공개면 반과 관계없이 읽기 가능", async () => {
  await assertSucceeds(getDoc(doc(as("a"), `editorials/${EID}`)));
  await assertSucceeds(getDoc(doc(as("c"), `editorials/${EID}`))); // 다른 반도 보관함에서 읽기
  await assertFails(getDoc(doc(as("p"), `editorials/${EID}`))); // 대기
  await assertFails(getDoc(doc(as("a"), "editorials/hidden"))); // 비공개
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), `editorials/${EID}`)));
  const q = (db, k) => query(collection(db, "editorials"), where("published", "==", true), where("classes", "array-contains", k));
  await assertSucceeds(getDocs(q(as("a"), "1-3")));
  // 보관함 조회 (published 조건을 넣은 조회만 허용)
  await assertSucceeds(getDocs(query(collection(as("c"), "editorials"), where("published", "==", true), orderBy("publishedOn", "desc"), limit(30))));
  await assertSucceeds(getDocs(query(collection(as("c"), "editorials"), where("published", "==", true), where("publishedMonth", "==", "2026-12"))));
  await assertFails(getDocs(collection(as("c"), "editorials"))); // 비공개까지 읽으려는 조회
  await assertFails(getDocs(query(collection(as("p"), "editorials"), where("published", "==", true)))); // 대기 학생
  await assertFails(setDoc(doc(as("a"), "editorials/x"), { title: "x" }));
});

test("보관함 색인(meta/archive): 승인 학생 읽기, 교사만 쓰기", async () => {
  await assertSucceeds(setDoc(doc(as("t1"), "meta/archive"), { months: { "2026-12": 1 }, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(as("c"), "meta/archive")));
  await assertFails(getDoc(doc(as("p"), "meta/archive")));
  await assertFails(setDoc(doc(as("a"), "meta/archive"), { months: {} }));
  await assertFails(setDoc(doc(as("t1"), "meta/other"), { months: {} }));
  await assertFails(setDoc(doc(as("t1"), "meta/archive"), { months: "x" }));
});

test("사설 새 항목 검증: 구분·게재일·본문 종류는 정해진 값만, 예전 사설도 고칠 수 있음", async () => {
  const base = {
    title: "t", source: "", sourceUrl: "", body: "b", classes: [], published: true, dueAt: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  const full = { ...base, publishedOn: "2026-12-18", publishedMonth: "2026-12", publishedYear: "2026",
    region: "china", origLang: "zh", bodyKind: "translation", original: "原文", author: "", license: "CC BY 4.0", setName: "AI와 배움" };
  await assertSucceeds(setDoc(doc(as("t1"), "editorials/n1"), full));
  await assertFails(setDoc(doc(as("t1"), "editorials/n2"), { ...full, region: "mars" }));
  await assertFails(setDoc(doc(as("t1"), "editorials/n3"), { ...full, publishedOn: "2026/12/18" }));
  await assertFails(setDoc(doc(as("t1"), "editorials/n4"), { ...full, bodyKind: "copy" }));
  await assertFails(setDoc(doc(as("t1"), "editorials/n5"), { ...full, setName: "x".repeat(61) }));
  // 게재일만 채우기 (예전 사설)
  await assertSucceeds(updateDoc(doc(as("t1"), `editorials/${EID}`), { publishedOn: "2026-09-01", publishedMonth: "2026-09", publishedYear: "2026", updatedAt: serverTimestamp() }));
});

test("활동은 배정 반만: 다른 반 학생은 읽을 수 있어도 제출 불가", async () => {
  await assertFails(submitAs("c", { name: "박산", number: 1, classKey: "1-4" }, { classKey: "1-4" }));
});

test("제출: 본인·대상 반·마감 전만, 이름 위조와 피드백 쓰기 불가", async () => {
  await assertFails(submitAs("a", { name: "가짜" }));
  await assertFails(submitAs("a", { feedback: "셀프 칭찬" }));
  await assertFails(submitAs("c", { name: "박산", number: 1, classKey: "1-4" }, { classKey: "1-4" })); // 대상 반 아님
  await assertFails(submitAs("p", { name: "대기생", number: 20 })); // 승인 전
  await assertFails(submitAs("a", {}, {}, OLD)); // 마감 지남
  await assertSucceeds(submitAs("a"));
  await assertFails(submitAs("a", { reason: "바로 다시" })); // 10초 안 재제출은 거부
  await age("a");
  await assertSucceeds(submitAs("a", { reason: "고친 이유" })); // 마감 전 재제출
  // 남의 제출물 읽기 불가
  await assertFails(getDoc(doc(as("b"), `editorials/${EID}/submissions/a`)));
});

test("피드백: 교사만, 피드백 필드만", async () => {
  await submitAs("a");
  await assertSucceeds(updateDoc(doc(as("t1"), `editorials/${EID}/submissions/a`), { feedback: "좋아요", feedbackAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("t1"), `editorials/${EID}/submissions/a`), { claim: "교사가 바꿈" }));
  await assertFails(updateDoc(doc(as("a"), `editorials/${EID}/submissions/a`), { feedback: "바꿈" }));
  // 학생이 다시 제출해도 피드백은 유지되어야 하고, 피드백을 건드리면 거부
  await age("a");
  await assertSucceeds(submitAs("a", { reason: "다시" }));
  const s = await env.withSecurityRulesDisabled(async (ctx) => (await getDoc(doc(ctx.firestore(), `editorials/${EID}/submissions/a`))).data());
  if (s.feedback !== "좋아요") throw new Error("재제출로 피드백이 지워짐");
});

test("친구 답안: 제출한 뒤, 같은 반만", async () => {
  await submitAs("a");
  const q = (db, k) => query(collection(db, `editorials/${EID}/answers`), where("classKey", "==", k));
  await assertFails(getDocs(q(as("b"), "1-3"))); // b는 아직 미제출
  await submitAs("b", { name: "이바다", number: 12 });
  await assertSucceeds(getDocs(q(as("b"), "1-3")));
  await assertFails(getDocs(collection(as("b"), `editorials/${EID}/answers`))); // 반 조건 없는 조회
  await assertFails(setDoc(doc(as("b"), `editorials/${EID}/answers/a`), shared())); // 남의 답안 덮어쓰기
});

test("댓글: 제출한 같은 반 학생만, 작성자 위조·남의 댓글 삭제 불가", async () => {
  await submitAs("a");
  const path = `editorials/${EID}/answers/a/comments`;
  await assertFails(addDoc(collection(as("b"), path), { authorUid: "b", text: "안녕", createdAt: serverTimestamp() })); // b 미제출
  await submitAs("b", { name: "이바다", number: 12 });
  await assertFails(addDoc(collection(as("b"), path), { authorUid: "a", text: "위조", createdAt: serverTimestamp() }));
  await assertFails(addDoc(collection(as("b"), path), { authorUid: "b", text: "x".repeat(301), createdAt: serverTimestamp() }));
  const ref = await assertSucceeds(addDoc(collection(as("b"), path), { authorUid: "b", text: "좋아요", createdAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(as("a"), `${path}/${ref.id}`)));
  await assertSucceeds(deleteDoc(doc(as("t1"), `${path}/${ref.id}`)));
});

test("로그인 방식: 등록 안 된 Google 계정은 아무 권한 없음, Google 계정은 학생 신청 불가", async () => {
  const g = as("gStranger"); // Google 로그인, teachers 문서 없음
  await assertFails(getDocs(collection(g, "users")));
  await assertFails(getDoc(doc(g, `editorials/${EID}`)));
  await assertFails(getDoc(doc(g, "meta/archive")));
  const join = { school: "수일고", grade: 1, classNo: 3, number: 9, name: "외부인", classKey: "1-3", status: "pending", createdAt: serverTimestamp() };
  await assertFails(setDoc(doc(g, "users/gStranger"), join));
  // 익명 계정이 teachers 문서를 가져도 교사가 아니다
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), "teachers/anonT"), { name: "x" }));
  await assertFails(getDocs(collection(as("anonT", "anonymous"), "users")));
  // 교사는 Google 로그인일 때만
  await assertSucceeds(getDocs(collection(as("t1"), "users")));
  await assertFails(getDocs(collection(as("t1", "anonymous"), "users")));
});

test("사설 후보: 교사만 읽고 상태만 바꿈, 아무도 직접 만들거나 지우지 못함", async () => {
  await env.withSecurityRulesDisabled(async (ctx) =>
    setDoc(doc(ctx.firestore(), "candidates/c1"), { title: "t", url: "https://x", status: "new", publishedOn: "2026-12-18" })
  );
  await assertSucceeds(getDocs(query(collection(as("t1"), "candidates"), where("status", "==", "new"))));
  await assertFails(getDoc(doc(as("a"), "candidates/c1")));
  await assertFails(getDoc(doc(as("gStranger"), "candidates/c1")));
  await assertSucceeds(updateDoc(doc(as("t1"), "candidates/c1"), { status: "imported", editorialId: "ed1", handledAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("t1"), "candidates/c1"), { title: "바꿈" }));
  await assertFails(updateDoc(doc(as("t1"), "candidates/c1"), { status: "weird", editorialId: "", handledAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as("t1"), "candidates/c2"), { title: "직접", status: "new" }));
  await assertFails(deleteDoc(doc(as("t1"), "candidates/c1")));
});

test("사설 후보: 교사는 외국어 글에만 '번역 요청'을 걸 수 있고, 요약·번역 내용은 못 씀", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    await setDoc(doc(f, "candidates/en1"), { title: "t", url: "https://x/1", status: "new", origLang: "en", summary: "요약" });
    await setDoc(doc(f, "candidates/ko1"), { title: "t", url: "https://x/2", status: "new", origLang: "ko" });
    await setDoc(doc(f, "candidates/done"), { title: "t", url: "https://x/3", status: "new", origLang: "zh", translation: "번역" });
  });
  const req = { aiTask: "translate", aiRequestedAt: serverTimestamp() };
  await assertSucceeds(updateDoc(doc(as("t1"), "candidates/en1"), req));
  await assertFails(updateDoc(doc(as("t1"), "candidates/ko1"), req)); // 한국어 글
  await assertFails(updateDoc(doc(as("t1"), "candidates/done"), req)); // 이미 번역됨
  await assertFails(updateDoc(doc(as("a"), "candidates/en1"), req)); // 학생
  await assertFails(updateDoc(doc(as("t1"), "candidates/en1"), { aiTask: "summary", aiRequestedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("t1"), "candidates/en1"), { ...req, translation: "교사가 직접" }));
  await assertFails(updateDoc(doc(as("t1"), "candidates/en1"), { summary: "바꿈" }));
});

test("AI 분석: 학생은 제출한 뒤(또는 마감 뒤)에만 읽기, 교사만 쓰기", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    for (const e of [EID, OLD, "hidden"]) await setDoc(doc(f, `editorials/${e}/analysis/main`), { text: "분석", updatedAt: Timestamp.now() });
  });
  const an = (uid, e = EID) => getDoc(doc(as(uid), `editorials/${e}/analysis/main`));
  await assertFails(an("a")); // 아직 제출 전
  await assertFails(an("c")); // 다른 반, 마감 전
  await submitAs("a");
  await assertSucceeds(an("a")); // 제출한 뒤
  await assertFails(an("b")); // 같은 반이지만 아직 제출 전
  await assertSucceeds(an("c", OLD)); // 마감 지난 사설은 승인된 학생 모두
  await assertFails(an("p", OLD)); // 승인 대기
  await assertFails(an("a", "hidden")); // 비공개 사설
  await assertSucceeds(an("t1", "hidden"));
  await assertFails(an("g9")); // 등록 안 된 Google 계정

  const t = as("t1");
  await assertSucceeds(setDoc(doc(t, `editorials/${EID}/analysis/main`), { text: "새 분석", updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(t, `editorials/${EID}/analysis/main`), { text: "", updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(t, `editorials/${EID}/analysis/other`), { text: "x", updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(t, `editorials/${EID}/analysis/main`), { text: "x", updatedAt: serverTimestamp(), by: "me" }));
  await assertFails(setDoc(doc(as("a"), `editorials/${EID}/analysis/main`), { text: "학생", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(t, `editorials/${EID}`), { hasAnalysis: true }));
  await assertFails(updateDoc(doc(t, `editorials/${EID}`), { hasAnalysis: "yes" }));
  await assertSucceeds(deleteDoc(doc(t, `editorials/${EID}/analysis/main`)));
});

test("AI 분석 초안: 교사만 읽고 '요청'만 쓸 수 있음, 학생은 접근 불가", async () => {
  const t = as("t1");
  const req = { status: "requested", requestedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(t, `analysisDrafts/${EID}`), req));
  await assertFails(setDoc(doc(t, "analysisDrafts/noSuchEditorial"), req));
  await assertFails(setDoc(doc(t, `analysisDrafts/${OLD}`), { ...req, draft: "교사가 직접" }));
  await assertFails(setDoc(doc(as("a"), `analysisDrafts/${OLD}`), req));
  await assertFails(getDoc(doc(as("a"), `analysisDrafts/${EID}`)));
  await assertSucceeds(getDoc(doc(t, `analysisDrafts/${EID}`)));
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `analysisDrafts/${EID}`), { status: "done", draft: "초안" });
  });
  await assertSucceeds(setDoc(doc(t, `analysisDrafts/${EID}`), req, { merge: true })); // 다시 요청
  await assertFails(updateDoc(doc(t, `analysisDrafts/${EID}`), { draft: "바꿈" }));
  await assertSucceeds(deleteDoc(doc(t, `analysisDrafts/${EID}`)));
});
