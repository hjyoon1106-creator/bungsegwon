// 봇이 게임을 대신 플레이해서 오류 없이 끝까지 이어지는지 확인한다. 실행: npm test
// 화면은 tests/out/ 에 저장된다.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const GAME = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const OUT = path.join(__dirname, 'out');
const SAVE_KEY = 'bungsegwon.save.v1';
const DAY_MS = 103000; // 하루는 100초(DUR). 끝난 화면까지 보려고 조금 더 돌린다.

// 게임이 쓰는 시계를 바꿔치기해서, advance(ms)를 부른 만큼만 시간이 흐르게 한다.
// 난수도 고정해서 매번 같은 결과가 나온다.
function fakeTime() {
  let now = 0, id = 0;
  const jobs = new Map();
  const add = (fn, ms, every) => { jobs.set(++id, { fn, at: now + Math.max(1, ms || 0), every }); return id; };
  window.setTimeout = (fn, ms) => add(fn, ms);
  window.setInterval = (fn, ms) => add(fn, ms, ms);
  window.requestAnimationFrame = fn => add(() => fn(now), 16);
  window.clearTimeout = window.clearInterval = i => { jobs.delete(i); };
  performance.now = () => now;
  window.advance = ms => {
    const end = now + ms;
    for (;;) {
      let key, job;
      for (const [k, j] of jobs) if (j.at <= end && (!job || j.at < job.at)) { key = k; job = j; }
      if (!job) { now = end; return; }
      now = job.at;
      if (job.every) job.at += job.every; else jobs.delete(key);
      job.fn();
    }
  };
  let s = 20261224;
  Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// 페이지 안에서 도는 봇. 금색이 되면 뒤집고 꺼내고, 주문보다 하나 더 얹어 건넨다.
function bot() {
  const $ = id => document.getElementById(id);
  const tap = el => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  const num = (text, re) => +((text.match(re) || [])[1] || 0);
  setInterval(() => {
    if (!$('ov').hidden) return;
    const orders = [...document.querySelectorAll('.cust.in:not(.happy):not(.angry)')].map(el => {
      const text = el.querySelector('.ord').textContent;
      const trait = el.querySelector('.trait')?.textContent || '';
      return { el, trait, red: num(text, /팥×(\d)/), cream: num(text, /슈×(\d)/), any: num(text.replace(/[팥슈]×\d/g, ''), /×(\d)/) };
    });

    // 건네기: 재고로 채울 수 있는 손님부터 한 번에 한 명
    const have = { red: +$('nR').textContent || 0, cream: +$('nC').textContent || 0 };
    for (const o of orders) {
      const give = { red: o.red, cream: o.cream };
      for (let i = 0; i < o.any + (o.trait === '덤 사양' ? 0 : 1); i++) {
        const onlyRed = o.trait.includes('팥'), onlyCream = o.trait.includes('슈');
        give[onlyRed || (!onlyCream && have.red > give.red) ? 'red' : 'cream']++;
      }
      if (give.red > have.red || give.cream > have.cream) continue;
      for (let i = 0; i < give.red; i++) tap($('trayR'));
      for (let i = 0; i < give.cream; i++) tap($('trayC'));
      tap(o.el);
      break;
    }

    // 굽기: 진열대가 넘치지 않을 만큼만 반죽을 붓는다
    const molds = [...document.querySelectorAll('.mold')];
    const baking = f => molds.filter(m => /^s[12]$/.test(m.dataset.st) && m.querySelector('.ftag').classList.contains(f)).length;
    const cap = num($('capR').textContent, /(\d+)/);
    const wantCream = orders.reduce((n, o) => n + o.cream, 0) + (orders.some(o => o.trait.includes('슈')) ? 1 : 0) - have.cream - baking('cream');
    const flavor = wantCream > 0 ? 'cream' : 'red', fill = $(flavor === 'cream' ? 'fC' : 'fR');
    let room = cap - have[flavor] - baking(flavor);
    if (!fill.classList.contains('on')) tap(fill);
    for (const m of molds) {
      if (m.dataset.st === 'smoke') tap(m);
      else if (m.dataset.z === 'good') tap(m);
      else if (m.dataset.st === 'empty' && room-- > 0) tap(m);
    }

    const cat = $('cat');
    if (!cat.hidden && !cat.classList.contains('mascot')) tap(cat);
  }, 150);
}

async function open(browser, name, save) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.addInitScript(fakeTime);
  if (save) await page.addInitScript(([key, data]) => localStorage.setItem(key, data), [SAVE_KEY, JSON.stringify(save)]);
  await page.goto(GAME);
  const wait = ms => page.evaluate(t => advance(t), ms);
  await wait(500);
  return {
    page,
    wait,
    act: a => page.tap(`[data-act=${a}]`),
    screen: () => page.innerText('#ov'),
    saved: () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), SAVE_KEY),
    shot: async label => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(OUT, `${name}-${label}.png`) }); },
    close: async () => { assert.deepEqual(errors, [], '페이지 오류'); await page.close(); },
  };
}

const won = text => +text.replace(/[^\d]/g, '');

const tests = {
  async '1일차: 터치로 굽기, 하루 장사, 상점, 2일차'(browser) {
    const g = await open(browser, 'day1');
    await g.shot('1-title');
    await g.act('start');
    assert.match(await g.screen(), /첫 장사/);
    await g.shot('2-intro');
    await g.act('go');
    for (const next of ['s1', 's2']) {
      await g.page.tap('#m0');
      assert.equal(await g.page.getAttribute('#m0', 'data-st'), next);
      await g.wait(3300);
      assert.equal(await g.page.getAttribute('#m0', 'data-z'), 'good');
    }
    await g.page.tap('#m0');
    assert.equal(await g.page.textContent('#nR'), '1', '꺼낸 붕어빵이 진열대에 놓인다');
    await g.page.tap('#trayR');
    assert.equal(await g.page.textContent('#nB'), '1', '봉투에 담긴다');
    await g.page.tap('#bag');
    assert.equal(await g.page.textContent('#nR'), '1', '봉투를 누르면 되돌아간다');

    await g.page.evaluate(bot);
    await g.wait(20000);
    await g.shot('3-play');
    await g.wait(DAY_MS);
    assert.match(await g.screen(), /영업 종료!/);
    await g.shot('4-result');
    await g.act('shop');
    await g.shot('5-shop');
    const before = won(await g.page.textContent('.wallet'));
    await g.page.tap('.buy:not([disabled])');
    assert.ok(won(await g.page.textContent('.wallet')) < before, '사면 지갑이 줄어든다');
    await g.act('next');
    assert.match(await g.screen(), /2일차/);
    assert.equal((await g.saved()).day, 2);
    await g.close();
  },

  async '3일차: 팥과 슈크림을 가리는 손님'(browser) {
    const g = await open(browser, 'day3', { v: 1, day: 3, money: 0, up: { mold: 1, tray: 1 } });
    await g.act('continue');
    await g.act('go');
    await g.page.evaluate(bot);
    await g.wait(20000);
    await g.shot('play');
    await g.wait(DAY_MS);
    assert.match(await g.screen(), /영업 종료!/);
    assert.equal((await g.saved()).day, 4);
    await g.close();
  },

  async '팥붕 진열대가 꽉 차도 슈붕은 꺼낼 수 있다'(browser) {
    const g = await open(browser, 'fulltray', { v: 1, day: 3, money: 0, up: { cat: 1 } });
    await g.act('continue');
    await g.act('go');
    const bake = async n => {
      for (let step = 0; step < 3; step++) {
        for (let i = 0; i < n; i++) await g.page.tap('#m' + i);
        if (step < 2) await g.wait(3900); // 불이 센 칸도 약한 칸도 금색인 시간
      }
    };
    await bake(6);
    await bake(2);
    assert.equal(await g.page.textContent('#nR'), '8');
    await g.page.tap('#fC');
    await bake(1);
    assert.equal(await g.page.textContent('#nC'), '1');
    await g.shot('play');
    await g.close();
  },

  async '7일차: 엔딩을 보고 8일차로'(browser) {
    const g = await open(browser, 'day7', { v: 1, day: 7, money: 0, up: { mold: 2, tray: 2, heater: 1 } });
    await g.act('continue');
    await g.shot('intro');
    await g.act('go');
    await g.page.evaluate(bot);
    await g.wait(30000);
    await g.shot('play');
    await g.wait(DAY_MS);
    await g.act('ending');
    assert.match(await g.screen(), /메리 크리스마스!/);
    await g.shot('ending');
    await g.act('shop');
    await g.act('next');
    assert.match(await g.screen(), /8일차/);
    await g.close();
  },

  async '손을 놓으면 실패하고 같은 날을 다시 한다'(browser) {
    const g = await open(browser, 'fail');
    await g.act('start');
    await g.act('go');
    await g.wait(DAY_MS);
    assert.match(await g.screen(), /일찍 문 닫자|조금 못 미쳤어요/);
    await g.shot('result');
    await g.act('retry');
    assert.match(await g.screen(), /1일차/);
    await g.close();
  },

  async '항목이 빠진 예전 저장도 이어진다'(browser) {
    const g = await open(browser, 'oldsave', { v: 1, day: 5, money: 1234 });
    assert.match(await g.screen(), /이어하기 · 5일차/);
    await g.act('continue');
    await g.act('go');
    await g.wait(3000);
    await g.close();
  },
};

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  const browser = await chromium.launch();
  let failed = 0;
  await Promise.all(Object.entries(tests).map(async ([name, run]) => {
    try { await run(browser); console.log('통과 ', name); }
    catch (e) { failed++; console.error('실패 ', name, '\n', e.message); }
  }));
  await browser.close();
  console.log(failed ? `${failed}개 실패` : '모두 통과', '· 화면은 tests/out/ 에 있어요');
  process.exitCode = failed ? 1 : 0;
})();
