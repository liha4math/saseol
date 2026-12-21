// 학생 화면: 가입 신청 → 사설 목록 → 읽고 표시 → 주장·근거 정리 → 반론 → 내 생각 → 제출 → 친구 생각
import * as api from "./api.js";
import { cached, put, invalidate } from "./cache.js";
import { $, $$, esc, safeUrl, toast, friendlyError, fmtDate, STANCE, busy } from "./ui.js";
import { mdToHtml } from "./markdown.js";
import { HL_TYPES, normalizeBody, paragraphs, addHighlight, validHighlights, segments } from "./highlight.js";
import {
  REGIONS,
  LANGS,
  BODY_KINDS,
  withDefaults,
  groupByDay,
  indexYears,
  filterEditorials,
  fmtDay,
  fmtMonth,
} from "./archive.js";

const app = $("#app");
const who = $("#who");

const state = {
  user: null,
  profile: null,
  view: null, // 현재 열린 사설 화면의 상태
  routeToken: 0, // 늦게 도착한 이전 응답이 화면을 덮지 않게 하는 번호
};

const FIELDS = ["claim", "evidence", "counter", "counterEvidence", "stance", "reason"];
const FIELD_LABEL = {
  claim: "글쓴이의 주장",
  evidence: "주장의 근거",
  counter: "나의 반론",
  counterEvidence: "반론의 근거",
  stance: "나의 입장",
  reason: "입장의 이유",
};
const FIELD_STEP = { claim: 2, evidence: 2, counter: 3, counterEvidence: 3, stance: 4, reason: 4 };
const MAX_TEXT = 2000;
const LATEST_PAGE = 12; // 첫 화면 최신 사설 수 ('더 보기'로 12편씩)
const RESUBMIT_GAP_MS = 10 * 1000; // 다시 제출 최소 간격 (firestore.rules와 같은 값)

/* ───────── 작성 중 내용 임시 저장 (이 기기에만) ───────── */

function draftKey(eid) {
  return `saseol-draft:${state.user?.uid}:${eid}`;
}
function loadDraft(eid) {
  try {
    const raw = localStorage.getItem(draftKey(eid));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function saveDraftNow(eid, answer) {
  try {
    localStorage.setItem(draftKey(eid), JSON.stringify({ ...answer, savedAt: Date.now() }));
    return true;
  } catch (e) {
    console.warn("임시 저장 실패", e);
    return false;
  }
}
/** 이 사용자의 임시 저장본을 모두 지운다 (로그아웃할 때) */
function clearAllDrafts() {
  try {
    const prefix = `saseol-draft:${state.user?.uid}:`;
    for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
  } catch {
    /* 저장소를 못 쓰는 브라우저: 지울 것도 없다 */
  }
}
function clearDraft(eid) {
  try {
    localStorage.removeItem(draftKey(eid));
  } catch {
    /* 저장소를 못 쓰는 브라우저: 지울 것도 없다 */
  }
}

/* ───────── 시작 ───────── */

if (!api.isConfigured) {
  app.innerHTML = `
    <section class="card narrow">
      <h1>설정이 필요해요</h1>
      <p>아직 Firebase 설정이 들어 있지 않아요. 선생님이 <code>js/config.js</code>를 채워야 쓸 수 있어요.</p>
      <p class="muted">설정 방법은 README.md에 있어요.</p>
    </section>`;
} else {
  api.onAuth(async (user) => {
    state.user = user;
    renderWho();
    if (!user) return renderLanding();
    if (!user.isAnonymous) {
      // 교사 계정으로 학생 페이지에 들어온 경우
      app.innerHTML = `
        <section class="card narrow">
          <h1>교사 계정으로 로그인되어 있어요</h1>
          <p>학생 화면은 학생용으로 따로 시작해야 해요.</p>
          <p><a class="btn" href="teacher.html">교사 화면으로 가기</a></p>
        </section>`;
      return;
    }
    await loadProfileAndRoute();
  });
  window.addEventListener("hashchange", () => {
    if (state.profile?.status === "approved") route();
  });
}

function renderWho() {
  const p = state.profile;
  if (!state.user) {
    who.innerHTML = "";
    return;
  }
  who.innerHTML =
    (p ? `<span>${esc(p.classKey)}반 ${esc(p.number)}번 ${esc(p.name)}</span>` : `<span class="muted">가입 전</span>`) +
    ` <button class="btn small ghost" id="logout">로그아웃</button>`;
  $("#logout").onclick = logout;
}

/**
 * 로그아웃. 학생은 익명 로그인이라 로그아웃하면 같은 계정으로 다시 들어올 수 없다.
 * 그래서 꼭 알리고 확인받는다. (학교 공용 PC에서 다음 사람이 내 계정을 쓰는 것을 막는 용도)
 */
async function logout(ev) {
  const btn = ev?.currentTarget;
  const anon = state.user?.isAnonymous;
  const msg = anon
    ? "로그아웃하면 이 계정으로 다시 들어올 수 없어요.\n\n" +
      "· 다시 쓰려면 새로 가입하고 선생님 승인을 다시 받아야 해요.\n" +
      "· 지금까지 낸 답안은 선생님께는 남지만, 새 계정에서는 보이지 않아요.\n" +
      "· 이 기기에 임시 저장된 작성 중 내용도 지워져요.\n\n" +
      "학교 공용 컴퓨터라서 다음 사람이 내 계정을 쓰지 않게 하려는 경우에만 로그아웃하세요.\n정말 로그아웃할까요?"
    : "로그아웃할까요?";
  if (!confirm(msg)) return;
  await busy(btn, async () => {
    try {
      if (anon) clearAllDrafts();
      await api.signOut();
      invalidate(""); // 다른 사람이 이어서 쓸 때 이전 사람의 목록·답안이 보이지 않게
      state.profile = null;
      location.hash = "";
    } catch (e) {
      toast(friendlyError(e, "signOut"), "error");
    }
  });
}

async function loadProfileAndRoute() {
  app.innerHTML = `<p class="muted center pad">불러오는 중…</p>`;
  try {
    state.profile = await api.getMyProfile();
  } catch (e) {
    app.innerHTML = `<section class="card narrow"><p class="error">${esc(friendlyError(e, "profile"))}</p>
      <button class="btn" id="retry">다시 시도</button></section>`;
    $("#retry").onclick = loadProfileAndRoute;
    return;
  }
  renderWho();
  const p = state.profile;
  if (!p) return renderJoin();
  if (p.status === "pending") return renderPending();
  if (p.status === "suspended") return renderSuspended();
  route();
}

function renderLanding() {
  state.profile = null;
  app.innerHTML = `
    <section class="hero">
      <h1>사설을 읽고, 따져 보고,<br />내 생각을 써 봐요</h1>
      <ol class="flow">
        <li><b>표시</b> 본문에서 주장과 근거를 찾아 색칠해요</li>
        <li><b>정리</b> 글쓴이의 주장과 근거를 내 말로 정리해요</li>
        <li><b>반론</b> 글쓴이가 놓친 점을 찾아 반박해요</li>
        <li><b>내 생각</b> 나의 입장과 이유를 써요</li>
        <li><b>나눔</b> 제출한 뒤 친구들의 생각을 읽고 댓글을 달아요</li>
      </ol>
      <button class="btn primary big" id="start">시작하기</button>
      <p class="muted small">처음이면 학교·반·번호·이름으로 가입 신청을 하고, 선생님이 승인하면 쓸 수 있어요.<br />
      같은 기기·같은 브라우저로 계속 접속해 주세요. 다른 기기에서는 다시 신청해야 해요.</p>
    </section>`;
  $("#start").onclick = (ev) =>
    busy(ev.currentTarget, async () => {
      try {
        await api.signInStudent();
      } catch (e) {
        toast(friendlyError(e, "signInStudent"), "error");
      }
    });
}

/* ───────── 가입 신청 ───────── */

function renderJoin() {
  app.innerHTML = `
    <section class="card narrow">
      <h1>가입 신청</h1>
      <p class="muted">선생님이 확인한 뒤 승인하면 사설을 볼 수 있어요. 비밀번호는 없어요.</p>
      <form id="joinForm" novalidate>
        <label>학교 <input name="school" maxlength="30" required autocomplete="off" /></label>
        <div class="row3">
          <label>학년
            <select name="grade" required>
              <option value="">선택</option><option>1</option><option>2</option><option>3</option>
            </select>
          </label>
          <label>반 <input name="classNo" type="number" min="1" max="20" inputmode="numeric" required /></label>
          <label>번호 <input name="number" type="number" min="1" max="50" inputmode="numeric" required /></label>
        </div>
        <label>이름 <input name="name" maxlength="20" required autocomplete="off" /></label>
        <p class="error" id="joinErr" role="alert"></p>
        <button class="btn primary" type="submit">신청하기</button>
      </form>
    </section>`;
  $("#joinForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const p = {
      school: String(f.get("school") || "").trim(),
      grade: Number(f.get("grade")),
      classNo: Number(f.get("classNo")),
      number: Number(f.get("number")),
      name: String(f.get("name") || "").trim(),
    };
    const err = [];
    if (!p.school) err.push("학교");
    if (!Number.isInteger(p.grade) || p.grade < 1 || p.grade > 3) err.push("학년");
    if (!Number.isInteger(p.classNo) || p.classNo < 1 || p.classNo > 20) err.push("반(1~20)");
    if (!Number.isInteger(p.number) || p.number < 1 || p.number > 50) err.push("번호(1~50)");
    if (!p.name) err.push("이름");
    if (err.length) {
      $("#joinErr").textContent = `${err.join(", ")}을(를) 확인해 주세요.`;
      return;
    }
    const btn = ev.currentTarget.querySelector("button[type=submit]");
    await busy(btn, async () => {
      try {
        await api.requestJoin(p);
        await loadProfileAndRoute();
      } catch (e) {
        $("#joinErr").textContent = friendlyError(e, "requestJoin");
      }
    });
  };
}

function renderPending() {
  const p = state.profile;
  app.innerHTML = `
    <section class="card narrow">
      <h1>승인을 기다리고 있어요</h1>
      <p>${esc(p.school)} ${esc(p.classKey)}반 ${esc(p.number)}번 <b>${esc(p.name)}</b></p>
      <p class="muted">선생님이 승인하면 사설 목록이 보여요.</p>
      <div class="actions">
        <button class="btn primary" id="refresh">승인됐는지 확인</button>
        <button class="btn ghost" id="cancel">신청 내용 고치기</button>
      </div>
    </section>`;
  $("#refresh").onclick = (ev) => busy(ev.currentTarget, loadProfileAndRoute);
  $("#cancel").onclick = (ev) =>
    busy(ev.currentTarget, async () => {
      if (!confirm("신청을 취소하고 다시 작성할까요?")) return;
      try {
        await api.cancelJoin();
        state.profile = null;
        renderWho();
        renderJoin();
      } catch (e) {
        toast(friendlyError(e, "cancelJoin"), "error");
      }
    });
}

function renderSuspended() {
  app.innerHTML = `
    <section class="card narrow">
      <h1>지금은 이용할 수 없어요</h1>
      <p>선생님이 계정을 잠시 멈춰 두었어요. 선생님께 문의해 주세요.</p>
    </section>`;
}

/* ───────── 라우팅 ───────── */

function route() {
  const h = location.hash;
  let m;
  if ((m = h.match(/^#e\/([A-Za-z0-9_-]+)$/))) return renderEditorial(m[1]);
  if ((m = h.match(/^#archive(?:\/(\d{4})(?:-(\d{2}))?)?$/))) return renderArchive(m[1] || "", m[2] ? `${m[1]}-${m[2]}` : "");
  renderHome();
}

/* ───────── 목록 공통 ───────── */

const filterState = { region: "all", q: "" };

function navTabs(active) {
  return `
    <nav class="tabs page-tabs" aria-label="사설 보기">
      <a href="#" ${active === "home" ? 'aria-current="page"' : ""}>최신 사설</a>
      <a href="#archive" ${active === "archive" ? 'aria-current="page"' : ""}>보관함 (연·월·일)</a>
    </nav>`;
}

function filterBar() {
  return `
    <div class="filter-bar" role="search">
      <div class="seg" role="group" aria-label="구분">
        ${[["all", "전체"], ...Object.entries(REGIONS)]
          .map(
            ([k, t]) =>
              `<button class="btn small ${filterState.region === k ? "on" : "ghost"}" data-region="${k}">${t}</button>`
          )
          .join("")}
      </div>
      <input type="search" id="q" placeholder="제목·출처·내용 검색" value="${esc(filterState.q)}" aria-label="검색어" />
    </div>`;
}

function isMine(e) {
  return e.classes.includes(state.profile.classKey);
}

function editorialCard(e, sub) {
  const now = Date.now();
  const closed = e.dueAt && e.dueAt.getTime() <= now;
  let status = "";
  if (isMine(e)) {
    status = sub
      ? sub.feedback
        ? `<span class="tag ok">피드백 도착</span>`
        : `<span class="tag ok">제출함</span>`
      : closed
        ? `<span class="tag muted">마감</span>`
        : loadDraft(e.id)
          ? `<span class="tag warn">작성 중</span>`
          : `<span class="tag accent">우리 반 활동</span>`;
  }
  return `
    <li>
      <a class="ed-item" href="#e/${esc(e.id)}">
        <div>
          <div class="ed-meta small">
            <span class="tag region-${e.region}">${REGIONS[e.region]}</span>
            ${e.setName ? `<span class="tag set">세트 · ${esc(e.setName)}</span>` : ""}
            ${e.bodyKind !== "excerpt" ? `<span class="muted">${BODY_KINDS[e.bodyKind]}</span>` : ""}
          </div>
          <div class="ed-title">${esc(e.title)}</div>
          <div class="muted small">${esc([e.source, e.author].filter(Boolean).join(" · "))}${
            isMine(e) && e.dueAt ? ` · 마감 ${esc(fmtDate(e.dueAt))}` : ""
          }</div>
        </div>
        ${status}
      </a>
    </li>`;
}

/** 날짜별로 묶은 목록. 필터를 적용해 그린다. */
function dayGroupsHtml(list, subs = new Map()) {
  const shown = filterEditorials(list, filterState);
  if (!shown.length) return `<p class="empty">조건에 맞는 사설이 없어요.</p>`;
  return groupByDay(shown)
    .map(
      (g) => `
      <section class="day-group">
        <h3 class="day-head">${esc(fmtDay(g.day))}</h3>
        <ul class="ed-list">${g.items.map((e) => editorialCard(e, subs.get(e.id))).join("")}</ul>
      </section>`
    )
    .join("");
}

/** 필터 버튼·검색창을 연결한다. redraw는 목록 부분만 다시 그린다. */
function wireFilters(redraw) {
  $$("[data-region]").forEach(
    (b) =>
      (b.onclick = () => {
        filterState.region = b.dataset.region;
        $$("[data-region]").forEach((x) => {
          x.classList.toggle("on", x === b);
          x.classList.toggle("ghost", x !== b);
        });
        redraw();
      })
  );
  const q = $("#q");
  let t = null;
  q.oninput = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      filterState.q = q.value.trim();
      redraw();
    }, 200);
  };
}

function loadErrorBox(e, ctx, retry) {
  app.insertAdjacentHTML(
    "beforeend",
    `<section class="card narrow"><p class="error">${esc(friendlyError(e, ctx))}</p>
     <button class="btn" id="retry">다시 시도</button></section>`
  );
  $("#retry").onclick = retry;
}

/* ───────── 첫 화면: 우리 반 활동 + 최신 사설 ───────── */

async function renderHome() {
  const token = ++state.routeToken;
  state.view = null;
  state.lastListHash = location.hash || "#";
  app.innerHTML = `${navTabs("home")}<p class="muted center pad">사설을 불러오는 중…</p>`;
  let latest, mine, subs;
  const ck = state.profile.classKey;
  try {
    // 5분 안에 다시 오면 기억해 둔 목록을 쓴다 (다시 읽지 않음)
    let page;
    [page, mine] = await Promise.all([
      cached("latest", async () => {
        const rows = await api.listLatest(LATEST_PAGE);
        return { rows, hasMore: rows.length === LATEST_PAGE };
      }),
      cached(`mine:${ck}`, () => api.listMyEditorials(ck, 8)),
    ]);
    latest = page.rows.map(withDefaults);
    mine = mine.map(withDefaults).sort((a, b) => (a.day < b.day ? 1 : -1));
    // 활동 사설은 제출 상태를 함께 보여준다 (최근 8편)
    const s = await Promise.all(mine.map((e) => cached(`sub:${e.id}`, () => api.getMySubmission(e.id)).catch(() => null)));
    subs = new Map(mine.map((e, i) => [e.id, s[i]]));
    state.latestHasMore = page.hasMore;
  } catch (e) {
    if (token !== state.routeToken) return;
    app.innerHTML = navTabs("home");
    return loadErrorBox(e, "renderHome", renderHome);
  }
  if (token !== state.routeToken) return;

  const draw = () => {
    $("#latestList").innerHTML = dayGroupsHtml(latest, subs);
  };
  app.innerHTML = `
    ${navTabs("home")}
    ${
      mine.length
        ? `<section class="mine-box">
            <h2>우리 반 활동</h2>
            <ul class="ed-list">${mine.map((e) => editorialCard(e, subs.get(e.id))).join("")}</ul>
          </section>`
        : ""
    }
    <div class="bar"><h2>최신 사설</h2></div>
    ${filterBar()}
    <div id="latestList"></div>
    <p class="center actions-center">
      <button class="btn" id="moreLatest" ${state.latestHasMore ? "" : "hidden"}>최신 사설 더 보기</button>
      <a class="btn" href="#archive">보관함에서 찾기 →</a>
    </p>`;
  if (!latest.length && !mine.length) {
    $("#latestList").innerHTML = `<p class="empty">아직 올라온 사설이 없어요. 선생님이 사설을 올리면 여기에 보여요.</p>`;
    return;
  }
  draw();
  wireFilters(draw);
  const more = $("#moreLatest");
  more.onclick = () =>
    busy(more, async () => {
      const last = latest[latest.length - 1];
      if (!last?.publishedOn) return;
      let rows;
      try {
        rows = await api.listLatest(LATEST_PAGE, { publishedOn: last.publishedOn, id: last.id });
      } catch (e) {
        toast(friendlyError(e, "listLatest more"), "error");
        return;
      }
      const raw = [...latest, ...rows.map(withDefaults)];
      latest = raw;
      state.latestHasMore = rows.length === LATEST_PAGE;
      put("latest", { rows: raw, hasMore: state.latestHasMore }); // 더 본 것까지 기억
      more.hidden = !state.latestHasMore;
      draw();
    });
}

/* ───────── 보관함: 연 → 월 → 일 ───────── */

async function renderArchive(year, month) {
  const token = ++state.routeToken;
  state.view = null;
  state.lastListHash = location.hash || "#archive";
  app.innerHTML = `${navTabs("archive")}<p class="muted center pad">보관함을 불러오는 중…</p>`;
  let years;
  try {
    years = indexYears(await cached("archiveIndex", () => api.getArchiveIndex()));
  } catch (e) {
    if (token !== state.routeToken) return;
    app.innerHTML = navTabs("archive");
    return loadErrorBox(e, "getArchiveIndex", () => renderArchive(year, month));
  }
  if (token !== state.routeToken) return;
  if (!years.length) {
    app.innerHTML = `${navTabs("archive")}<p class="empty">보관함이 아직 비어 있어요.</p>`;
    return;
  }
  const y = years.find((x) => x.year === year) || years[0];
  // 연도만 고르면 그해 가장 최근 달을 연다 (한 해 전체를 매번 읽지 않으려고)
  if (!month || !y.months.some((m) => m.month === month)) month = y.months[0].month;

  app.innerHTML = `
    ${navTabs("archive")}
    <div class="year-chips" role="group" aria-label="연도">
      ${years
        .map(
          (x) =>
            `<a class="btn small ${x.year === y.year ? "on" : "ghost"}" href="#archive/${x.year}">${x.year}년 <span class="muted">${x.total}</span></a>`
        )
        .join("")}
    </div>
    <div class="month-grid" role="group" aria-label="${y.year}년 월">
      ${y.months
        .map(
          (m) =>
            `<a class="month-cell ${m.month === month ? "on" : ""}" href="#archive/${m.month}">
              <b>${Number(m.month.slice(5))}월</b><span class="muted small">${m.count}편</span></a>`
        )
        .join("")}
    </div>
    <div class="bar">
      <h2 id="archTitle">${esc(fmtMonth(month))}</h2>
      <button class="btn small ghost" id="yearAll">${y.year}년 전체에서 찾기</button>
    </div>
    ${filterBar()}
    <div id="archList"><p class="muted">불러오는 중…</p></div>`;

  let list = [];
  const draw = () => ($("#archList").innerHTML = dayGroupsHtml(list));
  const load = async (fn, ctx) => {
    try {
      const rows = (await fn()).map(withDefaults);
      if (token !== state.routeToken) return false;
      list = rows;
      return true;
    } catch (e) {
      if (token === state.routeToken) $("#archList").innerHTML = `<p class="error">${esc(friendlyError(e, ctx))}</p>`;
      return false;
    }
  };
  if (!(await load(() => cached(`month:${month}`, () => api.listByMonth(month)), "listByMonth"))) return;
  draw();
  wireFilters(draw);
  const yearBtn = $("#yearAll");
  yearBtn.onclick = () =>
    busy(yearBtn, async () => {
      if (!(await load(() => cached(`year:${y.year}`, () => api.listByYear(y.year)), "listByYear"))) return;
      $("#archTitle").textContent = `${y.year}년 전체`;
      $$(".month-cell").forEach((c) => c.classList.remove("on"));
      yearBtn.hidden = true;
      draw();
    });
}

/* ───────── 사설 읽기·쓰기 ───────── */

async function renderEditorial(eid) {
  const token = ++state.routeToken;
  app.innerHTML = `<p class="muted center pad">사설을 불러오는 중…</p>`;
  let editorial, submission;
  try {
    [editorial, submission] = await Promise.all([
      cached(`ed:${eid}`, () => api.getEditorial(eid)),
      cached(`sub:${eid}`, () => api.getMySubmission(eid)),
    ]);
  } catch (e) {
    if (token !== state.routeToken) return;
    app.innerHTML = `<section class="card narrow"><p class="error">${esc(friendlyError(e, "getEditorial"))}</p>
      <a class="btn" href="#">목록으로</a></section>`;
    return;
  }
  if (token !== state.routeToken) return;
  if (!editorial) {
    app.innerHTML = `<section class="card narrow"><p>사설을 찾을 수 없어요.</p><a class="btn" href="#">목록으로</a></section>`;
    return;
  }

  editorial = withDefaults(editorial);
  const body = normalizeBody(editorial.body);
  const closed = !!(editorial.dueAt && editorial.dueAt.getTime() <= Date.now());
  // 활동(쓰기)은 배정된 반만. 다른 사설은 보관함에서 읽기만 한다.
  const activity = isMine(editorial);
  const locked = closed || !activity;
  const readingOnly = !activity && !submission; // 답안 칸 없이 읽기 화면만

  // 답안: 서버 제출본 < 이 기기 임시 저장본(더 최근이면)
  const empty = { highlights: [], claim: "", evidence: "", counter: "", counterEvidence: "", stance: "", reason: "" };
  let answer = { ...empty };
  let restoredDraft = false;
  if (submission) for (const k of Object.keys(empty)) answer[k] = submission[k] ?? empty[k];
  const draft = loadDraft(eid);
  const submittedAt = submission?.submittedAt?.getTime?.() ?? 0;
  if (draft && !locked && draft.savedAt > submittedAt) {
    for (const k of Object.keys(empty)) if (draft[k] !== undefined) answer[k] = draft[k];
    restoredDraft = true;
  }
  answer.highlights = validHighlights(answer.highlights, body);

  state.view = {
    eid,
    editorial,
    body,
    submission,
    answer,
    closed: locked,
    activity,
    step: submission ? (activity ? 5 : 4) : 1,
    pendingSel: null,
  };

  const notices = [];
  if (!activity)
    notices.push(
      submission
        ? "지금은 우리 반 활동 사설이 아니에요. 예전에 낸 내 답안을 볼 수 있어요."
        : "우리 반 활동으로 배정된 사설이 아니에요. 보관함에서 읽기만 할 수 있어요."
    );
  else if (closed) notices.push("마감된 사설이에요. 쓴 내용을 볼 수만 있어요.");

  app.innerHTML = `
    <nav class="crumb"><a href="${esc(state.lastListHash || "#")}">← 목록으로</a></nav>
    ${
      submission?.feedback
        ? `<aside class="feedback-box"><b>선생님 피드백</b><p>${esc(submission.feedback)}</p></aside>`
        : ""
    }
    ${notices.map((n) => `<p class="notice">${esc(n)}</p>`).join("")}
    <p class="notice ai-jump" id="aiJump" hidden></p>
    ${restoredDraft ? `<p class="notice" id="draftNotice">이 기기에 저장된 작성 중 내용을 불러왔어요. 아직 제출되지 않았을 수 있어요.</p>` : ""}
    <div class="split ${readingOnly ? "reading-only" : ""}">
      <article class="paper protected" aria-labelledby="edTitle">
        <header>
          <h1 id="edTitle">${esc(editorial.title)}</h1>
          ${sourceCardHtml(editorial)}
          <p class="copy-warning" role="note">이 자료는 ${esc(state.profile.school || "우리 학교")} 수업 목적으로만 제공돼요. 복사·캡처해서 다른 곳에 올리거나 나누면 안 돼요.</p>
        </header>
        <div class="hl-toolbar" role="toolbar" aria-label="본문 표시 도구">
          ${
            readingOnly
              ? `<span class="muted small" id="selHint">읽기 전용</span>`
              : `<span class="muted small" id="selHint">문장을 드래그해서 선택한 뒤 눌러요 →</span>
          <button class="btn hl-btn claim" data-type="claim" disabled>주장 표시</button>
          <button class="btn hl-btn evidence" data-type="evidence" disabled>근거 표시</button>`
          }
          ${editorial.original ? `<button class="btn small ghost" id="origToggle" aria-expanded="false">원문 보기</button>` : ""}
        </div>
        <div id="edBody" class="ed-body"></div>
        ${
          editorial.original
            ? `<section id="origBox" class="orig-box" hidden>
                <h2 class="small">원문 (${esc(LANGS[editorial.origLang])}) — 읽기 전용</h2>
                <div class="ed-body orig-body" lang="${editorial.origLang === "etc" ? "" : editorial.origLang}">
                  ${paragraphs(normalizeBody(editorial.original)).map((p) => `<p>${esc(p.text)}</p>`).join("")}
                </div>
              </section>`
            : ""
        }
        <p class="print-note">수업 자료 보호를 위해 본문은 인쇄되지 않아요.</p>
      </article>

      ${
        readingOnly
          ? `<aside class="work reading-aside">
              <h2>생각해 보기</h2>
              <ul class="think">
                <li>글쓴이가 가장 말하고 싶은 한 문장은 무엇인가요?</li>
                <li>그 주장을 뒷받침하는 근거는 충분한가요?</li>
                <li>다른 입장에서 보면 어떤 반론을 할 수 있을까요?</li>
              </ul>
              <div id="setLinksAside"></div>
            </aside>`
          : `<section class="work">
        <nav class="steps" role="tablist" aria-label="활동 단계">
          ${[
            [1, "표시"],
            [2, "주장·근거"],
            [3, "반론"],
            [4, "내 생각"],
            [5, "친구 생각"],
          ]
            .map(
              ([n, t]) =>
                `<button role="tab" class="step" data-step="${n}"><span class="num">${n}</span>${t}</button>`
            )
            .join("")}
        </nav>

        <div class="panel" data-panel="1">
          <h2>1. 주장과 근거 찾기</h2>
          <p class="help">글쓴이가 <b class="c-claim">말하고 싶은 것(주장)</b>과 그것을 <b class="c-evidence">뒷받침하는 내용(근거)</b>을 본문에서 찾아 색칠해요. 표시를 지우려면 색칠한 부분을 누르거나 아래 목록의 ✕를 눌러요.</p>
          <div id="hlList"></div>
          <div class="nav-btns"><button class="btn primary next" data-go="2">다음: 주장·근거 정리 →</button></div>
        </div>

        <div class="panel" data-panel="2">
          <h2>2. 주장과 근거 정리하기</h2>
          <div class="field">
            <label for="f-claim">글쓴이의 주장 <span class="muted small">— 한두 문장, 내 말로</span></label>
            <div class="quotes" data-quotes="claim"></div>
            <textarea id="f-claim" data-field="claim" rows="3" maxlength="${MAX_TEXT}"></textarea>
          </div>
          <div class="field">
            <label for="f-evidence">주장의 근거 <span class="muted small">— 글쓴이가 든 이유·사례·자료</span></label>
            <div class="quotes" data-quotes="evidence"></div>
            <textarea id="f-evidence" data-field="evidence" rows="5" maxlength="${MAX_TEXT}"></textarea>
          </div>
          <div class="nav-btns">
            <button class="btn ghost" data-go="1">← 이전</button>
            <button class="btn primary" data-go="3">다음: 반론 →</button>
          </div>
        </div>

        <div class="panel" data-panel="3">
          <h2>3. 반론 제기하기</h2>
          <p class="help">글쓴이와 다르게 볼 수 있는 점을 찾아요. 근거가 충분한가요? 빠진 관점이나 예외는 없나요? 다른 사람(입장)에게는 어떤 영향이 있을까요?</p>
          <div class="field">
            <label for="f-counter">나의 반론</label>
            <textarea id="f-counter" data-field="counter" rows="4" maxlength="${MAX_TEXT}"></textarea>
          </div>
          <div class="field">
            <label for="f-counterEvidence">반론의 근거 <span class="muted small">— 사례, 자료, 경험, 논리</span></label>
            <textarea id="f-counterEvidence" data-field="counterEvidence" rows="4" maxlength="${MAX_TEXT}"></textarea>
          </div>
          <div id="setLinksStep" class="set-step"></div>
          <div class="nav-btns">
            <button class="btn ghost" data-go="2">← 이전</button>
            <button class="btn primary" data-go="4">다음: 내 생각 →</button>
          </div>
        </div>

        <div class="panel" data-panel="4">
          <h2>4. 나의 생각</h2>
          <fieldset class="field stance" id="f-stance">
            <legend>사설의 주장에 대한 나의 입장</legend>
            ${Object.entries(STANCE)
              .map(
                ([v, t]) =>
                  `<label class="chip"><input type="radio" name="stance" value="${v}" data-field="stance" /> ${t}</label>`
              )
              .join("")}
          </fieldset>
          <div class="field">
            <label for="f-reason">그렇게 생각하는 이유와 근거</label>
            <textarea id="f-reason" data-field="reason" rows="6" maxlength="${MAX_TEXT}"></textarea>
          </div>
          <p class="error" id="submitErr" role="alert"></p>
          <div class="nav-btns">
            <button class="btn ghost" data-go="3">← 이전</button>
            <button class="btn primary" id="submitBtn">${submission ? "다시 제출하기" : "제출하기"}</button>
          </div>
          <p class="muted small" id="saveState"></p>
        </div>

        <div class="panel" data-panel="5">
          <h2>5. 친구들의 생각</h2>
          <div id="peers"></div>
        </div>
      </section>`
      }
    </div>
    <section id="aiBox" class="ai-box" hidden></section>`;

  renderBody();
  wireProtection();
  loadSetLinks(editorial);
  renderAiBox();
  if (readingOnly) return;
  renderHlList();
  fillFields();
  wireEditorial();
  showStep(state.view.step);
}

/* ───────── AI 분석 (선생님이 올림) ───────── */

/**
 * 답을 제출했거나 마감이 지나면 'AI 분석 보기'를 보여준다. 그 전에는 자물쇠 안내만.
 * 실제 내용은 누를 때 한 번 읽는다(읽기 1회, 기억해 두고 다시 쓰기). 서버 규칙도 같은 조건으로 막는다.
 */
function renderAiBox() {
  const v = state.view;
  const box = $("#aiBox");
  if (!box || !v?.editorial?.hasAnalysis) return;
  const e = v.editorial;
  const pastDue = !!(e.dueAt && e.dueAt.getTime() <= Date.now());
  const canSee = !!v.submission || pastDue;
  box.hidden = false;
  if (!canSee) {
    // 제출할 수 있는 학생에게만 안내. 마감도 없고 제출도 못 하는 학생에게는 볼 방법이 없으니 숨긴다
    if (v.activity && !v.closed) box.innerHTML = `<p class="ai-lock">🔒 <b>AI 분석</b> — 답을 제출하면 볼 수 있어요. 먼저 스스로 주장과 근거를 찾아보세요.</p>`;
    else if (e.dueAt) box.innerHTML = `<p class="ai-lock">🔒 <b>AI 분석</b> — 마감(${esc(fmtDate(e.dueAt))}) 뒤에 볼 수 있어요.</p>`;
    else box.hidden = true;
    return;
  }
  box.innerHTML = `
    <div class="ai-head"><h2>AI 분석</h2><button class="btn small" id="aiToggle" aria-expanded="false">AI 분석 보기</button></div>
    <div id="aiBody" hidden></div>`;
  // 본문이 길면 맨 아래 칸을 못 찾으니, 위쪽에도 바로 가는 버튼을 둔다
  const jump = $("#aiJump");
  if (jump) {
    jump.hidden = false;
    jump.innerHTML = `선생님이 올린 <b>AI 분석</b>을 볼 수 있어요. <button class="btn small" id="aiJumpBtn">AI 분석 보기 ↓</button>`;
    $("#aiJumpBtn").onclick = () => {
      box.scrollIntoView({ behavior: "smooth", block: "start" });
      if ($("#aiBody").hidden) $("#aiToggle").click();
    };
  }
  $("#aiToggle").onclick = async (ev) => {
    const btn = ev.currentTarget;
    const body = $("#aiBody");
    if (!body.hidden) {
      body.hidden = true;
      btn.textContent = "AI 분석 보기";
      btn.setAttribute("aria-expanded", "false");
      return;
    }
    const token = state.routeToken;
    await busy(btn, async () => {
      let text;
      try {
        text = await cached(`an:${v.eid}`, () => api.getAnalysis(v.eid));
      } catch (er) {
        if (token === state.routeToken) toast(friendlyError(er, "getAnalysis"), "error");
        return;
      }
      if (token !== state.routeToken) return;
      body.innerHTML = text
        ? `<p class="muted small">선생님이 올린 AI 분석이에요. 정답이 아니라 <b>하나의 해석</b>이니, 내가 찾은 주장·근거와 비교해 보세요. 다른 점이 있다면 왜 다른지 생각해 보는 것도 좋아요.</p>
           <div class="md">${mdToHtml(text)}</div>`
        : `<p class="muted">아직 준비 중이에요.</p>`;
      body.hidden = false;
      btn.textContent = "접기";
      btn.setAttribute("aria-expanded", "true");
    });
  };
}

function sourceCardHtml(e) {
  const link = safeUrl(e.sourceUrl);
  const translated = e.region !== "domestic" && (e.bodyKind === "translation" || e.bodyKind === "summary");
  const rows = [
    ["게재일", e.dateMissing ? `${fmtDay(e.day)} (등록일 기준)` : fmtDay(e.day)],
    ["출처", [e.source, e.author].filter(Boolean).join(" · ") || "—"],
    ["구분", `${REGIONS[e.region]} · 원문 ${LANGS[e.origLang]}`],
    ["본문", `${BODY_KINDS[e.bodyKind]}${translated ? " · 담당 교사" : ""}`],
  ];
  if (e.license) rows.push(["이용 근거", e.license]);
  if (isMine(e) && e.dueAt) rows.push(["마감", fmtDate(e.dueAt)]);
  return `
    <dl class="source-card">
      ${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}
      ${link ? `<div><dt>원문</dt><dd><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">원문 링크 열기</a></dd></div>` : ""}
      ${e.setName ? `<div class="set-row"><dt>비교 세트</dt><dd><b>${esc(e.setName)}</b><span id="setLinks"></span></dd></div>` : ""}
    </dl>`;
}

/** 같은 비교 세트의 다른 글 링크 */
async function loadSetLinks(e) {
  if (!e.setName) return;
  const token = state.routeToken;
  let list;
  try {
    list = (await cached(`set:${e.setName}`, () => api.listBySet(e.setName))).map(withDefaults).filter((x) => x.id !== e.id);
  } catch (err) {
    console.error("[listBySet]", err);
    return;
  }
  if (token !== state.routeToken || !list.length) return;
  list.sort((a, b) => (a.day < b.day ? 1 : -1));
  const html = list
    .map((x) => `<a class="set-link" href="#e/${esc(x.id)}"><span class="tag region-${x.region}">${REGIONS[x.region]}</span> ${esc(x.title)}</a>`)
    .join("");
  const top = $("#setLinks");
  if (top) top.innerHTML = html;
  const aside = $("#setLinksAside") || $("#setLinksStep");
  if (aside) aside.innerHTML = `<p class="small"><b>같은 세트의 다른 글</b> — 관점을 비교해 보세요.</p>${html}`;
}

/** 복제방지: 본문 복사·잘라내기·우클릭·끌어내기를 막는다. 드래그로 문장 선택(표시)은 그대로 된다. */
function wireProtection() {
  const paper = $(".paper.protected");
  if (!paper) return;
  const block = (ev) => {
    if (!ev.target.closest?.(".ed-body")) return;
    ev.preventDefault();
    toast("수업 자료라 복사할 수 없어요.");
  };
  paper.addEventListener("copy", block);
  paper.addEventListener("cut", block);
  paper.addEventListener("contextmenu", block);
  paper.addEventListener("dragstart", (ev) => ev.preventDefault());
  const t = $("#origToggle");
  if (t)
    t.onclick = () => {
      const box = $("#origBox");
      box.hidden = !box.hidden;
      t.setAttribute("aria-expanded", String(!box.hidden));
      t.textContent = box.hidden ? "원문 보기" : "원문 닫기";
      if (!box.hidden) box.scrollIntoView({ block: "nearest" });
    };
}

function renderBody() {
  const v = state.view;
  const html = paragraphs(v.body)
    .map((p) => {
      const inner = segments(p.start, p.end, v.answer.highlights)
        .map((s) => {
          const t = esc(v.body.slice(s.start, s.end));
          return s.type
            ? `<mark class="hl ${s.type}" data-index="${s.index}" title="${HL_TYPES[s.type]} — 눌러서 지우기">${t}</mark>`
            : t;
        })
        .join("");
      return `<p data-start="${p.start}">${inner}</p>`;
    })
    .join("");
  $("#edBody").innerHTML = html;
}

function renderHlList() {
  const v = state.view;
  const list = v.answer.highlights;
  const box = $("#hlList");
  if (!list.length) {
    box.innerHTML = `<p class="empty">아직 표시한 문장이 없어요.</p>`;
  } else {
    const count = (t) => list.filter((h) => h.type === t).length;
    box.innerHTML = `
      <p class="small">주장 <b>${count("claim")}</b>개 · 근거 <b>${count("evidence")}</b>개</p>
      <ul class="hl-items">
        ${list
          .map(
            (h, i) => `
          <li class="${h.type}">
            <span class="tag ${h.type}">${HL_TYPES[h.type]}</span>
            <span class="hl-text">${esc(h.text)}</span>
            ${v.closed ? "" : `<button class="icon-btn" data-remove="${i}" aria-label="이 표시 지우기">✕</button>`}
          </li>`
          )
          .join("")}
      </ul>`;
  }
  for (const t of ["claim", "evidence"]) {
    const q = $(`[data-quotes="${t}"]`);
    const items = list.filter((h) => h.type === t);
    q.innerHTML = items.length
      ? `<ul class="quote-list">${items.map((h) => `<li>“${esc(h.text)}”</li>`).join("")}</ul>`
      : `<p class="muted small">1단계에서 ${HL_TYPES[t]}을(를) 표시하면 여기에 모여요.</p>`;
  }
}

function fillFields() {
  const v = state.view;
  for (const el of $$("[data-field]")) {
    const k = el.dataset.field;
    if (el.type === "radio") el.checked = v.answer.stance === el.value;
    else el.value = v.answer[k] || "";
    if (v.closed) el.disabled = el.type === "radio" ? true : false;
    if (v.closed && el.tagName === "TEXTAREA") el.readOnly = true;
  }
  if (v.closed) {
    $("#submitBtn").disabled = true;
    $$(".hl-btn").forEach((b) => (b.hidden = true));
    $("#selHint").textContent = v.activity ? "마감되어 표시를 바꿀 수 없어요." : "읽기 전용";
  }
}

let draftTimer = null;
function scheduleDraft() {
  const v = state.view;
  if (!v || v.closed) return;
  clearTimeout(draftTimer);
  $("#saveState").textContent = "작성 중…";
  draftTimer = setTimeout(() => {
    const ok = saveDraftNow(v.eid, v.answer);
    const el = $("#saveState");
    if (el) el.textContent = ok ? "이 기기에 임시 저장됨 (아직 제출 전)" : "임시 저장을 못 했어요. 제출을 서둘러 주세요.";
  }, 600);
}

function wireEditorial() {
  const v = state.view;

  // 단계 이동
  $$(".step").forEach((b) => (b.onclick = () => showStep(Number(b.dataset.step))));
  $$("[data-go]").forEach((b) => (b.onclick = () => showStep(Number(b.dataset.go))));

  // 입력 → 답안 상태 + 임시 저장
  for (const el of $$("[data-field]")) {
    el.addEventListener(el.type === "radio" ? "change" : "input", () => {
      v.answer[el.dataset.field] = el.value;
      el.closest(".field")?.classList.remove("missing");
      scheduleDraft();
    });
  }

  // 본문 선택 추적: 터치 기기에서 버튼을 누르면 선택이 풀리므로 마지막 선택을 기억해 둔다
  document.onselectionchange = () => {
    if (!state.view || state.view.closed) return;
    const sel = document.getSelection();
    const bodyEl = $("#edBody");
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !bodyEl) {
      return; // 선택이 풀려도 pendingSel은 유지 (버튼 탭 직전 선택)
    }
    const r = sel.getRangeAt(0);
    if (!bodyEl.contains(r.startContainer) || !bodyEl.contains(r.endContainer)) return;
    const start = offsetIn(bodyEl, r.startContainer, r.startOffset);
    const end = offsetIn(bodyEl, r.endContainer, r.endOffset);
    if (start == null || end == null || start === end) return;
    state.view.pendingSel = { start, end };
    $$(".hl-btn").forEach((b) => (b.disabled = false));
    $("#selHint").textContent = "선택한 부분을 무엇으로 표시할까요?";
  };

  $$(".hl-btn").forEach((b) => {
    b.addEventListener("mousedown", (e) => e.preventDefault()); // 데스크톱에서 선택 유지
    b.onclick = () => {
      const sel = v.pendingSel;
      if (!sel) return toast("표시할 문장을 먼저 드래그해서 선택해 주세요.");
      const res = addHighlight(v.answer.highlights, { ...sel, type: b.dataset.type }, v.body);
      if (!res.ok) return toast(res.error, "error");
      v.answer.highlights = res.list;
      afterHighlightChange();
      toast(`${HL_TYPES[b.dataset.type]}(으)로 표시했어요.`);
    };
  });

  // 표시 지우기 (본문 클릭 / 목록 ✕)
  $("#edBody").onclick = (e) => {
    const m = e.target.closest("mark.hl");
    if (!m || v.closed) return;
    if (!document.getSelection().isCollapsed) return; // 드래그 중에는 무시
    const i = Number(m.dataset.index);
    const h = v.answer.highlights[i];
    if (h && confirm(`이 ${HL_TYPES[h.type]} 표시를 지울까요?\n\n“${h.text.slice(0, 60)}${h.text.length > 60 ? "…" : ""}”`)) {
      removeHighlight(i);
    }
  };
  $("#hlList").onclick = (e) => {
    const b = e.target.closest("[data-remove]");
    if (b) removeHighlight(Number(b.dataset.remove));
  };

  $("#submitBtn").onclick = (e) => busy(e.currentTarget, submit);
}

function removeHighlight(i) {
  const v = state.view;
  v.answer.highlights = v.answer.highlights.filter((_, j) => j !== i);
  afterHighlightChange();
}

function afterHighlightChange() {
  const v = state.view;
  v.pendingSel = null;
  document.getSelection()?.removeAllRanges();
  $$(".hl-btn").forEach((b) => (b.disabled = true));
  $("#selHint").textContent = "문장을 드래그해서 선택한 뒤 눌러요 →";
  renderBody();
  renderHlList();
  scheduleDraft();
}

/** 선택 지점(node, offset)을 본문 전체 기준 글자 위치로 바꾼다. */
function offsetIn(bodyEl, node, offset) {
  if (node === bodyEl) {
    const ps = [...bodyEl.children];
    if (offset >= ps.length) {
      const last = ps[ps.length - 1];
      return last ? Number(last.dataset.start) + last.textContent.length : 0;
    }
    return Number(ps[offset].dataset.start);
  }
  const el = node.nodeType === 1 ? node : node.parentElement;
  const p = el?.closest("p[data-start]");
  if (!p || !bodyEl.contains(p)) return null;
  const r = document.createRange();
  r.setStart(p, 0);
  r.setEnd(node, offset);
  return Number(p.dataset.start) + r.toString().length;
}

function showStep(n) {
  const v = state.view;
  if (n === 5 && !v.activity) {
    toast("친구들의 생각은 활동 배정 반에서만 볼 수 있어요.");
    n = 4;
  } else if (n === 5 && !v.submission) {
    toast("제출한 뒤에 친구들의 생각을 볼 수 있어요.");
    n = 4;
  }
  v.step = n;
  $$(".step").forEach((b) => {
    const on = Number(b.dataset.step) === n;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    if (Number(b.dataset.step) === 5) b.classList.toggle("locked", !v.submission || !v.activity);
  });
  $$(".panel").forEach((p) => (p.hidden = Number(p.dataset.panel) !== n));
  if (n === 5) loadPeers();
}

async function submit() {
  const v = state.view;
  const errEl = $("#submitErr");
  errEl.textContent = "";
  if (v.closed || (v.editorial.dueAt && v.editorial.dueAt.getTime() <= Date.now())) {
    errEl.textContent = "마감 시간이 지나서 제출할 수 없어요.";
    return;
  }
  // 앞뒤 공백 정리
  const a = { ...v.answer };
  for (const k of FIELDS) a[k] = String(a[k] || "").trim();

  const missing = FIELDS.filter((k) => !a[k]);
  $$(".field").forEach((f) => f.classList.remove("missing"));
  if (missing.length) {
    errEl.textContent = `아직 비어 있어요: ${missing.map((k) => FIELD_LABEL[k]).join(", ")}`;
    const first = missing[0];
    showStep(FIELD_STEP[first]);
    for (const k of missing) {
      const el = k === "stance" ? $("#f-stance") : $(`#f-${k}`)?.closest(".field");
      el?.classList.add("missing");
    }
    (first === "stance" ? $("#f-stance input") : $(`#f-${first}`))?.focus();
    // 4단계가 아니면 오류 문구가 안 보이므로 알림으로도 알린다
    toast(errEl.textContent, "error");
    return;
  }
  const tooLong = FIELDS.filter((k) => k !== "stance" && a[k].length > MAX_TEXT);
  if (tooLong.length) {
    errEl.textContent = `${tooLong.map((k) => FIELD_LABEL[k]).join(", ")}은(는) ${MAX_TEXT}자 이하로 써 주세요.`;
    return;
  }
  const hasClaim = a.highlights.some((h) => h.type === "claim");
  const hasEvidence = a.highlights.some((h) => h.type === "evidence");
  if ((!hasClaim || !hasEvidence) && !confirm("본문에 주장이나 근거 표시를 하지 않았어요. 그래도 제출할까요?")) {
    showStep(1);
    return;
  }

  // 같은 답안을 너무 빨리 다시 내지 않게 (보안 규칙에서도 10초 간격을 확인한다)
  const lastAt = v.submission?.submittedAt?.getTime?.() ?? 0;
  const wait = Math.ceil((lastAt + RESUBMIT_GAP_MS - Date.now()) / 1000);
  if (wait > 0) {
    errEl.textContent = `방금 제출했어요. ${wait}초 뒤에 다시 제출할 수 있어요.`;
    return;
  }
  try {
    await api.submitAnswer(v.eid, state.profile, a);
  } catch (e) {
    saveDraftNow(v.eid, v.answer); // 실패해도 쓴 내용은 남긴다
    errEl.textContent = friendlyError(e, "submitAnswer");
    return;
  }
  // 저장이 끝난 뒤에만 성공으로 표시
  clearDraft(v.eid);
  $("#draftNotice")?.remove();
  try {
    v.submission = await api.getMySubmission(v.eid);
  } catch (e) {
    console.warn("[getMySubmission after submit]", e);
    v.submission = { ...(v.submission || {}), ...a, submittedAt: new Date() };
  }
  put(`sub:${v.eid}`, v.submission); // 목록의 '제출함' 표시가 바로 반영되게
  renderAiBox(); // 제출했으니 AI 분석을 열 수 있다
  $("#submitBtn").textContent = "다시 제출하기";
  $("#saveState").textContent = "제출 완료. 마감 전까지 고쳐서 다시 제출할 수 있어요.";
  toast(v.editorial.hasAnalysis ? "제출했어요! 이제 친구들의 생각과 맨 아래 AI 분석을 볼 수 있어요." : "제출했어요! 이제 친구들의 생각을 볼 수 있어요.", "ok");
  showStep(5);
}

/* ───────── 친구 생각·댓글 ───────── */

async function loadPeers() {
  const v = state.view;
  const box = $("#peers");
  const token = state.routeToken;
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  let answers;
  try {
    answers = await api.listClassAnswers(v.eid, state.profile.classKey);
  } catch (e) {
    if (token !== state.routeToken) return;
    box.innerHTML = `<p class="error">${esc(friendlyError(e, "listClassAnswers"))}</p>`;
    return;
  }
  if (token !== state.routeToken) return;
  const me = state.user.uid;
  answers.sort((a, b) => (a.submittedAt?.getTime?.() ?? 0) - (b.submittedAt?.getTime?.() ?? 0));
  // 이름 대신 '친구 N'으로 부른다. 번호는 제출 순서.
  const labels = new Map();
  let n = 0;
  for (const a of answers) labels.set(a.id, a.id === me ? "나" : `친구 ${++n}`);
  v.peerLabels = labels;

  const counts = { agree: 0, disagree: 0, partial: 0 };
  answers.forEach((a) => counts[a.stance] !== undefined && counts[a.stance]++);

  box.innerHTML = `
    <p class="small">우리 반 ${answers.length}명 제출 ·
      ${Object.entries(STANCE)
        .map(([k, t]) => `<span class="tag stance-${k}">${t} ${counts[k]}</span>`)
        .join(" ")}
    </p>
    ${answers
      .map(
        (a) => `
      <article class="peer ${a.id === me ? "mine" : ""}" data-uid="${esc(a.id)}">
        <header><b>${esc(labels.get(a.id))}</b> <span class="tag stance-${esc(a.stance)}">${esc(STANCE[a.stance] || "")}</span></header>
        <dl>
          <dt>주장 정리</dt><dd>${esc(a.claim)}</dd>
          <dt>반론</dt><dd>${esc(a.counter)}</dd>
          <dt>반론의 근거</dt><dd>${esc(a.counterEvidence)}</dd>
          <dt>내 생각의 이유</dt><dd>${esc(a.reason)}</dd>
        </dl>
        <details class="comments" data-uid="${esc(a.id)}">
          <summary>댓글</summary>
          <div class="c-list"></div>
          ${
            v.closed
              ? ""
              : `<form class="c-form">
            <textarea maxlength="300" rows="2" placeholder="좋은 점이나 궁금한 점을 예의 있게 써 주세요 (300자)" aria-label="댓글"></textarea>
            <button class="btn small" type="submit">댓글 달기</button>
          </form>`
          }
        </details>
      </article>`
      )
      .join("")}`;

  $$("details.comments", box).forEach((d) => {
    d.addEventListener("toggle", () => {
      if (d.open && !d.dataset.loaded) loadComments(d);
    });
    const form = $(".c-form", d);
    if (form)
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const ta = $("textarea", form);
        const text = ta.value.trim();
        if (!text) return toast("댓글 내용을 써 주세요.");
        await busy($("button", form), async () => {
          try {
            await api.addComment(v.eid, d.dataset.uid, text);
            ta.value = "";
            await loadComments(d);
          } catch (e) {
            toast(friendlyError(e, "addComment"), "error");
          }
        });
      };
  });
}

async function loadComments(d) {
  const v = state.view;
  const list = $(".c-list", d);
  const answerUid = d.dataset.uid;
  list.innerHTML = `<p class="muted small">불러오는 중…</p>`;
  let comments;
  try {
    comments = await api.listComments(v.eid, answerUid);
  } catch (e) {
    list.innerHTML = `<p class="error small">${esc(friendlyError(e, "listComments"))}</p>`;
    return;
  }
  d.dataset.loaded = "1";
  const me = state.user.uid;
  $("summary", d).textContent = `댓글 ${comments.length}`;
  if (!comments.length) {
    list.innerHTML = `<p class="muted small">아직 댓글이 없어요.</p>`;
    return;
  }
  list.innerHTML = comments
    .map((c) => {
      const label =
        c.authorUid === me ? "나" : c.authorUid === answerUid ? "글쓴이" : v.peerLabels?.get(c.authorUid) || "친구";
      return `<div class="comment">
        <b>${esc(label)}</b> <span class="muted small">${esc(fmtDate(c.createdAt))}</span>
        ${c.authorUid === me ? `<button class="link-btn" data-del="${esc(c.id)}">지우기</button>` : ""}
        <p>${esc(c.text)}</p>
      </div>`;
    })
    .join("");
  list.onclick = async (e) => {
    const b = e.target.closest("[data-del]");
    if (!b || !confirm("내 댓글을 지울까요?")) return;
    try {
      await api.deleteComment(v.eid, answerUid, b.dataset.del);
      await loadComments(d);
    } catch (err) {
      toast(friendlyError(err, "deleteComment"), "error");
    }
  };
}
