// 화면 공통 도우미: 이스케이프, 알림, 오류 메시지, 날짜 표시

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** http/https 주소만 링크로 허용한다 (javascript: 같은 주소 차단). */
export function safeUrl(u) {
  try {
    const url = new URL(String(u || ""));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

let toastTimer = null;
export function toast(msg, kind = "info") {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), kind === "error" ? 6000 : 3000);
}

/** 사용자에게 보여줄 쉬운 메시지. 원인 추적용 정보는 콘솔에 남긴다. */
export function friendlyError(e, context = "") {
  console.error(`[${context}]`, e?.code || "", e);
  const code = e?.code || "";
  if (code === "permission-denied") return "권한이 없어요. 승인 대기 중이거나, 마감이 지났거나, 대상 반이 아닐 수 있어요.";
  if (code === "unavailable" || code === "deadline-exceeded" || code === "auth/network-request-failed")
    return "인터넷 연결이 불안정해요. 잠시 후 다시 시도해 주세요. (쓰던 내용은 이 기기에 보관돼 있어요)";
  if (code === "resource-exhausted") return "오늘 사용할 수 있는 양을 넘었어요. 선생님께 알려 주세요.";
  if (code === "failed-precondition") return "데이터베이스 설정(색인)이 필요해요. 선생님께 알려 주세요.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "로그인 창이 닫혔어요.";
  if (code === "auth/popup-blocked") return "팝업이 차단됐어요. 브라우저에서 팝업을 허용해 주세요.";
  if (code === "auth/operation-not-allowed") return "Firebase 콘솔에서 이 로그인 방식이 켜져 있지 않아요.";
  if (code === "app/not-configured") return "Firebase 설정이 아직 없어요. README의 설정 방법을 따라 주세요.";
  return "문제가 생겼어요. 잠시 후 다시 시도해 주세요." + (code ? ` (${code})` : "");
}

export function fmtDate(d) {
  if (!(d instanceof Date) || isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtDateFull(d) {
  if (!(d instanceof Date) || isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const STANCE = { agree: "찬성", disagree: "반대", partial: "부분 찬성" };

/** 버튼을 잠근 채 작업을 실행한다 (중복 클릭 방지). */
export async function busy(btn, fn) {
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    btn.textContent = label;
  }
}
