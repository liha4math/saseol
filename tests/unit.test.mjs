// 순수 함수 단위 테스트: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeBody, paragraphs, addHighlight, validHighlights, segments, MAX_HIGHLIGHTS } from "../js/highlight.js";
import { csvCell, toCsv, safeFileName } from "../js/csv.js";

const body = normalizeBody("  첫 문단입니다. 주장이 있다.\r\n\r\n둘째 문단, 근거가 있다.\n셋째.  ");

test("normalizeBody: CRLF 통일과 앞뒤 공백 제거", () => {
  assert.equal(body, "첫 문단입니다. 주장이 있다.\n\n둘째 문단, 근거가 있다.\n셋째.");
});

test("paragraphs: 빈 줄은 건너뛰고 위치는 본문 기준", () => {
  const ps = paragraphs(body);
  assert.equal(ps.length, 3);
  for (const p of ps) assert.equal(body.slice(p.start, p.end), p.text);
});

test("addHighlight: 앞뒤 공백을 잘라 저장", () => {
  const s = body.indexOf("주장");
  const r = addHighlight([], { start: s - 1, end: s + 7, type: "claim" }, body);
  assert.ok(r.ok);
  assert.equal(r.list[0].text, body.slice(r.list[0].start, r.list[0].end));
  assert.ok(!/^\s|\s$/.test(r.list[0].text));
});

test("addHighlight: 겹치면 거부, 빈 선택 거부, 잘못된 종류 거부", () => {
  const r1 = addHighlight([], { start: 0, end: 5, type: "claim" }, body);
  assert.ok(r1.ok);
  assert.equal(addHighlight(r1.list, { start: 3, end: 8, type: "evidence" }, body).ok, false);
  assert.equal(addHighlight([], { start: 4, end: 4, type: "claim" }, body).ok, false);
  assert.equal(addHighlight([], { start: 0, end: 5, type: "hack" }, body).ok, false);
});

test("addHighlight: 거꾸로 선택(끝→처음)도 처리, 범위 밖은 잘라냄", () => {
  const r = addHighlight([], { start: 9999, end: body.length - 3, type: "evidence" }, body);
  assert.ok(r.ok);
  assert.equal(r.list[0].end, body.length);
});

test("addHighlight: 최대 개수 제한", () => {
  const long = "가나 ".repeat(200);
  let list = [];
  for (let i = 0; i < MAX_HIGHLIGHTS; i++) list = addHighlight(list, { start: i * 3, end: i * 3 + 2, type: "claim" }, long).list;
  assert.equal(list.length, MAX_HIGHLIGHTS);
  assert.equal(addHighlight(list, { start: 300, end: 302, type: "claim" }, long).ok, false);
});

test("validHighlights: 본문과 다른 표시·이상한 값은 버린다", () => {
  const good = { start: 0, end: 3, type: "claim", text: body.slice(0, 3) };
  const out = validHighlights([good, { ...good, text: "다른글" }, null, { start: "0", end: 3, type: "claim", text: "x" }, { start: 0, end: 99999, type: "claim", text: "" }], body);
  assert.deepEqual(out, [good]);
  assert.deepEqual(validHighlights(undefined, body), []);
});

test("segments: 여러 문단에 걸친 표시를 문단별로 잘라 이어붙이면 원문과 같다", () => {
  const start = body.indexOf("있다.") ;
  const end = body.indexOf("근거") + 2;
  const list = addHighlight([], { start, end, type: "claim" }, body).list;
  for (const p of paragraphs(body)) {
    const segs = segments(p.start, p.end, list);
    assert.equal(segs.map((s) => body.slice(s.start, s.end)).join(""), p.text);
  }
  const p2 = paragraphs(body)[1];
  assert.ok(segments(p2.start, p2.end, list).some((s) => s.type === "claim"));
});

test("csvCell: 따옴표·쉼표·줄바꿈 감싸기, 수식 주입 방지", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("줄\n바꿈"), '"줄\n바꿈"');
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("-1"), "'-1");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(3), "3");
});

test("toCsv: BOM과 CRLF", () => {
  const s = toCsv(["a", "b"], [[1, "가"]]);
  assert.ok(s.startsWith("\uFEFF"));
  assert.equal(s, "\uFEFFa,b\r\n1,가");
});

test("safeFileName: 금지 문자 제거", () => {
  assert.equal(safeFileName('기후 "위기" & 우리/1-3'), "기후 위기  우리1-3".replace(/\s+/g, " "));
  assert.equal(safeFileName(""), "export");
});

/* ───────── 보관함(archive.js) ───────── */
import {
  isValidDateStr, dateStr, fmtDay, fmtMonth, withDefaults, groupByDay,
  buildArchiveIndex, sameIndex, indexYears, filterEditorials, groupTree } from "../js/archive.js";

test("isValidDateStr: 형식과 실제 날짜 모두 확인", () => {
  assert.ok(isValidDateStr("2026-12-18"));
  assert.ok(isValidDateStr("2024-02-29"));
  assert.equal(isValidDateStr("2026-02-29"), false);
  assert.equal(isValidDateStr("2026-13-01"), false);
  assert.equal(isValidDateStr("2026-1-01"), false);
  assert.equal(isValidDateStr(""), false);
  assert.equal(isValidDateStr(undefined), false);
});

test("dateStr·fmtDay·fmtMonth", () => {
  assert.equal(dateStr(new Date(2026, 11, 5)), "2026-12-05");
  assert.equal(dateStr(new Date("x")), "");
  assert.equal(fmtDay("2026-12-18"), "2026년 12월 18일 (금)");
  assert.equal(fmtDay("bad"), "날짜 없음");
  assert.equal(fmtMonth("2026-03"), "2026년 3월");
});

test("withDefaults: 예전 사설(새 항목 없음)은 국내·발췌·등록일로 보여준다", () => {
  const old = withDefaults({ id: "a", title: "t", body: "b", createdAt: new Date(2026, 10, 3) });
  assert.equal(old.region, "domestic");
  assert.equal(old.origLang, "ko");
  assert.equal(old.bodyKind, "excerpt");
  assert.equal(old.day, "2026-11-03");
  assert.equal(old.dateMissing, true);
  assert.deepEqual(old.classes, []);
  const cn = withDefaults({ region: "china", publishedOn: "2026-04-10", bodyKind: "hack" });
  assert.equal(cn.origLang, "etc");
  assert.equal(cn.bodyKind, "excerpt");
  assert.equal(cn.day, "2026-04-10");
  assert.equal(cn.dateMissing, false);
  assert.equal(withDefaults({ region: "mars" }).region, "domestic");
});

test("groupByDay: 최신 날짜 먼저, 같은 날 여러 편", () => {
  const g = groupByDay([
    { day: "2026-12-01", title: "나" },
    { day: "2026-12-18", title: "가" },
    { day: "2026-12-01", title: "가" },
  ]);
  assert.deepEqual(g.map((x) => x.day), ["2026-12-18", "2026-12-01"]);
  assert.deepEqual(g[1].items.map((x) => x.title), ["가", "나"]);
});

test("buildArchiveIndex: 공개 + 게재일 있는 사설만 월별로 센다", () => {
  const m = buildArchiveIndex([
    { published: true, publishedOn: "2026-12-01" },
    { published: true, publishedOn: "2026-12-18" },
    { published: true, publishedOn: "2025-03-02" },
    { published: false, publishedOn: "2026-12-05" },
    { published: true },
  ]);
  assert.deepEqual(m, { "2026-12": 2, "2025-03": 1 });
  assert.ok(sameIndex(m, { "2025-03": 1, "2026-12": 2 }));
  assert.equal(sameIndex(m, { "2026-12": 2 }), false);
  assert.equal(sameIndex({}, {}), true);
});

test("indexYears: 연도·월 최신순, 잘못된 키는 무시", () => {
  const y = indexYears({ "2025-03": 1, "2026-12": 2, "2026-01": 4, junk: 3, "2026-02": 0 });
  assert.deepEqual(y.map((x) => x.year), ["2026", "2025"]);
  assert.deepEqual(y[0].months.map((x) => x.month), ["2026-12", "2026-01"]);
  assert.equal(y[0].total, 6);
  assert.deepEqual(indexYears(undefined), []);
});

test("filterEditorials: 구분과 여러 검색어(모두 포함)", () => {
  const list = [
    { title: "AI 교육 확대", region: "china", body: "인공지능", source: "교육부" },
    { title: "전력망", region: "domestic", body: "AI 데이터센터", source: "전자신문" },
  ];
  assert.equal(filterEditorials(list, { region: "china" }).length, 1);
  assert.equal(filterEditorials(list, { q: "ai" }).length, 2);
  assert.equal(filterEditorials(list, { q: "ai 전자신문" }).length, 1);
  assert.equal(filterEditorials(list, { region: "overseas" }).length, 0);
  assert.equal(filterEditorials(list).length, 2);
});

/* ───────── 읽기 기억(cache.js) ───────── */
import { cached, invalidate, put } from "../js/cache.js";

test("cached: 시간 안에는 다시 부르지 않고, 지나면 다시 부른다", async () => {
  let calls = 0;
  let t = 1000;
  const now = () => t;
  const fn = async () => ++calls;
  assert.equal(await cached("k1", fn, 100, now), 1);
  assert.equal(await cached("k1", fn, 100, now), 1);
  t += 150;
  assert.equal(await cached("k1", fn, 100, now), 2);
});

test("cached: 동시에 두 번 불러도 한 번만 읽고, 실패는 기억하지 않는다", async () => {
  let calls = 0;
  const slow = () => new Promise((r) => setTimeout(() => r(++calls), 10));
  const [a, b] = await Promise.all([cached("k2", slow), cached("k2", slow)]);
  assert.equal(a, 1);
  assert.equal(b, 1);
  let fails = 0;
  await assert.rejects(cached("k3", async () => { fails++; throw new Error("x"); }));
  assert.equal(await cached("k3", async () => "ok"), "ok");
  assert.equal(fails, 1);
});

test("invalidate·put: 접두어로 지우고, 값을 직접 바꾼다", async () => {
  let n = 0;
  await cached("sub:a", async () => ++n);
  await cached("sub:b", async () => ++n);
  invalidate("sub:");
  assert.equal(await cached("sub:a", async () => "new"), "new");
  put("sub:a", "put");
  assert.equal(await cached("sub:a", async () => "never"), "put");
});

test("연·월·일 나무: 최신이 먼저, 날짜 없는 것은 따로", () => {
  const t = groupTree([
    { day: "2026-12-18", title: "나" },
    { day: "2026-12-18", title: "가" },
    { day: "2026-11-02", title: "다" },
    { day: "2025-03-01", title: "라" },
    { day: "", title: "마" },
    { day: "2026-02-30", title: "바" }, // 없는 날짜
  ]);
  assert.deepEqual(t.map((y) => [y.year, y.count]), [["2026", 3], ["2025", 1], ["", 2]]);
  assert.deepEqual(t[0].months.map((m) => [m.month, m.count]), [["2026-12", 2], ["2026-11", 1]]);
  assert.deepEqual(t[0].months[0].days[0].items.map((e) => e.title), ["가", "나"]);
  assert.deepEqual(groupTree([]), []);
});

import { mdToHtml } from "../js/markdown.js";

test("AI 분석 서식: 제목·목록·굵게·표·코드 블록", () => {
  const h = mdToHtml(
    "## 중심 주장\n\n**사람 투자**가 우선이다.\n둘째 줄\n\n- 근거 1\n- 근거 2\n\n1. 첫째\n2. 둘째\n\n| 근거 | 내용 |\n|---|---|\n| ① | 영국 243명 |\n| ② |\n\n---\n```\n[전제] → [결론]\n```"
  );
  assert.match(h, /<h4>중심 주장<\/h4>/);
  assert.match(h, /<p><strong>사람 투자<\/strong>가 우선이다\.<br>둘째 줄<\/p>/);
  assert.match(h, /<ul><li>근거 1<\/li><li>근거 2<\/li><\/ul>/);
  assert.match(h, /<ol><li>첫째<\/li><li>둘째<\/li><\/ol>/);
  assert.match(h, /<thead><tr><th>근거<\/th><th>내용<\/th><\/tr><\/thead><tbody><tr><td data-label="근거">①<\/td><td data-label="내용">영국 243명<\/td><\/tr><tr><td data-label="근거">②<\/td><td data-label="내용"><\/td><\/tr><\/tbody>/);
  assert.match(mdToHtml('| **종류** | a"b |\n|---|---|\n| x | y |'), /data-label="종류">x<\/td><td data-label="a&quot;b">y/); // 칸 이름은 서식 빼고 이스케이프
  assert.match(h, /<hr>/);
  assert.match(h, /<pre>\[전제\] → \[결론\]<\/pre>/);
  assert.match(mdToHtml("# 큰 제목"), /<h3>큰 제목<\/h3>/);
});

test("AI 분석 서식: HTML·링크·스크립트는 글자 그대로 (안전)", () => {
  const h = mdToHtml('<script>alert(1)</script>\n<img src=x onerror="alert(1)">\n[링크](javascript:alert(1))\n**<b>굵게</b>**\n| <i>x</i> |\n|---|\n| "q" |');
  assert.ok(!/<script|<img|<a |<b>|<i>/.test(h));
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /\[링크\]\(javascript:alert\(1\)\)/);
  assert.match(h, /<strong>&lt;b&gt;굵게&lt;\/b&gt;<\/strong>/);
  assert.match(h, /&quot;q&quot;/);
  assert.equal(mdToHtml(""), "");
  assert.equal(mdToHtml(null), "");
  assert.ok(mdToHtml("가".repeat(30000)).length < 21000);
});
