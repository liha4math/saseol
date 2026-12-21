// AI 분석 글의 간단한 서식을 HTML로 바꾼다.
// 지원: # 제목, - / 1. 목록, **굵게**, `코드`, | 표 |, ``` 코드 블록 ```, --- 구분선, 빈 줄 = 문단
// 안전: 모든 글자를 먼저 이스케이프하고, 위 서식만 정해진 태그로 바꾼다. 링크·그림·HTML은 글자 그대로 보인다.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
}

// 휴대폰에서 표를 항목별 카드로 쌓을 때 칸 이름으로 쓴다 (서식 기호는 뺀다)
const plainLabel = (h) => String(h).replace(/\*\*|`/g, "").trim();

const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
const cells = (l) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

export function mdToHtml(src, { maxChars = 20000 } = {}) {
  const lines = String(src ?? "")
    .slice(0, maxChars)
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 코드 블록
    if (/^\s*```/.test(line)) {
      flush();
      const buf = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) buf.push(lines[i]);
      out.push(`<pre>${esc(buf.join("\n"))}</pre>`);
      continue;
    }
    // 표: 머리 행 + 구분 행
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && isTableRow(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      out.push(
        `<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${head.map((h, k) => `<td data-label="${esc(plainLabel(h))}">${inline(r[k] ?? "")}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`
      );
      continue;
    }
    const h = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      const level = Math.min(5, Math.max(3, h[1].length + 2)); // 페이지 제목보다 작게: # → h3
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      continue;
    }
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      flush();
      out.push("<hr>");
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/;
    const ol = /^\s*\d+[.)]\s+(.*)$/;
    if (ul.test(line) || ol.test(line)) {
      flush();
      const re = ul.test(line) ? ul : ol;
      const tag = re === ul ? "ul" : "ol";
      const items = [];
      for (; i < lines.length && re.test(lines[i]); i++) items.push(re.exec(lines[i])[1]);
      i--;
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}
