// 테스트 전용: js/api.js 와 같은 함수 목록을 가진 메모리(localStorage) 가짜 백엔드.
// 실제 Firebase에 접속하지 않고 화면 흐름을 확인하기 위해 쓴다. 배포하지 않는다.
// 로그인한 사람은 탭마다 다르게(sessionStorage), 데이터는 탭끼리 공유(localStorage).

const DBKEY = "mockdb";
const load = () => JSON.parse(localStorage.getItem(DBKEY) || '{"teachers":{},"users":{},"editorials":{},"subs":{},"answers":{},"comments":{}}');
const save = (db) => localStorage.setItem(DBKEY, JSON.stringify(db));
const err = (code) => Object.assign(new Error(code), { code });
const wait = () => new Promise((r) => setTimeout(r, 30));
const now = () => new Date().toISOString();
const revive = (o) => {
  if (!o) return o;
  const out = { ...o };
  for (const k of ["createdAt", "updatedAt", "dueAt", "submittedAt", "feedbackAt", "statusAt"]) if (out[k]) out[k] = new Date(out[k]);
  return out;
};
const failIf = (name) => {
  const f = JSON.parse(localStorage.getItem("mockfail") || "{}");
  if (f[name]) throw err(f[name]);
};

export const isConfigured = true;
// 테스트에서 화면별 Firestore 읽기 횟수를 세기 위한 계수기 (문서 수, 결과가 없어도 최소 1)
const R = (v) => {
  window.__mockReads = (window.__mockReads || 0) + Math.max(1, Array.isArray(v) ? v.length : 1);
  return v;
};
let listeners = [];
const me = () => JSON.parse(sessionStorage.getItem("mockuser") || "null");
const setMe = (u) => {
  sessionStorage.setItem("mockuser", JSON.stringify(u));
  listeners.forEach((cb) => cb(u));
};

export function onAuth(cb) {
  listeners.push(cb);
  setTimeout(() => cb(me()), 0);
  return () => (listeners = listeners.filter((x) => x !== cb));
}
export async function signInStudent() {
  await wait();
  setMe({ uid: sessionStorage.getItem("mockuid") || "stu" + Math.random().toString(36).slice(2, 8), isAnonymous: true });
}
export async function signInTeacher() {
  await wait();
  const id = sessionStorage.getItem("mockTeacherUid") || "t1";
  setMe({ uid: id, isAnonymous: false, email: sessionStorage.getItem("mockTeacherEmail") || "teacher@example.com" });
}
export async function signOut() {
  setMe(null);
}
export function currentUid() {
  return me()?.uid ?? null;
}
const uid = () => {
  const u = me();
  if (!u) throw err("app/not-signed-in");
  return u.uid;
};
const profile = () => load().users[uid()];
const approved = () => profile()?.status === "approved";
const isT = () => !!load().teachers[uid()];

export async function checkTeacher() {
  await wait();
  return R(isT());
}
export async function getMyProfile() {
  await wait();
  failIf("getMyProfile");
  const p = load().users[uid()];
  return R(p ? revive({ id: uid(), ...p }) : null);
}
export async function requestJoin(p) {
  await wait();
  const db = load();
  db.users[uid()] = { ...p, classKey: `${p.grade}-${p.classNo}`, status: "pending", createdAt: now() };
  save(db);
}
export async function cancelJoin() {
  const db = load();
  if (db.users[uid()]?.status !== "pending") throw err("permission-denied");
  delete db.users[uid()];
  save(db);
}
export async function listUsers() {
  await wait();
  if (!isT()) throw err("permission-denied");
  return R(Object.entries(load().users).map(([id, u]) => revive({ id, ...u })));
}
export async function listPendingUsers() {
  await wait();
  if (!isT()) throw err("permission-denied");
  return R(Object.entries(load().users).filter(([, u]) => u.status === "pending").map(([id, u]) => revive({ id, ...u })));
}
export async function setUserStatus(id, status) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  db.users[id].status = status;
  db.users[id].statusAt = now();
  save(db);
}
export async function deleteUser(id) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  delete db.users[id];
  save(db);
}

// 활동(쓰기) 자격: 배정 반. 읽기(보관함)는 승인된 학생 + 공개 사설이면 된다 — 실제 보안 규칙과 같게.
const visible = (e) => isT() || (approved() && e.published && e.classes.includes(profile().classKey));
const readable = (e) => isT() || (approved() && e.published);
const publishedList = (pred) => {
  if (!isT() && !approved()) throw err("permission-denied");
  return R(Object.entries(load().editorials)
    .filter(([, e]) => e.published && pred(e))
    .map(([id, e]) => revive({ id, ...e })));
};
export async function listLatest(n = 12, after = null) {
  await wait();
  if (!isT() && !approved()) throw err("permission-denied");
  let rows = Object.entries(load().editorials)
    .filter(([, e]) => e.published && e.publishedOn)
    .map(([id, e]) => revive({ id, ...e }))
    .sort((x, y) => (x.publishedOn !== y.publishedOn ? (x.publishedOn < y.publishedOn ? 1 : -1) : x.id < y.id ? 1 : -1));
  if (after) {
    const i = rows.findIndex((x) => x.publishedOn === after.publishedOn && x.id === after.id);
    rows = rows.slice(i + 1);
  }
  return R(rows.slice(0, n));
}
export async function listByMonth(ym) {
  await wait();
  return publishedList((e) => e.publishedMonth === ym);
}
export async function listByYear(y) {
  await wait();
  return publishedList((e) => e.publishedYear === y);
}
export async function listBySet(name) {
  await wait();
  return publishedList((e) => e.setName === name);
}
export async function getArchiveIndex() {
  await wait();
  if (!isT() && !approved()) throw err("permission-denied");
  return R(load().meta?.archive?.months || {});
}
export async function saveArchiveIndex(months) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  db.meta = { ...(db.meta || {}), archive: { months, updatedAt: now() } };
  save(db);
}
export async function listCandidates(max = 200) {
  await wait();
  if (!isT()) throw err("permission-denied");
  return R(Object.entries(load().candidates || {}).filter(([, c]) => c.status === "new").slice(0, max).map(([id, c]) => revive({ id, ...c })));
}
export async function markCandidate(id, status, editorialId = "") {
  if (!isT()) throw err("permission-denied");
  const db = load();
  Object.assign(db.candidates[id], { status, editorialId, handledAt: now() });
  save(db);
}
export async function requestTranslation(id) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  const c = db.candidates[id];
  if (!c || c.origLang === "ko" || c.translation) throw err("permission-denied");
  Object.assign(c, { aiTask: "translate", aiRequestedAt: now() });
  save(db);
}
export async function setPublishedOn(id, d) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  Object.assign(db.editorials[id], { publishedOn: d, publishedMonth: d.slice(0, 7), publishedYear: d.slice(0, 4) });
  save(db);
}

export async function listMyEditorials(classKey, n = 8) {
  await wait();
  if (!approved()) throw err("permission-denied");
  const rows = Object.entries(load().editorials)
    .filter(([, e]) => e.published && e.classes.includes(classKey) && classKey === profile().classKey)
    .map(([id, e]) => revive({ id, ...e }))
    .sort((x, y) => String(y.publishedOn || "").localeCompare(String(x.publishedOn || "")))
    .slice(0, n);
  return R(rows);
}
export async function listAllEditorials() {
  await wait();
  if (!isT()) throw err("permission-denied");
  return R(Object.entries(load().editorials).map(([id, e]) => revive({ id, ...e })));
}
export async function getEditorial(id) {
  await wait();
  const e = load().editorials[id];
  if (!e) return null;
  if (!readable(e)) throw err("permission-denied");
  return R(revive({ id, ...e }));
}
const edPayload = (d) => ({
  ...d,
  dueAt: d.dueAt ? d.dueAt.toISOString() : null,
  publishedMonth: d.publishedOn.slice(0, 7),
  publishedYear: d.publishedOn.slice(0, 4),
  updatedAt: now(),
});
export async function createEditorial(d) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  const id = "ed" + Math.random().toString(36).slice(2, 10);
  db.editorials[id] = { ...edPayload(d), createdAt: now() };
  save(db);
  return id;
}
export async function updateEditorial(id, d) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  db.editorials[id] = { ...db.editorials[id], ...edPayload(d) };
  save(db);
}
export async function deleteEditorial(id) {
  const db = load();
  delete db.editorials[id];
  delete (db.analysis || {})[id];
  delete (db.analysisDrafts || {})[id];
  save(db);
}
export async function getAnalysis(eid) {
  await wait();
  const db = load();
  const e = db.editorials[eid];
  const pastDue = e?.dueAt && new Date(e.dueAt).getTime() <= Date.now();
  // 규칙과 같게: 교사, 또는 승인·공개 사설에서 제출했거나 마감이 지난 학생
  if (!isT() && !(e && approved() && e.published && (submittedByMe(eid) || pastDue))) throw err("permission-denied");
  const a = (db.analysis || {})[eid];
  return R(a ? a.text : null);
}
export async function saveAnalysis(eid, text) {
  if (!isT()) throw err("permission-denied");
  failIf("saveAnalysis");
  const db = load();
  db.analysis ||= {};
  if (text) db.analysis[eid] = { text, updatedAt: now() };
  else delete db.analysis[eid];
  db.editorials[eid].hasAnalysis = !!text;
  save(db);
}
export async function getAnalysisDraft(eid) {
  await wait();
  if (!isT()) throw err("permission-denied");
  const d = (load().analysisDrafts || {})[eid];
  return R(d ? revive({ id: eid, ...d }) : null);
}
export async function requestAnalysisDraft(eid) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  db.analysisDrafts ||= {};
  db.analysisDrafts[eid] = { ...(db.analysisDrafts[eid] || {}), status: "requested", requestedAt: now() };
  save(db);
}
export async function countSubmissions(eid) {
  return R(Object.keys(load().subs).filter((k) => k.startsWith(eid + "/")).length);
}
export async function getMySubmission(eid) {
  await wait();
  const s = load().subs[`${eid}/${uid()}`];
  return R(s ? revive({ id: uid(), ...s }) : null);
}
export async function submitAnswer(eid, p, a) {
  await wait();
  failIf("submitAnswer");
  const db = load();
  const e = db.editorials[eid];
  if (!visible(e)) throw err("permission-denied");
  if (e.dueAt && new Date(e.dueAt) <= new Date()) throw err("permission-denied");
  const key = `${eid}/${uid()}`;
  const prev = db.subs[key] || {};
  if (prev.submittedAt && Date.now() - new Date(prev.submittedAt).getTime() < 10000) throw err("permission-denied"); // 규칙과 같은 10초 간격
  db.subs[key] = { ...prev, uid: uid(), name: p.name, number: p.number, classKey: p.classKey, ...a, submittedAt: now() };
  const { highlights, ...shared } = a;
  db.answers[key] = { classKey: p.classKey, ...shared, submittedAt: now() };
  save(db);
}
export async function listSubmissions(eid) {
  if (!isT()) throw err("permission-denied");
  return R(Object.entries(load().subs)
    .filter(([k]) => k.startsWith(eid + "/"))
    .map(([k, s]) => revive({ id: k.split("/")[1], ...s })));
}
export async function saveFeedback(eid, sUid, text) {
  if (!isT()) throw err("permission-denied");
  const db = load();
  Object.assign(db.subs[`${eid}/${sUid}`], { feedback: text, feedbackAt: now() });
  save(db);
}
const submittedByMe = (eid) => !!load().subs[`${eid}/${uid()}`];
export async function listClassAnswers(eid, classKey) {
  await wait();
  if (!isT() && (!submittedByMe(eid) || classKey !== profile().classKey)) throw err("permission-denied");
  return R(Object.entries(load().answers)
    .filter(([k, a]) => k.startsWith(eid + "/") && a.classKey === classKey)
    .map(([k, a]) => revive({ id: k.split("/")[1], ...a })));
}
export async function listComments(eid, aUid) {
  await wait();
  if (!isT() && !submittedByMe(eid)) throw err("permission-denied");
  return R(Object.entries(load().comments)
    .filter(([, c]) => c.path === `${eid}/${aUid}`)
    .map(([id, c]) => revive({ id, ...c }))
    .sort((a, b) => a.createdAt - b.createdAt));
}
export async function addComment(eid, aUid, text) {
  if (!submittedByMe(eid)) throw err("permission-denied");
  const db = load();
  db.comments["c" + Math.random().toString(36).slice(2, 10)] = { path: `${eid}/${aUid}`, authorUid: uid(), text, createdAt: now() };
  save(db);
}
export async function deleteComment(eid, aUid, cid) {
  const db = load();
  if (!isT() && db.comments[cid]?.authorUid !== uid()) throw err("permission-denied");
  delete db.comments[cid];
  save(db);
}
