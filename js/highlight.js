// 본문 하이라이트(주장·근거 표시) 계산 — DOM·서버와 무관한 순수 함수만 둔다.
// 위치(start, end)는 본문 전체 문자열 기준의 문자 위치다.

export const HL_TYPES = {
  claim: "주장",
  evidence: "근거",
};

export const MAX_HIGHLIGHTS = 40;

/** 줄바꿈을 통일하고 앞뒤 공백을 없앤다. 교사가 저장할 때와 학생 화면에서 같은 규칙을 쓴다. */
export function normalizeBody(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n").trim();
}

/** 본문을 줄 단위 문단으로 나눈다. 빈 줄은 건너뛰되 위치는 유지한다. */
export function paragraphs(body) {
  const result = [];
  let pos = 0;
  for (const line of body.split("\n")) {
    const start = pos;
    const end = pos + line.length;
    if (line.trim() !== "") result.push({ start, end, text: line });
    pos = end + 1; // 줄바꿈 문자 1개
  }
  return result;
}

/**
 * 새 표시를 추가한다. 앞뒤 공백은 잘라내고, 기존 표시와 겹치면 거부한다.
 * @returns {{ok:true, list:Array}|{ok:false, error:string}}
 */
export function addHighlight(list, sel, body) {
  if (!HL_TYPES[sel.type]) return { ok: false, error: "표시 종류가 올바르지 않아요." };
  let start = Math.max(0, Math.min(sel.start, sel.end));
  let end = Math.min(body.length, Math.max(sel.start, sel.end));
  while (start < end && /\s/.test(body[start])) start++;
  while (end > start && /\s/.test(body[end - 1])) end--;
  if (end - start < 2) return { ok: false, error: "표시할 문장을 먼저 드래그해서 선택해 주세요." };
  if (list.length >= MAX_HIGHLIGHTS) {
    return { ok: false, error: `표시는 ${MAX_HIGHLIGHTS}개까지 할 수 있어요.` };
  }
  const overlap = list.some((h) => start < h.end && h.start < end);
  if (overlap) return { ok: false, error: "이미 표시한 부분과 겹쳐요. 겹치는 표시를 먼저 지워 주세요." };
  const item = { start, end, type: sel.type, text: body.slice(start, end) };
  const next = [...list, item].sort((a, b) => a.start - b.start);
  return { ok: true, list: next };
}

/** 저장된 표시 중 본문과 맞지 않는 것(본문이 바뀐 경우)은 버린다. */
export function validHighlights(list, body) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (h) =>
        h &&
        HL_TYPES[h.type] &&
        Number.isInteger(h.start) &&
        Number.isInteger(h.end) &&
        h.start >= 0 &&
        h.end <= body.length &&
        h.start < h.end &&
        body.slice(h.start, h.end) === h.text
    )
    .sort((a, b) => a.start - b.start);
}

/**
 * 한 문단(범위 pStart~pEnd)을 표시 여부에 따라 조각으로 나눈다.
 * 여러 문단에 걸친 표시는 문단마다 잘라서 보여준다.
 * @returns {Array<{start:number,end:number,type:string|null,index:number}>}
 */
export function segments(pStart, pEnd, list) {
  const out = [];
  let cur = pStart;
  list.forEach((h, index) => {
    const s = Math.max(h.start, pStart);
    const e = Math.min(h.end, pEnd);
    if (s >= e) return;
    if (s > cur) out.push({ start: cur, end: s, type: null, index: -1 });
    out.push({ start: s, end: e, type: h.type, index });
    cur = e;
  });
  if (cur < pEnd) out.push({ start: cur, end: pEnd, type: null, index: -1 });
  return out;
}
