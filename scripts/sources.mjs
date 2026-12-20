// 사설 후보 수집: 출처별 목록 페이지·피드에서 제목·날짜·링크를 뽑는다.
// 기사 본문 글자는 AI 요약·번역에 보낼 때만 뽑고, 원문 그대로 저장하지 않는다.
// 이 파일은 네트워크 없이 테스트할 수 있는 순수 함수(파싱)와 출처 설정만 둔다.

export const SOURCES = [
  {
    id: "etnews",
    name: "전자신문",
    region: "domestic",
    origLang: "ko",
    bodyKind: "excerpt",
    license: "수업 목적 이용(저작권법 제25조)",
    // 전자신문은 해외(GitHub 서버)에서 접속이 막혀 있어, 실패하면 구글 뉴스 RSS 검색 결과(제목·날짜·링크)로 대신한다.
    urls: [
      "https://m.etnews.com/news/section.html?id1=11&id2=013",
      "https://news.google.com/rss/search?q=%22%5B%EC%82%AC%EC%84%A4%5D%22+site:etnews.com+when:30d&hl=ko&gl=KR&ceid=KR:ko",
    ],
    parse: parseEtnews,
  },
  {
    id: "moe",
    name: "중국 교육부",
    region: "china",
    origLang: "zh",
    bodyKind: "translation",
    license: "저작권 보호 대상 아님(정부 문서)",
    urls: ["http://www.moe.gov.cn/", "http://www.moe.gov.cn/jyb_xxgk/s5743/s5744/"],
    parse: parseMoe,
  },
  {
    id: "conversation",
    name: "The Conversation",
    region: "overseas",
    origLang: "en",
    bodyKind: "translation",
    license: "CC BY-ND 4.0",
    urls: ["https://theconversation.com/us/education/articles.atom", "https://theconversation.com/us/education/articles"],
    parse: parseConversation,
  },
  {
    id: "oecd",
    name: "OECD Education and Skills Today",
    region: "overseas",
    origLang: "en",
    bodyKind: "translation",
    license: "수업 목적 이용(저작권법 제25조)",
    urls: ["https://oecdedutoday.com/feed/", "https://oecdedutoday.com/"],
    parse: parseOecd,
  },
];

/* ───────── 공통 도우미 ───────── */

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(s) {
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** 태그·CDATA를 걷어 내고 공백을 정리한 글자만 */
export function textOf(html) {
  return decodeEntities(
    String(html ?? "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]*>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function absUrl(href, base) {
  try {
    const u = new URL(decodeEntities(href), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

/** 날짜 문자열(ISO, RFC822 등) → 'YYYY-MM-DD' (한국 시간 기준). 실패하면 '' */
export function toKstDate(s) {
  const d = new Date(String(s ?? "").trim());
  if (isNaN(d)) return "";
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 10);
}

function ymd(y, m, d) {
  const s = `${y}-${m}-${d}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

/** 같은 링크는 한 번만, 제목·날짜가 없는 것은 버린다 */
export function cleanItems(items) {
  const seen = new Set();
  return items.filter((it) => {
    if (!it.url || !it.title || !it.publishedOn || seen.has(it.url)) return false;
    seen.add(it.url);
    return true;
  });
}

function anchors(html) {
  const out = [];
  const re = /<a\b([^>]*?)href\s*=\s*["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] + " " + m[3];
    const title = /title\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    out.push({ href: m[2], text: textOf(m[4]), titleAttr: title ? decodeEntities(title) : "" });
  }
  return out;
}

/* ───────── 출처별 파서 ───────── */

/** 전자신문 오피니언 목록: '[사설]'로 시작하는 링크. 기사 번호 앞 8자리가 날짜(YYYYMMDD).
 *  RSS(구글 뉴스 검색)로 받은 경우: 제목이 '[사설]'로 시작하는 항목만, 끝의 ' - 전자신문'은 뗀다. */
export function parseEtnews(html, base) {
  if (/<rss\b|<feed\b/i.test(html)) {
    return parseFeed(html, base)
      .filter((it) => /^\s*\[사설\]/.test(it.title))
      .map((it) => ({ ...it, title: it.title.replace(/^\s*\[사설\]\s*/, "").replace(/\s+-\s+(전자신문|etnews)\s*$/i, "").trim() }));
  }
  const items = [];
  for (const a of anchors(html)) {
    const title = a.text || a.titleAttr;
    if (!/^\s*\[사설\]/.test(title)) continue;
    const m = /\/(\d{8})(\d{6})(?:[/?#]|$)/.exec(a.href);
    if (!m) continue;
    const d = m[1];
    items.push({
      title: title.replace(/^\s*\[사설\]\s*/, "").trim(),
      url: absUrl(a.href, base),
      publishedOn: ymd(d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)),
    });
  }
  return cleanItems(items);
}

/** 중국 교육부: 정책 문서 링크 /srcsite/…/tYYYYMMDD_번호.html */
export function parseMoe(html, base) {
  const items = [];
  for (const a of anchors(html)) {
    const m = /\/srcsite\/[^"']*?t(\d{4})(\d{2})(\d{2})_\d+\.html/i.exec(a.href);
    if (!m) continue;
    const title = (a.titleAttr || a.text).trim();
    if (title.length < 4) continue;
    items.push({ title, url: absUrl(a.href, base), publishedOn: ymd(m[1], m[2], m[3]) });
  }
  return cleanItems(items);
}

/** RSS(<item>)·Atom(<entry>) 공통 */
export function parseFeed(xml, base) {
  const items = [];
  const blocks = String(xml).match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  for (const b of blocks) {
    const title = textOf(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(b)?.[1]);
    let link =
      /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(b)?.[1] ||
      /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(b)?.[1] ||
      textOf(/<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(b)?.[1]);
    const date =
      /<(published|pubDate|updated|dc:date)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(b)?.[2] || "";
    items.push({ title, url: absUrl(link, base), publishedOn: toKstDate(textOf(date)) });
  }
  return cleanItems(items);
}

/** HTML 목록에서 <article> 안의 링크·<time datetime> 짝을 찾는다 (피드가 없을 때 대신) */
export function parseArticleCards(html, base, hrefTest) {
  const items = [];
  const cards = String(html).match(/<article\b[\s\S]*?<\/article>/gi) || [];
  for (const c of cards) {
    const dt = /<time\b[^>]*datetime=["']([^"']+)["']/i.exec(c)?.[1];
    const a = anchors(c).find((x) => hrefTest(x.href) && (x.text || x.titleAttr).length > 8);
    if (!a || !dt) continue;
    items.push({ title: a.text || a.titleAttr, url: absUrl(a.href, base), publishedOn: toKstDate(dt) });
  }
  return cleanItems(items);
}

export function parseConversation(body, base) {
  if (/<feed\b|<rss\b/i.test(body)) return parseFeed(body, base);
  return parseArticleCards(body, base, (h) => /theconversation\.com\/[^/]+-\d+|^\/[a-z0-9-]+-\d{5,}/i.test(h));
}

export function parseOecd(body, base) {
  if (/<rss\b|<feed\b/i.test(body)) return parseFeed(body, base);
  return parseArticleCards(body, base, (h) => /oecdedutoday\.com\/[a-z0-9-]+\/?$/i.test(h));
}

/* ───────── 기사 본문 글자 뽑기 (AI 요약·번역에 보낼 용도. 저장하지 않음) ───────── */

const NOISE_TAGS = ["script", "style", "noscript", "svg", "nav", "header", "footer", "aside", "form", "button", "select", "figure", "iframe"];
const BOILER = /(copyright|all rights reserved|무단\s*전재|재배포\s*금지|cookie|subscribe|newsletter|版权所有|网站标识码|ICP备|related articles|sign up)/i;

/** HTML에서 본문으로 보이는 문단만 뽑는다. 못 찾으면 페이지 전체 글자(메뉴 포함)를 돌려준다. */
export function extractArticleText(html, maxChars = 20000) {
  let h = String(html ?? "");
  for (const t of NOISE_TAGS) h = h.replace(new RegExp(`<${t}\\b[\\s\\S]*?<\\/${t}>`, "gi"), " ");
  h = h.replace(/<!--[\s\S]*?-->/g, " ");
  // <article>이 있으면 가장 긴 것 안에서만 찾는다
  const arts = h.match(/<article\b[\s\S]*?<\/article>/gi) || [];
  const scope = arts.length ? arts.sort((a, b) => b.length - a.length)[0] : h;
  const paras = (scope.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [])
    .map((p) => textOf(p.replace(/<br\s*\/?>/gi, " ")))
    .filter((t) => t.length >= 25 && !BOILER.test(t));
  let text = paras.join("\n\n");
  let kind = "paragraphs";
  if (text.length < 200) {
    // 문단(<p>)을 안 쓰는 사이트: <br>을 줄바꿈으로 보고 전체 글자를 쓴다 (AI에게 메뉴는 무시하라고 알림)
    const body = /<body\b[\s\S]*<\/body>/i.exec(h)?.[0] || h;
    text = body
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h\d|tr)>/gi, "\n")
      .split("\n")
      .map((l) => textOf(l))
      .filter((l) => l.length >= 2)
      .join("\n");
    kind = "page";
  }
  const desc = decodeEntities(/<meta\b[^>]*(?:property|name)=["'](?:og:description|description)["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] || "").trim();
  return { text: text.slice(0, maxChars), kind, description: desc.slice(0, 500) };
}

/** 본문을 직접 읽을 수 없는 링크 (구글 뉴스 중계 주소 등) */
export function unreadableUrl(url) {
  return /^https?:\/\/news\.google\.com\//i.test(String(url));
}

/** 최근 days일 안의 글만 (오래된 글까지 매번 쓰지 않으려고) */
export function recentOnly(items, days, today = new Date()) {
  const from = toKstDate(new Date(today.getTime() - days * 86400000).toISOString());
  return items.filter((it) => it.publishedOn >= from);
}
