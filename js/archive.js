// 사설 보관함(연/월/일) 계산 — DOM·서버와 무관한 순수 함수만 둔다.
// 게재일은 'YYYY-MM-DD' 문자열(신문에 실린 날짜, 시간대와 무관)로 다룬다.

export const REGIONS = { domestic: "국내", china: "중국", overseas: "기타 해외" };
export const LANGS = { ko: "한국어", zh: "중국어", en: "영어", etc: "기타 언어" };
export const BODY_KINDS = { excerpt: "발췌", translation: "번역", summary: "교사 요약", full: "전문" };
export const LICENSE_PRESETS = [
  "수업 목적 이용(저작권법 제25조)",
  "저작권 보호 대상 아님(정부 문서)",
  "CC BY 4.0",
  "CC BY-ND 4.0",
  "CC BY-NC-ND 4.0",
  "퍼블릭 도메인",
];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 실제로 있는 날짜인지까지 확인한다 (2026-02-30 같은 값 거부). */
export function isValidDateStr(s) {
  const m = DATE_RE.exec(String(s ?? ""));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Date → 이 기기 시간대 기준 'YYYY-MM-DD' */
export function dateStr(d) {
  if (!(d instanceof Date) || isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function dateParts(s) {
  return { year: s.slice(0, 4), month: s.slice(0, 7) };
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/** '2026-12-18' → '2026년 12월 18일 (금)' */
export function fmtDay(s) {
  if (!isValidDateStr(s)) return "날짜 없음";
  const [y, m, d] = s.split("-").map(Number);
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}년 ${m}월 ${d}일 (${w})`;
}

/** '2026-12' → '2026년 12월' */
export function fmtMonth(ym) {
  const [y, m] = String(ym).split("-");
  return `${y}년 ${Number(m)}월`;
}

/**
 * 저장된 사설에 빠진 값을 채운다. 데이터는 바꾸지 않고 화면용 값만 만든다.
 * 게재일이 없는 예전 사설은 등록일로 대신 보여주고 dateMissing 표시를 단다.
 */
export function withDefaults(e) {
  const region = REGIONS[e.region] ? e.region : "domestic";
  const created = dateStr(e.createdAt);
  const has = isValidDateStr(e.publishedOn);
  return {
    ...e,
    region,
    origLang: LANGS[e.origLang] ? e.origLang : region === "domestic" ? "ko" : "etc",
    bodyKind: BODY_KINDS[e.bodyKind] ? e.bodyKind : "excerpt",
    original: e.original || "",
    author: e.author || "",
    license: e.license || "",
    setName: e.setName || "",
    classes: Array.isArray(e.classes) ? e.classes : [],
    day: has ? e.publishedOn : created,
    dateMissing: !has,
  };
}

/** 날짜(최신 먼저)별로 묶는다. 같은 날은 제목순. */
export function groupByDay(list) {
  const map = new Map();
  for (const e of list) {
    const k = e.day || "";
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(e);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, items]) => ({ day, items: items.sort((a, b) => String(a.title).localeCompare(String(b.title), "ko")) }));
}

/**
 * 연 → 월 → 일 나무 모양으로 묶는다 (최신이 먼저). 날짜가 없는 항목은 year ''에 모인다.
 * [{ year, count, months: [{ month: 'YYYY-MM', count, days: [{ day, items }] }] }]
 */
export function groupTree(list) {
  const years = new Map();
  for (const e of list) {
    const day = isValidDateStr(e.day) ? e.day : "";
    const y = day.slice(0, 4);
    const m = day.slice(0, 7);
    if (!years.has(y)) years.set(y, new Map());
    const months = years.get(y);
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(e);
  }
  const desc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  return [...years.keys()].sort(desc).map((year) => {
    const months = [...years.get(year).entries()].sort((a, b) => desc(a[0], b[0])).map(([month, items]) => ({ month, count: items.length, days: groupByDay(items) }));
    return { year, count: months.reduce((n, m) => n + m.count, 0), months };
  });
}

/** 공개된 사설에서 보관함 색인 { 'YYYY-MM': 편수 } 를 만든다. */
export function buildArchiveIndex(editorials) {
  const months = {};
  for (const e of editorials) {
    if (e.published !== true || !isValidDateStr(e.publishedOn)) continue;
    const m = e.publishedOn.slice(0, 7);
    months[m] = (months[m] || 0) + 1;
  }
  return months;
}

export function sameIndex(a, b) {
  const ka = Object.keys(a || {}).sort();
  const kb = Object.keys(b || {}).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}

/** 색인 → [{ year, total, months: [{ month, count }] }] (최신 먼저) */
export function indexYears(months) {
  const years = new Map();
  for (const [m, n] of Object.entries(months || {})) {
    if (!/^\d{4}-\d{2}$/.test(m) || !(n > 0)) continue;
    const y = m.slice(0, 4);
    if (!years.has(y)) years.set(y, []);
    years.get(y).push({ month: m, count: n });
  }
  return [...years.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([year, ms]) => ({
      year,
      total: ms.reduce((s, x) => s + x.count, 0),
      months: ms.sort((a, b) => b.month.localeCompare(a.month)),
    }));
}

/** 구분·검색어로 거른다. 검색은 제목·출처·필자·세트·본문에서 찾는다(대소문자 무시). */
export function filterEditorials(list, { region = "all", q = "" } = {}) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((e) => {
    if (region !== "all" && e.region !== region) return false;
    if (!words.length) return true;
    const hay = [e.title, e.source, e.author, e.setName, e.body].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
