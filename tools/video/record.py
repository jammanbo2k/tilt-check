"""TILT CHECK 사용 안내 영상 촬영 (v1.9: 주머니 모드, 브라켓 타입, mm 수정 안내)
- 앱(가상 센서)을 스튜디오 페이지의 iframe 안에서 구동
- 브라우저 시계를 멈추고 1/30초씩 진행하며 JPEG 프레임 촬영 (CSS 애니메이션도 같은 시간으로 맞춤)
사용: python3 record.py [check]   (check: 주요 순간만 저장)
"""
import asyncio, os, sys, shutil, datetime
from playwright.async_api import async_playwright

BASE = 'http://localhost:5173'
OUT = os.environ.get('VIDEO_OUT', '/home/claude/video2/frames')
CHECK = len(sys.argv) > 1 and sys.argv[1] == 'check'
FPS = 30


class Rec:
    def __init__(self, page, ctx):
        self.page, self.ctx = page, ctx
        self.t = 0.0  # 가상 시간 ms
        self.n = 0
        self.scene = None
        self.frame = None
        self.acc = 0.0

    async def app(self):
        if self.frame is None:
            self.frame = await (await self.page.query_selector('#app')).content_frame()
        return self.frame

    def start(self, name):
        self.scene = os.path.join(OUT, name)
        shutil.rmtree(self.scene, ignore_errors=True)
        os.makedirs(self.scene)
        self.n = 0

    async def tick(self, capture=True):
        self.acc += 1000 / FPS
        step = int(self.acc)
        self.acc -= step
        await self.ctx.clock.run_for(step)
        self.t += step
        f = await self.app()
        try:
            await f.evaluate("""(now) => { for (const a of document.getAnimations()) { if (a.__born === undefined) a.__born = now; a.pause(); a.currentTime = Math.max(0, now - a.__born); } }""", self.t)
        except Exception:
            pass
        if capture and not CHECK:
            self.n += 1
            await self.page.screenshot(path=f'{self.scene}/{self.n:05d}.jpg', type='jpeg', quality=92)

    async def snap(self, label):
        """check 모드: 이 순간을 저장"""
        if CHECK:
            await self.page.screenshot(path=f'{OUT}/check_{label}.jpg', type='jpeg', quality=92)

    async def hold(self, sec):
        for _ in range(int(sec * FPS)):
            await self.tick()

    async def until(self, js, max_sec=20, after=0.0):
        f = await self.app()
        for _ in range(int(max_sec * FPS)):
            if await f.evaluate(js):
                break
            await self.tick()
        else:
            raise RuntimeError('timeout: ' + js)
        await self.hold(after)

    async def box(self, selector):
        f = await self.app()
        el = f.locator(selector).first
        await el.evaluate("e => e.scrollIntoView({block: 'nearest'})")
        return el, await el.bounding_box()

    async def tap(self, selector, pre=0.35, post=0.3):
        el, b = await self.box(selector)
        x, y = b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
        n1 = int(pre * FPS)
        for i in range(n1):
            await self.page.evaluate('([x,y,s]) => studio.tap(x,y,s)', [x, y, 0.6 + 0.4 * (i + 1) / n1])
            await self.tick()
        await el.evaluate('e => e.click()')
        n2 = int(post * FPS)
        for i in range(n2):
            await self.page.evaluate('([x,y,s]) => studio.tap(x,y,s)', [x, y, 1 - 0.7 * (i + 1) / n2])
            await self.tick()
        await self.page.evaluate('() => studio.tap(0,0,0)')

    async def longpress(self, sec=1.8):
        """주머니 모드 해제: 원 위를 길게 누름 (포인터 이벤트 + 손가락 표시)"""
        f = await self.app()
        _, b = await self.box('.pk-ring')
        x, y = b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
        for i in range(6):
            await self.page.evaluate('([x,y,s]) => studio.tap(x,y,s)', [x, y, 0.6 + 0.4 * (i + 1) / 6])
            await self.tick()
        await f.evaluate("() => document.querySelector('.pocket').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true}))")
        for _ in range(int(sec * FPS)):
            await self.tick()
        await f.evaluate("() => { const p = document.querySelector('.pocket'); if (p) p.dispatchEvent(new PointerEvent('pointerup', {bubbles: true})); }")
        for i in range(8):
            await self.page.evaluate('([x,y,s]) => studio.tap(x,y,s)', [x, y, 1 - 0.7 * (i + 1) / 8])
            await self.tick()
        await self.page.evaluate('() => studio.tap(0,0,0)')

    async def type(self, selector, text, per=3):
        el, _ = await self.box(selector)
        for i in range(1, len(text) + 1):
            await el.evaluate('(e, v) => { e.value = v; e.dispatchEvent(new Event("input", {bubbles: true})); }', text[:i])
            for _ in range(per):
                await self.tick()

    async def sim(self, js):
        f = await self.app()
        await f.evaluate(f'() => {{ const s = window.__sim.state; {js}; window.__sim.sync(); }}')

    async def caption(self, when, step, title, body, chapter, title_card=False):
        await self.page.evaluate('(a) => studio.caption(...a)', [when, step, title, body, chapter, title_card])

    async def scroll_to(self, selector, sec=0.8, block='start'):
        f = await self.app()
        y0 = await f.evaluate('() => scrollY')
        y1 = await f.evaluate(f'(s) => {{ const e = document.querySelector(s); const r = e.getBoundingClientRect(); return Math.max(0, scrollY + r.top - 70); }}', selector)
        n = int(sec * FPS)
        for i in range(1, n + 1):
            p = i / n
            p = p * p * (3 - 2 * p)
            await f.evaluate('(y) => scrollTo(0, y)', y0 + (y1 - y0) * p)
            await self.tick()


async def main():
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--hide-scrollbars'])
        ctx = await b.new_context(viewport={'width': 1920, 'height': 1080}, device_scale_factor=1, color_scheme='light')
        t0 = datetime.datetime(2026, 12, 16, 9, 0, 0)
        await ctx.clock.install(time=t0)
        page = await ctx.new_page()
        await page.goto(f'{BASE}/studio.html')
        await ctx.clock.pause_at(t0 + datetime.timedelta(seconds=1))
        r = Rec(page, ctx)
        await page.evaluate("() => { document.getElementById('app').src = 'index.html?sim=1#/'; }")
        await page.wait_for_timeout(1500)
        r.frame = None
        f = await r.app()
        for _ in range(200):
            if await f.evaluate("() => !!document.querySelector('a.btn.primary.big')"):
                break
            await r.tick(capture=False)
            await page.wait_for_timeout(20)
        await f.evaluate("""() => { const st = document.createElement('style'); st.textContent = '#simpanel{display:none!important}.sim-badge{visibility:hidden!important}'; document.head.appendChild(st); }""")
        await r.sim("s.faceAX = 1; s.faceAY = -0.5; s.noiseDeg = 0.06; s.yawDeg = 0; s.pieceYawDeg = 0;")

        # S0 표지
        r.start('s00')
        await r.caption('사용 안내', '', 'TILT CHECK', '휴대폰 기울기 센서로 브라켓 수평판이<br>기준 부재와 평행한지 확인하고<br>맞출 양을 <em>mm</em>로 알려 줍니다', -1, True)
        for i in range(18):
            await page.evaluate('(a) => studio.fade(a)', 1 - (i + 1) / 18)
            await r.tick()
        await r.hold(3.4)
        await r.snap('s00')

        # S1 케이스 확인
        r.start('s01')
        await r.caption('처음 한 번', '1 / 11', '휴대폰 케이스 확인', '그립톡·카드지갑 케이스는 흔들려서 잴 수 없습니다.<br>얇고 평평한 케이스를 쓰거나 빼고 쓰세요.', 0)
        await r.hold(0.8)
        await r.tap('a.btn.primary.big')
        await r.until("() => !!document.querySelector('.cover-guide')", after=0.3)
        await r.scroll_to('.cover-guide', 0.6)
        await r.hold(3.4)
        await r.snap('s01')
        await r.tap('button.btn.primary.big')

        # S2 센서·측정자
        r.start('s02')
        await r.caption('처음 한 번', '2 / 11', '센서 켜기, 측정자 등록', '센서를 켜고 평평한 곳에 두면 방향을 스스로 확인합니다.<br>측정자 이름을 넣고 저장하세요.', 0)
        await r.hold(0.6)
        await r.tap('.gate button.btn.primary.big')
        await r.until("() => !!document.querySelector('label.field input') && document.body.innerText.includes('측정자 등록')", max_sec=10, after=0.5)
        await r.type('label.field input', '홍길동', per=5)
        await r.hold(0.6)
        await r.snap('s02')
        await r.tap('button.btn.primary.big')

        # S3 보정
        r.start('s03')
        await r.caption('하루 한 번', '3 / 11', '보정', '평판 위에 놓고 한 번, <em>같은 자리에서 180°</em> 돌려 한 번.<br>케이스 오차와 자이로를 함께 확인합니다.', 1)
        await r.until("() => document.body.innerText.includes('보정 ·')", after=1.0)
        await r.tap('button.btn.primary.big')
        await r.until("() => !!document.querySelector('.capture.done')", max_sec=12)
        await r.snap('s03a')
        await r.sim('s.yawDeg = 180')
        await r.until("() => document.body.innerText.includes('보정 결과')", max_sec=14, after=2.2)
        await r.snap('s03b')
        await r.tap('button:has-text("저장")')
        await r.sim('s.yawDeg = 0')
        await r.hold(0.4)

        # (촬영 안 함) 회사 표준 정렬: 휴대폰 왼쪽 변 → ② 수직판, 루트 = 오른쪽 변 — 현장 휴대폰 설정과 같게
        await f.evaluate("() => { location.hash = '#/settings'; }")
        for _ in range(30):
            await r.tick(capture=False)
        for sel in ['button.seg:has-text("왼쪽 변") >> nth=0', 'button.seg:has-text("오른쪽 변") >> nth=1', 'button:has-text("설정 저장")']:
            el, _ = await r.box(sel)
            await el.evaluate('e => e.click()')
            for _ in range(10):
                await r.tick(capture=False)
        await f.evaluate("() => { location.hash = '#/'; }")
        for _ in range(int(4 * FPS)):
            await r.tick(capture=False)
        await f.evaluate('() => scrollTo(0, 0)')

        # S4 작업 블록
        r.start('s04')
        await r.caption('블록마다', '4 / 11', '작업 블록 정하기', '호선과 블록 번호를 한 번만 입력합니다.<br>다른 블록으로 옮길 때만 바꾸세요.', 2)
        await r.until("() => !!document.querySelector('a.cta')", after=1.0)
        await r.tap('a.cta')
        await r.until("() => document.body.innerText.includes('이 블록으로 작업')", after=0.4)
        await r.type('.grid2f label.field:nth-of-type(1) input', '8123')
        await r.hold(0.2)
        await r.type('.grid2f label.field:nth-of-type(2) input', 'B12P')
        await r.hold(0.5)
        await r.tap('button.btn.primary.big')
        await r.until("() => !!document.querySelector('.plate-hero .ph-block')", after=1.6)
        await r.snap('s04')

        # S5 기준 측정 → 자동 주머니 모드
        r.start('s05')
        await r.caption('블록마다', '5 / 11', '기준 측정', 'STIFFENER의 <em>DECK 주판과 평행한 윗면</em>에<br>올려놓고 손을 떼면 자동으로 잽니다.<br>재고 나면 화면이 잠기는 주머니 모드가 됩니다.', 2)
        await r.sim('s.faceAX = 3; s.faceAY = 1.5; s.fineAX = 0; s.fineAY = 0; s.pieceYawDeg = 0')
        await r.hold(0.6)
        await f.evaluate('() => window.__sim.carry(2400, 0)')  # 올려놓는 동안 흔들림 → 측정 화면이 보이게
        await r.tap('a.cta')
        await r.hold(1.6)
        await r.snap('s05')
        await r.until("() => !!document.querySelector('.pocket')", max_sec=20, after=1.2)

        # S6 앱을 켠 채 이동
        r.start('s06')
        await r.caption('블록마다', '6 / 11', '풀지 말고 브라켓까지 이동', '기준을 재면 자동으로 잠깁니다. <em>정상 동작</em>입니다.<br>풀지 말고 앱을 켠 채 브라켓까지 들고 가세요.<br>휴대폰 방향을 이어받아 기준과 비교합니다.', 2)
        f2 = await r.app()
        await f2.evaluate('() => window.__sim.carry(4000, 64)')
        await r.sim('s.fineAX = 3.6; s.fineAY = 1.8')
        await r.hold(4.6)
        await r.snap('s06')

        # S7 잠금 해제, PIECE 번호, 측정
        r.start('s07')
        await r.caption('PIECE마다', '7 / 11', '잠금 풀고 PIECE 측정', '브라켓에 도착하면 <em>1.5초 길게</em> 눌러 잠금을 풉니다.<br>번호를 넣고, 휴대폰 <em>왼쪽 변(빨간 변)</em>을<br>② 수직판에 붙여 바깥쪽 칸에 놓습니다.', 3)
        await r.hold(0.4)
        await r.longpress(1.8)
        await r.until("() => !document.querySelector('.pocket') && !!document.querySelector('input.piece-input')", max_sec=5, after=0.4)
        await r.type('input.piece-input', 'T-001', per=4)
        await r.hold(0.4)
        await f.evaluate('() => window.__sim.carry(2800, 64)')  # 브라켓에 올려놓는 동안 흔들림
        await r.tap('.piece-entry button.btn.primary.big')
        await r.hold(2.0)
        await r.snap('s07')
        await r.until("() => !!document.querySelector('.verdict')", max_sec=20, after=0.2)

        # S8 결과와 브라켓 타입
        r.start('s08')
        await r.caption('PIECE마다', '8 / 11', '결과와 브라켓 타입', '허용 <em>3°</em>를 넘으면 수정 필요입니다.<br>PIECE마다 처음 한 번 브라켓 타입을 고릅니다.<br>T.BKT. 타워브라켓 · S.BKT. 지주브라켓', 3)
        await r.hold(3.0)
        await r.snap('s08a')
        await r.tap('.type-btn:has-text("T.BKT.")')
        await r.until("() => document.body.innerText.includes('맞추세요')", max_sec=6, after=1.6)
        await r.snap('s08b')

        # S9 mm 수정 안내
        r.start('s09')
        await r.caption('PIECE마다', '9 / 11', 'mm 수정 안내', '앞뒤 → 좌우 순서로 수평판 모서리를<br>몇 <em>mm</em> 올리고 내릴지 알려 줍니다.<br>그림은 각도를 2배로 과장해 보여 줍니다.', 3)
        await r.hold(2.4)
        await r.scroll_to('.guide-viewer', 1.0)
        await r.hold(3.0)
        await r.snap('s09a')
        await r.tap('.segbar button.seg:nth-child(2)')
        await r.hold(3.0)
        await r.snap('s09b')
        await r.scroll_to('.verdict', 0.8)

        # S10 실시간 맞춤 → 가용접 → 다시 측정 → 합격
        r.start('s10')
        await r.caption('PIECE마다', '10 / 11', '실시간 맞춤 후 가용접', '휴대폰을 올려 둔 채 맞추면 mm 숫자가 줄어듭니다.<br>초록색이 되면 그 자리에서 <em>가용접</em>하고<br>「가용접 후 다시 측정」을 누릅니다.', 3)
        await r.hold(0.4)
        await r.tap('.sticky-actions a.btn:nth-child(1)')
        await r.until("() => !!document.querySelector('.live-panel.adj')", max_sec=8, after=1.4)
        await r.snap('s10a')
        n = int(5.0 * FPS)
        for i in range(n):
            q = (i + 1) / n
            e = 1 - q * q * (3 - 2 * q)
            await r.sim(f's.fineAX = {3.6 * e + 0.03 * (1 - e)}; s.fineAY = {1.8 * e + 0.01 * (1 - e)}')
            await r.tick()
        await r.until("() => document.body.innerText.includes('가용접하세요')", max_sec=6, after=1.6)
        await r.snap('s10b')
        await r.tap('a:has-text("가용접 후 다시 측정")')
        await r.until("() => !!document.querySelector('.verdict.pass')", max_sec=20, after=1.2)
        await r.snap('s10c')

        # S11 합격 → 주머니 모드 → 다음 PIECE
        r.start('s11')
        await r.caption('PIECE마다', '11 / 11', '합격하면 다음 PIECE', '합격이면 3초 뒤 주머니 모드가 됩니다.<br>다음 브라켓에서 길게 눌러 풀고<br>「다음 번호로 바로 측정」을 누릅니다.', 3)
        await r.until("() => !!document.querySelector('.pocket')", max_sec=6, after=1.6)
        await r.snap('s11a')
        await r.longpress(1.8)
        await r.hold(0.6)
        await r.tap('.sticky-actions a.btn.primary')
        await r.until("() => !!document.querySelector('.next-chip')", after=1.4)
        await r.snap('s11b')
        await r.tap('.next-chip')
        await r.hold(2.0)

        # S12 정리
        r.start('s12')
        await f.evaluate("() => { location.hash = '#/'; }")
        await r.caption('정리', '', '기억할 것', '보정은 <em>하루 한 번</em><br>기준은 블록마다, <em>60분</em>이 지나면 다시<br>이동할 때는 앱을 켠 채 <em>주머니 모드</em><br>브라켓 타입은 PIECE마다 처음 한 번<br>기록은 기록 탭, 엑셀은 설정 탭에서', -1, True)
        await r.hold(6.0)
        await r.snap('s12')
        for i in range(24):
            await page.evaluate('(a) => studio.fade(a)', (i + 1) / 24)
            await r.tick()
        await b.close()


asyncio.run(main())
