// 사설 후보 수집기 — GitHub Actions에서 실행한다 (.github/workflows/collect.yml).
// 각 출처에서 최근 글의 제목·날짜·링크만 모아 Firestore candidates 컬렉션에 넣는다.
// 이미 있는 후보는 건드리지 않는다(같은 글은 한 번만). 본문은 가져오지 않는다.
//
// 환경 변수
//   FIREBASE_SERVICE_ACCOUNT  서비스 계정 JSON (GitHub Secrets에만 둔다. 저장소·로그에 남기지 않는다)
//   DRY_RUN=1                 Firestore에 쓰지 않고 수집 결과만 출력
//   RECENT_DAYS               며칠 안의 글만 넣을지 (기본 21)
//
// 추가 패키지 없이 Node 20 기본 기능(fetch, crypto)만 쓴다.
import { createSign, createHash } from "node:crypto";
import { SOURCES, recentOnly } from "./sources.mjs";

const DRY = process.env.DRY_RUN === "1";
const DAYS = Number(process.env.RECENT_DAYS || 21);
const UA = "Mozilla/5.0 (compatible; saseol-collector/1.0; +https://github.com/liha4math/saseol)";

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

function fieldsOf(src, it, nowIso) {
  const s = (v) => ({ stringValue: String(v) });
  return {
    sourceId: s(src.id),
    sourceName: s(src.name),
    region: s(src.region),
    origLang: s(src.origLang),
    bodyKind: s(src.bodyKind),
    license: s(src.license),
    title: s(it.title.slice(0, 200)),
    url: s(it.url.slice(0, 500)),
    publishedOn: s(it.publishedOn),
    publishedMonth: s(it.publishedOn.slice(0, 7)),
    status: s("new"),
    fetchedAt: { timestampValue: nowIso },
  };
}

/** 없는 후보만 만든다 (exists:false 조건). 이미 있으면 그 글은 건너뛴다(읽기 없이 중복 제거). */
async function writeCandidates(sa, rows) {
  const token = await accessToken(sa);
  const base = `projects/${sa.project_id}/databases/(default)/documents`;
  const nowIso = new Date().toISOString();
  let created = 0;
  let existed = 0;
  const failed = [];
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const res = await fetch(`https://firestore.googleapis.com/v1/${base}:batchWrite`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        writes: chunk.map(({ src, it }) => ({
          update: { name: `${base}/candidates/${candidateId(it.url)}`, fields: fieldsOf(src, it, nowIso) },
          currentDocument: { exists: false },
        })),
      }),
    });
    if (!res.ok) throw new Error(`Firestore 쓰기 실패: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const out = await res.json();
    (out.status || []).forEach((st, k) => {
      if (!st.code) created++;
      else if (st.code === 9 || st.code === 6) existed++; // FAILED_PRECONDITION / ALREADY_EXISTS
      else failed.push(`${chunk[k].it.url}: code ${st.code} ${st.message || ""}`);
    });
  }
  return { created, existed, failed };
}

/* ───────── 실행 ───────── */

async function main() {
  let sa = null;
  if (!DRY) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT 비밀값이 없습니다. README의 '사설 후보 자동 수집' 설정을 확인하세요.");
    sa = JSON.parse(raw);
  }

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
    for (const it of recent) {
      rows.push({ src, it });
      if (DRY) console.log(`  - ${it.publishedOn} ${it.title} <${it.url}>`);
    }
  }

  if (DRY) {
    console.log(`(DRY_RUN) 쓰지 않음. 후보 ${rows.length}건`);
  } else if (rows.length) {
    const w = await writeCandidates(sa, rows);
    console.log(`새 후보 ${w.created}건, 이미 있음 ${w.existed}건, 실패 ${w.failed.length}건`);
    for (const f of w.failed) console.log(`  · ${f}`);
    if (w.failed.length) process.exitCode = 1;
  } else {
    console.log("넣을 후보가 없어요.");
  }
  if (problems === SOURCES.length) {
    console.log("::error::모든 출처에서 0건입니다. 네트워크나 페이지 구조를 확인하세요.");
    process.exitCode = 1;
  }
}

main().catch((e) => {
  // 비밀값이 로그에 나오지 않도록 메시지만 출력
  console.log(`::error::${e.message}`);
  process.exitCode = 1;
});
