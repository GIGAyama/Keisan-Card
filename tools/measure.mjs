#!/usr/bin/env node
/* =====================================================================
 *  実ブラウザで測る（GIGA Standard v5 §7）
 *  ---------------------------------------------------------------------
 *  読むだけでは分からないことが多すぎる。ここで測るのは次の6つ。
 *
 *    1. コントラスト     … 全画面を歩いて、比 4.5（大きな文字は 3.0）未満を数える
 *    2. タップ領域       … ::after ぶんも入れて 44px 未満を数える
 *    3. 横スクロール     … 320px 幅で はみ出していないか
 *       （1〜3 は 艦隊共通の scanPage。.claude/skills/giga-measure/scripts/inpage.mjs）
 *    4. CSP 違反・JS エラー
 *    5. Service Worker   … 登録されているか／初回に勝手にリロードしないか／
 *                          押すまで切りかわらないか／他アプリのキャッシュを消さないか
 *    6. オフライン       … 圏外で起動するか／offline.html が出るか
 *
 *  使い方：  npm run measure
 *  必要なもの：  npm i（optionalDependencies の playwright）
 *
 *  ⚠️ Google Fonts へは わざと出られないままで測る。
 *     学校のフィルタリングと まったく同じ状態になる（§7-4）。
 *     このアプリは 実行コードを CDN から取っていないので、
 *     その状態でも 画面が出るはずである。出なければ それが不具合。
 * ===================================================================== */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, writeSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPage } from '../.claude/skills/giga-measure/scripts/inpage.mjs';

// 既定は このリポジトリ。--root=… を付けると 別の場所を測れる。
//   「改修前は壊れていた」と書くなら、その commit を実際に取り出して
//   ビルドして 測ること（§7-6）。測っていない状態について 壊れていたと書かない。
const rootArg = process.argv.find((a) => a.startsWith('--root='));
const ROOT = rootArg
  ? rootArg.slice('--root='.length)
  : join(dirname(fileURLToPath(import.meta.url)), '..');
// PWA まわりの測定は このリポジトリのときだけ意味がある
const PWA_CHECKS = !rootArg;
// 本番と同じ「ドメイン直下」で配る。
// 独自ドメイン keisan-card.giga-school.com ではアプリがドメイン直下に置かれるので、
// ここを旧構成の '/Keisan-Card/' にすると、本番では 404 になるパスが
// 測定環境でだけ通り、壊れているのに「合格」と出る。
const BASE = '/';
const PORT = 8321;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP_URL = ORIGIN + BASE;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// 「新しい版が出た」ことにする つまみ。true にすると sw.js の中身が
// 1バイト変わるので、ブラウザから見て 別の Service Worker になる。
const state = { bumpVersion: false };

function serve() {
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
    if (!p.startsWith(BASE)) {
      res.writeHead(404).end('not found');
      return;
    }
    p = p.slice(BASE.length);
    if (p === '' || p.endsWith('/')) p += 'index.html';
    const abs = join(ROOT, normalize(p));
    if (!abs.startsWith(ROOT) || !existsSync(abs)) {
      res.writeHead(404).end('not found');
      return;
    }
    let body = await readFile(abs);
    if (state.bumpVersion && p === 'sw.js') body = Buffer.concat([body, Buffer.from('\n// 測定用の版ちがい\n')]);
    res.writeHead(200, {
      'content-type': MIME[extname(abs)] || 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(body);
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.listen(PORT);
  // ⚠️ 圏外は context.setOffline では作れない。
  //   Playwright の route（横取り）を入れていると、setOffline を
  //   すり抜けて 通信が成功してしまい、「圏外で起動した」という
  //   まちがった結果になる（実際に そう出た）。
  //   サーバーそのものを 止めるのが いちばん確実。
  server.stop = () =>
    new Promise((r) => {
      for (const s of sockets) s.destroy();
      server.close(r);
    });
  return server;
}

/* --- ブラウザの中で走らせる測定 -------------------------------------
 *  コントラスト・タップ領域・横へのはみ出しは、艦隊共通の scanPage
 *  （.claude/skills/giga-measure/scripts/inpage.mjs）で測る。
 *  以前は ここに手書きの測定コードがあり、キャンバスで読んだ色を
 *  「アルファで割って」いた。getImageData の値は もう割られているので
 *  2 度割りになり、半透明の地が 実際より明るく出て、比が 実際より高く
 *  （合格に見えるように）出る。グラデーションの地も 灰色 1 色と みなしていた。
 *  同じ測り方を 10 本が べつべつに持つと、直しが どれか 1 本にしか届かない。
 *  ⚠️ inpage.mjs は 正本の写し。直すときは 正本（GIGAyama.github.io/standards/skills/）を直す。 */

// §2-9 の 44px。quality.config.json に measure.tapMinPx が無いので、これまでの値のまま。
const TAP_MIN_PX = 44;

/* --- ここから本体 ---------------------------------------------------- */
const server = serve();
const { chromium } = await import('playwright');
const EXE = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch(existsSync(EXE) ? { executablePath: EXE } : {});

// 進み具合は そのつど 書き出す（まとめ書きされると、動いているのか
// 止まっているのか 分からなくなる）
const step_log = (m) => writeSync(1, m + '\n');

const problems = { contrast: [], tap: [], csp: [], jsError: [], overflow: [], pwa: [] };
const seen = new Set();
const note = (list, key, item) => {
  const k = key + JSON.stringify(item);
  if (seen.has(k)) return;
  seen.add(k);
  list.push(item);
};

/** 学校のフィルタリングと同じ状態を つくる（§7-4）。
 *  外へ出る通信は すべて 遮る。Google Fonts が届かなくても
 *  端末側のフォントに落ちるだけで アプリは動く、という前提を ここで実際に試す。
 *  （遮らずに測ると、通信が返ってくるまで 画面が出ず、
 *    測っているのか 待っているのか 分からなくなる） */
async function blockOutside(context) {
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(ORIGIN)) return route.continue();
    return route.abort();
  });
}

async function newPage(context) {
  const page = await context.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (/Content Security Policy|Refused to/i.test(t)) note(problems.csp, 'csp', { text: t.slice(0, 160) });
  });
  page.on('pageerror', (e) => note(problems.jsError, 'js', { text: String(e).slice(0, 160) }));
  return page;
}

// 画面を歩いてまわる手順。ラベルの文字で押していく。
const WALK = [
  { name: 'タイトル', clicks: [] },
  { name: 'せってい', clicks: ['[aria-label="せってい"]'] },
  { name: 'せってい／けす確認', clicks: ['[aria-label="せってい"]', 'text=きろくを すべて けす'] },
  { name: 'せいちょうの きろく', clicks: ['text=せいちょうの きろく'] },
  { name: 'カードを えらぶ', clicks: ['text=はじめる'] },
  { name: 'モードを えらぶ（あか）', clicks: ['text=はじめる', 'text=あかカード'] },
  { name: 'れんしゅう（あか・おもて）', clicks: ['text=はじめる', 'text=あかカード', 'text=じゅんばん'] },
  { name: 'れんしゅう（あか・うら）', clicks: ['text=はじめる', 'text=あかカード', 'text=じゅんばん', 'text=こたえを みる'] },
  { name: 'モードを えらぶ（あお）', clicks: ['text=はじめる', 'text=あおカード'] },
  { name: 'れんしゅう（あお・うら）', clicks: ['text=はじめる', 'text=あおカード', 'text=バラバラ', 'text=こたえを みる'] },
  { name: 'れんしゅう（きいろ・うら）', clicks: ['text=はじめる', 'text=きいろカード', 'text=じゅんばん', 'text=こたえを みる'] },
  { name: 'れんしゅう（みどり・うら）', clicks: ['text=はじめる', 'text=みどりカード', 'text=じゅんばん', 'text=こたえを みる'] },
  { name: 'インストール案内', clicks: ['text=アプリとして インストール'] },
];

const VIEWPORTS = [
  { name: '320×568（下限）', width: 320, height: 568 },
  { name: '375×667（iPhone SE）', width: 375, height: 667 },
  { name: '1366×768（Chromebook）', width: 1366, height: 768 },
];

step_log('■ 1〜4. 画面をひとつずつ歩いて測ります（Google Fonts へは出られないまま＝学校と同じ状態）');
for (const vp of VIEWPORTS) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  await blockOutside(context);
  for (const step of WALK) {
    const page = await newPage(context);
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#root h1, #root h2', { timeout: 10000 });
    let ok = true;
    for (const sel of step.clicks) {
      try {
        await page.click(sel, { timeout: 4000 });
        await page.waitForTimeout(120);
      } catch {
        ok = false;
        break;
      }
    }
    if (!ok) {
      step_log(`   … ${vp.name} / ${step.name}：たどりつけませんでした`);
      await page.close();
      continue;
    }
    await page.waitForTimeout(250);

    // 共通の scanPage の結果を、これまでの報告の形へ写す（返ってくるのは基準を割ったものだけ）
    const r = await page.evaluate(scanPage, { tapMinPx: TAP_MIN_PX });
    for (const c of r.contrast) {
      note(problems.contrast, 'c', {
        text: c.text, selector: c.selector, color: c.color, bg: c.background,
        size: c.fontSizePx, bold: c.bold, need: c.required, got: c.ratio, where: step.name,
      });
    }
    for (const t of r.taps) {
      note(problems.tap, 't', { text: t.label, selector: t.selector, w: t.width, h: t.height, where: `${vp.name} / ${step.name}` });
    }

    const over = r.overflow.scrollWidth - r.overflow.clientWidth;
    if (over > 0) {
      note(problems.overflow, 'o', {
        where: `${vp.name} / ${step.name}`, over, offenders: r.overflow.offenders.map((o) => o.selector),
      });
    }
    // 何も見ていないのに 0 件、を見分けるため、確かめた数も出す
    step_log(`   ✓ ${vp.name} / ${step.name}（文字 ${r.checked.texts}・押せるもの ${r.checked.taps}）`);
    await page.close();
  }
  await context.close();
}

/* --- 5. PWA の挙動（§7-5） ------------------------------------------- */
if (PWA_CHECKS) {
  step_log('■ 5. PWA の挙動を測ります');
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await blockOutside(context);
  const page = await newPage(context);
  let navigations = 0;
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations += 1;
  });

  // 他アプリのキャッシュを2つ置いてから始める（巻きぞえで消えないことの確認用）
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    await caches.open('hiragana-master-core-v1');
    await caches.open('townmap-mikke-static-v3');
  });
  await page.waitForTimeout(2500);

  const reg = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return r ? { scope: r.scope, active: !!r.active } : null;
  });
  if (!reg || !reg.active) note(problems.pwa, 'p', { 項目: 'Service Worker が登録されていない', 実測: JSON.stringify(reg) });

  // 初回訪問で勝手にリロードしないこと（画面遷移が1回なら正常）
  if (navigations !== 1) note(problems.pwa, 'p', { 項目: '初回訪問で画面遷移が1回でない', 実測: `${navigations}回` });

  const keys = await page.evaluate(() => caches.keys());
  const others = keys.filter((k) => !k.startsWith('keisan-'));
  if (others.length !== 2) note(problems.pwa, 'p', { 項目: '他アプリのキャッシュが残っていない', 実測: JSON.stringify(keys) });

  const offlineShell = await page.evaluate(async () => {
    // ⚠️ 「core を含むキャッシュ」で探すと、わざと置いた
    //   hiragana-master-core-v1（他アプリ）を つかんでしまい、
    //   「先読みに何も入っていない」という まちがった結果になる（実際に そう出た）。
    //   自アプリの接頭辞で 絞ること。
    const key = (await caches.keys()).find((k) => k.startsWith('keisan-') && k.includes('core'));
    if (!key) return null;
    const c = await caches.open(key);
    return {
      index: !!(await c.match('./index.html')),
      offline: !!(await c.match('./offline.html')),
      app: !!(await c.match('./js/app.js')),
      react: !!(await c.match('./vendor/react.production.min.js')),
      css: !!(await c.match('./css/style.css')),
    };
  });
  if (!offlineShell || Object.values(offlineShell).some((v) => !v)) {
    note(problems.pwa, 'p', { 項目: '先読みに入っていないファイルがある', 実測: JSON.stringify(offlineShell) });
  }

  /* --- 更新は 押すまで 切りかわらないか（§7-5） --- */
  state.bumpVersion = true; // ここから sw.js の中身が変わる＝新しい版が出たことにする
  await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    await r.update();
  });
  await page.waitForTimeout(3000); // 3秒 放置して、待機のままかを見る
  const waiting = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { waiting: !!r.waiting, active: r.active && r.active.scriptURL ? 'あり' : 'なし' };
  });
  if (!waiting.waiting) {
    note(problems.pwa, 'p', { 項目: '新しい版が 待機していない（更新に気づけない）', 実測: JSON.stringify(waiting) });
  } else {
    // おしらせが 画面に出ているか
    const toast = await page
      .waitForSelector('text=あたらしい ばんが あります', { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (!toast) note(problems.pwa, 'p', { 項目: '更新のおしらせが 画面に出ない', 実測: '見あたらない' });

    // 押すまで 切りかわらないこと
    const stillWaiting = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration();
      return !!r.waiting;
    });
    if (!stillWaiting) note(problems.pwa, 'p', { 項目: '押していないのに 切りかわった', 実測: 'waiting が消えた' });

    // 押したら 切りかわること
    await page.click('text=さいしんに する').catch(() => {});
    await page.waitForTimeout(3000);
    const after = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration();
      return { waiting: !!r.waiting };
    });
    if (after.waiting) note(problems.pwa, 'p', { 項目: '押しても 切りかわらない', 実測: 'waiting が残ったまま' });
  }
  state.bumpVersion = false;

  /* --- 圏外（§7-5）---
   *  サーバーそのものを 止める。context.setOffline では、
   *  route（横取り）を入れているときに すり抜けて 通信が成功してしまう。 */
  await server.stop();

  await page.goto(APP_URL + '?measure-offline=1', { waitUntil: 'domcontentloaded' }).catch(() => {});
  const offlineOk = await page
    .waitForSelector('text=はじめる', { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (!offlineOk) note(problems.pwa, 'p', { 項目: '圏外で起動しない', 実測: '本体が出なかった' });

  // 本体のキャッシュだけ消すと offline.html が出るか
  const removed = await page.evaluate(async () => {
    let n = 0;
    for (const k of await caches.keys()) {
      if (!k.startsWith('keisan-')) continue;
      const c = await caches.open(k);
      for (const r of await c.keys()) {
        if (/\/(index\.html)?$/.test(new URL(r.url).pathname)) {
          await c.delete(r);
          n++;
        }
      }
    }
    return n;
  });
  if (removed === 0) note(problems.pwa, 'p', { 項目: '本体が先読みに入っていない', 実測: '消すものが無かった' });
  await page.goto(APP_URL + '?measure-offline=2', { waitUntil: 'domcontentloaded' }).catch(() => {});
  const offlinePage = await page
    .waitForSelector('text=つながっていません', { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (!offlinePage) note(problems.pwa, 'p', { 項目: 'offline.html が出ない', 実測: '出なかった' });

  // 他アプリのキャッシュが 巻きぞえで消えていないこと（最後にもう一度見る）
  const finalKeys = await page.evaluate(() => caches.keys());
  const survived = finalKeys.filter((k) => !k.startsWith('keisan-'));
  if (survived.length !== 2) {
    note(problems.pwa, 'p', { 項目: '他アプリのキャッシュを巻きぞえにした', 実測: JSON.stringify(finalKeys) });
  }

  await context.close();
}

await browser.close();
await server.stop().catch(() => {});

/* --- 結果 ------------------------------------------------------------ */
const show = (title, list, fmt) => {
  console.log(`\n【${title}】 ${list.length}件`);
  // 全部出す。「…ほか87件」で切ると、何が残っているのか分からず
  // 直しようがない（同じ要素が 画面のぶんだけ 数えられている、なども見えない）。
  list.forEach((x) => console.log('   ' + fmt(x)));
};
show('コントラスト基準未満', problems.contrast, (x) =>
  `比 ${x.got}（必要 ${x.need}） ${x.size}px${x.bold ? '・太字' : ''} 「${x.text}」 ${x.color} on ${x.bg}  [${x.where}] ${x.selector}`
);
show('タップ領域 44px 未満', problems.tap, (x) => `${x.w}×${x.h} 「${x.text}」 [${x.where}] ${x.selector}`);
show('横スクロール', problems.overflow, (x) =>
  `${x.where} で ${x.over}px はみ出し${x.offenders.length ? `（${x.offenders.join(' / ')}）` : ''}`
);
show('CSP 違反', problems.csp, (x) => x.text);
show('JS エラー', problems.jsError, (x) => x.text);
show('PWA', problems.pwa, (x) => `${x.項目}：${x.実測}`);

// あとから数え直せるよう、生の結果も書き出しておく
const reportPath = join(ROOT, 'measure-report.json');
try {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(reportPath, JSON.stringify(problems, null, 2));
  console.log(`\n（詳しい結果を ${reportPath} に書きました）`);
} catch {
  /* 書けなくても 測定結果は 上に出ている */
}

const total = Object.values(problems).reduce((n, l) => n + l.length, 0);
console.log(`\n${total === 0 ? '✓ すべて 0件' : `✗ 合計 ${total}件`}`);
process.exit(total === 0 ? 0 : 1);
