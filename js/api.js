// Firebase(인증·Firestore) 접근은 이 파일에서만 한다.
// 화면 코드(student.js, teacher.js)는 여기서 내보내는 함수만 쓴다.
// 테스트에서는 이 파일을 같은 함수 목록을 가진 가짜(mock)로 바꿔 끼운다.
import { initializeApp } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  GoogleAuthProvider,
  signOut as fbSignOut,
} from "firebase/auth";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  where,
  getDocs,
  orderBy,
  limit,
  startAfter,
  documentId,
  getCountFromServer,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { firebaseConfig } from "./config.js";

export const isConfigured = !String(firebaseConfig.apiKey || "").startsWith("YOUR_");

let auth = null;
let db = null;
if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
}

function need() {
  if (!isConfigured) throw Object.assign(new Error("Firebase 설정이 없습니다."), { code: "app/not-configured" });
}

function uid() {
  const u = auth?.currentUser;
  if (!u) throw Object.assign(new Error("로그인이 필요합니다."), { code: "app/not-signed-in" });
  return u.uid;
}

// Firestore Timestamp → Date 로 바꿔서 화면 코드가 Firebase 타입을 몰라도 되게 한다.
function plain(snap) {
  const data = snap.data();
  const out = { id: snap.id };
  for (const [k, v] of Object.entries(data)) out[k] = v instanceof Timestamp ? v.toDate() : v;
  return out;
}

/* ───────── 인증 ───────── */

export function onAuth(cb) {
  if (!isConfigured) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (u) =>
    cb(u ? { uid: u.uid, isAnonymous: u.isAnonymous, email: u.email, displayName: u.displayName } : null)
  );
}

export async function signInStudent() {
  need();
  await signInAnonymously(auth);
}

export async function signInTeacher() {
  need();
  await signInWithPopup(auth, new GoogleAuthProvider());
}

export async function signOut() {
  need();
  await fbSignOut(auth);
}

/** teachers/{uid} 문서가 있으면 교사. 문서는 Firebase 콘솔에서만 만든다. */
export async function checkTeacher() {
  need();
  try {
    const s = await getDoc(doc(db, "teachers", uid()));
    return s.exists();
  } catch (e) {
    if (e.code === "permission-denied") return false;
    throw e;
  }
}

/* ───────── 가입(학생 프로필) ───────── */

export async function getMyProfile() {
  need();
  const s = await getDoc(doc(db, "users", uid()));
  return s.exists() ? plain(s) : null;
}

export async function requestJoin(p) {
  need();
  await setDoc(doc(db, "users", uid()), {
    school: p.school,
    grade: p.grade,
    classNo: p.classNo,
    number: p.number,
    name: p.name,
    classKey: `${p.grade}-${p.classNo}`,
    status: "pending",
    createdAt: serverTimestamp(),
  });
}

/** 승인 전 신청만 학생이 직접 취소할 수 있다(보안 규칙에서도 막음). */
export async function cancelJoin() {
  need();
  await deleteDoc(doc(db, "users", uid()));
}

export async function listUsers() {
  need();
  const qs = await getDocs(collection(db, "users"));
  return qs.docs.map(plain);
}

/** 승인 대기 학생만 (대기 명단은 자주 바뀌므로 매번 새로 읽되, 대기 인원만큼만 읽는다). */
export async function listPendingUsers() {
  need();
  const qs = await getDocs(query(collection(db, "users"), where("status", "==", "pending")));
  return qs.docs.map(plain);
}

export async function setUserStatus(userId, status) {
  need();
  await updateDoc(doc(db, "users", userId), { status, statusAt: serverTimestamp() });
}

export async function deleteUser(userId) {
  need();
  await deleteDoc(doc(db, "users", userId));
}

/* ───────── 사설 ───────── */

// 게재일 'YYYY-MM-DD'에서 월·연을 계산해 함께 저장한다 (월별·연도별 조회용).
function datePayload(publishedOn) {
  return { publishedOn, publishedMonth: publishedOn.slice(0, 7), publishedYear: publishedOn.slice(0, 4) };
}

function editorialPayload(d) {
  return {
    title: d.title,
    source: d.source,
    sourceUrl: d.sourceUrl,
    body: d.body,
    classes: d.classes,
    published: d.published,
    dueAt: d.dueAt ? Timestamp.fromDate(d.dueAt) : null,
    ...datePayload(d.publishedOn),
    region: d.region,
    origLang: d.origLang,
    bodyKind: d.bodyKind,
    original: d.original,
    author: d.author,
    license: d.license,
    setName: d.setName,
    updatedAt: serverTimestamp(),
  };
}

/* 보관함 조회: 모두 published == true 조건을 넣어야 보안 규칙이 허용한다. */

/**
 * 최신 사설 n편. after({publishedOn, id})를 주면 그 다음부터 ('더 보기').
 * 정렬: 게재일 내림차순 → 문서 ID 내림차순 (같은 날 여러 편도 빠짐없이 이어 읽기 위해).
 */
export async function listLatest(n = 12, after = null) {
  need();
  const parts = [
    collection(db, "editorials"),
    where("published", "==", true),
    orderBy("publishedOn", "desc"),
    orderBy(documentId(), "desc"),
  ];
  if (after) parts.push(startAfter(after.publishedOn, after.id));
  parts.push(limit(n));
  return (await getDocs(query(...parts))).docs.map(plain);
}

export async function listByMonth(ym) {
  need();
  const q = query(collection(db, "editorials"), where("published", "==", true), where("publishedMonth", "==", ym));
  return (await getDocs(q)).docs.map(plain);
}

export async function listByYear(y) {
  need();
  const q = query(collection(db, "editorials"), where("published", "==", true), where("publishedYear", "==", y));
  return (await getDocs(q)).docs.map(plain);
}

export async function listBySet(setName) {
  need();
  const q = query(collection(db, "editorials"), where("published", "==", true), where("setName", "==", setName));
  return (await getDocs(q)).docs.map(plain);
}

/** 보관함 색인 { 'YYYY-MM': 편수 }. 한 번 읽어서 연·월 목록을 만든다 (사설 전체를 읽지 않으려고). */
export async function getArchiveIndex() {
  need();
  const s = await getDoc(doc(db, "meta", "archive"));
  return s.exists() ? s.data().months || {} : {};
}

export async function saveArchiveIndex(months) {
  need();
  await setDoc(doc(db, "meta", "archive"), { months, updatedAt: serverTimestamp() });
}

/* ───────── 사설 후보 (자동 수집, 교사 전용) ───────── */

/** 아직 처리하지 않은 후보. 정렬은 화면에서 (색인을 늘리지 않으려고). */
export async function listCandidates(max = 200) {
  need();
  const q = query(collection(db, "candidates"), where("status", "==", "new"), limit(max));
  return (await getDocs(q)).docs.map(plain);
}

/** 후보 상태 바꾸기: imported(가져옴, 만든 사설 id) / dismissed(숨김) */
export async function markCandidate(id, status, editorialId = "") {
  need();
  await updateDoc(doc(db, "candidates", id), { status, editorialId, handledAt: serverTimestamp() });
}

/** 외국어 후보에 '번역 요청'을 건다. 1시간마다 도는 수집기가 번역을 채운다. */
export async function requestTranslation(id) {
  need();
  await updateDoc(doc(db, "candidates", id), { aiTask: "translate", aiRequestedAt: serverTimestamp() });
}

/** 게재일이 없는 예전 사설에 게재일만 채운다 (교사 확인 후). */
export async function setPublishedOn(id, publishedOn) {
  need();
  await updateDoc(doc(db, "editorials", id), { ...datePayload(publishedOn), updatedAt: serverTimestamp() });
}

/** 학생용: 우리 반이 활동 배정 반인 공개 사설. */
export async function listMyEditorials(classKey, n = 8) {
  need();
  const base = [collection(db, "editorials"), where("published", "==", true), where("classes", "array-contains", classKey)];
  try {
    // 최근 n편만 읽는다 (복합 색인: published + classes(배열) + publishedOn 내림차순)
    const q = query(...base, orderBy("publishedOn", "desc"), limit(n));
    return (await getDocs(q)).docs.map(plain);
  } catch (e) {
    if (e.code !== "failed-precondition") throw e;
    // 색인이 아직 없을 때: 예전 방식(전부 읽기)으로 대신 보여주고, 콘솔에 색인이 필요하다고 남긴다.
    console.warn("[listMyEditorials] 색인이 없어 전체를 읽었어요. README의 색인 3번을 만들어 주세요.", e.message);
    const all = (await getDocs(query(...base))).docs.map(plain);
    return all.sort((a, b) => String(b.publishedOn || "").localeCompare(String(a.publishedOn || ""))).slice(0, n);
  }
}

export async function listAllEditorials() {
  need();
  const qs = await getDocs(collection(db, "editorials"));
  return qs.docs.map(plain);
}

export async function getEditorial(id) {
  need();
  const s = await getDoc(doc(db, "editorials", id));
  return s.exists() ? plain(s) : null;
}

export async function createEditorial(d) {
  need();
  const ref = await addDoc(collection(db, "editorials"), {
    ...editorialPayload(d),
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateEditorial(id, d) {
  need();
  await updateDoc(doc(db, "editorials", id), editorialPayload(d));
}

export async function deleteEditorial(id) {
  need();
  // AI 분석·초안도 함께 지운다 (없으면 아무 일 없음)
  const b = writeBatch(db);
  b.delete(doc(db, "editorials", id, "analysis", "main"));
  b.delete(doc(db, "analysisDrafts", id));
  b.delete(doc(db, "editorials", id));
  await b.commit();
}

/* ───────── AI 분석 ───────── */

/** 올린 AI 분석. 학생은 제출한 뒤나 마감 뒤에만 읽을 수 있다(규칙). 없으면 null */
export async function getAnalysis(eid) {
  need();
  const s = await getDoc(doc(db, "editorials", eid, "analysis", "main"));
  return s.exists() ? s.data().text : null;
}

/** AI 분석 저장. 빈 글이면 지운다. 사설의 hasAnalysis 표시를 함께 바꾼다(학생 화면이 읽기 전에 있는지 알 수 있게). */
export async function saveAnalysis(eid, text) {
  need();
  const b = writeBatch(db);
  const ref = doc(db, "editorials", eid, "analysis", "main");
  if (text) b.set(ref, { text, updatedAt: serverTimestamp() });
  else b.delete(ref);
  b.update(doc(db, "editorials", eid), { hasAnalysis: !!text, updatedAt: serverTimestamp() });
  await b.commit();
}

/** Gemini 초안 상태 (교사 전용). 없으면 null */
export async function getAnalysisDraft(eid) {
  need();
  const s = await getDoc(doc(db, "analysisDrafts", eid));
  return s.exists() ? plain(s) : null;
}

/** Gemini 초안 요청. 1시간마다 도는 수집기가 초안을 채운다. */
export async function requestAnalysisDraft(eid) {
  need();
  await setDoc(doc(db, "analysisDrafts", eid), { status: "requested", requestedAt: serverTimestamp() }, { merge: true });
}

export async function countSubmissions(eid) {
  need();
  const c = await getCountFromServer(collection(db, "editorials", eid, "submissions"));
  return c.data().count;
}

/* ───────── 제출 ───────── */

export async function getMySubmission(eid) {
  need();
  const s = await getDoc(doc(db, "editorials", eid, "submissions", uid()));
  return s.exists() ? plain(s) : null;
}

/**
 * 답안 제출. 교사용 원본(이름 포함)과 친구 공유용(이름 없음)을 한 번에 쓴다.
 * 둘 중 하나라도 실패하면 둘 다 저장되지 않는다(batch).
 */
export async function submitAnswer(eid, profile, a) {
  need();
  const me = uid();
  const batch = writeBatch(db);
  batch.set(
    doc(db, "editorials", eid, "submissions", me),
    {
      uid: me,
      name: profile.name,
      number: profile.number,
      classKey: profile.classKey,
      highlights: a.highlights,
      claim: a.claim,
      evidence: a.evidence,
      counter: a.counter,
      counterEvidence: a.counterEvidence,
      stance: a.stance,
      reason: a.reason,
      submittedAt: serverTimestamp(),
    },
    { merge: true } // 교사 피드백 필드는 건드리지 않는다
  );
  batch.set(doc(db, "editorials", eid, "answers", me), {
    classKey: profile.classKey,
    claim: a.claim,
    evidence: a.evidence,
    counter: a.counter,
    counterEvidence: a.counterEvidence,
    stance: a.stance,
    reason: a.reason,
    submittedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function listSubmissions(eid) {
  need();
  const qs = await getDocs(collection(db, "editorials", eid, "submissions"));
  return qs.docs.map(plain);
}

export async function saveFeedback(eid, studentUid, text) {
  need();
  await updateDoc(doc(db, "editorials", eid, "submissions", studentUid), {
    feedback: text,
    feedbackAt: serverTimestamp(),
  });
}

/* ───────── 친구 글·댓글 ───────── */

/** 같은 반 친구들의 공유용 답안(이름 없음). 본인이 제출한 뒤에만 보안 규칙이 허용한다. */
export async function listClassAnswers(eid, classKey) {
  need();
  const q = query(collection(db, "editorials", eid, "answers"), where("classKey", "==", classKey));
  const qs = await getDocs(q);
  return qs.docs.map(plain);
}

export async function listComments(eid, answerUid) {
  need();
  const qs = await getDocs(collection(db, "editorials", eid, "answers", answerUid, "comments"));
  return qs.docs.map(plain).sort((a, b) => (a.createdAt?.getTime?.() ?? 0) - (b.createdAt?.getTime?.() ?? 0));
}

export async function addComment(eid, answerUid, text) {
  need();
  await addDoc(collection(db, "editorials", eid, "answers", answerUid, "comments"), {
    authorUid: uid(),
    text,
    createdAt: serverTimestamp(),
  });
}

export async function deleteComment(eid, answerUid, commentId) {
  need();
  await deleteDoc(doc(db, "editorials", eid, "answers", answerUid, "comments", commentId));
}

export function currentUid() {
  return auth?.currentUser?.uid ?? null;
}
