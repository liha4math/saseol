// 화면 사이를 오갈 때 같은 데이터를 다시 읽지 않도록 잠깐 기억해 둔다 (Firestore 읽기 횟수 절약).
// 메모리에만 두므로 새로고침하면 사라진다. 데이터를 바꾼 뒤에는 invalidate로 지운다.

export const TTL = 5 * 60 * 1000; // 5분

const store = new Map(); // key → { t, value }
const pending = new Map(); // key → Promise (같은 요청이 동시에 두 번 나가지 않게)

/** key로 기억된 값이 ttl 안이면 그대로 쓰고, 아니면 fn()을 불러 기억한다. 실패는 기억하지 않는다. */
export async function cached(key, fn, ttl = TTL, now = Date.now) {
  const hit = store.get(key);
  if (hit && now() - hit.t < ttl) return hit.value;
  if (pending.has(key)) return pending.get(key);
  const p = (async () => {
    try {
      const value = await fn();
      store.set(key, { t: now(), value });
      return value;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, p);
  return p;
}

/** key가 prefix로 시작하는 기억을 지운다. prefix를 비우면 전부 지운다. */
export function invalidate(prefix = "") {
  for (const k of [...store.keys()]) if (k.startsWith(prefix)) store.delete(k);
}

/** 기억된 값을 직접 바꾼다 (예: 제출 직후 새 제출본으로). */
export function put(key, value, now = Date.now) {
  store.set(key, { t: now(), value });
}
