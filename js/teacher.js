// 교사 화면: 사설 관리 / 가입 승인 / 제출물·피드백·CSV·댓글 관리
import * as api from "./api.js";
import { cached, invalidate, put } from "./cache.js";
import { $, $$, esc, safeUrl, toast, friendlyError, fmtDate, fmtDateFull, STANCE, busy } from "./ui.js";
import { HL_TYPES, normalizeBody, paragraphs, validHighlights, segments } from "./highlight.js";
import { toCsv, safeFileName } from "./csv.js";
import {
  REGIONS,
  LANGS,
  BODY_KINDS,
  LICENSE_PRESETS,
  withDefaults,
  buildArchiveIndex,
  sameIndex,
  filterEditorials,
  isValidDateStr,
  dateStr,
  groupTree,
  fmtDay,
  fmtMonth,
} from "./archive.js";
import { mdToHtml } from "./markdown.js";

const app = $("#app");
const who = $("#who");

const state = {
  user: null,
  tab: "editorials",
  users: [],
  editorials: [],
  counts: new Map(),
  token: 0,
};

const CLASS_RE = /^[1-3]-([1-9]|1[0-9]|20)$/;

if (!api.isConfigured) {
  app.innerHTML = `
    <section class="card narrow">
      <h1>Firebase 설정이 필요해요</h1>
      <p><code>js/config.js</code>에 Firebase 웹 앱 설정값을 넣어 주세요. 자세한 순서는 README.md에 있어요.</p>
    </section>`;
} else {
  api.onAuth(async (user) => {
    state.user = user;
    if (!user || user.isAnonymous) return renderLogin(user);
    who.innerHTML = `<span>${esc(user.email || "")}</span> <button class="btn small ghost" id="logout">로그아웃</button>`;
    $("#logout").onclick = () => api.signOut();
    let ok = false;
    try {
      ok = await api.checkTeacher();
    } catch (e) {
      app.innerHTML = `<section class="card narrow"><p class="error">${esc(friendlyError(e, "checkTeacher"))}</p></section>`;
      return;
    }
    if (!ok) {
      // 등록된 교사가 아닌 계정은 바로 로그아웃시킨다. 등록에 쓸 UID만 화면에 남긴다.
      state.rejected = { email: user.email || "", uid: user.uid };
      try {
        await api.signOut();
      } catch (e) {
        console.error("[signOut after reject]", e);
        renderLogin(null);
      }
      return;
    }
    state.rejected = null;
    renderShell();
  });
}

function renderLogin(user) {
  who.innerHTML = "";
  const r = state.rejected;
  app.innerHTML = `
    <section class="card narrow center">
      <h1>교사 로그인</h1>
      ${user?.isAnonymous ? `<p class="notice">이 브라우저는 학생으로 로그인되어 있어요. 교사로 로그인하면 학생 로그인은 풀려요.</p>` : ""}
      ${
        r
          ? `<div class="notice" id="rejected" role="alert">
              <b>${esc(r.email)}</b>은(는) 등록된 교사 계정이 아니라서 로그아웃했어요.
              <details class="small"><summary>이 계정을 교사로 등록하려면</summary>
                <ol class="left">
                  <li>Firebase 콘솔 → Firestore Database → 데이터</li>
                  <li><code>teachers</code> 컬렉션에 아래 UID를 문서 ID로 하는 문서를 추가 (필드 예: <code>email</code> = 이메일)</li>
                  <li>다시 로그인</li>
                </ol>
                <p>UID: <code class="uid">${esc(r.uid)}</code> <button class="btn small" id="copyUid" type="button">복사</button></p>
              </details>
            </div>`
          : ""
      }
      <button class="btn primary big" id="login">Google 계정으로 로그인</button>
    </section>`;
  $("#copyUid")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(r.uid);
      toast("복사했어요.");
    } catch {
      toast("복사하지 못했어요. 직접 선택해서 복사해 주세요.", "error");
    }
  });
  $("#login").onclick = (ev) =>
    busy(ev.currentTarget, async () => {
      state.rejected = null;
      try {
        await api.signInTeacher();
      } catch (e) {
        toast(friendlyError(e, "signInTeacher"), "error");
      }
    });
}

/* ───────── 틀 ───────── */

function renderShell() {
  app.innerHTML = `
    <nav class="tabs" role="tablist">
      <button role="tab" data-tab="editorials">사설 관리</button>
      <button role="tab" data-tab="users">가입 승인 <span id="pendingBadge" class="badge" hidden></span></button>
      <button role="tab" data-tab="subs">제출물·피드백</button>
      <button role="tab" data-tab="cands">새 후보 <span id="candBadge" class="badge" hidden></span></button>
    </nav>
    <div id="tabBody"></div>`;
  $$(".tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  showTab(state.tab);
  refreshPendingBadge();
}

/** 학생 명단은 한 번 읽고 기억한다. 승인·정지·삭제는 화면 쪽 명단을 직접 고쳐서 다시 읽지 않는다. */
async function loadUsers(force = false) {
  if (force) invalidate("users");
  state.users = await cached("users", () => api.listUsers());
  return state.users;
}

/** 새 가입 신청은 대기 명단만 새로 읽어 기억한 명단에 합친다 (전체 명단을 다시 읽지 않음). */
async function mergePending() {
  const pend = await api.listPendingUsers();
  const ids = new Set(pend.map((u) => u.id));
  // 기억한 명단에서 '대기'였는데 이제 없는 학생(본인이 신청 취소 등)은 뺀다
  state.users = state.users.filter((u) => u.status !== "pending" || ids.has(u.id));
  const byId = new Map(state.users.map((u) => [u.id, u]));
  for (const u of pend) byId.set(u.id, u);
  state.users = [...byId.values()];
  put("users", state.users);
}

async function refreshPendingBadge() {
  try {
    await loadUsers();
    await mergePending();
  } catch (e) {
    console.warn("[refreshPendingBadge]", e);
    return;
  }
  const n = state.users.filter((u) => u.status === "pending").length;
  const b = $("#pendingBadge");
  if (b) {
    b.hidden = n === 0;
    b.textContent = n;
  }
}

function showTab(tab) {
  state.tab = tab;
  $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false"));
  if (tab === "editorials") renderEditorials();
  if (tab === "users") renderUsers();
  if (tab === "subs") renderSubs();
  if (tab === "cands") renderCandidates();
}

/* ───────── 사설 관리 ───────── */

/* ───────── 연 → 월 → 일 나무 (사설 관리·새 후보 공통) ───────── */

/**
 * rows를 연·월로 접히는 나무로 그린다. 처음에는 가장 최근 연·월만 펼친다.
 * 검색 중이면 모두 펼친다. 사용자가 접고 편 상태는 open(Set)에 기억해 다시 그려도 유지한다.
 * monthBody(month)는 그 달 안의 HTML(일별 묶음)을 돌려준다.
 */
function treeHtml(rows, open, monthBody, { expandAll = false } = {}) {
  const tree = groupTree(rows);
  if (!open.size && tree.length) {
    open.add(`y:${tree[0].year}`);
    open.add(`m:${tree[0].months[0].month}`);
  }
  return `<div class="tree">${tree
    .map(
      (y) => `<details class="tree-year" data-k="y:${esc(y.year)}" ${expandAll || open.has(`y:${y.year}`) ? "open" : ""}>
        <summary><b>${y.year ? `${esc(y.year)}년` : "날짜 없음"}</b> <span class="muted small">${y.count}건</span></summary>
        ${y.months
          .map(
            (m) => `<details class="tree-month" data-k="m:${esc(m.month)}" ${expandAll || open.has(`m:${m.month}`) ? "open" : ""}>
              <summary>${m.month ? esc(fmtMonth(m.month).replace(/^\d+년 /, "")) : "날짜 없음"} <span class="muted small">${m.count}건</span></summary>
              <div class="tree-body">${monthBody(m)}</div>
            </details>`
          )
          .join("")}
      </details>`
    )
    .join("")}</div>`;
}

/** 접고 편 상태를 기억한다 (toggle 이벤트는 거품이 없어 capture로 받는다). 검색 중(frozen)에는 기억하지 않는다. */
function rememberToggles(el, open, frozen = () => false) {
  el.addEventListener(
    "toggle",
    (ev) => {
      const k = ev.target?.dataset?.k;
      if (!k || frozen()) return;
      if (ev.target.open) open.add(k);
      else open.delete(k);
    },
    true
  );
}

function byDayDesc(a, b) {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1;
  return (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0);
}

const COUNT_FIRST = 20; // 제출 수는 최근 20편만 미리 센다 (나머지는 필요할 때)

/**
 * 사설 전체는 처음 한 번(또는 '새로고침')만 읽는다. 저장·삭제 뒤에는 바뀐 1편만 반영한다.
 */
async function loadEditorials(force = false) {
  if (state.editorialsLoaded && !force) return;
  const raw = await api.listAllEditorials();
  state.editorials = raw.map(withDefaults).sort(byDayDesc);
  const first = state.editorials.slice(0, COUNT_FIRST);
  const counts = await Promise.all(first.map((e) => api.countSubmissions(e.id).catch(() => null)));
  state.counts = new Map();
  first.forEach((e, i) => counts[i] != null && state.counts.set(e.id, counts[i]));
  state.editorialsLoaded = true;
  if (force) state.archiveIndex = undefined; // 색인도 다시 확인
  await syncArchiveIndex();
}

/** 학생 보관함의 연·월 목록(색인)을 화면의 사설 목록과 맞춘다. 달라졌을 때만 쓴다. */
async function syncArchiveIndex() {
  const months = buildArchiveIndex(state.editorials);
  try {
    if (state.archiveIndex === undefined) state.archiveIndex = await api.getArchiveIndex(); // 세션에서 한 번만 읽음
    if (!sameIndex(state.archiveIndex, months)) {
      await api.saveArchiveIndex(months);
      state.archiveIndex = months;
    }
    state.indexError = null;
  } catch (e) {
    state.indexError = friendlyError(e, "syncArchiveIndex");
  }
}

/** 저장한 사설 1편만 다시 읽어 목록에 반영한다. */
async function refreshOneEditorial(id) {
  const fresh = await api.getEditorial(id);
  state.editorials = state.editorials.filter((x) => x.id !== id);
  if (fresh) {
    const e = withDefaults(fresh);
    state.editorials.push(e);
    // 저장한 사설이 접힌 달에 있으면 보이도록 그 연·월을 펼친다
    const open = (state.edOpen ||= new Set());
    if (open.size) {
      open.add(`y:${e.day.slice(0, 4)}`);
      open.add(`m:${e.day.slice(0, 7)}`);
    }
  }
  state.editorials.sort(byDayDesc);
  await syncArchiveIndex();
}

async function renderEditorials(force = false) {
  const token = ++state.token;
  const box = $("#tabBody");
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    await loadEditorials(force);
    await loadUsers().catch((e) => console.warn("[loadUsers]", e)); // 활동 반 후보용
  } catch (e) {
    if (token === state.token) box.innerHTML = `<p class="error">${esc(friendlyError(e, "listAllEditorials"))}</p>`;
    return;
  }
  if (token !== state.token) return;
  const now = Date.now();
  const missing = state.editorials.filter((e) => e.dateMissing);
  box.innerHTML = `
    <div class="bar"><h2>사설 보관함 관리</h2>
      <button class="btn ghost small" id="reloadEd" title="다른 기기에서 바꾼 내용을 불러와요">새로고침</button>
      <button class="btn primary" id="newEd">+ 새 사설 올리기</button></div>
    ${state.indexError ? `<p class="notice">학생 보관함 목록을 갱신하지 못했어요: ${esc(state.indexError)}</p>` : ""}
    ${
      missing.length
        ? `<p class="notice">게재일이 없는 예전 사설이 ${missing.length}편 있어요. 학생 보관함(최신·연월)에 나오지 않아요.
            <button class="btn small" id="fillDates">등록일로 게재일 채우기</button></p>`
        : ""
    }
    <div class="filter-bar"><input type="search" id="tq" placeholder="제목·출처·세트 검색" aria-label="사설 검색" /></div>
    <div id="edTable"></div>`;

  const open = (state.edOpen ||= new Set());
  const row = (e) => {
    const c = state.counts.get(e.id);
    const closed = e.dueAt && e.dueAt.getTime() <= now;
    return `<tr>
      <td><span class="tag region-${e.region}">${REGIONS[e.region]}</span></td>
      <td><b>${esc(e.title)}</b>${e.hasAnalysis ? ` <span class="tag ai" title="학생은 제출 뒤·마감 뒤에 볼 수 있어요">AI 분석</span>` : ""}${e.dateMissing ? ` <span class="tag warn" title="게재일이 없어 등록일 기준으로 놓았어요">게재일?</span>` : ""}<div class="muted small">${esc([e.source, e.author].filter(Boolean).join(" · "))}${
        e.setName ? ` · 세트 「${esc(e.setName)}」` : ""
      }</div></td>
      <td>${e.published ? `<span class="tag ok">공개</span>` : `<span class="tag muted">비공개</span>`}</td>
      <td>${esc(e.classes.join(", ")) || `<span class="muted">읽기만</span>`}</td>
      <td>${e.dueAt ? `${esc(fmtDate(e.dueAt))}${closed ? ` <span class="tag muted">마감</span>` : ""}` : "없음"}</td>
      <td>${c == null ? `<button class="link-btn" data-count="${esc(e.id)}">세기</button>` : c}</td>
      <td class="nowrap"><button class="btn small" data-edit="${esc(e.id)}">수정</button>
        <button class="btn small ghost" data-subs="${esc(e.id)}">제출물</button></td>
    </tr>`;
  };
  const monthTable = (m) => `<table class="table">
      <thead><tr><th>구분</th><th>제목</th><th>보관함</th><th>활동 반</th><th>마감</th><th>제출</th><th></th></tr></thead>
      <tbody>${m.days
        .map((g) => `<tr class="day-row"><th colspan="7">${esc(g.day ? fmtDay(g.day) : "날짜 없음")}</th></tr>${g.items.map(row).join("")}`)
        .join("")}</tbody></table>`;
  const draw = (q = "") => {
    const list = filterEditorials(state.editorials, { q });
    $("#edTable").innerHTML = list.length
      ? treeHtml(list, open, monthTable, { expandAll: !!q })
      : `<p class="empty">${state.editorials.length ? "검색 결과가 없어요." : "아직 올린 사설이 없어요."}</p>`;
  };
  rememberToggles($("#edTable"), open, () => !!$("#tq")?.value.trim());
  draw();
  $("#tq").oninput = (ev) => draw(ev.target.value.trim());
  $("#newEd").onclick = () => renderEditorialForm(null);
  $("#reloadEd").onclick = () => renderEditorials(true);
  $("#fillDates")?.addEventListener("click", (ev) => fillMissingDates(ev.currentTarget, missing));
  box.onclick = (ev) => {
    const ed = ev.target.closest("[data-edit]");
    if (ed) openEditForm(state.editorials.find((e) => e.id === ed.dataset.edit));
    const cb = ev.target.closest("[data-count]");
    if (cb)
      busy(cb, async () => {
        try {
          const n = await api.countSubmissions(cb.dataset.count);
          state.counts.set(cb.dataset.count, n);
          cb.replaceWith(document.createTextNode(String(n)));
        } catch (er) {
          toast(friendlyError(er, "countSubmissions"), "error");
        }
      });
    const sb = ev.target.closest("[data-subs]");
    if (sb) {
      state.subsEid = sb.dataset.subs;
      showTab("subs");
    }
  };
}

/** 게재일이 없는 예전 사설에 등록일을 게재일로 넣는다. 목록을 보여주고 확인받는다. */
async function fillMissingDates(btn, missing) {
  const lines = missing.map((e) => `${e.day}  ${e.title}`).join("\n");
  if (!confirm(`아래 ${missing.length}편의 게재일을 등록일로 채울까요? 나중에 사설마다 고칠 수 있어요.\n\n${lines}`)) return;
  await busy(btn, async () => {
    let fail = 0;
    for (const e of missing) {
      try {
        await api.setPublishedOn(e.id, e.day);
      } catch (er) {
        fail++;
        console.error("setPublishedOn", e.id, er);
      }
    }
    toast(fail ? `${missing.length - fail}편 채움, ${fail}편 실패` : `${missing.length}편의 게재일을 채웠어요.`, fail ? "error" : "ok");
    renderEditorials(true); // 여러 편이 바뀌었으니 한 번 다시 읽는다
  });
}

function toLocalInput(d) {
  if (!(d instanceof Date)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function knownClasses() {
  const set = new Set(state.users.filter((u) => u.status === "approved").map((u) => u.classKey));
  return [...set].sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
}

const DEFAULT_LANG = { domestic: "ko", china: "zh", overseas: "en" };

function options(map, selected) {
  return Object.entries(map)
    .map(([k, t]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${t}</option>`)
    .join("");
}

/** 수정 화면을 열기 전, 제출 수를 새로 센다 (본문 잠금 판단은 최신 값으로, 읽기 1회). */
async function openEditForm(e) {
  if (e) {
    state.counts.delete(e.id);
    try {
      state.counts.set(e.id, await api.countSubmissions(e.id));
    } catch (er) {
      console.warn("[countSubmissions]", er); // 모르면 안전하게 본문을 잠근다
    }
  }
  renderEditorialForm(e);
}

/**
 * 사설 입력창. e = 고칠 사설(새 글이면 null), prefill = 후보에서 가져온 값(제목·날짜·출처·링크 등).
 */
function renderEditorialForm(e, prefill = null) {
  const src = e || prefill; // 입력칸 기본값
  const box = $("#tabBody");
  const count = e ? state.counts.get(e.id) : 0;
  const bodyLocked = !!e && count !== 0; // 제출물이 있으면(또는 개수를 모르면) 본문을 잠근다
  const classes = new Set(src?.classes || []);
  const known = knownClasses();
  const sets = [...new Set(state.editorials.map((x) => x.setName).filter(Boolean))].sort();
  const region = src?.region || "domestic";
  box.innerHTML = `
    <div class="bar"><h2>${e ? "사설 수정" : prefill ? "후보에서 가져오기" : "새 사설"}</h2><button class="btn ghost" id="back">← 목록</button></div>
    <form id="edForm" class="card form" novalidate>
      <label>제목 <span class="muted small">(해외 글은 한국어 제목)</span><input name="title" maxlength="200" required value="${esc(src?.title || "")}" /></label>
      <div class="row3">
        <label>게재일 <span class="muted small">(신문에 실린 날)</span>
          <input name="publishedOn" type="date" required value="${esc(e ? e.day : prefill?.publishedOn || dateStr(new Date()))}" /></label>
        <label>구분 <select name="region">${options(REGIONS, region)}</select></label>
        <label>원문 언어 <select name="origLang">${options(LANGS, src?.origLang || DEFAULT_LANG[region])}</select></label>
      </div>
      ${
        prefill
          ? `<p class="notice small">자동 수집한 후보예요. ${
              prefill.aiTranslated
                ? "본문 칸에 <b>AI 번역</b>을 넣어 두었어요. 원문과 대조해 고친 뒤 저장해 주세요."
                : "본문에는 발췌·번역·요약을 넣어 주세요."
            }${prefill.origTitle ? ` 원제: ${esc(prefill.origTitle)}.` : ""} <a href="${esc(safeUrl(prefill.sourceUrl))}" target="_blank" rel="noopener noreferrer">원문 열기</a></p>`
          : ""
      }
      ${src?.dateMissing ? `<p class="notice small">게재일이 없어 등록일을 넣어 두었어요. 실제 게재일로 고쳐 주세요.</p>` : ""}
      <div class="row3">
        <label>출처(매체) <input name="source" maxlength="200" placeholder="예: 전자신문" value="${esc(src?.source || "")}" /></label>
        <label>필자 <span class="muted small">(선택)</span><input name="author" maxlength="100" value="${esc(src?.author || "")}" /></label>
        <label>원문 링크 <span class="muted small">(선택)</span><input name="sourceUrl" type="url" maxlength="500" placeholder="https://" value="${esc(src?.sourceUrl || "")}" /></label>
      </div>
      <div class="row3">
        <label>본문 종류 <select name="bodyKind">${options(BODY_KINDS, src?.bodyKind || "excerpt")}</select></label>
        <label>이용 근거 <input name="license" maxlength="100" list="licenseList" value="${esc(src?.license || LICENSE_PRESETS[0])}" />
          <datalist id="licenseList">${LICENSE_PRESETS.map((l) => `<option value="${esc(l)}"></option>`).join("")}</datalist></label>
        <label>비교 세트 <span class="muted small">(선택)</span><input name="setName" maxlength="60" list="setList" placeholder="예: AI와 배움" value="${esc(src?.setName || "")}" />
          <datalist id="setList">${sets.map((s) => `<option value="${esc(s)}"></option>`).join("")}</datalist></label>
      </div>
      <label class="check full-confirm" hidden><input type="checkbox" name="fullOk" /> 저작권 보호 대상이 아닌 자료(정부 문서·공개 라이선스 등)라서 전문을 올려요.</label>
      <label>학생에게 보이는 본문 <span class="muted small">(한국어. 해외 글은 번역·요약문)</span>
        ${bodyLocked ? `<span class="notice small">학생 제출물이 있어서 본문을 바꿀 수 없어요. 바꾸면 학생들이 표시한 위치가 어긋나요. 고친 본문은 새 사설로 올려 주세요.</span>` : `<span class="muted small">문단은 줄바꿈으로 나눠요. 30,000자까지.</span>`}
        <textarea name="body" rows="14" maxlength="30000" ${bodyLocked ? "readonly" : ""}>${esc(src?.body || "")}</textarea>
      </label>
      <label>원문 병기 <span class="muted small">(선택. 중국어·영어 원문 발췌. 학생은 ‘원문 보기’로 읽기만 해요)</span>
        <textarea name="original" rows="6" maxlength="30000">${esc(src?.original || "")}</textarea>
      </label>
      <fieldset class="ai-field">
        <legend>AI 분석 <span class="muted small">(선택. 학생은 <b>답을 제출한 뒤</b>, 또는 <b>마감이 지나면</b> 볼 수 있어요)</span></legend>
        <div class="ai-tools">
          <button type="button" class="btn small" id="anDraftReq" ${e ? "" : "disabled"}>Gemini 초안 요청</button>
          <button type="button" class="btn small" id="anUseDraft" hidden>초안을 아래 칸에 넣기</button>
          <button type="button" class="btn small ghost" id="anPreview">미리보기</button>
          <span id="anDraftState" class="muted small">${e ? "불러오는 중…" : "사설을 저장한 뒤에 초안을 요청할 수 있어요."}</span>
        </div>
        <textarea name="analysis" rows="10" maxlength="20000" ${e?.hasAnalysis ? "disabled" : ""}
          placeholder="(비어 있음 — 아직 올린 분석이 없어요. 여기에 붙여 넣고 저장하세요.)&#10;&#10;예시)&#10;## 중심 주장&#10;**...**&#10;&#10;## 주장을 받치는 근거&#10;| 근거 | 내용 | 근거의 종류 |&#10;|---|---|---|&#10;| ① | ... | 통계 |"></textarea>
        <div id="anPreviewBox" class="md md-preview" hidden></div>
        <p class="muted small">서식: <code>## 제목</code>, <code>- 목록</code>, <code>**굵게**</code>, <code>| 표 |</code>. 채팅에서 받은 분석을 그대로 붙여 넣어도 돼요. 학생에게 보이기 전에 내용을 꼭 확인해 주세요. 칸을 비우고 저장하면 내려가요.</p>
      </fieldset>
      <fieldset>
        <legend>활동 배정 반 <span class="muted small">(답안 쓰기·친구 글·댓글)</span></legend>
        <div class="chips">
          ${known.map((k) => `<label class="chip"><input type="checkbox" name="cls" value="${esc(k)}" ${classes.has(k) ? "checked" : ""}/> ${esc(k)}</label>`).join("") || `<span class="muted small">승인된 학생이 있는 반이 여기에 나와요.</span>`}
        </div>
        <label class="small">직접 입력 <span class="muted">(학년-반, 쉼표로 구분. 예: 1-3, 1-4)</span>
          <input name="extra" value="${esc([...classes].filter((c) => !known.includes(c)).join(", "))}" />
        </label>
        <p class="muted small">반을 고르지 않으면 보관함에서 읽기만 할 수 있어요.</p>
      </fieldset>
      <div class="row2">
        <label>마감 <span class="muted small">(비우면 마감 없음)</span><input name="dueAt" type="datetime-local" value="${toLocalInput(src?.dueAt)}" /></label>
        <label class="check"><input type="checkbox" name="published" ${src?.published ? "checked" : ""}/> 보관함에 공개 (승인된 학생 모두 읽기)</label>
      </div>
      <p class="muted small">본문은 로그인·승인된 학생에게만 보이고, 학생 화면에는 출처·경고 문구가 붙고 복사가 막혀요. 저작권 이용 기준은 학교 지침을 확인해 주세요.</p>
      <p class="error" id="edErr" role="alert"></p>
      <div class="actions">
        <button class="btn primary" type="submit">저장</button>
        ${e ? `<button class="btn danger ghost" type="button" id="delEd">삭제</button>` : ""}
      </div>
    </form>`;
  $("#back").onclick = () => (prefill ? showTab("cands") : renderEditorials());

  const form = $("#edForm");
  const an = wireAnalysisField(form, e);
  // 구분을 바꾸면 원문 언어 기본값도 따라 바꾼다 (직접 고친 값은 그대로)
  let lastRegion = region;
  form.region.onchange = () => {
    if (form.origLang.value === DEFAULT_LANG[lastRegion]) form.origLang.value = DEFAULT_LANG[form.region.value];
    lastRegion = form.region.value;
  };
  const syncFull = () => ($(".full-confirm").hidden = form.bodyKind.value !== "full");
  form.bodyKind.onchange = syncFull;
  syncFull();

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    const extra = String(f.get("extra") || "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const badClass = extra.filter((c) => !CLASS_RE.test(c));
    const cls = [...new Set([...f.getAll("cls").map(String), ...extra])].sort((a, b) =>
      a.localeCompare(b, "ko", { numeric: true })
    );
    const dueRaw = String(f.get("dueAt") || "");
    const dueAt = dueRaw ? new Date(dueRaw) : null;
    const str = (k) => String(f.get(k) || "").trim();
    const d = {
      title: str("title"),
      source: str("source"),
      sourceUrl: str("sourceUrl"),
      body: bodyLocked ? e.body : normalizeBody(f.get("body")),
      classes: cls,
      published: f.get("published") === "on",
      dueAt,
      publishedOn: str("publishedOn"),
      region: str("region"),
      origLang: str("origLang"),
      bodyKind: str("bodyKind"),
      original: normalizeBody(f.get("original")),
      author: str("author"),
      license: str("license"),
      setName: str("setName"),
    };
    const err = [];
    if (!d.title) err.push("제목을 입력해 주세요.");
    if (!isValidDateStr(d.publishedOn)) err.push("게재일을 입력해 주세요.");
    if (!d.body) err.push("본문을 입력해 주세요.");
    if (d.sourceUrl && !safeUrl(d.sourceUrl)) err.push("원문 링크는 http:// 또는 https:// 로 시작해야 해요.");
    if (badClass.length) err.push(`반 형식이 올바르지 않아요: ${badClass.join(", ")} (예: 1-3)`);
    if (dueAt && isNaN(dueAt)) err.push("마감 시각이 올바르지 않아요.");
    if (d.bodyKind === "full" && f.get("fullOk") !== "on") err.push("전문을 올리려면 저작권 확인에 체크해 주세요.");
    if (err.length) {
      $("#edErr").textContent = err.join(" ");
      return;
    }
    if (dueAt && dueAt.getTime() <= Date.now() && !confirm("마감 시각이 이미 지났어요. 학생들이 제출할 수 없게 돼요. 그래도 저장할까요?"))
      return;
    await busy(form.querySelector("[type=submit]"), async () => {
      try {
        let id = src?.id;
        if (e) await api.updateEditorial(e.id, d);
        else {
          id = await api.createEditorial(d);
          state.counts.set(id, 0);
        }
        invalidate(`subs:${id}`);
        // AI 분석: 바뀐 경우에만 저장 (불러오기에 실패했으면 건드리지 않는다)
        const anText = an.value();
        if (anText !== null && anText !== an.original) {
          try {
            await api.saveAnalysis(id, anText);
          } catch (er) {
            console.error("[saveAnalysis]", er);
            toast(`사설은 저장했지만 AI 분석은 저장하지 못했어요: ${friendlyError(er, "saveAnalysis")}`, "error");
          }
        }
        await refreshOneEditorial(id);
        if (prefill?.cid) {
          try {
            await api.markCandidate(prefill.cid, "imported", id);
            dropCandidate(prefill.cid);
          } catch (er) {
            console.error("[markCandidate]", er);
            toast("사설은 저장했지만 후보 표시를 바꾸지 못했어요. 후보 목록에서 숨겨 주세요.", "error");
          }
        }
        toast("저장했어요.", "ok");
        prefill ? showTab("cands") : renderEditorials();
      } catch (er) {
        $("#edErr").textContent = friendlyError(er, "saveEditorial");
      }
    });
  };

  $("#delEd")?.addEventListener("click", async (ev) => {
    const delBtn = ev.currentTarget; // await 뒤에는 currentTarget이 비므로 먼저 잡아 둔다
    let n;
    try {
      n = await api.countSubmissions(e.id);
    } catch (er) {
      return toast(friendlyError(er, "countSubmissions"), "error");
    }
    if (n > 0) {
      toast(`제출물이 ${n}개 있어 삭제할 수 없어요. 숨기려면 '보관함에 공개'를 끄세요.`, "error");
      return;
    }
    if (!confirm(`「${e.title}」 사설을 삭제할까요? 되돌릴 수 없어요.`)) return;
    await busy(delBtn, async () => {
      try {
        await api.deleteEditorial(e.id);
        state.editorials = state.editorials.filter((x) => x.id !== e.id);
        state.counts.delete(e.id);
        await syncArchiveIndex();
        toast("삭제했어요.");
        renderEditorials();
      } catch (er) {
        toast(friendlyError(er, "deleteEditorial"), "error");
      }
    });
  });
}

/**
 * 사설 수정 화면의 'AI 분석' 칸: 올린 분석·Gemini 초안을 불러오고(읽기 2회), 초안 요청·넣기·미리보기를 연결한다.
 * value()는 저장할 글(불러오기 실패 시 null = 건드리지 않음), original은 불러온 글.
 */
function wireAnalysisField(form, e) {
  const ta = form.analysis;
  const stateEl = $("#anDraftState");
  const useBtn = $("#anUseDraft");
  const reqBtn = $("#anDraftReq");
  const res = { original: "", loaded: !e?.hasAnalysis, value: () => (res.loaded ? ta.value.trim() : null) };
  let draft = null;

  const showDraft = () => {
    useBtn.hidden = !(draft?.status === "done" && draft.draft);
    if (!e) return;
    const at = (d) => (d ? fmtDate(d instanceof Date ? d : new Date(d)) : "");
    if (!draft) stateEl.textContent = "초안 없음";
    else if (draft.status === "requested")
      stateEl.textContent = `초안 요청됨 (${at(draft.requestedAt)}) — 1시간 안에 채워져요. 나중에 이 화면을 다시 열어 주세요.`;
    else if (draft.status === "done") stateEl.textContent = `초안 준비됨 (${at(draft.doneAt)}${draft.draftCut ? ", 뒷부분 잘림" : ""})`;
    else if (draft.status === "failed") stateEl.textContent = `초안을 만들지 못했어요: ${draft.error || "알 수 없는 오류"}. 다시 요청해 보세요.`;
  };

  if (e) {
    const token = (form.dataset.anToken = String(Math.random()));
    Promise.allSettled([e.hasAnalysis ? api.getAnalysis(e.id) : Promise.resolve(""), api.getAnalysisDraft(e.id)]).then(([a, d]) => {
      if (form.dataset.anToken !== token || !document.body.contains(form)) return;
      if (a.status === "fulfilled") {
        res.original = (a.value || "").trim();
        if (e.hasAnalysis) ta.value = res.original; // 없던 경우엔 그새 쓴 글을 덮지 않는다
        ta.disabled = false;
        res.loaded = true;
      } else {
        console.error("[getAnalysis]", a.reason);
        ta.placeholder = "AI 분석을 불러오지 못했어요. 이 칸은 저장할 때 바뀌지 않아요. 새로고침 후 다시 열어 주세요.";
      }
      if (d.status === "fulfilled") {
        draft = d.value;
        showDraft();
      } else {
        console.error("[getAnalysisDraft]", d.reason);
        stateEl.textContent = "초안 상태를 불러오지 못했어요.";
      }
    });
  }

  reqBtn.onclick = async (ev) => {
    if (!e) return;
    const btn = ev.currentTarget;
    if (draft?.status === "requested") return toast("이미 요청했어요. 1시간 안에 채워져요.");
    if (!confirm("저장된 본문으로 Gemini 초안을 만들어요. 본문을 고쳤다면 먼저 저장해 주세요. 요청할까요?")) return;
    await busy(btn, async () => {
      try {
        await api.requestAnalysisDraft(e.id);
        draft = { ...(draft || {}), status: "requested", requestedAt: new Date() };
        showDraft();
        toast("초안을 요청했어요. 1시간 안에 채워져요.");
      } catch (er) {
        toast(friendlyError(er, "requestAnalysisDraft"), "error");
      }
    });
  };

  useBtn.onclick = () => {
    if (!res.loaded) return toast("분석 칸을 불러오지 못해 넣을 수 없어요.", "error");
    if (ta.value.trim() && !confirm("분석 칸에 쓴 내용을 초안으로 바꿀까요?")) return;
    ta.value = draft.draft;
    toast("초안을 넣었어요. 확인·수정한 뒤 '저장'을 눌러야 학생에게 보여요.");
  };

  $("#anPreview").onclick = (ev) => {
    const box = $("#anPreviewBox");
    box.hidden = !box.hidden;
    ev.currentTarget.textContent = box.hidden ? "미리보기" : "미리보기 닫기";
    if (!box.hidden) box.innerHTML = ta.value.trim() ? mdToHtml(ta.value) : `<p class="muted">내용이 없어요.</p>`;
  };
  ta.addEventListener("input", () => {
    const box = $("#anPreviewBox");
    if (!box.hidden) box.innerHTML = mdToHtml(ta.value);
  });
  return res;
}

/* ───────── 새 후보 (자동 수집) ───────── */

const CAND_OLD_DAYS = 30;

function candToRow(c) {
  // 검색이 한국어 제목·요약에도 걸리도록 body에 넣어 둔다 (화면용, 저장 안 함)
  return { ...c, day: c.publishedOn || "", region: c.region || "domestic", body: [c.titleKo, c.summary].filter(Boolean).join(" ") };
}

/** 후보 한 건의 AI 요약·번역 상태 */
function candAiHtml(c) {
  const foreign = c.origLang && c.origLang !== "ko";
  const sum = c.summary
    ? `<div class="cand-sum"><span class="tag ai">AI 요약 — 원문 확인 필요</span><p>${esc(c.summary)}</p></div>`
    : c.aiTask === "summary"
      ? `<p class="muted small">요약 준비 중이에요 (1시간 안에 채워져요).</p>`
      : c.summaryNote
        ? `<p class="muted small">${esc(c.summaryNote)}</p>`
        : c.aiError && !c.aiTask && !c.aiError.startsWith("번역")
          ? `<p class="muted small">요약하지 못했어요 (${esc(c.aiError)}). 원문을 열어 확인해 주세요.</p>`
          : "";
  let tr = "";
  if (foreign) {
    if (c.translation) tr = `<span class="tag ok">번역 완료${c.translationCut ? " (뒷부분 잘림)" : ""}</span> <span class="muted small">'가져오기'를 누르면 본문에 채워져요.</span>`;
    else if (c.aiTask === "translate") tr = `<span class="tag muted">번역 대기 중</span> <span class="muted small">1시간 안에 채워져요. 나중에 '새로고침'을 눌러 주세요.</span>`;
    else tr = `<button class="btn small" data-tr="${esc(c.id)}">번역 요청</button>`;
    if (c.aiError && !c.aiTask && c.aiError.startsWith("번역")) tr += ` <span class="small error-text">번역하지 못했어요: ${esc(c.aiError)}</span>`;
  }
  return sum + (tr ? `<div class="cand-tr">${tr}</div>` : "");
}

function candItemHtml(c, have) {
  const url = safeUrl(c.url);
  const dup = have.has(c.url);
  const showKo = c.titleKo && c.titleKo !== c.title;
  const link = (t) => (url ? `<a class="cand-title" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : `<b>${esc(t)}</b>`);
  return `<li class="cand">
    <div class="cand-main">
      <div class="ed-meta small"><span class="tag region-${c.region}">${REGIONS[c.region] || ""}</span>
        <span class="muted">${esc(c.sourceName || "")}</span>
        ${dup ? `<span class="tag ok">이미 보관함에 있음</span>` : ""}</div>
      ${showKo ? `${link(c.titleKo)}<div class="muted small">원제: ${esc(c.title)}</div>` : link(c.title)}
      ${candAiHtml(c)}
    </div>
    <div class="nowrap cand-acts">
      <button class="btn small primary" data-imp="${esc(c.id)}">가져오기</button>
      <button class="btn small ghost" data-dis="${esc(c.id)}">숨기기</button>
    </div>
  </li>`;
}

/** 처리한 후보를 기억해 둔 목록에서 뺀다 (다시 읽지 않음) */
function dropCandidate(id) {
  state.cands = (state.cands || []).filter((c) => c.id !== id);
  put("cands", state.cands);
  updateCandBadge();
}

function updateCandBadge() {
  const b = $("#candBadge");
  if (!b || !state.cands) return;
  b.hidden = state.cands.length === 0;
  b.textContent = state.cands.length;
}

async function renderCandidates(force = false) {
  const token = ++state.token;
  const box = $("#tabBody");
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    if (force) invalidate("cands");
    state.cands = await cached("cands", () => api.listCandidates());
    await loadEditorials(); // 이미 보관함에 있는 글 표시용 (기억한 목록 사용)
  } catch (e) {
    if (token === state.token) box.innerHTML = `<p class="error">${esc(friendlyError(e, "listCandidates"))}</p>`;
    return;
  }
  if (token !== state.token) return;
  updateCandBadge();
  const have = new Set(state.editorials.map((e) => e.sourceUrl).filter(Boolean));
  const cutoff = dateStr(new Date(Date.now() - CAND_OLD_DAYS * 86400000));
  const filter = { region: "all", q: "" };
  const candOpen = (state.candOpen ||= new Set());

  box.innerHTML = `
    <div class="bar"><h2>새 후보 <span class="muted small">— 매일 아침 자동 수집 · AI 요약</span></h2>
      <button class="btn ghost small" id="reloadCands">새로고침</button>
      <button class="btn ghost small" id="hideOld">${CAND_OLD_DAYS}일 지난 후보 숨기기</button></div>
    <div class="filter-bar">
      <div class="seg" role="group" aria-label="구분">
        ${[["all", "전체"], ...Object.entries(REGIONS)]
          .map(([k, t]) => `<button class="btn small ${k === "all" ? "on" : "ghost"}" data-cregion="${k}">${t}</button>`)
          .join("")}
      </div>
      <input type="search" id="cq" placeholder="제목 검색" aria-label="후보 검색" />
    </div>
    <div id="candList"></div>
    <p class="muted small">AI 요약은 글을 고르는 데 참고용이에요. 틀릴 수 있으니 수업에 쓰기 전에 원문을 확인해 주세요.
      외국어 글은 '번역 요청'을 누르면 1시간 안에 전문 번역이 채워지고, '가져오기'를 누르면 본문 칸에 들어가요. 수집 설정은 README의 '사설 후보 자동 수집'을 보세요.</p>`;

  const draw = () => {
    const rows = filterEditorials(state.cands.map(candToRow), filter);
    if (!state.cands.length) {
      $("#candList").innerHTML = `<p class="empty">새 후보가 없어요. 자동 수집이 설정되어 있으면 매일 아침 채워져요.</p>`;
      return;
    }
    if (!rows.length) {
      $("#candList").innerHTML = `<p class="empty">조건에 맞는 후보가 없어요.</p>`;
      return;
    }
    $("#candList").innerHTML = treeHtml(
      rows,
      candOpen,
      (m) =>
        m.days
          .map(
            (g) => `<section class="day-group">
              <h3 class="day-head">${esc(g.day ? fmtDay(g.day) : "날짜 없음")} <span class="muted small">${g.items.length}건</span></h3>
              <ul class="cand-list">${g.items.map((c) => candItemHtml(c, have)).join("")}</ul>
            </section>`
          )
          .join(""),
      { expandAll: !!filter.q }
    );
  };
  draw();
  rememberToggles($("#candList"), candOpen, () => !!filter.q);

  $$("[data-cregion]").forEach(
    (b) =>
      (b.onclick = () => {
        filter.region = b.dataset.cregion;
        $$("[data-cregion]").forEach((x) => {
          x.classList.toggle("on", x === b);
          x.classList.toggle("ghost", x !== b);
        });
        draw();
      })
  );
  $("#cq").oninput = (ev) => {
    filter.q = ev.target.value.trim();
    draw();
  };
  $("#reloadCands").onclick = () => renderCandidates(true);
  const hideBtn = $("#hideOld");
  hideBtn.onclick = () => {
    const old = state.cands.filter((c) => (c.publishedOn || "") < cutoff);
    if (!old.length) return toast(`${CAND_OLD_DAYS}일 지난 후보가 없어요.`);
    if (!confirm(`${CAND_OLD_DAYS}일 지난 후보 ${old.length}건을 숨길까요?`)) return;
    busy(hideBtn, async () => {
      let fail = 0;
      for (const c of old) {
        try {
          await api.markCandidate(c.id, "dismissed");
          dropCandidate(c.id);
        } catch (er) {
          fail++;
          console.error("[markCandidate]", c.id, er);
        }
      }
      toast(fail ? `${old.length - fail}건 숨김, ${fail}건 실패` : `${old.length}건 숨겼어요.`, fail ? "error" : "ok");
      draw();
    });
  };
  $("#candList").onclick = async (ev) => {
    const imp = ev.target.closest("[data-imp]");
    if (imp) {
      const c = state.cands.find((x) => x.id === imp.dataset.imp);
      if (!c) return;
      renderEditorialForm(null, {
        cid: c.id,
        title: c.titleKo || c.title,
        origTitle: c.titleKo && c.titleKo !== c.title ? c.title : "",
        body: c.translation || "",
        aiTranslated: !!c.translation,
        publishedOn: c.publishedOn,
        source: c.sourceName,
        sourceUrl: c.url,
        region: c.region,
        origLang: c.origLang,
        bodyKind: c.translation ? "translation" : c.bodyKind,
        license: c.license,
      });
      return;
    }
    const tr = ev.target.closest("[data-tr]");
    if (tr) {
      await busy(tr, async () => {
        try {
          await api.requestTranslation(tr.dataset.tr);
          const c = state.cands.find((x) => x.id === tr.dataset.tr);
          if (c) Object.assign(c, { aiTask: "translate", aiError: "" });
          put("cands", state.cands); // 다시 읽지 않고 바뀐 것만 반영
          toast("번역을 요청했어요. 1시간 안에 채워져요.");
          draw();
        } catch (er) {
          toast(friendlyError(er, "requestTranslation"), "error");
        }
      });
      return;
    }
    const dis = ev.target.closest("[data-dis]");
    if (dis) {
      await busy(dis, async () => {
        try {
          await api.markCandidate(dis.dataset.dis, "dismissed");
          dropCandidate(dis.dataset.dis);
          draw();
        } catch (er) {
          toast(friendlyError(er, "markCandidate"), "error");
        }
      });
    }
  };
}

/* ───────── 가입 승인 ───────── */

async function renderUsers(filter = state.userFilter || "pending", force = false) {
  state.userFilter = filter;
  const token = ++state.token;
  const box = $("#tabBody");
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    await loadUsers(force);
    await mergePending();
  } catch (e) {
    if (token === state.token) box.innerHTML = `<p class="error">${esc(friendlyError(e, "listUsers"))}</p>`;
    return;
  }
  if (token !== state.token) return;
  refreshPendingBadgeFromState();

  // 같은 반·번호로 신청한 계정이 여러 개면 표시 (다른 기기에서 다시 신청한 경우 등)
  const dupKey = (u) => `${u.classKey}#${u.number}`;
  const dupCount = new Map();
  state.users.forEach((u) => dupCount.set(dupKey(u), (dupCount.get(dupKey(u)) || 0) + 1));

  const list = state.users
    .filter((u) => filter === "all" || u.status === filter)
    .sort((a, b) => a.classKey.localeCompare(b.classKey, "ko", { numeric: true }) || a.number - b.number);
  const pendingN = state.users.filter((u) => u.status === "pending").length;
  const label = { pending: "대기", approved: "승인", suspended: "정지" };

  box.innerHTML = `
    <div class="bar">
      <h2>가입 신청</h2>
      <div class="seg" role="group" aria-label="상태 필터">
        ${[
          ["pending", `대기 ${pendingN}`],
          ["approved", "승인"],
          ["suspended", "정지"],
          ["all", "전체"],
        ]
          .map(([k, t]) => `<button class="btn small ${filter === k ? "on" : "ghost"}" data-filter="${k}">${t}</button>`)
          .join("")}
      </div>
    </div>
    ${filter === "pending" && pendingN > 1 ? `<p><button class="btn small" id="approveAll">대기 중 ${pendingN}명 모두 승인</button></p>` : ""}
    ${
      list.length
        ? `<table class="table">
      <thead><tr><th>학년-반</th><th>번호</th><th>이름</th><th>학교</th><th>신청</th><th>상태</th><th></th></tr></thead>
      <tbody>
      ${list
        .map(
          (u) => `<tr>
          <td>${esc(u.classKey)}</td><td>${esc(u.number)}</td>
          <td><b>${esc(u.name)}</b>${dupCount.get(dupKey(u)) > 1 ? ` <span class="tag warn" title="같은 반·번호 신청이 여러 개예요">중복?</span>` : ""}</td>
          <td>${esc(u.school)}</td><td class="small">${esc(fmtDate(u.createdAt))}</td>
          <td><span class="tag ${u.status === "approved" ? "ok" : u.status === "suspended" ? "muted" : "warn"}">${label[u.status] || esc(u.status)}</span></td>
          <td class="nowrap">
            ${u.status !== "approved" ? `<button class="btn small primary" data-act="approved" data-uid="${esc(u.id)}">승인</button>` : ""}
            ${u.status === "approved" ? `<button class="btn small ghost" data-act="suspended" data-uid="${esc(u.id)}">정지</button>` : ""}
            <button class="btn small danger ghost" data-act="delete" data-uid="${esc(u.id)}">삭제</button>
          </td></tr>`
        )
        .join("")}
      </tbody></table>`
        : `<p class="empty">해당하는 학생이 없어요.</p>`
    }
    <p class="muted small">삭제하면 그 학생은 다시 가입 신청을 해야 해요. 이미 제출한 답안은 남아 있어요.</p>`;

  box.onclick = async (ev) => {
    const fb = ev.target.closest("[data-filter]");
    if (fb) return renderUsers(fb.dataset.filter);
    const b = ev.target.closest("[data-act]");
    if (b) {
      const u = state.users.find((x) => x.id === b.dataset.uid);
      if (!u) return;
      const act = b.dataset.act;
      if (act === "delete" && !confirm(`${u.classKey} ${u.number}번 ${u.name} 학생의 가입 정보를 삭제할까요?`)) return;
      if (act === "suspended" && !confirm(`${u.name} 학생을 정지할까요? 사설을 볼 수 없게 돼요.`)) return;
      await busy(b, async () => {
        try {
          if (act === "delete") {
            await api.deleteUser(u.id);
            state.users = state.users.filter((x) => x.id !== u.id);
            put("users", state.users);
          } else {
            await api.setUserStatus(u.id, act);
            u.status = act;
            u.statusAt = new Date();
          }
          renderUsers(filter); // 기억한 명단으로 다시 그림 (읽기 없음)
        } catch (e) {
          toast(friendlyError(e, "setUserStatus"), "error");
        }
      });
    }
    if (ev.target.id === "approveAll") {
      const pend = state.users.filter((u) => u.status === "pending");
      if (!confirm(`대기 중인 ${pend.length}명을 모두 승인할까요?\n\n${pend.map((u) => `${u.classKey} ${u.number}번 ${u.name}`).join("\n")}`))
        return;
      await busy(ev.target, async () => {
        let fail = 0;
        for (const u of pend) {
          try {
            await api.setUserStatus(u.id, "approved");
            u.status = "approved";
            u.statusAt = new Date();
          } catch (e) {
            fail++;
            console.error("approve fail", u.id, e);
          }
        }
        toast(fail ? `${pend.length - fail}명 승인, ${fail}명 실패` : `${pend.length}명 승인했어요.`, fail ? "error" : "ok");
        renderUsers(filter);
      });
    }
  };
}

function refreshPendingBadgeFromState() {
  const n = state.users.filter((u) => u.status === "pending").length;
  const b = $("#pendingBadge");
  if (b) {
    b.hidden = n === 0;
    b.textContent = n;
  }
}

/* ───────── 제출물·피드백 ───────── */

async function renderSubs() {
  const token = ++state.token;
  const box = $("#tabBody");
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    await loadEditorials();
    await loadUsers();
  } catch (e) {
    if (token === state.token) box.innerHTML = `<p class="error">${esc(friendlyError(e, "renderSubs"))}</p>`;
    return;
  }
  if (token !== state.token) return;
  if (!state.editorials.length) {
    box.innerHTML = `<p class="empty">먼저 사설을 올려 주세요.</p>`;
    return;
  }
  const eid = state.subsEid && state.editorials.some((e) => e.id === state.subsEid) ? state.subsEid : state.editorials[0].id;
  state.subsEid = eid;
  box.innerHTML = `
    <div class="bar">
      <label>사설
        <select id="edSel">${state.editorials.map((e) => `<option value="${esc(e.id)}" ${e.id === eid ? "selected" : ""}>${esc(e.day)} · ${esc(e.title)}</option>`).join("")}</select>
      </label>
      <label>반 <select id="clsSel"></select></label>
      <button class="btn ghost small" id="reloadSubs" title="방금 들어온 제출물까지 다시 불러와요">새로고침</button>
      <button class="btn" id="csvBtn">CSV 내려받기</button>
    </div>
    <div class="subs-layout">
      <div id="subTable"></div>
      <div id="subDetail" class="sub-detail"><p class="muted">왼쪽에서 학생을 고르면 답안이 보여요.</p></div>
    </div>`;
  $("#edSel").onchange = (ev) => {
    state.subsEid = ev.target.value;
    state.subsClass = "";
    loadSubs();
  };
  $("#clsSel").onchange = (ev) => {
    state.subsClass = ev.target.value;
    drawSubTable();
  };
  $("#csvBtn").onclick = exportCsv;
  $("#reloadSubs").onclick = () => {
    invalidate(`subs:${state.subsEid}`);
    loadSubs();
  };
  loadSubs();
}

async function loadSubs() {
  const token = ++state.token;
  const e = state.editorials.find((x) => x.id === state.subsEid);
  $("#subTable").innerHTML = `<p class="muted">불러오는 중…</p>`;
  $("#subDetail").innerHTML = `<p class="muted">왼쪽에서 학생을 고르면 답안이 보여요.</p>`;
  try {
    state.subs = await cached(`subs:${e.id}`, () => api.listSubmissions(e.id));
  } catch (er) {
    if (token === state.token) $("#subTable").innerHTML = `<p class="error">${esc(friendlyError(er, "listSubmissions"))}</p>`;
    return;
  }
  if (token !== state.token) return;
  const classes = [...new Set([...(e.classes || []), ...state.subs.map((s) => s.classKey)])].sort((a, b) =>
    a.localeCompare(b, "ko", { numeric: true })
  );
  if (!classes.includes(state.subsClass)) state.subsClass = classes[0] || "";
  $("#clsSel").innerHTML =
    `<option value="__all">전체</option>` +
    classes.map((c) => `<option value="${esc(c)}" ${c === state.subsClass ? "selected" : ""}>${esc(c)}</option>`).join("");
  drawSubTable();
}

/** 승인된 학생 명단 + 제출물을 합쳐서 미제출 학생도 보이게 한다. */
function subRows() {
  const cls = state.subsClass;
  const all = cls === "__all";
  const byUid = new Map(state.subs.map((s) => [s.id, s]));
  const rows = [];
  const seen = new Set();
  for (const u of state.users) {
    if (u.status !== "approved" || (!all && u.classKey !== cls)) continue;
    rows.push({ uid: u.id, classKey: u.classKey, number: u.number, name: u.name, sub: byUid.get(u.id) || null });
    seen.add(u.id);
  }
  for (const s of state.subs) {
    if (seen.has(s.id) || (!all && s.classKey !== cls)) continue;
    rows.push({ uid: s.id, classKey: s.classKey, number: s.number, name: s.name, sub: s });
  }
  return rows.sort((a, b) => a.classKey.localeCompare(b.classKey, "ko", { numeric: true }) || a.number - b.number);
}

function drawSubTable() {
  const rows = subRows();
  const done = rows.filter((r) => r.sub).length;
  $("#subTable").innerHTML = `
    <p class="small">제출 <b>${done}</b> / ${rows.length}명</p>
    <table class="table compact">
      <thead><tr><th>반</th><th>번호</th><th>이름</th><th>입장</th><th>제출</th><th>피드백</th></tr></thead>
      <tbody>
      ${rows
        .map(
          (r) => `<tr class="${r.sub ? "clickable" : "dim"}" ${r.sub ? `data-uid="${esc(r.uid)}" tabindex="0"` : ""}>
          <td>${esc(r.classKey)}</td><td>${esc(r.number)}</td><td>${esc(r.name)}</td>
          <td>${r.sub ? `<span class="tag stance-${esc(r.sub.stance)}">${esc(STANCE[r.sub.stance] || "")}</span>` : `<span class="muted">미제출</span>`}</td>
          <td class="small">${r.sub ? esc(fmtDate(r.sub.submittedAt)) : ""}</td>
          <td>${r.sub?.feedback ? "✓" : ""}</td></tr>`
        )
        .join("")}
      </tbody>
    </table>`;
  const open = (tr) => {
    $$("#subTable tr.selected").forEach((t) => t.classList.remove("selected"));
    tr.classList.add("selected");
    showSubDetail(tr.dataset.uid);
  };
  $$("#subTable tr[data-uid]").forEach((tr) => {
    tr.onclick = () => open(tr);
    tr.onkeydown = (ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), open(tr));
  });
}

function highlightedBodyHtml(body, hls) {
  return paragraphs(body)
    .map(
      (p) =>
        `<p>${segments(p.start, p.end, hls)
          .map((s) => {
            const t = esc(body.slice(s.start, s.end));
            return s.type ? `<mark class="hl ${s.type}" title="${HL_TYPES[s.type]}">${t}</mark>` : t;
          })
          .join("")}</p>`
    )
    .join("");
}

async function showSubDetail(uid) {
  const e = state.editorials.find((x) => x.id === state.subsEid);
  const s = state.subs.find((x) => x.id === uid);
  if (!s) return;
  const body = normalizeBody(e.body);
  const hls = validHighlights(s.highlights, body);
  const box = $("#subDetail");
  box.innerHTML = `
    <h3>${esc(s.classKey)} ${esc(s.number)}번 ${esc(s.name)} <span class="tag stance-${esc(s.stance)}">${esc(STANCE[s.stance] || "")}</span></h3>
    <p class="muted small">제출 ${esc(fmtDateFull(s.submittedAt))} · 주장 표시 ${hls.filter((h) => h.type === "claim").length}개 · 근거 표시 ${hls.filter((h) => h.type === "evidence").length}개</p>
    <dl class="answer">
      <dt>글쓴이의 주장</dt><dd>${esc(s.claim)}</dd>
      <dt>주장의 근거</dt><dd>${esc(s.evidence)}</dd>
      <dt>나의 반론</dt><dd>${esc(s.counter)}</dd>
      <dt>반론의 근거</dt><dd>${esc(s.counterEvidence)}</dd>
      <dt>나의 입장 · 이유</dt><dd><b>${esc(STANCE[s.stance] || "")}</b> — ${esc(s.reason)}</dd>
    </dl>
    <details><summary>본문 표시 보기</summary><div class="ed-body small-body">${highlightedBodyHtml(body, hls)}</div></details>
    <form id="fbForm" class="field">
      <label for="fbText">피드백 <span class="muted small">(이 학생에게만 보여요)</span></label>
      <textarea id="fbText" rows="4" maxlength="2000">${esc(s.feedback || "")}</textarea>
      <div class="actions"><button class="btn primary" type="submit">피드백 저장</button>
      ${s.feedbackAt ? `<span class="muted small">저장됨 ${esc(fmtDate(s.feedbackAt))}</span>` : ""}</div>
    </form>
    <h4>이 답안에 달린 댓글</h4>
    <div id="cmts"><p class="muted small">불러오는 중…</p></div>`;

  $("#fbForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const text = $("#fbText").value.trim();
    await busy(ev.currentTarget.querySelector("button"), async () => {
      try {
        await api.saveFeedback(e.id, uid, text);
        s.feedback = text;
        s.feedbackAt = new Date();
        toast("피드백을 저장했어요.", "ok");
        drawSubTable();
        $(`#subTable tr[data-uid="${CSS.escape(uid)}"]`)?.classList.add("selected");
      } catch (er) {
        toast(friendlyError(er, "saveFeedback"), "error");
      }
    });
  };
  loadTeacherComments(e.id, uid);
}

async function loadTeacherComments(eid, answerUid) {
  const box = $("#cmts");
  let list;
  try {
    list = await api.listComments(eid, answerUid);
  } catch (e) {
    box.innerHTML = `<p class="error small">${esc(friendlyError(e, "listComments"))}</p>`;
    return;
  }
  if (!$("#cmts")) return;
  const nameOf = (id) => {
    const u = state.users.find((x) => x.id === id);
    return u ? `${u.classKey} ${u.number}번 ${u.name}` : "알 수 없음(삭제된 계정)";
  };
  box.innerHTML = list.length
    ? list
        .map(
          (c) => `<div class="comment"><b>${esc(nameOf(c.authorUid))}</b> <span class="muted small">${esc(fmtDate(c.createdAt))}</span>
          <button class="link-btn danger" data-del="${esc(c.id)}">삭제</button><p>${esc(c.text)}</p></div>`
        )
        .join("")
    : `<p class="muted small">댓글이 없어요.</p>`;
  box.onclick = async (ev) => {
    const b = ev.target.closest("[data-del]");
    if (!b || !confirm("이 댓글을 삭제할까요? 되돌릴 수 없어요.")) return;
    try {
      await api.deleteComment(eid, answerUid, b.dataset.del);
      loadTeacherComments(eid, answerUid);
    } catch (e) {
      toast(friendlyError(e, "deleteComment"), "error");
    }
  };
}

function exportCsv() {
  const e = state.editorials.find((x) => x.id === state.subsEid);
  const rows = subRows();
  if (!rows.length) return toast("내보낼 학생이 없어요.");
  const header = ["반", "번호", "이름", "제출 여부", "제출 시각", "입장", "글쓴이의 주장", "주장의 근거", "표시한 주장 문장", "표시한 근거 문장", "나의 반론", "반론의 근거", "입장의 이유", "피드백"];
  const body = normalizeBody(e.body);
  const data = rows.map((r) => {
    const s = r.sub;
    if (!s) return [r.classKey, r.number, r.name, "미제출", "", "", "", "", "", "", "", "", "", ""];
    const hls = validHighlights(s.highlights, body);
    const pick = (t) => hls.filter((h) => h.type === t).map((h) => h.text).join(" / ");
    return [r.classKey, r.number, r.name, "제출", fmtDateFull(s.submittedAt), STANCE[s.stance] || "", s.claim, s.evidence, pick("claim"), pick("evidence"), s.counter, s.counterEvidence, s.reason, s.feedback || ""];
  });
  const csv = toCsv(header, data);
  const cls = state.subsClass === "__all" ? "전체" : state.subsClass;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${e.day} ${safeFileName(e.title)} ${safeFileName(cls)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
