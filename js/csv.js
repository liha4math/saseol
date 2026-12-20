// CSV 만들기 — 엑셀에서 한글이 깨지지 않게 BOM을 붙이고,
// =, +, -, @ 로 시작하는 칸은 엑셀이 수식으로 실행하지 않도록 앞에 ' 를 붙인다.

export function csvCell(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(header, rows) {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n");
}

/** 파일 이름에 쓸 수 없는 글자를 없앤다. */
export function safeFileName(s) {
  return String(s || "export").replace(/[\\/:*?"<>|#&'()]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "export";
}
