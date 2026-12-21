// 사설 후보 수집기 — GitHub Actions에서 실행한다 (.github/workflows/collect.yml).
//
// MODE=collect (매일 아침): 각 출처에서 최근 글의 제목·날짜·링크를 모은다.
//   이미 있는 후보는 건너뛰고(한 번 가져온 글은 다시 읽지 않음), 새 글만 본문을 읽어
//   AI 요약(한국어 제목·핵심 주장·근거)을 붙여 candidates에 넣는다. 원문 본문은 저장하지 않는다.
//   끝나면 아래 work도 한 번 한다.
// MODE=backfill (손으로 한 번): AI 요약을 붙이기 전에 들어온 후보(요약 없음)에 요약을 채운다.
// MODE=work (1시간마다): 대기열(aiTask가 있는 후보)과 교사가 요청한 'AI 분석 초안'만 처리한다.
//   aiTask=translate  교사가 '번역 요청'을 누른 글 → 전문 번역을 저장
//   aiTask=summary    아침에 요약하지 못한 글(키 없음·일시 오류) → 다시 요약 (최대 3번)
//   analysisDrafts/{사설id} status=requested → 학생이 읽는 본문을 분석한 초안을 저장(교사가 확인 후 올림)
//   대기열이 비어 있으면 Firestore 읽기 2번(후보·초안)으로 끝난다.
//
// 환경 변수
//   FIREBASE_SERVICE_ACCOUNT  서비스 계정 JSON (GitHub Secrets에만 둔다. 저장소·로그에 남기지 않는다)
//   GEMINI_API_KEY            Gemini API 키 (GitHub Secrets). 없으면 요약·번역 없이 제목·날짜·링크만 모은다
//   GEMINI_MODEL              (선택) 쓸 Gemini 모델. 비우면 최신 flash 모델을 자동으로 고른다
//   DRY_RUN=1                 Firestore에 쓰지 않고 결과만 출력 (키가 있으면 요약 2건만 시험)
//   RECENT_DAYS               며칠 안의 글만 넣을지 (기본 21)
//
// 추가 패키지 없이 Node 20 기본 기능(fetch, crypto)만 쓴다.
import { createSign, createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { SOURCES, recentOnly, extractArticleText, unreadableUrl } from "./sources.mjs";
import { summaryPrompt, translatePrompt, analysisPrompt, parseAnalysis, parseSummary, parseTranslation, callGemini, listModels, rankModels, isBusyError } from "./ai.mjs";

const MODE = ["work", "backfill"].includes(process.env.MODE) ? process.env.MODE : "collect";
const DRY = process.env.DRY_RUN === "1";
const DAYS = Number(process.env.RECENT_DAYS || 21);
const AI_KEY = process.env.GEMINI_API_KEY || "";
const UA = "Mozilla/5.0 (compatible; saseol-collector/1.0; +https://github.com/liha4math/saseol)";
const MAX_SUMMARY_PER_RUN = 40; // 하루 요약 상한 (비용 보호)
const MAX_TRANSLATE_PER_RUN = 5; // 한 번 실행에 번역 상한
const WORK_BATCH = 10; // 대기열에서 한 번에 가져올 수
const MAX_TRIES = 3;
const MIN_BODY = 200; // 이보다 짧으면 본문을 못 읽은 것으로 본다

async function fetchText(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xml,*/*" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

/** 출처 하나 수집. 주소를 차례로 시도하고, 글이 나온 첫 주소의 결과를 쓴다. */
async function collectSource(src) {
  const errors = [];
  for (const url of src.urls) {
    try {
      const body = await fetchText(url);
      const items = src.parse(body, url);
      if (items.length) return { items, used: url, errors };
      errors.push(`${url}: 글 0건 (페이지 구조가 바뀌었을 수 있음)`);
    } catch (e) {
      // fetch failed 같은 메시지만으로는 원인을 알 수 없어 내부 원인(code)까지 남긴다
      const cause = e.cause ? ` (${e.cause.code || ""} ${e.cause.message || ""})`.replace(/\s+\)/, ")") : "";
      errors.push(`${url}: ${e.message}${cause}`);
    }
  }
  return { items: [], used: null, errors };
}

/* ───────── Firestore REST (서비스 계정) ───────── */

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url({ alg: "RS256", typ: "JWT" });
  const claim = b64url({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${claim}`);
  const jwt = `${head}.${claim}.${signer.sign(sa.private_key, "base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  if (!res.ok) throw new Error(`토큰 발급 실패: HTTP ${res.status}`);
  return (await res.json()).access_token;
}

export function candidateId(url) {
  return createHash("sha1").update(url).digest("hex").slice(0, 24);
}

/** JS 값 → Firestore REST 값 */
export function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}

/** Firestore REST 값 → JS 값 (필요한 종류만) */
export function fromValue(v) {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  return undefined;
}

function toFields(obj) {
  const f = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) f[k] = toValue(v);
  return f;
}

export function baseFields(src, it, now) {
  return {
    sourceId: src.id,
    sourceName: src.name,
    region: src.region,
    origLang: src.origLang,
    bodyKind: src.bodyKind,
    license: src.license,
    title: it.title.slice(0, 200),
    url: it.url.slice(0, 500),
    publishedOn: it.publishedOn,
    publishedMonth: it.publishedOn.slice(0, 7),
    status: "new",
    fetchedAt: now,
  };
}

class Store {
  constructor(sa, token) {
    this.root = `projects/${sa.project_id}/databases/(default)/documents`;
    this.api = "https://firestore.googleapis.com/v1";
    this.h = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    this.reads = 0;
    this.justQueued = new Set();
  }
  name(id, coll = "candidates") {
    return `${this.root}/${coll}/${id}`;
  }
  /** 문서 하나 읽기 (없으면 null, 읽기 1회) */
  async get(path) {
    const res = await fetch(`${this.api}/${this.root}/${path}`, { headers: this.h });
    this.reads += 1;
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore GET 실패: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const d = await res.json();
    const data = { id: d.name.split("/").pop() };
    for (const [k, v] of Object.entries(d.fields || {})) data[k] = fromValue(v);
    return data;
  }
  async call(method, path, body) {
    const res = await fetch(`${this.api}/${path}`, { method, headers: this.h, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error(`Firestore ${method} 실패: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.json();
  }
  /** 이미 있는 후보 id (상태 필드만 읽음, 문서당 읽기 1회) */
  async existing(ids) {
    const have = new Set();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const out = await this.call("POST", `${this.root}:batchGet`, { documents: chunk.map((id) => this.name(id)), mask: { fieldPaths: ["status"] } });
      this.reads += chunk.length;
      for (const r of out) if (r.found) have.add(r.found.name.split("/").pop());
    }
    return have;
  }
  /** 없는 후보만 만든다 (exists:false). 동시에 만들어진 것이 있으면 건너뛴다. */
  async create(docs) {
    let created = 0;
    let existed = 0;
    const failed = [];
    for (let i = 0; i < docs.length; i += 400) {
      const chunk = docs.slice(i, i + 400);
      const out = await this.call("POST", `${this.root}:batchWrite`, {
        writes: chunk.map((d) => ({ update: { name: this.name(d.id), fields: toFields(d.fields) }, currentDocument: { exists: false } })),
      });
      (out.status || []).forEach((st, k) => {
        if (!st.code) created++;
        else if (st.code === 9 || st.code === 6) existed++; // FAILED_PRECONDITION / ALREADY_EXISTS
        else failed.push(`${chunk[k].fields.url}: code ${st.code} ${st.message || ""}`);
      });
    }
    return { created, existed, failed };
  }
  /** 대기열: aiTask가 summary/translate인 후보 (비어 있어도 읽기 1회) */
  queue(n) {
    return this.query(
      { fieldFilter: { field: { fieldPath: "aiTask" }, op: "IN", value: { arrayValue: { values: [{ stringValue: "translate" }, { stringValue: "summary" }] } } } },
      n
    );
  }
  /** 아직 처리하지 않은 후보 (backfill용) */
  listNew(n) {
    return this.query({ fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "new" } } }, n);
  }
  /** 교사가 요청한 AI 분석 초안 */
  draftRequests(n) {
    return this.query({ fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "requested" } } }, n, "analysisDrafts");
  }
  async query(where, n, coll = "candidates") {
    const out = await this.call("POST", `${this.root}:runQuery`, {
      structuredQuery: { from: [{ collectionId: coll }], where, limit: n },
    });
    const docs = out.filter((r) => r.document).map((r) => {
      const data = { id: r.document.name.split("/").pop() };
      for (const [k, v] of Object.entries(r.document.fields || {})) data[k] = fromValue(v);
      return data;
    });
    this.reads += Math.max(1, docs.length);
    return docs;
  }
  /** 지정한 필드만 바꾼다. set에 없고 remove에 있는 필드는 지운다. */
  async patch(id, set, remove = [], coll = "candidates") {
    const paths = [...Object.keys(set).filter((k) => set[k] !== undefined), ...remove];
    const q = paths.map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`).join("&");
    await this.call("PATCH", `${this.name(id, coll)}?${q}&currentDocument.exists=true`, { fields: toFields(set) });
  }
}

/* ───────── 본문 읽기와 AI ───────── */

async function readArticle(url) {
  if (unreadableUrl(url)) return { text: "", kind: "none", description: "", why: "중계 주소라 본문을 읽을 수 없음" };
  try {
    return extractArticleText(await fetchText(url));
  } catch (e) {
    return { text: "", kind: "none", description: "", why: `본문 읽기 실패: ${e.message}`, transient: true };
  }
}

function readable(art) {
  return art.text.length >= MIN_BODY;
}

/** 이번 실행에서 시도할 Gemini 모델 순서 (한 번만 정한다) */
let modelList = null;
async function aiModels() {
  if (!modelList) {
    modelList = (async () => {
      const prefer = process.env.GEMINI_MODEL || "";
      // 지정 모델이 있어도 목록을 받아 두어, 붐빌 때 다른 flash 모델로 넘어갈 수 있게 한다
      let names = [];
      try {
        names = await listModels({ key: AI_KEY });
      } catch (e) {
        if (!prefer) throw e;
        console.log(`모델 목록을 받지 못해 지정 모델만 씀: ${short(e)}`);
      }
      const list = rankModels(names, prefer);
      if (!list.length) throw new Error("쓸 수 있는 Gemini flash 모델을 찾지 못함 (GEMINI_MODEL로 지정하세요)");
      console.log(`Gemini 모델 순서: ${list.join(" → ")}`);
      return list;
    })().catch((e) => {
      modelList = null; // 다음 글에서 다시 시도
      throw e;
    });
  }
  return modelList;
}

/** 모델 순서대로 시도한다. 붐빔(503)·한도(429) 같은 일시 오류면 다음 모델로, 그 밖의 오류는 바로 던진다. */
async function gen(opts) {
  const models = await aiModels();
  let last;
  for (const model of models) {
    try {
      return { r: await callGemini({ key: AI_KEY, model, ...opts }), model };
    } catch (e) {
      last = e;
      if (!isBusyError(e)) throw e;
      console.log(`    (${model} 붐빔·한도·시간 초과 → 다음 모델)`);
    }
  }
  throw last;
}

/** 요약. 성공하면 저장할 필드, 본문이 없으면 note만. 일시 오류는 throw */
async function summarize(meta, art) {
  if (!readable(art)) {
    if (art.transient) throw new Error(art.why); // 접속 실패는 나중에 다시
    return { summaryNote: art.why || "본문을 읽지 못해 요약하지 못했어요" };
  }
  const p = summaryPrompt({ title: meta.title, origLang: meta.origLang, sourceName: meta.sourceName, text: art.text, description: art.description });
  const { r, model } = await gen({ ...p, maxTokens: 8192, json: true, timeoutMs: 120000 });
  const s = parseSummary(r.text);
  if (!s) throw new Error("요약 형식이 맞지 않음");
  if (!s.readable) return { summaryNote: "본문을 거의 읽지 못했어요 (원문을 열어 확인)" };
  return { titleKo: meta.origLang === "ko" ? undefined : s.titleKo || undefined, summary: s.summary, summaryModel: model, summarizedAt: new Date() };
}

async function translate(meta, art) {
  const p = translatePrompt({ title: meta.title, origLang: meta.origLang, text: art.text });
  const { r, model } = await gen({ ...p, maxTokens: 32768, timeoutMs: 300000 });
  const t = parseTranslation(r.text);
  if (!t) throw new Error("번역 결과가 비어 있음");
  return { translation: t.translation, translationCut: t.cut || r.truncated, translationModel: model, translatedAt: new Date(), ...(meta.titleKo ? {} : { titleKo: t.titleKo }) };
}

const short = (e) => String(e?.message || e).slice(0, 200);

/* ───────── 매일 수집 ───────── */

async function gather() {
  const rows = [];
  let problems = 0;
  for (const src of SOURCES) {
    const r = await collectSource(src);
    const recent = recentOnly(r.items, DAYS);
    console.log(`[${src.name}] 찾은 글 ${r.items.length}건, 최근 ${DAYS}일 ${recent.length}건${r.used ? ` (${r.used})` : ""}`);
    for (const e of r.errors) console.log(`  · ${e}`);
    if (!r.items.length) {
      problems++;
      console.log(`::warning title=${src.name} 수집 0건::${r.errors.join(" / ")}`);
    }
    for (const it of recent) rows.push({ src, it, id: candidateId(it.url) });
  }
  if (problems === SOURCES.length) {
    console.log("::error::모든 출처에서 0건입니다. 네트워크나 페이지 구조를 확인하세요.");
    process.exitCode = 1;
  }
  return rows;
}

async function dryRun(rows) {
  let tried = 0;
  for (const { src, it } of rows) {
    const art = await readArticle(it.url);
    console.log(`  - ${it.publishedOn} [${src.id}] ${it.title}`);
    console.log(`      본문 ${art.text.length}자 (${art.kind})${art.why ? ` ${art.why}` : ""}: ${art.text.slice(0, 80).replace(/\s+/g, " ")}`);
    if (AI_KEY && tried < 2 && readable(art)) {
      tried++;
      try {
        const s = await summarize({ title: it.title, origLang: src.origLang, sourceName: src.name }, art);
        console.log(`      AI 요약 시험 → ${s.titleKo || ""}\n${(s.summary || s.summaryNote || "").replace(/^/gm, "        ")}`);
      } catch (e) {
        console.log(`      AI 요약 시험 실패: ${short(e)}`);
      }
    }
  }
  console.log(`(DRY_RUN) Firestore에 쓰지 않음. 후보 ${rows.length}건${AI_KEY ? "" : " · GEMINI_API_KEY 없음(요약 시험 안 함)"}`);
}

async function collect(store) {
  const rows = await gather();
  if (!rows.length) return console.log("넣을 후보가 없어요.");
  const have = await store.existing(rows.map((r) => r.id));
  const fresh = rows.filter((r) => !have.has(r.id));
  console.log(`이미 있는 후보 ${have.size}건은 건너뜀, 새 글 ${fresh.length}건`);
  if (!AI_KEY && fresh.length) console.log("::notice::GEMINI_API_KEY가 없어 요약 없이 넣어요. 키를 등록하면 1시간마다 작업에서 요약을 채워요.");

  const docs = [];
  let summarized = 0;
  for (const { src, it, id } of fresh) {
    const fields = baseFields(src, it, new Date());
    if (AI_KEY && summarized < MAX_SUMMARY_PER_RUN) {
      summarized++;
      const art = await readArticle(it.url);
      try {
        Object.assign(fields, await summarize(fields, art));
      } catch (e) {
        console.log(`  · 요약 실패(다음에 다시): ${it.title} — ${short(e)}`);
        Object.assign(fields, { aiTask: "summary", aiTries: 1, aiError: short(e) });
      }
    } else if (unreadableUrl(it.url)) {
      fields.summaryNote = "중계 주소라 본문을 읽을 수 없어 요약하지 않았어요";
    } else {
      fields.aiTask = "summary";
    }
    docs.push({ id, fields });
  }
  const w = await store.create(docs);
  docs.forEach((d) => d.fields.aiTask && store.justQueued.add(d.id));
  console.log(`새 후보 ${w.created}건 (요약 ${docs.filter((d) => d.fields.summary).length}건), 동시에 생긴 것 ${w.existed}건, 실패 ${w.failed.length}건`);
  for (const f of w.failed) console.log(`  · ${f}`);
  if (w.failed.length) process.exitCode = 1;
}

/* ───────── 1시간마다: 번역 요청·요약 대기 ───────── */

async function work(store, skip = new Set()) {
  if (!AI_KEY) return console.log("GEMINI_API_KEY가 없어 대기열 처리를 건너뜀");
  await analysisDrafts(store);
  const jobs = (await store.queue(WORK_BATCH)).filter((c) => !skip.has(c.id)); // 방금 실패한 글은 다음 시간에
  if (!jobs.length) return console.log("후보 대기열 비어 있음");
  let translated = 0;
  for (const c of jobs) {
    const wantTr = c.aiTask === "translate" && c.origLang !== "ko";
    if (wantTr && translated >= MAX_TRANSLATE_PER_RUN) continue; // 다음 실행에서
    const set = {};
    const remove = [];
    let error = "";
    const art = await readArticle(c.url);
    if (!readable(art)) {
      error = art.why || "본문을 읽지 못함";
    } else {
      if (!c.summary) {
        try {
          Object.assign(set, await summarize(c, art));
        } catch (e) {
          error = `요약: ${short(e)}`;
        }
      }
      if (wantTr) {
        translated++;
        try {
          Object.assign(set, await translate({ ...c, titleKo: c.titleKo || set.titleKo }, art));
        } catch (e) {
          error = `번역: ${short(e)}`;
        }
      }
    }
    const tries = Number(c.aiTries || 0) + 1;
    const giveUp = (!readable(art) && !art.transient) || tries >= MAX_TRIES;
    if (!error || giveUp) {
      remove.push("aiTask", "aiTries");
      if (error) set.aiError = error;
      else remove.push("aiError");
    } else {
      Object.assign(set, { aiTries: tries, aiError: error });
    }
    await store.patch(c.id, set, remove);
    console.log(`  · ${c.aiTask} ${c.title}: ${error ? (giveUp ? `포기 (${error})` : `다시 시도 예정 (${error})`) : "완료"}`);
  }
}

/* ───────── 1시간마다: 교사가 요청한 AI 분석 초안 ───────── */

const MAX_DRAFTS_PER_RUN = 3;

async function analysisDrafts(store) {
  const jobs = await store.draftRequests(MAX_DRAFTS_PER_RUN);
  if (!jobs.length) return;
  for (const j of jobs) {
    const tries = Number(j.aiTries || 0) + 1;
    let set;
    let remove = ["aiTries", "error"];
    try {
      // 학생이 읽는 본문(교사가 올린 글)을 분석한다
      const e = await store.get(`editorials/${j.id}`);
      if (!e) throw Object.assign(new Error("사설이 없어요 (삭제됨)"), { final: true });
      const p = analysisPrompt({ title: e.title, source: e.source, body: e.body });
      const { r, model } = await gen({ ...p, maxTokens: 16384, timeoutMs: 300000 });
      const draft = parseAnalysis(r.text);
      if (!draft) throw new Error("분석 결과가 비어 있음");
      set = { status: "done", draft, draftModel: model, doneAt: new Date(), draftCut: r.truncated };
    } catch (err) {
      const giveUp = err.final || tries >= MAX_TRIES;
      set = giveUp ? { status: "failed", error: short(err) } : { aiTries: tries, error: short(err) };
      remove = giveUp ? ["aiTries"] : [];
    }
    await store.patch(j.id, set, remove, "analysisDrafts");
    console.log(`  · AI 분석 초안 ${j.id}: ${set.status === "done" ? "완료" : set.status === "failed" ? `포기 (${set.error})` : `다시 시도 예정 (${set.error})`}`);
  }
}

/* ───────── 한 번만: 예전 후보에 요약 채우기 ───────── */

async function backfill(store) {
  if (!AI_KEY) throw new Error("GEMINI_API_KEY 비밀값이 없어 요약을 채울 수 없습니다.");
  const todo = (await store.listNew(300)).filter((c) => !c.summary && !c.summaryNote && !c.aiTask);
  console.log(`요약이 없는 후보 ${todo.length}건 (이번에 최대 ${MAX_SUMMARY_PER_RUN}건, 나머지는 1시간마다 작업이 처리)`);
  let n = 0;
  for (const c of todo) {
    if (n++ >= MAX_SUMMARY_PER_RUN) {
      await store.patch(c.id, { aiTask: "summary" });
      continue;
    }
    const art = await readArticle(c.url);
    try {
      await store.patch(c.id, await summarize(c, art));
      console.log(`  · 요약: ${c.title}`);
    } catch (e) {
      await store.patch(c.id, { aiTask: "summary", aiTries: 1, aiError: short(e) });
      console.log(`  · 요약 실패(1시간마다 다시): ${c.title} — ${short(e)}`);
    }
    store.justQueued.add(c.id);
  }
}

/* ───────── 실행 ───────── */

async function main() {
  if (DRY) {
    if (MODE === "work") return console.log("(DRY_RUN) 시험 실행에서는 대기열을 읽지 않아요.");
    return dryRun(await gather());
  }
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    const msg = "FIREBASE_SERVICE_ACCOUNT 비밀값이 없습니다. README의 '사설 후보 자동 수집' 설정을 확인하세요.";
    // 1시간마다 실행은 실패 메일이 쌓이지 않도록 알림만 남긴다
    if (MODE === "work") return console.log(`::notice::${msg}`);
    throw new Error(msg);
  }
  const sa = JSON.parse(raw);
  const store = new Store(sa, await accessToken(sa));
  if (MODE === "collect") await collect(store);
  if (MODE === "backfill") await backfill(store);
  await work(store, store.justQueued);
  console.log(`Firestore 읽기 약 ${store.reads}회`);
}

// 테스트에서 import할 때는 실행하지 않는다
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    // 비밀값이 로그에 나오지 않도록 메시지만 출력
    console.log(`::error::${e.message}`);
    process.exitCode = 1;
  });
}
