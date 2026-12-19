/**
 * E2E Test: 13-help-videos
 * 使い方ガイドの「動画で見る」。
 *
 * - 動画とサムネイルは、ガイドを開いただけでは読み込まない。一覧を開いたときにサムネイルを読み込み、
 *   本体は行を選ぶまで読み込まない（preload="none"）。行を選ぶと、押し直さずに再生を始める。
 *   スマホは全画面で、PC は画面内で再生する。
 * - 再生と全画面は、行を押した処理（click）の中で頼む。古い iOS の Safari は、押した後に（Vue が描き終えてから）
 *   頼んだ再生を断る。
 * - 再生画面から一覧へ戻ると、開いた一覧・スクロール位置・見ていた動画の行へのフォーカスが戻る。
 *   再生画面の ESC は一覧へ戻り、一覧の ESC はガイドを閉じる。
 * - 英語の画面では英語版の動画（`/tutorials/en/`）を出す。
 *
 * テスト用の Chromium は H.264 を再生できないので、再生そのものは見ず、play() を呼んだかを見る。
 * chromium（PC）と chromium-mobile（iPhone 13）の両方で動かし、再生画面が画面の高さに収まるかを見る。
 */
import { test, expect, type Page } from '@playwright/test';
import { CalcPanelPage } from './pages/CalcPanelPage';

declare global {
  interface Window { __videoPlayCalls?: string[]; __fullscreenCalls?: string[]; __clickDepth?: number }
}

/**
 * 動画の play() と requestFullscreen() を、呼んだ先と「click の処理の中で呼んだか」で記録する
 * （中なら `@click`、Vue が描き終えた後なら `@later`）。
 * `window.event` では見分けられない（click の処理の後のマイクロタスクでも click のまま）ので、
 * click の処理を包み、処理を実行している間だけ数える。
 * play() はそのまま通す。全画面は記録だけにする（実際に全画面にすると、再生画面の大きさを測れない）。
 */
async function recordVideoPlay(page: Page) {
  await page.addInitScript(() => {
    window.__videoPlayCalls = [];
    window.__fullscreenCalls = [];
    window.__clickDepth = 0;
    const wrapped = new WeakMap<object, EventListener>();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (
      this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions,
    ) {
      if (type !== 'click' || typeof listener !== 'function') return add.call(this, type, listener, options);
      let wrapper = wrapped.get(listener);
      if (!wrapper) {
        wrapper = function (this: EventTarget, event: Event) {
          window.__clickDepth!++;
          try {
            return listener.call(this, event);
          } finally {
            window.__clickDepth!--;
          }
        };
        wrapped.set(listener, wrapper);
      }
      return add.call(this, type, wrapper, options);
    };
    EventTarget.prototype.removeEventListener = function (
      this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions,
    ) {
      return remove.call(this, type, (listener && wrapped.get(listener)) || listener, options);
    };
    const eventType = () => (window.__clickDepth! > 0 ? 'click' : 'later');
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      // currentSrc は src を付け替えた直後だと前の動画のまま（読み込み先を選ぶのは後）なので、属性を見る。
      window.__videoPlayCalls!.push(`${this.getAttribute('src')}@${eventType()}`);
      return play.call(this);
    };
    // 全画面は状態（document.fullscreenElement）だけをまねる。
    let fullscreenElement: Element | null = null;
    Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
    Element.prototype.requestFullscreen = function (this: Element) {
      window.__fullscreenCalls!.push(`${this.tagName.toLowerCase()}@${eventType()}`);
      fullscreenElement = document.querySelector('[data-testid="help-video-player"] video');
      return Promise.resolve();
    };
    Document.prototype.exitFullscreen = function () {
      window.__fullscreenCalls!.push('exit');
      fullscreenElement = null;
      return Promise.resolve();
    };
  });
}

function collectTutorialRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/tutorials/')) urls.push(pathname);
  });
  return urls;
}

test.describe('使い方ガイドの動画', () => {
  test.beforeEach(async ({ page }) => {
    await recordVideoPlay(page);
    await page.goto('/');
  });

  test('一覧を開くまで読み込まず、選んだ動画をすぐ再生し、一覧へ戻れる', async ({ page, isMobile }) => {
    const requests = collectTutorialRequests(page);
    const usagePanel = page.getByTestId('help-panel-usage');
    const toggle = page.getByTestId('help-videos-toggle');
    const items = page.locator('[data-video-id]');
    const player = page.getByTestId('help-video-player');

    await new CalcPanelPage(page).emptyHelpLink.click();
    await expect(usagePanel).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toContainText('動画で見る');
    await expect(toggle).toContainText('全4本・3分50秒');
    await expect(items).toHaveCount(0);
    // 再生画面は隠したまま置いておく。src が無いので何も読み込まない。
    await expect(player).toBeHidden();
    await expect(player.locator('video')).not.toHaveAttribute('src');
    expect(requests).toEqual([]);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(items).toHaveCount(4);
    await expect(items.nth(1)).toContainText('計算機と結果の見方');
    await expect(items.nth(1)).toContainText('1:40');
    await expect.poll(() => [...requests].sort()).toEqual([
      '/tutorials/ja/01-add-import.jpg',
      '/tutorials/ja/02-calculator.jpg',
      '/tutorials/ja/03-optimize.jpg',
      '/tutorials/ja/04-export.jpg',
    ]);

    // 一覧から戻ったときにスクロール位置が戻るかを見るため、少し下げてから選ぶ。
    await usagePanel.evaluate(el => { el.scrollTop = 40; });
    const scrollTop = await usagePanel.evaluate(el => el.scrollTop);
    expect(scrollTop).toBeGreaterThan(0);
    expect(requests.filter(url => url.endsWith('.mp4'))).toEqual([]);
    await items.nth(1).click();

    await expect(player).toBeVisible();
    await expect(page.getByRole('heading', { name: '育成結果の見方' })).toBeHidden();
    await expect(player.getByRole('heading', { level: 3 })).toHaveText('計算機と結果の見方');
    const back = player.getByRole('button', { name: '動画一覧へ' });
    await expect(back).toBeFocused();
    const video = player.locator('video');
    await expect(video).toHaveAttribute('src', '/tutorials/ja/02-calculator.mp4');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).toHaveAttribute('controls', '');
    // 行を押した処理の中で再生を始める（再生ボタンの押し直しを要らなくする）。
    expect(await page.evaluate(() => window.__videoPlayCalls)).toEqual(['/tutorials/ja/02-calculator.mp4@click']);
    if (isMobile) {
      // スマホは全画面で再生する。iPhone は playsinline を外すと再生と同時に全画面になり、
      // Android などは requestFullscreen で全画面にする。
      await expect(video).not.toHaveAttribute('playsinline');
      expect(await page.evaluate(() => window.__fullscreenCalls)).toEqual(['video@click']);
    } else {
      // PC は画面内で再生し、全画面は操作バーから選ぶ。
      await expect(video).toHaveAttribute('playsinline', '');
      expect(await page.evaluate(() => window.__fullscreenCalls)).toEqual([]);
    }

    // 戻るボタンから動画の下の端（操作バー）まで、スクロールせずに見える。
    await expect.poll(async () => {
      const viewport = page.viewportSize()!;
      const backBox = (await back.boundingBox())!;
      const box = (await video.boundingBox())!;
      return backBox.y >= 0 && box.y + box.height <= viewport.height;
    }).toBe(true);
    const box = (await video.boundingBox())!;
    expect(box.height / box.width).toBeCloseTo(16 / 9, 1);
    expect(await usagePanel.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);

    // キーボードでも動画の標準の操作ボタンを順に進め、通り終えるとガイドの先頭（閉じるボタン）へ回る。
    // 操作ボタンの間も activeElement は <video> のままなので、フォーカスの閉じ込めが途中で先頭へ戻さないかを見る。
    const activeLabel = () => page.evaluate(() => {
      const active = document.activeElement;
      return active ? active.getAttribute('aria-label') || active.tagName : '';
    });
    let videoStops = 0;
    await back.press('Tab');
    while (await activeLabel() === 'VIDEO' && videoStops < 20) {
      videoStops++;
      await page.keyboard.press('Tab');
    }
    expect(videoStops).toBeGreaterThanOrEqual(2);
    expect(await activeLabel()).toBe('閉じる');

    await player.getByRole('button', { name: '動画一覧へ' }).click();
    await expect(player).toBeHidden();
    await expect(video).not.toHaveAttribute('src');
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(items).toHaveCount(4);
    await expect(items.nth(1)).toBeFocused();
    expect(await usagePanel.evaluate(el => el.scrollTop)).toBe(scrollTop);

    await toggle.click();
    await expect(items).toHaveCount(0);
  });

  test('再生画面の ESC は一覧へ戻り、一覧の ESC はガイドを閉じる', async ({ page, isMobile }) => {
    test.skip(isMobile, 'スマホは全画面で再生する（全画面の間の ESC は別のテスト）');
    await new CalcPanelPage(page).emptyHelpLink.click();
    await page.getByTestId('help-videos-toggle').click();
    await page.locator('[data-video-id="03-optimize"]').click();
    const player = page.getByTestId('help-video-player');
    await expect(player).toBeVisible();
    await expect(player.locator('video')).toHaveAttribute('src', '/tutorials/ja/03-optimize.mp4');

    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();
    await expect(player.locator('video')).not.toHaveAttribute('src');
    await expect(page.locator('[data-video-id="03-optimize"]')).toBeFocused();

    // 2本目も、押した処理の中で再生を始める。
    await page.locator('[data-video-id="04-export"]').click();
    await expect(player.locator('video')).toHaveAttribute('src', '/tutorials/ja/04-export.mp4');
    await expect(player.getByRole('heading', { level: 3 })).toHaveText('育成プランの保存・復元');
    expect(await page.evaluate(() => window.__videoPlayCalls)).toEqual([
      '/tutorials/ja/03-optimize.mp4@click',
      '/tutorials/ja/04-export.mp4@click',
    ]);
    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('help-panel-usage')).toHaveCount(0);
  });

  test('スマホ: 全画面の間の ESC は何もせず、見終わると全画面を閉じる', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'PC は画面内で再生する');
    await new CalcPanelPage(page).emptyHelpLink.click();
    await page.getByTestId('help-videos-toggle').click();
    await page.locator('[data-video-id="01-add-import"]').click();
    const player = page.getByTestId('help-video-player');
    await expect(player).toBeVisible();
    expect(await page.evaluate(() => window.__fullscreenCalls)).toEqual(['video@click']);

    // 全画面を閉じる ESC はブラウザに任せ、再生画面は残す。
    await page.keyboard.press('Escape');
    await expect(player).toBeVisible();
    await expect(player.locator('video')).toHaveAttribute('src', '/tutorials/ja/01-add-import.mp4');

    await player.locator('video').dispatchEvent('ended');
    expect(await page.evaluate(() => window.__fullscreenCalls)).toEqual(['video@click', 'exit']);
    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();
  });

  test('再生画面のままガイドを閉じると動画も消える', async ({ page }) => {
    await new CalcPanelPage(page).emptyHelpLink.click();
    await page.getByTestId('help-videos-toggle').click();
    await page.locator('[data-video-id="01-add-import"]').click();
    await expect(page.locator('video')).toHaveAttribute('src', '/tutorials/ja/01-add-import.mp4');

    await page.getByRole('dialog', { name: '使い方ガイド' }).getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(page.getByTestId('help-panel-usage')).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);

    // 開き直すと、一覧は閉じた状態から始まる。
    await new CalcPanelPage(page).emptyHelpLink.click();
    await expect(page.getByTestId('help-videos-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('英語の画面では英語版の動画を出す', async ({ page }) => {
    const requests = collectTutorialRequests(page);
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('main.shell')).toHaveAttribute('data-locale', 'en');

    await new CalcPanelPage(page).emptyHelpLink.click();
    const toggle = page.getByTestId('help-videos-toggle');
    await expect(toggle).toContainText('Watch videos');
    await expect(toggle).toContainText('4 videos · 3m 50s');
    expect(requests).toEqual([]);

    await toggle.click();
    await expect(page.locator('[data-video-id]').first()).toContainText('Add & import Pokémon');
    await expect.poll(() => requests.length).toBe(4);
    expect(requests.every(url => url.startsWith('/tutorials/en/'))).toBe(true);

    await page.locator('[data-video-id="02-calculator"]').click();
    const player = page.getByTestId('help-video-player');
    await expect(player.getByRole('heading', { level: 3 })).toHaveText('Using the calculator');
    await expect(player.locator('video')).toHaveAttribute('src', '/tutorials/en/02-calculator.mp4');
    await player.getByRole('button', { name: 'Back to videos' }).click();
    await expect(page.locator('[data-video-id="02-calculator"]')).toBeFocused();
  });
});
