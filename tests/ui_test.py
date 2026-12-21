"""화면 흐름 테스트 (Playwright + 가짜 백엔드 tests/mock-api.js).
실행: python3 tests/ui_test.py   (프로젝트 폴더에서)
실제 Firebase에는 접속하지 않는다. 보안 규칙은 tests/rules.test.mjs 에서 따로 확인한다.
"""
import functools
import http.server
import os
import sys
import threading
from datetime import datetime, timedelta

from playwright.sync_api import sync_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8765
BASE = f"http://localhost:{PORT}"
SHOTS = os.path.join(ROOT, "tests", "screenshots")
os.makedirs(SHOTS, exist_ok=True)
MOCK = open(os.path.join(ROOT, "tests", "mock-api.js"), encoding="utf-8").read()

BODY = """정부가 내년부터 고등학교 휴대전화 사용을 수업 시간에 전면 제한하겠다고 밝혔다.
우리는 이 결정이 학생의 학습권을 지키는 데 꼭 필요하다고 본다.

한 조사에 따르면 수업 중 알림을 받은 학생은 집중을 되찾는 데 평균 20분이 걸렸다.
또 휴대전화를 거둔 학교에서는 학생 간 대화가 눈에 띄게 늘었다는 보고도 있다.

물론 비상 연락이 필요한 경우가 있다. 학교는 이를 위한 별도 창구를 마련해야 한다."""

results = []
reads_log = []


def check(name, cond):
    results.append((name, bool(cond)))
    print(("  PASS " if cond else "  FAIL ") + name)


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    handler = functools.partial(Quiet, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def new_page(ctx, uid=None):
    page = ctx.new_page()
    page.on("dialog", lambda d: d.accept())
    page.on("pageerror", lambda e: results.append((f"JS 오류 없음: {e}", False)))
    if uid:
        page.add_init_script(f"sessionStorage.setItem('mockuid', '{uid}')")
    return page


def select_text(page, phrase):
    """본문에서 phrase 를 찾아 실제 사용자처럼 선택 영역을 만든다."""
    page.evaluate(
        """(phrase) => {
          const body = document.getElementById('edBody');
          const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            const i = n.data.indexOf(phrase);
            if (i >= 0) {
              const r = document.createRange();
              r.setStart(n, i); r.setEnd(n, i + phrase.length);
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              return;
            }
          }
          throw new Error('phrase not found: ' + phrase);
        }""",
        phrase,
    )
    page.wait_for_timeout(80)  # selectionchange 이벤트 대기


def join(page, name, number):
    page.goto(BASE + "/index.html")
    page.wait_for_selector("#start, #joinForm")
    if page.locator("#start").count():
        page.click("#start")
    page.wait_for_selector("#joinForm")
    page.fill("input[name=school]", "수일고")
    page.select_option("select[name=grade]", "1")
    page.fill("input[name=classNo]", "3")
    page.fill("input[name=number]", str(number))
    page.fill("input[name=name]", name)
    page.click("#joinForm button[type=submit]")
    page.wait_for_selector("text=승인을 기다리고 있어요")


def main():
    httpd = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1280, "height": 860}, accept_downloads=True)
        ctx.route("**/js/api.js", lambda r: r.fulfill(body=MOCK, content_type="text/javascript"))
        ctx.route("https://www.gstatic.com/**", lambda r: r.abort())

        # 0) 교사 명단 준비 (콘솔에서 teachers 문서를 만든 상태를 흉내)
        boot = new_page(ctx)
        boot.goto(BASE + "/index.html")
        boot.evaluate("""(() => {
          const old = new Date(Date.now() - 40*86400000).toISOString().slice(0,10);
          const c = (src, name, region, lang, kind, lic, title, url, d) => ({sourceId:src, sourceName:name, region, origLang:lang, bodyKind:kind,
            license:lic, title, url, publishedOn:d, publishedMonth:d.slice(0,7), status:'new', fetchedAt:new Date().toISOString()});
          localStorage.setItem('mockdb', JSON.stringify({teachers:{t1:{name:'교사'}},users:{},editorials:{},subs:{},answers:{},comments:{},
            candidates:{
              c1: {...c('etnews','전자신문','domestic','ko','excerpt','수업 목적 이용(저작권법 제25조)','D램 공급가 고점에도 대비해야','https://m.etnews.com/20261207000123','2026-12-07'), aiTask:'summary'},
              c2: {...c('moe','중국 교육부','china','zh','translation','저작권 보호 대상 아님(정부 문서)','教育部关于加强中小学体育工作的通知','http://www.moe.gov.cn/srcsite/A06/s3321/202612/t20261201_99.html','2026-12-01'),
                   titleKo:'교육부, 초·중학교 체육 강화 통지', summary:'핵심 주장: 학교 체육 시간을 늘려야 한다\\n· 매일 2시간 신체 활동'},
              c3: {...c('conversation','The Conversation','overseas','en','translation','CC BY-ND 4.0','Phones in class: what research says','https://theconversation.com/phones-in-class-123456','2026-12-15'),
                   titleKo:'수업 중 휴대전화, 연구는 무엇을 말하나', summary:'핵심 주장: 휴대전화 제한은 효과가 섞여 있다', translation:'연구자들은 수업 중 휴대전화 사용이 집중을 떨어뜨린다고 본다.\\n\\n다만 효과는 학교마다 다르다.'},
              c4: c('oecd','OECD Education and Skills Today','overseas','en','translation','수업 목적 이용(저작권법 제25조)','An old post','https://oecdedutoday.com/old-post/', old),
              c5: c('etnews','전자신문','domestic','ko','excerpt','수업 목적 이용(저작권법 제25조)','이미 올린 글','https://example.com/editorial','2026-12-18'),
            }}));
        })()""")
        boot.close()

        print("[등록 안 된 Google 계정] 교사 화면 로그인 → 즉시 로그아웃")
        x = new_page(ctx)
        x.add_init_script("sessionStorage.setItem('mockTeacherUid','x9'); sessionStorage.setItem('mockTeacherEmail','stranger@example.com')")
        x.goto(BASE + "/teacher.html")
        x.click("#login")
        x.wait_for_selector("#rejected")
        check("등록 안 된 계정 안내(이메일 표시)", "stranger@example.com" in x.inner_text("#rejected"))
        check("등록 안 된 계정은 로그아웃됨", x.evaluate("sessionStorage.getItem('mockuser')") == "null")
        check("교사 탭이 보이지 않음", x.locator(".tabs").count() == 0)
        x.click("#rejected summary")
        check("등록용 UID 표시", "x9" in x.inner_text("#rejected"))
        x.screenshot(path=f"{SHOTS}/t0_rejected.png")
        x.close()

        print("[교사] 사설 등록")
        t = new_page(ctx)
        t.goto(BASE + "/teacher.html")
        t.click("#login")
        t.wait_for_selector("#newEd")
        t.click("#newEd")
        t.click("#edForm button[type=submit]")
        check("빈 사설 저장 시 오류 안내", "제목을 입력" in t.inner_text("#edErr"))
        t.fill("input[name=title]", "수업 중 휴대전화 제한, 학습권을 위한 선택")
        t.fill("input[name=source]", "가상일보")
        t.fill("input[name=publishedOn]", "2026-12-18")
        t.fill("input[name=setName]", "AI와 배움")
        t.fill("input[name=sourceUrl]", "javascript:alert(1)")
        t.fill("textarea[name=body]", BODY)
        t.fill("input[name=extra]", "1-3, 9-9")
        t.check("input[name=published]")
        t.click("#edForm button[type=submit]")
        err = t.inner_text("#edErr")
        check("잘못된 링크·반 형식 거부", "http" in err and "9-9" in err)
        t.fill("input[name=sourceUrl]", "https://example.com/editorial")
        t.fill("input[name=extra]", "1-3")
        due = (datetime.now() + timedelta(days=2)).strftime("%Y-%m-%dT%H:%M")
        t.fill("input[name=dueAt]", due)
        t.click("#edForm button[type=submit]")
        t.wait_for_selector("text=수업 중 휴대전화 제한")
        check("사설 목록에 공개로 표시", t.locator("td >> text=공개").count() == 1)
        check("보관함 색인 생성 (2026-12: 1편)", t.evaluate("JSON.parse(localStorage.getItem('mockdb')).meta.archive.months['2026-12']") == 1)

        print("[교사] 중국 사설(번역·원문 병기·세트, 활동 반 없음) 등록")
        t.click("#newEd")
        t.fill("input[name=title]", "중국, 모든 학년에 AI 교육")
        t.fill("input[name=publishedOn]", "2025-11-03")
        t.select_option("select[name=region]", "china")
        check("구분을 중국으로 바꾸면 원문 언어가 중국어", t.input_value("select[name=origLang]") == "zh")
        t.fill("input[name=source]", "중국 교육부")
        t.select_option("select[name=bodyKind]", "full")
        t.fill("textarea[name=body]", "중국 정부는 모든 학교급에서 AI 교육을 해야 한다고 밝혔다.\n교사 연수도 늘린다.")
        t.fill("textarea[name=original]", "推进人工智能教育。")
        t.fill("input[name=setName]", "AI와 배움")
        t.check("input[name=published]")
        t.click("#edForm button[type=submit]")
        check("전문은 저작권 확인 체크 필요", "저작권 확인" in t.inner_text("#edErr"))
        t.check("input[name=fullOk]")
        t.click("#edForm button[type=submit]")
        t.locator("b", has_text="중국, 모든 학년에 AI 교육").wait_for()
        check("활동 반 없으면 '읽기만'", t.locator("td >> text=읽기만").count() == 1)

        print("[교사] 게재일 없는 예전 사설 채우기")
        t.evaluate("""() => { const db = JSON.parse(localStorage.getItem('mockdb'));
          db.editorials.old1 = {title:'예전 사설', source:'전자신문', sourceUrl:'', body:'예전 본문입니다.', classes:['1-3'],
            published:true, dueAt:null, createdAt:'2026-09-01T03:00:00.000Z', updatedAt:'2026-09-01T03:00:00.000Z'};
          localStorage.setItem('mockdb', JSON.stringify(db)); }""")
        t.click("#reloadEd")  # 다른 곳에서 바뀐 데이터는 '새로고침'으로 불러온다
        t.wait_for_selector("#fillDates")
        check("게재일 없음 안내", "1편" in t.inner_text(".notice"))
        t.click("#fillDates")
        t.wait_for_selector("text=사설 보관함 관리")
        t.wait_for_timeout(300)
        check("채운 뒤 안내 사라짐", t.locator("#fillDates").count() == 0)
        months = t.evaluate("JSON.parse(localStorage.getItem('mockdb')).meta.archive.months")
        check("색인: 2026-12·2026-09·2025-11", months == {"2026-12": 1, "2026-09": 1, "2025-11": 1})
        check("사설 관리 나무: 연(2026·2025)과 일 묶음",
              t.locator(".tree-year > summary", has_text="2026년").count() == 1
              and t.locator(".tree-year > summary", has_text="2025년").count() == 1
              and t.locator("tr.day-row", has_text="12월 18일").count() == 1)
        check("사설 관리 나무: 최신 달과 방금 저장한 달만 펼침",
              t.evaluate("document.querySelector('[data-k=\"m:2026-12\"]').open") is True
              and t.evaluate("document.querySelector('[data-k=\"m:2025-11\"]').open") is True
              and t.evaluate("document.querySelector('[data-k=\"m:2026-09\"]').open") is False)
        t.click("[data-k='m:2025-11'] > summary")
        t.click("[data-k='m:2026-09'] > summary")
        t.click("#reloadEd")
        t.wait_for_selector("[data-k='m:2025-11']")
        check("접고 편 상태는 다시 그려도 유지", t.evaluate("document.querySelector('[data-k=\"m:2025-11\"]').open") is False
              and t.evaluate("document.querySelector('[data-k=\"m:2026-09\"]').open") is True)
        t.screenshot(path=f"{SHOTS}/t1_editorials.png")

        print("[교사] 새 후보: 필터·가져오기·숨기기")
        t.click("button[data-tab=cands]")
        t.wait_for_selector(".cand")
        check("후보 5건 표시", t.locator(".cand").count() == 5)
        check("후보 배지 5", t.inner_text("#candBadge") == "5")
        check("이미 보관함에 있는 글 표시", t.locator(".cand", has_text="이미 올린 글").locator("text=이미 보관함에 있음").count() == 1)
        t.click("[data-cregion=china]")
        check("구분 필터: 중국 1건", t.locator(".cand").count() == 1)
        t.click("[data-cregion=all]")
        check("나무: 최신 달(12월) 펼침, 지난 달(11월) 접힘",
              t.evaluate("document.querySelector('[data-k=\"m:2026-12\"]').open") is True
              and t.evaluate("[...document.querySelectorAll('.tree-month')].filter(d => !d.open).length") >= 1)
        check("AI 요약·한국어 제목·원제 표시",
              t.locator(".cand", has_text="교육부, 초·중학교 체육 강화 통지").locator(".cand-sum", has_text="매일 2시간").count() == 1
              and "원제: 教育部" in t.inner_text(".cand:has-text('체육 강화')"))
        check("요약 대기 표시", t.locator(".cand", has_text="D램").locator("text=요약 준비 중").count() == 1)
        t.screenshot(path=f"{SHOTS}/t3a_candidates_ai.png", full_page=True)
        t.fill("#cq", "old post")
        t.wait_for_timeout(100)
        check("검색 중에는 모든 달을 펼침", t.locator(".cand", has_text="An old post").is_visible())
        t.fill("#cq", "")
        t.wait_for_timeout(100)
        check("검색을 지우면 다시 최신 달만", not t.locator(".cand", has_text="An old post").is_visible())
        r0 = t.evaluate("window.__mockReads")
        t.click("[data-tr=c2]")
        t.wait_for_selector(".cand:has-text('체육 강화') >> text=번역 대기 중")
        check("번역 요청 저장 (aiTask=translate)", t.evaluate("JSON.parse(localStorage.getItem('mockdb')).candidates.c2.aiTask") == "translate")
        check("번역 요청 뒤 목록을 다시 읽지 않음", t.evaluate("window.__mockReads") == r0)
        check("한국어 글에는 번역 요청 버튼 없음", t.locator(".cand", has_text="D램").locator("[data-tr]").count() == 0)
        t.click("[data-imp=c3]")
        t.wait_for_selector("#edForm")
        check("가져오기: AI 번역이 본문에, 한국어 제목, 안내",
              t.input_value("input[name=title]") == "수업 중 휴대전화, 연구는 무엇을 말하나"
              and t.input_value("textarea[name=body]").startswith("연구자들은")
              and "AI 번역" in t.inner_text("#edForm .notice"))
        check("가져오기: 제목·날짜·출처·링크 채움",
              t.input_value("input[name=publishedOn]") == "2026-12-15"
              and t.input_value("input[name=source]") == "The Conversation"
              and t.input_value("input[name=sourceUrl]") == "https://theconversation.com/phones-in-class-123456")
        check("가져오기: 구분·언어·본문 종류·이용 근거 채움",
              t.input_value("select[name=region]") == "overseas" and t.input_value("select[name=origLang]") == "en"
              and t.input_value("select[name=bodyKind]") == "translation" and t.input_value("input[name=license]") == "CC BY-ND 4.0")
        t.fill("input[name=title]", "수업 중 휴대전화, 연구는 무엇을 말하나")
        t.fill("textarea[name=body]", "연구자들은 수업 중 휴대전화 사용이 집중을 떨어뜨린다고 본다.")
        t.click("#edForm button[type=submit]")
        t.wait_for_selector(".cand")
        t.wait_for_timeout(200)
        check("가져온 후보는 목록에서 빠짐", t.locator(".cand").count() == 4)
        st = t.evaluate("JSON.parse(localStorage.getItem('mockdb')).candidates.c3")
        check("후보 상태 imported + 사설 id", st["status"] == "imported" and st["editorialId"].startswith("ed"))
        t.click("[data-dis=c1]")
        t.wait_for_timeout(200)
        check("숨기기", t.locator(".cand").count() == 3 and t.evaluate("JSON.parse(localStorage.getItem('mockdb')).candidates.c1.status") == "dismissed")
        t.click("#hideOld")
        t.wait_for_timeout(300)
        check("30일 지난 후보 숨기기", t.locator(".cand", has_text="An old post").count() == 0)
        t.screenshot(path=f"{SHOTS}/t3_candidates.png")
        t.click("button[data-tab=editorials]")
        t.wait_for_selector("#edTable")
        check("가져온 사설이 보관함 관리 목록에 (비공개)", t.locator("tr", has_text="수업 중 휴대전화, 연구는").locator("text=비공개").count() == 1)

        print("[교사] AI 분석: Gemini 초안 넣기·직접 쓰기·미리보기·저장")
        eid1 = t.evaluate("""() => Object.entries(JSON.parse(localStorage.getItem('mockdb')).editorials)
          .find(([, e]) => e.title.startsWith('수업 중 휴대전화 제한'))[0]""")
        t.evaluate("""(id) => { const db = JSON.parse(localStorage.getItem('mockdb')); db.analysisDrafts = db.analysisDrafts || {};
          db.analysisDrafts[id] = { status: 'done', draft: '## 중심 주장\\n**초안 주장입니다**', doneAt: new Date().toISOString() };
          localStorage.setItem('mockdb', JSON.stringify(db)); }""", eid1)
        t.fill("#tq", "학습권을 위한")
        r0 = t.evaluate("window.__mockReads")
        t.locator("tr", has_text="수업 중 휴대전화 제한").locator("[data-edit]").click()
        t.wait_for_selector("#anDraftState:has-text('초안 준비됨')")
        reads_log.append(("교사: 사설 수정 화면 열기 (제출 수·AI 분석 초안)", t.evaluate("window.__mockReads") - r0))
        check("초안 준비됨 + 넣기 버튼", t.is_visible("#anUseDraft"))
        t.click("#anUseDraft")
        check("초안이 분석 칸에", "초안 주장입니다" in t.input_value("textarea[name=analysis]"))
        ANALYSIS = "## 중심 주장\n**휴대전화 제한은 학습권을 지키는 선택이다.**\n\n## 근거\n| 근거 | 내용 | 종류 |\n|---|---|---|\n| ① | 평균 20분 | 통계 |\n\n- <script>alert(1)</script>"
        t.fill("textarea[name=analysis]", ANALYSIS)
        t.click("#anPreview")
        check("미리보기: 표·굵게, 스크립트는 글자로",
              t.locator("#anPreviewBox th", has_text="근거").count() == 1
              and t.locator("#anPreviewBox strong").count() == 1
              and "<script>" in t.inner_text("#anPreviewBox"))
        t.click("#edForm button[type=submit]")
        t.wait_for_selector("#edTable")
        t.wait_for_timeout(300)
        dbx = t.evaluate("JSON.parse(localStorage.getItem('mockdb'))")
        check("AI 분석 저장 + 사설에 hasAnalysis", "평균 20분" in dbx["analysis"][eid1]["text"] and dbx["editorials"][eid1]["hasAnalysis"] is True)
        t.fill("#tq", "학습권을 위한")
        check("사설 관리에 'AI 분석' 표시", t.locator("tr", has_text="수업 중 휴대전화 제한").locator(".tag.ai").count() == 1)
        t.fill("#tq", "연구는 무엇을")
        t.locator("tr", has_text="수업 중 휴대전화, 연구는").locator("[data-edit]").click()
        t.wait_for_selector("#anDraftState:has-text('초안 없음')")
        t.click("#anDraftReq")
        t.wait_for_selector("#anDraftState:has-text('초안 요청됨')")
        eid2 = t.evaluate("""() => Object.entries(JSON.parse(localStorage.getItem('mockdb')).editorials)
          .find(([, e]) => e.title.startsWith('수업 중 휴대전화, 연구는'))[0]""")
        check("Gemini 초안 요청 저장", t.evaluate(f"JSON.parse(localStorage.getItem('mockdb')).analysisDrafts['{eid2}'].status") == "requested")
        t.click("#back")
        t.wait_for_selector("#tq")
        t.fill("#tq", "")
        t.screenshot(path=f"{SHOTS}/t4_analysis.png")

        print("[읽기 횟수] 교사 화면 탭 이동은 다시 읽지 않음")
        r0 = t.evaluate("window.__mockReads")
        t.click("button[data-tab=users]")
        t.wait_for_selector(".seg")
        t.click("button[data-tab=editorials]")
        t.wait_for_selector("#edTable")
        r1 = t.evaluate("window.__mockReads")
        reads_log.append(("교사: 사설 관리 ↔ 가입 승인 탭 왕복", r1 - r0))
        check("교사 탭 왕복: 대기 명단만 읽음 (대기 0명 → 1건)", r1 - r0 <= 1)

        print("[학생 A] 가입 신청")
        a = new_page(ctx, "stuA")
        a.goto(BASE + "/index.html")
        a.click("#start")
        a.wait_for_selector("#joinForm")
        a.click("#joinForm button[type=submit]")
        check("빈 가입 신청 시 오류 안내", "확인해 주세요" in a.inner_text("#joinErr"))
        join(a, "김하늘", 7)
        b = new_page(ctx, "stuB")
        join(b, "이바다", 12)

        print("[교사] 승인")
        t.click("button[data-tab=users]")
        t.wait_for_selector("text=김하늘")
        check("대기 배지 2", t.inner_text("#pendingBadge") == "2")
        r0 = t.evaluate("window.__mockReads")
        t.click("#approveAll")
        t.wait_for_selector("text=해당하는 학생이 없어요")
        reads_log.append(("교사: 대기 학생 2명 모두 승인", t.evaluate("window.__mockReads") - r0))
        check("승인 뒤 전체 명단 다시 읽지 않음 (대기 확인 1건)", t.evaluate("window.__mockReads") - r0 <= 1)
        check("모두 승인 후 대기 0", "대기 0" in t.inner_text(".seg"))

        print("[학생 A] 읽고 표시하고 쓰기")
        a.evaluate("window.__mockReads = 0")
        a.click("#refresh")
        a.wait_for_selector(".ed-item")
        reads_log.append(("학생: 첫 화면 처음 열기 (사설 3편)", a.evaluate("window.__mockReads")))
        check("첫 화면에 '우리 반 활동'", "우리 반 활동" in a.inner_text(".mine-box"))
        check("최신 사설 3편 (날짜별)", a.locator("#latestList .ed-item").count() == 3)
        check("최신 사설 날짜 순서", a.locator(".day-head").first.inner_text().startswith("2026년 12월 18일"))
        a.click("[data-region=china]")
        check("구분 필터: 중국 1편", a.locator("#latestList .ed-item").count() == 1)
        a.click("[data-region=all]")
        a.fill("#q", "예전")
        a.wait_for_timeout(300)
        check("검색: '예전' 1편", a.locator("#latestList .ed-item").count() == 1)
        a.fill("#q", "")
        a.wait_for_timeout(300)
        a.screenshot(path=f"{SHOTS}/s0_home.png")
        r0 = a.evaluate("window.__mockReads")
        a.click(".mine-box .ed-item >> text=수업 중 휴대전화")
        a.wait_for_selector("#edBody p")
        reads_log.append(("학생: 사설 열기 (첫 방문)", a.evaluate("window.__mockReads") - r0))
        r0 = a.evaluate("window.__mockReads")
        a.click(".crumb a")
        a.wait_for_selector("#latestList .ed-item")
        a.click(".mine-box .ed-item >> text=수업 중 휴대전화")
        a.wait_for_selector("#edBody p")
        reads_log.append(("학생: 목록으로 돌아갔다가 같은 사설 다시 열기", a.evaluate("window.__mockReads") - r0))
        check("목록 왕복·같은 사설 다시 열기 읽기 0건", a.evaluate("window.__mockReads") - r0 == 0)
        check("출처 카드·원문 링크", a.locator(".source-card >> text=원문 링크 열기").count() == 1)
        check("경고 문구", "수업 목적으로만" in a.inner_text(".copy-warning"))
        check("세트의 다른 글 링크", a.locator("#setLinks .set-link").count() == 1)
        check("친구 생각 단계는 잠김", "locked" in (a.get_attribute(".step[data-step='5']", "class") or ""))
        check("제출 전에는 위쪽 바로가기 없음", a.is_hidden("#aiJump"))
        check("제출 전 AI 분석은 자물쇠 안내만", "답을 제출하면 볼 수 있어요" in a.inner_text("#aiBox") and a.locator("#aiToggle").count() == 0)
        select_text(a, "학생의 학습권을 지키는 데 꼭 필요하다")
        a.click(".hl-btn.claim")
        check("주장 표시 생성", a.locator("mark.hl.claim").count() == 1)
        select_text(a, "평균 20분이 걸렸다")
        a.click(".hl-btn.evidence")
        check("근거 표시 생성", a.locator("mark.hl.evidence").count() == 1)
        select_text(a, "20분")
        a.click(".hl-btn.claim")
        check("겹치는 표시는 거부", a.locator("mark.hl").count() == 2 and "겹쳐요" in a.inner_text("#toast"))
        a.screenshot(path=f"{SHOTS}/s1_highlight.png")

        a.click(".step[data-step='4']")
        a.click("#submitBtn")
        check("빈 칸 제출 시 2단계로 이동", not a.is_hidden(".panel[data-panel='2']"))
        check("빈 칸 강조", a.locator(".field.missing").count() >= 2)
        a.fill("#f-claim", "수업 중 휴대전화 제한은 학습권을 위해 필요하다.")
        a.fill("#f-evidence", "알림 후 집중 회복에 20분이 걸리고, 학생 간 대화가 늘었다.")
        a.click(".step[data-step='3']")
        a.fill("#f-counter", "일괄 제한은 학생 스스로 조절하는 힘을 기를 기회를 빼앗는다.")
        a.wait_for_timeout(800)  # 임시 저장 대기

        print("[학생 A] 새로고침 후 임시 저장 복원")
        a.reload()
        a.wait_for_selector("#edBody p")
        check("임시 저장 복원 안내", a.locator("text=작성 중 내용을 불러왔어요").count() == 1)
        check("표시도 복원", a.locator("mark.hl").count() == 2)
        a.click(".step[data-step='3']")
        check("반론 칸 복원", "스스로 조절" in a.input_value("#f-counter"))
        a.fill("#f-counterEvidence", "자기조절 교육을 한 학교에서 사용 시간이 줄었다는 사례가 있다.")
        a.click(".step[data-step='4']")
        a.check("input[name=stance][value=partial]")
        a.fill("#f-reason", "집중에는 도움이 되지만, 점진적으로 스스로 관리하게 하는 방식이 더 낫다.")

        print("[학생 A] 제출 실패 → 내용 보존")
        a.evaluate("localStorage.setItem('mockfail', JSON.stringify({submitAnswer:'unavailable'}))")
        a.click("#submitBtn")
        a.wait_for_timeout(300)
        check("네트워크 실패 안내", "인터넷 연결" in a.inner_text("#submitErr"))
        check("실패 후 작성 내용 유지", "점진적으로" in a.input_value("#f-reason"))
        a.evaluate("localStorage.removeItem('mockfail')")

        print("[학생 A] 제출 (두 번 클릭)")
        a.click("#submitBtn")
        a.click("#submitBtn", force=True, no_wait_after=True)
        a.wait_for_selector(".peer")
        check("제출 후 친구 생각 단계로 이동", not a.is_hidden(".panel[data-panel='5']"))
        check("내 답안 '나'로 표시", a.locator(".peer.mine b", has_text="나").count() == 1)
        subs = a.evaluate("Object.keys(JSON.parse(localStorage.getItem('mockdb')).subs).length")
        check("두 번 클릭해도 제출물 1개", subs == 1)
        check("제출 후 임시 저장 안내 사라짐", a.locator("#draftNotice").count() == 0)
        check("제출 뒤 위쪽에 'AI 분석 보기' 바로가기", a.is_visible("#aiJumpBtn"))
        r0 = a.evaluate("window.__mockReads")
        a.click("#aiJumpBtn")
        a.wait_for_selector("#aiBody .md table")
        reads_log.append(("학생: 제출 뒤 AI 분석 열기", a.evaluate("window.__mockReads") - r0))
        check("제출 뒤 AI 분석: 표·안내 문구, 스크립트 실행 안 됨",
              a.locator("#aiBody .md th", has_text="근거").count() == 1 and "하나의 해석" in a.inner_text("#aiBody")
              and "<script>" in a.inner_text("#aiBody"))
        a.click("#aiToggle")
        a.click("#aiToggle")
        check("다시 열어도 읽기 0건", a.evaluate("window.__mockReads") - r0 == 1)
        a.screenshot(path=f"{SHOTS}/s2b_analysis.png", full_page=True)
        a.screenshot(path=f"{SHOTS}/s2_peers.png")

        print("[학생 B] 제출 전 친구 글 막힘 → 제출 → 댓글")
        b.click("#refresh")
        b.wait_for_selector(".ed-item")
        b.click(".ed-item")
        b.wait_for_selector("#edBody p")
        b.click(".step[data-step='5']")
        check("제출 전 친구 생각 막힘", not b.is_hidden(".panel[data-panel='4']"))
        denied = b.evaluate(f"import('./js/api.js').then(m => m.getAnalysis('{eid1}')).then(() => 'read', e => e.code)")
        check("제출 전에는 AI 분석을 직접 읽어도 거부", denied == "permission-denied")
        b.click(".step[data-step='2']")
        b.fill("#f-claim", "휴대전화 제한이 필요하다.")
        b.fill("#f-evidence", "집중 회복에 20분이 걸린다.")
        b.click(".step[data-step='3']")
        b.fill("#f-counter", "비상 연락이 어렵다.")
        b.fill("#f-counterEvidence", "사고 때 부모와 바로 연락해야 한다.")
        b.click(".step[data-step='4']")
        b.check("input[name=stance][value=disagree]")
        b.fill("#f-reason", "안전이 먼저다.")
        b.click("#submitBtn")  # 표시 없음 → 확인창 수락
        b.wait_for_selector(".peer >> nth=1")
        check("B 화면에서 A는 '친구 1'", b.locator(".peer:not(.mine) b", has_text="친구 1").count() == 1)
        check("친구 답안에 이름이 없음", "김하늘" not in b.inner_text("#peers"))
        b.locator(".peer:not(.mine) summary").click()
        b.locator(".peer:not(.mine) .c-form textarea").fill("반론의 근거가 구체적이라 설득력 있어요!")
        b.locator(".peer:not(.mine) .c-form button").click()
        b.wait_for_selector("text=반론의 근거가 구체적이라")
        check("댓글 작성됨", b.locator(".comment").count() == 1)

        print("[학생 B] 보관함 연·월·일, 읽기 전용, 원문, 복제방지")
        b.goto(BASE + "/index.html#archive")
        b.wait_for_selector(".month-cell")
        check("연도 칩 2026·2025", b.locator(".year-chips a").count() == 2)
        check("2026년 기본은 최근 달(12월)", b.inner_text("#archTitle") == "2026년 12월")
        b.click("#yearAll")
        b.wait_for_timeout(300)
        check("2026년 전체: 2편", b.locator("#archList .ed-item").count() == 2)
        b.click(".year-chips a >> text=2025년")
        b.wait_for_selector("#archTitle >> text=2025년 11월")
        check("일 단위 묶음 제목", b.inner_text(".day-head") == "2025년 11월 3일 (월)")
        b.screenshot(path=f"{SHOTS}/s3_archive.png")
        b.click("#archList .ed-item")
        b.wait_for_selector("#edBody p")
        check("배정 안 된 사설은 읽기 전용 안내", "읽기만 할 수 있어요" in b.inner_text(".notice"))
        check("읽기 전용: 제출 버튼 없음", b.locator("#submitBtn").count() == 0)
        check("출처 카드: 전문·중국·중국어", "전문" in b.inner_text(".source-card") and "중국어" in b.inner_text(".source-card"))
        b.click("#origToggle")
        check("원문 보기", "推进人工智能教育" in b.inner_text("#origBox"))
        blocked = b.evaluate("""() => { const p = document.querySelector('#edBody p');
          const ev = new Event('copy', {bubbles:true, cancelable:true}); p.dispatchEvent(ev); return ev.defaultPrevented; }""")
        check("본문 복사 막힘", blocked)
        check("세트 링크(읽기 화면)", b.locator("#setLinksAside .set-link").count() == 1)
        b.screenshot(path=f"{SHOTS}/s4_readonly.png")

        print("[교사] 제출물·피드백·CSV")
        t.click("button[data-tab=subs]")
        t.wait_for_selector("#subTable tr[data-uid]")
        check("제출 2 / 2명", "제출 2 / 2명" in t.inner_text("#subTable"))
        t.click("#subTable tr[data-uid='stuA']")
        t.wait_for_selector("#cmts .comment, #cmts .muted:not(:has-text('불러오는'))")
        check("교사 화면 댓글에 작성자 실명", "이바다" in t.inner_text("#cmts"))
        t.fill("#fbText", "반론과 그 근거를 잘 연결했어요. 대안을 더 구체적으로 써 보세요.")
        t.click("#fbForm button")
        t.wait_for_timeout(300)
        t.screenshot(path=f"{SHOTS}/t2_subs.png")
        with t.expect_download() as dl:
            t.click("#csvBtn")
        path = dl.value.path()
        csv = open(path, encoding="utf-8").read()
        check("CSV: BOM·헤더·학생 2명", csv.startswith("\ufeff반,번호,이름") and "김하늘" in csv and "이바다" in csv)
        check("CSV: 표시한 문장 포함", "평균 20분이 걸렸다" in csv)
        check("CSV 파일 이름", dl.value.suggested_filename.endswith("1-3.csv"))

        print("[교사] 제출물 있는 사설은 본문 잠김·삭제 불가")
        t.click("button[data-tab=editorials]")
        t.click("[data-edit]")
        t.wait_for_selector("#edForm")
        check("본문 잠김", t.get_attribute("textarea[name=body]", "readonly") is not None)
        t.click("#delEd")
        t.wait_for_timeout(300)
        check("삭제 거부 안내", "삭제할 수 없어요" in t.inner_text("#toast"))
        t.click("#back")
        t.wait_for_selector("#tq")
        t.fill("#tq", "모든 학년에")  # 접힌 지난 연도도 검색하면 펼쳐진다
        t.locator("tr", has_text="중국, 모든 학년에 AI 교육").locator("[data-edit]").click()
        t.wait_for_selector("#delEd")
        t.click("#delEd")
        t.wait_for_selector("text=사설 보관함 관리")
        t.wait_for_timeout(400)
        check("제출물 없는 사설 삭제", t.locator("text=중국, 모든 학년에 AI 교육").count() == 0)
        months = t.evaluate("JSON.parse(localStorage.getItem('mockdb')).meta.archive.months")
        check("삭제 후 색인에서 2025-11 빠짐", "2025-11" not in months)

        print("[학생 A] 피드백 확인, 마감 후 읽기 전용")
        a.goto(BASE + "/index.html")
        a.wait_for_selector(".ed-item")
        check("목록에 '피드백 도착'", "피드백 도착" in a.inner_text(".ed-item"))
        a.click(".ed-item")
        a.wait_for_selector(".feedback-box")
        check("피드백 표시", "대안을 더 구체적으로" in a.inner_text(".feedback-box"))
        # 마감 지남으로 바꾸기
        a.evaluate("""() => { const db = JSON.parse(localStorage.getItem('mockdb'));
          for (const e of Object.values(db.editorials)) e.dueAt = new Date(Date.now() - 60000).toISOString();
          localStorage.setItem('mockdb', JSON.stringify(db)); }""")
        a.reload()
        a.wait_for_selector("#edBody p")
        check("마감 안내", a.locator("text=마감된 사설이에요").count() == 1)
        check("마감 후 제출 버튼 잠김", a.is_disabled("#submitBtn"))
        check("마감 후 표시 버튼 숨김", a.is_hidden(".hl-btn.claim"))

        print("[학생 A] 로그아웃 (경고 후)")
        a.evaluate("localStorage.setItem('saseol-draft:stuA:x', '{}'); localStorage.setItem('saseol-draft:other:x', '{}')")
        msgs = []
        a.on("dialog", lambda d: msgs.append(d.message))
        check("로그아웃 버튼 보임", a.is_visible("#logout"))
        a.click("#logout")
        a.wait_for_selector("#start")
        check("로그아웃 전 경고(다시 들어올 수 없음)", any("다시 들어올 수 없어요" in m for m in msgs))
        check("로그아웃 뒤 첫 화면·이름 사라짐", "김하늘" not in a.inner_text("#who"))
        check("내 임시 저장본만 지움",
              a.evaluate("localStorage.getItem('saseol-draft:stuA:x')") is None
              and a.evaluate("localStorage.getItem('saseol-draft:other:x')") is not None)

        print("[최신 사설 더 보기] 12편씩")
        b.evaluate("""() => { const db = JSON.parse(localStorage.getItem('mockdb'));
          for (let i = 1; i <= 14; i++) { const d = '2026-11-' + String(i).padStart(2,'0');
            db.editorials['bulk' + i] = {title:'추가 사설 ' + i, source:'전자신문', sourceUrl:'', body:'본문 ' + i, classes:[], published:true,
              dueAt:null, publishedOn:d, publishedMonth:'2026-11', publishedYear:'2026', region:'domestic', createdAt:'2026-11-20T00:00:00.000Z'}; }
          localStorage.setItem('mockdb', JSON.stringify(db)); }""")
        b.goto(BASE + "/index.html")
        b.reload()
        b.wait_for_selector("#latestList .ed-item")
        check("첫 화면은 12편", b.locator("#latestList .ed-item").count() == 12)
        check("'더 보기' 버튼 보임", b.is_visible("#moreLatest"))
        b.click("#moreLatest")
        b.wait_for_timeout(300)
        total = b.evaluate("Object.values(JSON.parse(localStorage.getItem('mockdb')).editorials).filter(e => e.published && e.publishedOn).length")
        check(f"더 보기 후 전체 {total}편", b.locator("#latestList .ed-item").count() == total)
        check("더 이상 없으면 버튼 숨김", b.is_hidden("#moreLatest"))
        titles = b.locator("#latestList .ed-title").all_inner_texts()
        check("더 보기 후 제목 중복 없음", len(titles) == len(set(titles)))

        print("[화면] 휴대폰 크기")
        m = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        m.route("**/js/api.js", lambda r: r.fulfill(body=MOCK, content_type="text/javascript"))
        mp = m.new_page()
        mp.goto(BASE + "/index.html")
        mp.screenshot(path=f"{SHOTS}/m0_landing.png")
        # 같은 데이터를 휴대폰 컨텍스트로 복사
        dbjson = a.evaluate("localStorage.getItem('mockdb')")
        mp.evaluate("(d) => { const db = JSON.parse(d); for (const e of Object.values(db.editorials)) e.dueAt = null; localStorage.setItem('mockdb', JSON.stringify(db)); sessionStorage.setItem('mockuser', JSON.stringify({uid:'stuA', isAnonymous:true})); }", dbjson)
        mp.reload()
        mp.wait_for_selector(".ed-item")
        mp.click(".ed-item")
        mp.wait_for_selector("#edBody p")
        mp.screenshot(path=f"{SHOTS}/m1_read.png", full_page=False)
        wide = mp.evaluate("""() => document.documentElement.scrollWidth > window.innerWidth + 1
            || [...document.querySelectorAll('.paper, .work, .hl-toolbar, #edBody')].some(el => el.getBoundingClientRect().right > window.innerWidth + 1)""")
        check("휴대폰에서 가로 스크롤·잘림 없음", not wide)
        mp.click("#aiToggle")
        mp.wait_for_selector("#aiBody .md table")
        mp.locator("#aiBox").scroll_into_view_if_needed()
        mp.screenshot(path=f"{SHOTS}/m2_analysis.png", full_page=True)
        ai_wide = mp.evaluate("""() => document.documentElement.scrollWidth > window.innerWidth + 1
            || [...document.querySelectorAll('#aiBox td, #aiBox pre')].some(el => el.getBoundingClientRect().right > window.innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)""")
        check("휴대폰: AI 분석 표·그림이 옆으로 넘치지 않음", not ai_wide)
        check("휴대폰: 표는 칸 이름이 붙은 카드로", mp.evaluate("getComputedStyle(document.querySelector('#aiBox thead')).display") == "none"
              and mp.evaluate("getComputedStyle(document.querySelector('#aiBox td:nth-child(2)'), '::before').content").strip('"') == "내용")
        mp.locator(".work").scroll_into_view_if_needed()
        mp.screenshot(path=f"{SHOTS}/m2_work.png", full_page=False)

        browser.close()
    httpd.shutdown()

    print("\n화면별 읽기 횟수 (가짜 백엔드 기준, 문서 수)")
    for name, n in reads_log:
        print(f"  {n:>4}  {name}")
    failed = [n for n, ok in results if not ok]
    print(f"\n결과: {len(results) - len(failed)}/{len(results)} 통과")
    for n in failed:
        print("  실패:", n)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
