// 후보 수집 파서 테스트 (네트워크 없이, 출처 페이지 모양을 흉내 낸 예시로)
// 실제 페이지 구조와 맞는지는 GitHub Actions '시험 실행'(dry_run)으로 확인한다.
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEtnews, parseMoe, parseFeed, parseConversation, parseOecd,
  textOf, toKstDate, recentOnly, cleanItems, absUrl,
} from "../scripts/sources.mjs";

test("textOf·absUrl·toKstDate", () => {
  assert.equal(textOf("<b>AI&amp;교육</b>  <![CDATA[ 확대 ]]>"), "AI&교육 확대");
  assert.equal(absUrl("/a/b?x=1&amp;y=2", "https://x.com/list"), "https://x.com/a/b?x=1&y=2");
  assert.equal(absUrl("javascript:alert(1)", "https://x.com"), "");
  assert.equal(toKstDate("2026-12-18T20:00:00Z"), "2026-12-19"); // 한국 시간으로 다음 날
  assert.equal(toKstDate("Mon, 14 Dec 2026 01:00:00 +0000"), "2026-12-14");
  assert.equal(toKstDate("nope"), "");
});

test("전자신문: [사설]만, 기사 번호에서 날짜", () => {
  const html = `
    <li><a href="https://m.etnews.com/20261207000123"><strong>[사설] D램 공급가 고점에도 대비해야</strong></a></li>
    <li><a href="/20261206000456?mc=m">[사설] 기술특례株, 선별 심사하라</a></li>
    <li><a href="https://m.etnews.com/20261205000789">[ET톡] 사이버 침해사고</a></li>
    <li><a href="https://m.etnews.com/news/section.html">[사설] 목록 링크</a></li>
    <li><a href="https://m.etnews.com/20261207000123">[사설] D램 공급가 고점에도 대비해야</a></li>`;
  const items = parseEtnews(html, "https://m.etnews.com/news/section.html?id1=11&id2=013");
  assert.deepEqual(items, [
    { title: "D램 공급가 고점에도 대비해야", url: "https://m.etnews.com/20261207000123", publishedOn: "2026-12-07" },
    { title: "기술특례株, 선별 심사하라", url: "https://m.etnews.com/20261206000456?mc=m", publishedOn: "2026-12-06" },
  ]);
});

test("중국 교육부: srcsite 문서 링크와 날짜", () => {
  const html = `
    <a href="/srcsite/A16/s3342/202604/t20260410_1433240.html" title="教育部等五部门关于印发《“人工智能+教育”行动计划》的通知">教育部等五部门关于印发…</a>
    <a href="http://www.moe.gov.cn/jyb_xwfb/gzdt_gzdt/202612/t20261215_1.html">新闻</a>
    <a href="./srcsite/A06/s3321/202612/t20261201_99.html">关于加强中小学体育工作的通知</a>`;
  const items = parseMoe(html, "http://www.moe.gov.cn/");
  assert.equal(items.length, 2);
  assert.equal(items[0].publishedOn, "2026-04-10");
  assert.match(items[0].title, /人工智能\+教育/);
  assert.equal(items[1].url, "http://www.moe.gov.cn/srcsite/A06/s3321/202612/t20261201_99.html");
});

test("Atom 피드 (The Conversation 형식)", () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title>Phones in class: what research says</title>
      <link rel="alternate" type="text/html" href="https://theconversation.com/phones-in-class-123456"/>
      <published>2026-12-15T11:00:00Z</published></entry>
    <entry><title type="html">AI tutors &amp; equity</title>
      <link href="https://theconversation.com/ai-tutors-234567"/><updated>2026-12-10T01:00:00Z</updated></entry>
  </feed>`;
  const items = parseConversation(xml, "https://theconversation.com/us/education/articles.atom");
  assert.deepEqual(items.map((x) => [x.title, x.publishedOn]), [
    ["Phones in class: what research says", "2026-12-15"],
    ["AI tutors & equity", "2026-12-10"],
  ]);
});

test("RSS 피드 (OECD 블로그, 워드프레스 형식)", () => {
  const rss = `<rss version="2.0"><channel><title>x</title>
    <item><title><![CDATA[What happened to Finnish education?]]></title>
      <link>https://oecdedutoday.com/what-happened-to-finnish-education/</link>
      <pubDate>Wed, 02 Dec 2026 09:00:00 +0000</pubDate></item>
  </channel></rss>`;
  const items = parseOecd(rss, "https://oecdedutoday.com/feed/");
  assert.deepEqual(items, [
    { title: "What happened to Finnish education?", url: "https://oecdedutoday.com/what-happened-to-finnish-education/", publishedOn: "2026-12-02" },
  ]);
});

test("피드가 없을 때 HTML 카드(<article> + <time>)로 대신", () => {
  const html = `<article><a href="/phones-in-class-123456">Phones in class: what research says</a>
    <time datetime="2026-12-15T11:00:00Z">Dec 15</time></article>
    <article><a href="/about">About</a></article>`;
  const items = parseConversation(html, "https://theconversation.com/us/education/articles");
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://theconversation.com/phones-in-class-123456");
});

test("cleanItems·recentOnly: 빈 값·중복 제거, 최근 n일만", () => {
  const items = cleanItems([
    { title: "a", url: "u1", publishedOn: "2026-12-18" },
    { title: "a", url: "u1", publishedOn: "2026-12-18" },
    { title: "", url: "u2", publishedOn: "2026-12-18" },
    { title: "c", url: "u3", publishedOn: "" },
    { title: "d", url: "u4", publishedOn: "2026-10-01" },
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual(recentOnly(items, 21, new Date("2026-12-20T00:00:00Z")).map((x) => x.url), ["u1"]);
});

test("파서는 엉뚱한 입력에도 오류 없이 빈 목록", () => {
  for (const p of [parseEtnews, parseMoe, parseFeed, parseConversation, parseOecd]) {
    assert.deepEqual(p("", "https://x.com"), []);
    assert.deepEqual(p("<html><body>없음</body></html>", "https://x.com"), []);
  }
});

test("전자신문 대체 경로: 구글 뉴스 RSS에서 [사설]만, 끝의 ' - 전자신문' 제거", () => {
  const rss = `<rss><channel>
    <item><title>[사설] D램 공급가 고점에도 대비해야 - 전자신문</title><link>https://news.google.com/rss/articles/abc?oc=5</link>
      <pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate></item>
    <item><title>[ET톡] 다른 칼럼 - 전자신문</title><link>https://news.google.com/rss/articles/def</link><pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate></item>
  </channel></rss>`;
  assert.deepEqual(parseEtnews(rss, "https://news.google.com/rss/search?q=x"), [
    { title: "D램 공급가 고점에도 대비해야", url: "https://news.google.com/rss/articles/abc?oc=5", publishedOn: "2026-12-07" },
  ]);
});
