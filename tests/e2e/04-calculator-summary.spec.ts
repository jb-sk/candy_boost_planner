/**
 * E2E Test: 04-calculator
 * 計算機パネルのテスト
 */
import { test, expect, type Locator } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { CalcPanelPage } from './pages/CalcPanelPage';
import { BoxPanelPage } from './pages/BoxPanelPage';
import { SettingsModalPage } from './pages/SettingsModalPage';
import { ThemePickerPage } from './pages/ThemePickerPage';
import { markForSleep } from '../../src/domain/pokesleep/sleep-growth';
import type { SleepSchedule } from '../../src/domain/pokesleep/sleep-schedule';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// テスト設定を読み込み
const testConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../fixtures/test-config.json'), 'utf-8')
);

// 画面側の現在日が実行日で変わっても「残EXPは睡眠EXP以下」という上界検証を安定させる。
// 全日を最大イベント倍率にした上界であり、画面の月齢計算そのものは専用テストで固定日検証する。
const maxEventSchedule: SleepSchedule = {
  startGameDate: '2026-05-02',
  timeZone: 'UTC',
  includeGSD: true,
  growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: false, afterFullMoon: false },
  growthIncenseNormalPerWeek: 0,
  growthIncenseStock: null,
  dayAt: index => ({
    index,
    date: '2026-05-02',
    dayKind: 'fullMoon',
    useIncense: false,
    incenseOutOfStock: false,
    gsdMultiplier: 3,
    eventMultiplier: 3,
    eventBonus: 3,
    incenseMultiplier: 1,
  }),
  days: () => [],
  intersectingFullMoonDates: () => [],
};

/**
 * `maxEventSchedule` は「1日の睡眠EXPの上限」として使うが、**成長のお香を使わない日**である。
 * お香は既定オンなので、揃えないと実際の1日が上限を超えて比較が成立しない。
 */
async function disableGrowthIncense(settings: SettingsModalPage): Promise<void> {
  await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: false, afterFullMoon: false });
  await settings.setGrowthIncenseNormalPerWeek(0);
}

/**
 * 背景色の不透明度を返す。結果行の背景はアクセント色の濃さ違いなので、
 * テーマの色そのものではなく濃さの順序だけを検証するために使う。
 */
async function bgAlpha(locator: Locator): Promise<number> {
  const colour = await locator.evaluate(el => getComputedStyle(el).backgroundColor);
  // 不透明なら `rgb(...)` が返る（= 1）。`rgb()` を rgba 扱いすると青成分を拾うので分ける。
  const alpha = /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/.exec(colour)?.[1];
  return alpha === undefined ? 1 : Number(alpha);
}

// ============================================================
// A. 初期状態・空の計算機
// ============================================================
test.describe('04-calculator A. 初期状態', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('1. 計算機パネルが表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await calc.expectPanelVisible();
  });

  test('2. 空状態のメッセージが表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await calc.expectEmptyStateVisible();
    await expect(calc.emptyState).toContainText('ポケモンを追加して計算を始めましょう');
  });

  test('3. 空状態で「設定」リンクが機能する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    await calc.emptySettingsLink.click();
    await settings.expectModalVisible();
  });

  test('4. 空状態で「ヘルプ」リンクが機能する', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    await calc.emptyHelpLink.click();
    const usagePanel = page.getByTestId('help-panel-usage');
    await expect(usagePanel).toBeVisible();
    await expect(usagePanel.getByRole('heading', { level: 3 })).toHaveText([
      '育成結果の見方', '育成の優先順位', 'アメブの再割当',
      'シンプル ✦ 最適化', 'アイテムの使用優先順位と配分方針', '睡眠とおひるね島',
      '成長のお香の置き方', 'データの取り込み・保存・バックアップ', 'データ出典',
    ]);
    await expect(usagePanel.locator('section').filter({ hasText: 'アメブの再割当' }))
      .toContainText('目標Lvに届く最小限のアメブ個数にする');
    await expect(usagePanel).toContainText('タイプS → タイプM → 万能S → 万能M → 万能L');
    await expect(usagePanel).toContainText('200h・500h・1000h・2000hはおやすみリボン');
    await expect(usagePanel.getByText('交換したアメのうち、ゆめのかけらが足りずに使えない分は「持ち越し」、目標や指定個数を超えた分は「余り」と表示します。配分を決めるときは両方を合わせて比較します。', { exact: true })).toBeVisible();
    await expect(usagePanel.getByText('持ち越し')).toHaveCount(1);
    await expect(usagePanel).toContainText('交換後に残るアメを1匹あたり2個以内');
    await expect(usagePanel).toContainText('結果画面には全員分の合計を表示します');
    await expect(usagePanel).toContainText('目標Lvも自動で変わります');
    await expect(usagePanel.getByText(/グッドスリープデー/)).toBeVisible();
    await expect(usagePanel.locator('summary')).toHaveText('睡眠EXPの計算式');
    await expect(usagePanel.locator('code').first()).toBeHidden();
    const sleepNote = usagePanel.locator('section').filter({ hasText: '睡眠とおひるね島' }).locator('p').last();
    await expect(sleepNote).toHaveText('計算結果の「内訳」から睡眠EXPの詳細を確認できます。');
    await expect(sleepNote).toBeVisible();
    await expect(usagePanel.locator('.credits__list a')).toHaveCount(4);
    await expect(usagePanel.locator('.credits__list a').last()).toBeVisible();
    await page.setViewportSize({ width: 320, height: 680 });
    await usagePanel.locator('summary').click();
    await expect(usagePanel.locator('code')).toHaveCount(3);
    await expect(usagePanel.locator('code').first()).toBeVisible();
    expect(await usagePanel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await usagePanel.locator('summary').press('Enter');
    await expect(usagePanel.locator('code').first()).toBeHidden();
  });

  // データ出典は「主な参照3件＋全一覧のREADME」。文言ではなく行き先で固定するので、
  // 表記を書き換えても壊れず、リンクを落としたときだけ落ちる。
  test('4-1. ヘルプのデータ出典に主な参照とREADMEのリンクが出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const usagePanel = page.getByTestId('help-panel-usage');
    const openHelp = async () => {
      await calc.emptyHelpLink.click();
      await expect(usagePanel).toBeVisible();
    };

    await openHelp();
    for (const href of [
      'https://nitoyon.github.io/pokesleep-tool/iv/',
      'https://pks.raenonx.cc/',
      'https://wikiwiki.jp/poke_sleep/',
    ]) {
      await expect(usagePanel.locator(`a[href="${href}"]`)).toHaveCount(1);
    }
    // 参照元の全一覧はREADMEにしかない。日本語UIからは日本語READMEへ送る。
    await expect(usagePanel.locator('a[href$="/README.ja.md"]')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(usagePanel).toHaveCount(0);

    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('main.shell')).toHaveAttribute('data-locale', 'en');
    await openHelp();
    await expect(usagePanel.locator('a[href$="/README.md"]')).toBeVisible();
    await expect(usagePanel.getByRole('heading', { name: 'Simple ✦ Optimize' })).toBeVisible();
    await expect(usagePanel).toContainText('Good-Night Ribbons');
    await expect(usagePanel.locator('code').first()).toBeHidden();
    await page.setViewportSize({ width: 320, height: 680 });
    await usagePanel.locator('summary').click();
    await expect(usagePanel.locator('code').first()).toBeVisible();
    expect(await usagePanel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  // イベント履歴は 2026-08-28 にヘルプから分離した専用モーダル（ヘッダーのボタンから開く）
  test('4a. ヘッダーからイベント履歴モーダルを開ける', async ({ page }) => {
    await page.getByTestId('open-event-history').click();
    await expect(page.getByTestId('event-history-table')).toBeVisible();
    await expect(page.getByTestId('event-history-row').first()).toBeVisible();
    await expect(page.getByTestId('event-history-count')).toContainText('睡眠EXP');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('event-history-table')).toHaveCount(0);
  });

  // 狭い画面では4列の表をカードへ組み替えている（EventHistoryOverlay.css）。実装（クラス名・CSSかJSか）は見ず、
  // 「横へはみ出していない」という見え方だけで判定する
  test('4b. イベント履歴はスマホ幅で横スクロールしない', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 900 });
    await page.getByTestId('open-event-history').click();
    await expect(page.getByTestId('event-history-row').first()).toBeVisible();

    const table = page.getByTestId('event-history-table');
    const overflow = await table.evaluate(el => {
      const wrap = el.parentElement!;
      return wrap.scrollWidth - wrap.clientWidth;
    });
    expect(overflow).toBe(0);

    // 倍率・ブーストの列は右端が全行で揃う（列トラックを共有していないと行ごとに数pxずれる）。
    // セルは右寄せなので左端は中身の幅で動く ── 見るのは右端
    for (const nth of [3, 4]) {
      const rights = await page
        .locator(`[data-testid="event-history-row"] td:nth-child(${nth})`)
        .evaluateAll(els => [...new Set(els.map(el => Math.round(el.getBoundingClientRect().right)))]);
      expect(rights).toHaveLength(1);
    }
  });

  // 表レイアウト（680px以上）でも倍率チップの左端は揃う。週の断り（1週目/2週目）の有無で
  // ずれる作りに戻すと落ちる
  test('4c. イベント履歴はタブレット幅で倍率チップの縦ラインが揃う', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.getByTestId('open-event-history').click();
    await expect(page.getByTestId('event-history-row').first()).toBeVisible();

    // 各段の最後の要素が倍率チップ（その前に週の断りが入る段がある）
    const lefts = await page
      .locator('[data-testid="event-history-row"] td:nth-child(3) div > span:last-child')
      .evaluateAll(els => [...new Set(els.map(el => Math.round(el.getBoundingClientRect().left)))]);
    expect(lefts.length).toBeGreaterThan(0);
    expect(lefts).toHaveLength(1);
  });

  // i18n キーの引っ越し（`help.eventHistory.*` → `eventHistory.*` のような整理）で当たらなくなると、
  // vue-i18n は生のキーをそのまま描く。日英どちらでも生キーが出ていないことだけを見る
  test('4d. イベント履歴は日英どちらでも未翻訳キーが出ない', async ({ page }) => {
    for (const lang of ['JP', 'EN'] as const) {
      await page.getByRole('button', { name: lang, exact: true }).click();
      await page.getByTestId('open-event-history').click();
      const modal = page.getByRole('dialog');
      await expect(modal.getByTestId('event-history-row').first()).toBeVisible();
      await expect(modal).not.toContainText('eventHistory.');
      await expect(modal).not.toContainText('common.');
      await page.keyboard.press('Escape');
    }
  });

  test('4e. documentがページの唯一のスクロール主体で、windowから先頭へ戻れる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    expect(await page.evaluate(() => history.scrollRestoration)).toBe('manual');
    await page.locator('#mobile-panel-tab-box').click();
    await page.locator('#neo-box').scrollIntoViewIfNeeded();

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    expect(await page.locator('.shell__scroll').evaluate(element => element.scrollTop)).toBe(0);

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('4f. オーバーレイ表示中は背景documentをロックし、閉じると位置を維持する', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('candy-boost-planner:onboarding-done', '1'));
    await page.reload();
    await page.setViewportSize({ width: 390, height: 700 });
    await expect(page.locator('#neo-box')).toBeAttached();
    await page.locator('.shell__scroll').evaluate((shell) => {
      const spacer = document.createElement('div');
      spacer.style.height = '1000px';
      shell.appendChild(spacer);
    });
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await page.evaluate(() => window.scrollTo(0, 300));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(0);

    await page.getByTestId('settings-open-button-mobile').evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.getByTestId('settings-overlay')).toBeVisible();
    await expect.poll(() => page.evaluate(() => ({
      root: document.documentElement.style.overflow,
      body: document.body.style.overflow,
      position: document.body.style.position,
      top: document.body.style.top,
      scrollY: window.scrollY,
    }))).toEqual({ root: 'hidden', body: 'hidden', position: 'fixed', top: `-${before}px`, scrollY: 0 });

    await page.mouse.wheel(0, 1_000);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    const savedWhileLocked = await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      return JSON.parse(sessionStorage.getItem('candy-boost-planner:ui:scrollTop:v1') ?? 'null') as { scrollTop: number } | null;
    });
    expect(savedWhileLocked?.scrollTop).toBe(before);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-overlay')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => ({
      root: document.documentElement.style.overflow,
      body: document.body.style.overflow,
      position: document.body.style.position,
      top: document.body.style.top,
      scrollY: window.scrollY,
    }))).toEqual({ root: '', body: '', position: '', top: '', scrollY: before });
    await page.evaluate(() => sessionStorage.removeItem('candy-boost-planner:ui:scrollTop:v1'));
  });

  test('4g. PCでstickyサマリーの上余白がviewport外へ欠けない', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.locator('.shell__scroll').evaluate((shell) => {
      const spacer = document.createElement('div');
      spacer.style.height = '2000px';
      shell.appendChild(spacer);
    });
    await page.evaluate(() => window.scrollTo(0, 500));

    const sticky = page.locator('.calcSticky');
    const summary = page.getByTestId('calc-sticky-summary');
    await expect.poll(() => sticky.evaluate(element => element.getBoundingClientRect().top)).toBe(0);
    expect(await summary.evaluate(element => element.getBoundingClientRect().top)).toBe(12);
  });

  test('4h. 既定のBlueでもサマリーの開閉シェブロンは押している間に沈まない', async ({ page }) => {
    // Blue の「押すと沈む」装飾が、シェブロンの上下中央寄せ（translateY(-50%)）を置き換えて約16px 沈んでいた
    const toggle = page.locator('.calcSticky__toggle');
    const before = (await toggle.boundingBox())!;
    const transform = await toggle.evaluate(element => getComputedStyle(element).transform);
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    // 沈む装飾には 0.1 秒の transition があるので、押した直後ではなく落ち着いた値を見る
    await page.waitForTimeout(250);
    expect(await toggle.evaluate(element => getComputedStyle(element).transform)).toBe(transform);
    expect((await toggle.boundingBox())!.y).toBeCloseTo(before.y, 1);
    await page.mouse.up();
  });

  test('4i. 全テーマで計算機の補助ボタン（アメブ再割当・シンプルモード）は枠なしの薄い塗りになる（テーマの .btn の装飾を受けない）', async ({ page }) => {
    // Booklet の `.btn` が同じ詳細度で後から勝ち、塗りと墨の枠が付いていた。
    // シンプルモードの入口は対象にできる行があるときだけ出るので、1匹を計算機に足してから巡回する
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await new CalcPanelPage(page).expectRowCount(1);

    const buttons = [page.getByTestId('calc-reassign-boost-button'), page.getByTestId('fine-tune-open-button')];
    const look = (button: Locator) => button.evaluate((el) => {
      const style = getComputedStyle(el);
      const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(style.backgroundColor);
      return { border: style.borderTopColor, backgroundAlpha: alpha ? Number(alpha[1]) : 1 };
    });
    const themePicker = new ThemePickerPage(page);
    const themes = await themePicker.themeIds();
    expect(themes.length).toBeGreaterThanOrEqual(7);
    for (const theme of themes) {
      await page.evaluate((id) => localStorage.setItem('candy-boost-planner:design', id), theme);
      await page.reload();
      await themePicker.expectValue(theme);
      for (const button of buttons) {
        await expect(button).toBeVisible();
        const { border, backgroundAlpha } = await look(button);
        expect({ theme, border }).toEqual({ theme, border: 'rgba(0, 0, 0, 0)' });
        expect(backgroundAlpha, `${theme} ${await button.getAttribute('data-testid')}`).toBeLessThan(0.5);
      }
    }
  });

  test('5. ボタンが無効化されている（クリア/エクスポート）', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    await expect(calc.exportButton).toBeDisabled();
    await calc.openSlotMenu();
    await expect(calc.slotMenuClear).toBeDisabled();
  });
});

// ============================================================
// B. ポケモン追加・行の基本操作
// ============================================================
test.describe('04-calculator B. ポケモン追加・基本操作', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // ポケモンをインポート
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
  });

  test('6. BOXからポケモンを計算機に追加できる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    // タイルを選択
    await box.selectBoxTile(0);
    await box.expectDetailPanelVisible();

    // 「計算機に追加」ボタンをクリック
    await box.clickApplyToCalc();

    // 計算機に行が追加される
    await calc.expectRowCount(1);
  });

  test('6b. BOXから追加しても押した詳細パネルの画面位置を維持する', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await page.setViewportSize({ width: 390, height: 700 });
    await box.selectBoxTile(0);
    // iOS Safari の自動アンカーが効かない／別要素を選ぶ場合でもアプリ側で維持する。
    await page.evaluate(() => { document.documentElement.style.overflowAnchor = 'none'; });
    // 詳細パネルは画面より高いため、パネル全体を center 指定するとブラウザごとに
    // クリック対象の位置が変わる。実際に押すボタンを基準にして検証する。
    await box.applyToCalcButton.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(box.applyToCalcButton).toBeInViewport();

    const beforeTop = await box.applyToCalcButton.evaluate((el) => el.getBoundingClientRect().top);
    // CIの低速時に起きる遅延レイアウトを再現し、初回描画後のずれも追従できることを確認する。
    await page.evaluate(() => {
      window.setTimeout(() => {
        document.querySelector<HTMLElement>('.hero')?.style.setProperty('padding-bottom', '120px');
      }, 300);
    });
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect.poll(
      async () => Math.abs(
        await box.applyToCalcButton.evaluate((el) => el.getBoundingClientRect().top) - beforeTop,
      ),
      { message: '追加ボタン付近が追加前後で動かない' },
    ).toBeLessThanOrEqual(2);
  });

  test('6c. 繰り返しリロードしても表示位置が累積してずれない', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await page.setViewportSize({ width: 390, height: 700 });
    await expect(page.locator('.shell__scroll')).toBeVisible();

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await page.getByTestId('mobile-nav-calc').click();
    await calc.waitForPlannerResult();
    const calcRow = page.getByTestId('calc-row').first();
    await calcRow.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const beforeTop = await calcRow.evaluate((element) => element.getBoundingClientRect().top);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    try {
      for (let reloadCount = 0; reloadCount < 3; reloadCount += 1) {
        await page.reload();
        await expect(page.locator('#neo-calc')).toBeVisible();
        await calc.waitForPlannerResult();
        await page.evaluate(() => new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }));
        const afterTop = await calcRow.evaluate((element) => element.getBoundingClientRect().top);
        expect(Math.abs(afterTop - beforeTop), `${reloadCount + 1}回目のリロード後 (${beforeTop} -> ${afterTop})`).toBeLessThanOrEqual(2);
      }
    } finally {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => sessionStorage.removeItem('candy-boost-planner:ui:scrollTop:v1'));
    }
  });

  test('7. 計算機に行が追加されると空状態が消える', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();

    await calc.expectEmptyStateHidden();
  });

  test('8. 行をクリックでアクティブにできる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();

    const row = calc.getRow(0);
    await row.click();
    await calc.expectRowActive(row);
  });

  test('8b. 行の入力フォーカス中もstickyサマリーを前面に保つ', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await page.setViewportSize({ width: 390, height: 700 });
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await page.getByTestId('mobile-nav-calc').click();
    await calc.expectRowCount(1);

    const row = calc.getRow(0);
    await calc.getRowExpRemainingInput(row).focus();

    const focusedLayers = await page.evaluate(() => ({
      summary: Number.parseInt(getComputedStyle(document.querySelector<HTMLElement>('.calcSticky')!).zIndex, 10),
      slot: Number.parseInt(getComputedStyle(document.querySelector<HTMLElement>('.calcSlotContainer')!).zIndex, 10),
    }));
    expect(focusedLayers.slot).toBeLessThan(focusedLayers.summary);

    await calc.getRowSrcLevelButton(row).click();
    await expect(row.getByTestId('level-picker-popover')).toBeVisible();
    const popoverLayers = await page.evaluate(() => ({
      summary: Number.parseInt(getComputedStyle(document.querySelector<HTMLElement>('.calcSticky')!).zIndex, 10),
      slot: Number.parseInt(getComputedStyle(document.querySelector<HTMLElement>('.calcSlotContainer')!).zIndex, 10),
    }));
    expect(popoverLayers.slot).toBeGreaterThan(popoverLayers.summary);
  });

  test('8c. 390px幅で補正なしの行からEXP性格補正を変更し、必要アメ数へ反映できる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await page.setViewportSize({ width: 390, height: 844 });

    // ボックス側を補正なしにしてから追加し、「-」の行にも操作対象があることを固定する。
    await box.selectBoxTile(0);
    await box.detailNatureTrigger.click();
    const boxNatureDropdown = page.getByTestId('nature-select-dropdown');
    await boxNatureDropdown.getByRole('button', { name: '-', exact: true }).dispatchEvent('mousedown');
    await box.clickApplyToCalc();
    await page.getByTestId('mobile-nav-calc').click();
    await calc.expectRowCount(1);

    const row = calc.getRow(0);
    await calc.setRowSrcLevel(row, 25);
    await calc.setRowDstLevel(row, 60);
    await calc.waitForPlannerResult();

    const trigger = calc.getRowNatureTrigger(row);
    await expect(trigger).toHaveAccessibleName('EXP性格補正');
    await expect(trigger.locator('.natureSelect__symbol--normal')).toBeVisible();
    const tapBox = await trigger.boundingBox();
    expect(tapBox).not.toBeNull();
    // 幅は行タイトルを圧迫しないよう 34px まで意図的に詰めてある。
    // **高さ 40px は詰めない。** ここを緩めるとタップ標的が確保できなくなる。
    expect(tapBox!.width).toBeGreaterThanOrEqual(32);
    expect(tapBox!.height).toBeGreaterThanOrEqual(40);
    expect(tapBox!.x).toBeGreaterThanOrEqual(0);
    expect(tapBox!.x + tapBox!.width).toBeLessThanOrEqual(390);

    const requiredCandy = async () =>
      Number((await calc.getRowResultValue(row, 'required', 'candy')).replace(/,/g, ''));
    await expect.poll(requiredCandy).toBeGreaterThan(0);
    const before = await requiredCandy();

    await calc.setRowNature(row, '▲▲');
    await expect(trigger.locator('.natureSelect__symbol--up')).toBeVisible();
    await expect.poll(requiredCandy).toBeLessThan(before);
  });

  test('9. 行の削除ができる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    const row = calc.getRow(0);
    await calc.deleteRow(row);
    await calc.expectRowCount(0);
  });

  test('10. 全クリアができる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    await calc.clickClear();
    await calc.expectRowCount(0);
    await calc.expectEmptyStateVisible();
  });
});

// ============================================================
// C. 元に戻す/やり直し
// ============================================================
test.describe('04-calculator C. 元に戻す/やり直し', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
  });

  test('11. 元に戻すが無効（操作前）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    // ボックスの取り込みも共通履歴に載る。履歴はメモリ上だけなので、リロードして操作前にする
    await expect(calc.undoButton).toBeEnabled();
    await page.reload();
    await expect(calc.undoButton).toBeDisabled();
  });

  test('12. 行削除後に「元に戻す」で復元できる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    const row = calc.getRow(0);
    await calc.deleteRow(row);
    await calc.expectRowCount(0);

    await calc.clickUndo();
    await calc.expectRowCount(1);
  });

  test('13. 「やり直し」で削除を再適用できる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    const row = calc.getRow(0);
    await calc.deleteRow(row);
    await calc.expectRowCount(0);

    await calc.clickUndo();
    await calc.expectRowCount(1);

    await calc.clickRedo();
    await calc.expectRowCount(0);
  });

  test('13b. 元に戻すを連打すると通知が積み上がり、新着が下に入る', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    // 通知は2秒で自動的に消える。実時間のままだと負荷が高いとき判定前に消えるので、
    // ページの時計を差し替えておき、通知を出す直前に時間を止めて数える
    await page.clock.install();

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);
    await calc.deleteRow(calc.getRow(0));
    await calc.expectRowCount(0);

    const toasts = page.locator('.appToast');

    // 止める時刻は少し先にする（評価から pauseAt までに実時間が進むと「過去」になる）
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    await calc.clickUndo();
    await expect(toasts).toHaveCount(1);
    // **位置だけで確かめない。** どちらの並びでも「上の要素の y は下より小さい」は成り立つので、
    // どの通知がどこに居るかはテキストで同定する
    const firstText = await toasts.nth(0).textContent();
    const firstBefore = await toasts.nth(0).boundingBox();

    // 2件目。上書きなら1件しか残らない
    await calc.clickUndo();
    // **待ちが要る。** 上書き実装でも、消えていく側は leave アニメーション中（0.16秒）だけ
    // DOM に残るので、直後に数えると2件に見えてしまう。
    // ページの時計（rAF・タイマー）を進めて leave を始めさせ、CSS の遷移は実時間で終わらせる。
    // 自動で消す2秒のタイマーは止まっているので、実時間を待っても1件目は消えない。
    // その上で2件あれば「積み上がっている」と言い切れる
    await page.clock.runFor(400);
    await page.waitForTimeout(400);
    await expect(toasts).toHaveCount(2);

    // 新着は末尾（＝画面の下）に入り、先に出た通知が上へ回る
    expect(await toasts.nth(0).textContent()).toBe(firstText);

    const older = await toasts.nth(0).boundingBox();
    const newest = await toasts.nth(1).boundingBox();
    expect(older!.y).toBeLessThan(newest!.y);

    // 下端は固定なので、先に出た通知は1行ぶん上へ動く（アニメーションはしない）
    expect(older!.y).toBeLessThan(firstBefore!.y);

    // 以降は見た目の確認で、ページ内の setTimeout を使うので時計を動かす
    await page.clock.resume();
    const look = await page.evaluate(async () => {
      const all = [...document.querySelectorAll('.appToastStack .appToast')] as HTMLElement[];
      // 入場の開始状態を再現する。2件目は「1件目だけフェード」の対象外。
      // **クラスを当てた直後に読まない。** 遷移中は現在値が返るので、必ず 1 に見えてしまう
      all[1]!.classList.add('appToast-enter-from', 'appToast-enter-active');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const enterOpacity = getComputedStyle(all[1]!).opacity;
      all[1]!.classList.remove('appToast-enter-from', 'appToast-enter-active');
      return {
        enterOpacity,
        colours: all.map((el) => getComputedStyle(el).backgroundColor),
        transitionProperty: getComputedStyle(all[0]!).transitionProperty,
      };
    });

    // 2件目は入場で透明にならない（積み上がる途中もフェードさせるとちらつく）
    expect(look.enterOpacity).toBe('1');
    // 最新以外は薄い。**ただしその変化に遷移時間を持たせない**
    expect(new Set(look.colours).size).toBe(2);
    expect(look.transitionProperty).not.toContain('background');
    // 位置もアニメーションさせない（`transform` があると押し上げが FLIP で動く）
    expect(look.transitionProperty).not.toContain('transform');
  });

  test('13d. 通知が4件目になっても、見えるのは3件までで高さも変わらない', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);
    await calc.deleteRow(calc.getRow(0));

    // undo / redo を交互に押すと、履歴を消費せずに通知だけ増やせる
    await calc.clickUndo();
    await calc.clickRedo();
    await calc.clickUndo();
    await expect(page.locator('.appToast:visible')).toHaveCount(3);
    const stack = page.locator('.appToastStack');
    const heightBefore = (await stack.boundingBox())!.height;

    // 4件目。押し出された最古が退場アニメーションで見えてはいけない
    await calc.clickRedo();
    await expect(page.locator('.appToast:visible')).toHaveCount(3);

    // 行数が変わらないので、スタックの高さも動かない（跳ねるとちらついて見える）
    expect((await stack.boundingBox())!.height).toBeCloseTo(heightBefore, 0);
    await page.waitForTimeout(400);
    expect((await stack.boundingBox())!.height).toBeCloseTo(heightBefore, 0);
  });

  test('13c. 通知はその場でフェードアウトする（上へずらさない）', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);
    await calc.deleteRow(calc.getRow(0));
    await calc.clickUndo();
    await calc.clickUndo();
    await expect(page.locator('.appToast')).toHaveCount(2);

    // 退場は 0.16 秒で終わるので、実際に消える瞬間を捉えるのは不安定になる。
    // 退場クラスを当てて終端の計算値を読む。**見たいのは CSS の詳細度**で、
    // 「最新以外を薄くする指定」が退場フェードを潰していないこと（過去に潰していた）。
    // **最初に消えるのは最古＝いちばん上**で、そこは薄くする指定が効いている側なので、
    // 先頭の要素を見ないと詳細度の衝突を踏めない。
    const state = await page.evaluate(async () => {
      const oldest = document.querySelector('.appToastStack .appToast') as HTMLElement;
      const before = oldest.getBoundingClientRect();
      // Vue が退場中に当てるのと同じ2つ
      oldest.classList.add('appToast-leave-active', 'appToast-leave-to');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const after = oldest.getBoundingClientRect();
      return {
        opacity: getComputedStyle(oldest).opacity,
        position: getComputedStyle(oldest).position,
        transform: getComputedStyle(oldest).transform,
        movedX: Math.round(after.x - before.x),
        movedY: Math.round(after.y - before.y),
        shrank: Math.round(before.width - after.width),
      };
    });

    expect(state.opacity).toBe('0');
    // **位置も大きさも変えない。** 流れから外す（`position: absolute`）と、
    // `max-width: 100%` が残った通知の幅で解決され直して左右から縮み、
    // 列の上端基準で置くぶん、次の通知が消えたときに下へ引きずられる
    expect(state.position).toBe('static');
    expect(state.transform).toBe('none');
    expect(state.movedX).toBe(0);
    expect(state.movedY).toBe(0);
    expect(state.shrank).toBe(0);
  });

  test('14. PC は元に戻す・やり直すを画面下中央に固定し、通知はそのすぐ上に出す', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.deleteRow(calc.getRow(0));

    // 計算機の上にあったボタンは無く、どこまでスクロールしても同じ位置で押せる
    await expect(page.getByTestId('calc-actions').getByTestId('history-undo-button')).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const dock = page.locator('.historyDock');
    const viewport = page.viewportSize()!;
    const dockBox = (await dock.boundingBox())!;
    expect(dockBox.x + dockBox.width / 2).toBeCloseTo(viewport.width / 2, 0);
    expect(dockBox.y + dockBox.height).toBeCloseTo(viewport.height - 16, 0);

    await calc.clickUndo();
    await calc.expectRowCount(1);
    const toastBox = (await page.locator('.appToast').first().boundingBox())!;
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(dockBox.y);
    expect(dockBox.y - (toastBox.y + toastBox.height)).toBeLessThanOrEqual(12);
  });

  test('15. Ctrl+Z / Ctrl+Y で元に戻す・やり直す。文字の入力欄の中ではブラウザの取り消しに任せる', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.deleteRow(calc.getRow(0));
    await calc.expectRowCount(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    await page.keyboard.press('Control+z');
    await calc.expectRowCount(1);
    await page.keyboard.press('Control+y');
    await calc.expectRowCount(0);
    await page.keyboard.press('Control+z');
    await calc.expectRowCount(1);
    await page.keyboard.press('Control+Shift+Z');
    await calc.expectRowCount(0);

    await box.searchInput.fill('abc');
    await box.searchInput.press('Control+z');
    await calc.expectRowCount(0);
    await expect(calc.undoButton).toBeEnabled();

    // モーダルの表示中は背面で何が戻ったか見えないので効かない
    const settings = new SettingsModalPage(page);
    await settings.openSettingsFromDesktop();
    await page.keyboard.press('Control+z');
    await settings.closeByButton();
    await calc.expectRowCount(0);
  });

  test('16. 元に戻す・やり直すの説明に、次に戻る操作の名前を出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    // 取り込みの直後なので、次に戻るのは取り込み
    await expect(calc.undoButton).toHaveAttribute('title', /^元に戻す：インポート \(/);
    await expect(calc.redoButton).toHaveAttribute('title', /^やり直す \(/);
    await calc.clickUndo();
    await expect(calc.undoButton).toBeDisabled();
    await expect(calc.redoButton).toHaveAttribute('title', /^やり直す：インポート \(/);
  });

  test('16b. Lvピッカーのスライダーを1回ドラッグした分は、元に戻す1回でまとめて戻る（1歩ずつ履歴を使わない）', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);
    const row = calc.getRow(0);
    const dst = calc.getRowDstLevelInput(row);
    const before = await dst.inputValue();

    const picker = row.getByTestId('dstLevel');
    await picker.getByTestId('level-picker-chevron').click();
    const range = picker.locator('input[type="range"]');
    const box0 = (await range.boundingBox())!;
    const y = box0.y + box0.height / 2;
    // 左端から右端まで、何段にも分けて動かす（Lv が何度も変わる）
    await page.mouse.move(box0.x + 4, y);
    await page.mouse.down();
    for (let i = 1; i <= 20; i += 1) await page.mouse.move(box0.x + 4 + ((box0.width - 8) * i) / 20, y);
    await page.mouse.up();
    await expect(dst).toHaveValue('70');
    await picker.getByTestId('level-picker-chevron').click();

    await calc.clickUndo();
    await expect(dst).toHaveValue(before);
    // 戻したのはドラッグだけ（その前の「計算機へ追加」は残る）
    await calc.expectRowCount(1);
  });
});

// ============================================================
// D. スロットタブ操作
// ============================================================
test.describe('04-calculator D. スロットタブ操作', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  /** 2つ目のスロットだけ種類を「アメブ」にして、2つ目と3つ目の表示を見分けられるようにする。 */
  async function prepareDistinctSlots(calc: CalcPanelPage): Promise<[string, string]> {
    await calc.clickSlotTab(1);
    await calc.setBoostKind('full');
    await calc.clickSlotTab(0);
    const second = (await calc.slotTabs.nth(1).textContent())!.trim();
    const third = (await calc.slotTabs.nth(2).textContent())!.trim();
    expect(second).not.toBe(third);
    return [second, third];
  }

  test('14a. スロットタブを横にドラッグして並べ替えられる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const [second, third] = await prepareDistinctSlots(calc);
    const from = (await calc.slotTabs.nth(1).boundingBox())!;
    const to = (await calc.slotTabs.nth(2).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    // 離したときの click で掴んだタブへ切り替わらない（選択中のタブは動かない）
    await expect(calc.slotTabs.nth(0)).toHaveAttribute('data-testid', 'calc-slot-tab-active');
    await expect(calc.slotTabs.nth(1)).toHaveText(third);
    await expect(calc.slotTabs.nth(2)).toHaveText(second);
    // ドラッグの後も、次に押したタブへは普通に切り替わる
    await calc.clickSlotTab(2);
    await expect(calc.slotTabs.nth(2)).toHaveAttribute('data-testid', 'calc-slot-tab-active');
  });

  test('14b. Pointer Events が無いブラウザ（古い Safari）でも、マウスでスロットタブを並べ替えられる', async ({ page }) => {
    await page.evaluate(() => {
      delete (window as { PointerEvent?: unknown }).PointerEvent;
    });
    const calc = new CalcPanelPage(page);
    const [second, third] = await prepareDistinctSlots(calc);
    const from = (await calc.slotTabs.nth(1).boundingBox())!;
    const to = (await calc.slotTabs.nth(2).boundingBox())!;
    const y = from.y + from.height / 2;
    // pointer のイベントを出さず、mouse だけを送る
    await calc.slotTabs.nth(1).dispatchEvent('mousedown', { button: 0, clientX: from.x + from.width / 2, clientY: y });
    await page.evaluate(([x, y]) => {
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x - 20, clientY: y }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y }));
    }, [to.x + to.width / 2, y]);
    await expect(calc.slotTabs.nth(1)).toHaveText(third);
    await expect(calc.slotTabs.nth(2)).toHaveText(second);
  });

  test('14c. iOS 以外では viewport に maximum-scale を足さない（Android ではピンチでの拡大まで止めてしまう）', async ({ page }) => {
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', 'width=device-width, initial-scale=1.0');
  });

  test('14. スロットタブが3つ表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const count = await calc.getSlotTabCount();
    expect(count).toBe(3);
  });

  test('15. スロットタブをクリックで切り替えできる', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    // 最初は0番目がアクティブ
    await expect(calc.activeSlotTab).toBeVisible();

    // 2番目のタブをクリック
    await calc.clickSlotTab(1);
    // アクティブタブが切り替わる（UIが更新される）
    await page.waitForTimeout(100);
  });

  test('16. アクティブタブにブースト種別のメニューが表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await expect(calc.slotMenuTrigger).toBeVisible();
    // 倍率はイベントの設定で変わるので、種類の名前だけ見る
    await expect(calc.slotMenuTrigger).toHaveText(/^ミニブ（/);
  });

  test('16c. スロットのメニューはキーボードで開いて種類を選べる（開くと選んでいる種類にフォーカスが入る）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await calc.slotMenuTrigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(calc.slotMenu).toBeVisible();
    await expect(calc.slotMenuKind('mini')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(calc.slotMenuKind('full')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(calc.slotMenu).toHaveCount(0);
    await expect(calc.slotMenuTrigger).toHaveAttribute('data-value', 'full');
    await expect(calc.slotMenuTrigger).toBeFocused();

    // 押せない行（空のスロットのクリア）にも止まるが、Enter では何も起きず閉じない。Escape で閉じてボタンへ戻る
    await page.keyboard.press('ArrowDown');
    await expect(calc.slotMenuKind('full')).toBeFocused();
    await page.keyboard.press('End');
    await expect(calc.slotMenuClear).toBeFocused();
    await expect(calc.slotMenuClear).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(calc.slotMenu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(calc.slotMenu).toHaveCount(0);
    await expect(calc.slotMenuTrigger).toBeFocused();
  });

  test('16d. スロットのメニューは外側を押すと閉じる。一覧の上で押して横へ動かしても、タブは並べ替わらない', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const [second, third] = await prepareDistinctSlots(calc);
    await calc.openSlotMenu();
    const item = (await calc.slotMenuKind('none').boundingBox())!;
    const to = (await calc.slotTabs.nth(2).boundingBox())!;
    const y = item.y + item.height / 2;
    await page.mouse.move(item.x + item.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, y, { steps: 5 });
    await page.mouse.up();
    await expect(calc.slotTabs.nth(0)).toHaveAttribute('data-testid', 'calc-slot-tab-active');
    await expect(calc.slotTabs.nth(1)).toHaveText(second);
    await expect(calc.slotTabs.nth(2)).toHaveText(third);
    // 押した行の外で離したので、種類は変わらず、メニューも開いたまま
    await expect(calc.slotMenu).toBeVisible();
    expect(await calc.getBoostKind()).toBe('mini');

    await calc.panelTitle.click();
    await expect(calc.slotMenu).toHaveCount(0);
  });

  test('16e. 選択中のタブを横にドラッグして離しても、メニューは開かない（ドラッグの後の click を捨てる）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const tab = (await calc.activeSlotTab.boundingBox())!;
    const x = tab.x + tab.width / 2;
    const y = tab.y + tab.height / 2;
    // 選択中のタブの中で動かして戻す（並べ替わらず、離したときの click はメニューのボタンへ届く位置）
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 5 });
    await page.mouse.up();
    await expect(calc.slotTabs.nth(0)).toHaveAttribute('data-testid', 'calc-slot-tab-active');
    await expect(calc.slotMenu).toHaveCount(0);
    // 次に押したときは普通に開く
    await calc.slotMenuTrigger.click();
    await expect(calc.slotMenu).toBeVisible();
  });

  test('16f. 表示倍率が 100% 以外の Chrome でも、メニューの一覧はタブと同じ幅で、下の計算機の枠の線を隠す', async ({ page }) => {
    // Chrome の拡大・表示倍率（125% など）と同じく、線の太さが画素に丸められる状態にする（2px → 1.6px）。
    // 一覧を線の太さでずらして置くと、ここで左右に 0.5px 広がり、上端も下がる（縦線のずれと細い横線）
    const calc = new CalcPanelPage(page);
    await page.evaluate(() => { document.documentElement.style.zoom = '1.25'; });
    await calc.openSlotMenu();
    const r = await page.evaluate(() => {
      const rect = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)!.getBoundingClientRect();
      const tab = rect('calc-slot-tab-active');
      const list = rect('calc-slot-menu');
      // タブの並びの下端 = 計算機の枠の上端（タブは top: 2px で枠の線に重ねてある）
      const tabs = rect('calc-slot-tabs');
      return { tabLeft: tab.left, tabRight: tab.right, listLeft: list.left, listRight: list.right, listTop: list.top, boxTop: tabs.bottom };
    });
    expect(r.listLeft).toBeCloseTo(r.tabLeft, 2);
    expect(r.listRight).toBeCloseTo(r.tabRight, 2);
    expect(r.listTop).toBeCloseTo(r.boxTop, 2);
  });

  test('17. ブースト種別を「フル」に変更できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    await calc.setBoostKind('full');
    const kind = await calc.getBoostKind();
    expect(kind).toBe('full');
  });

  test('18. ブースト種別を「なし」に変更すると表示が変わる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const box = new BoxPanelPage(page);

    // ポケモンを追加
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();

    await box.selectBoxTile(0);
    await box.clickApplyToCalc();

    // 「なし」に変更
    await calc.setBoostKind('none');

    // ブースト関連のUIが変わる（アメブバーが非表示になる）
    await expect(calc.boostCandyBar).not.toBeVisible();
  });
});

// ============================================================
// E. 行の入力操作
// ============================================================
test.describe('04-calculator E. 行の入力操作', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    // 低レベルポケモン（Lv25マルノーム）を使用 - Lv70はEXP入力不可のため
    await box.fillImportText(testConfig.importData.lowLevelPokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('19. 現在レベル（srcLevel）を変更できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const srcLevelBtn = calc.getRowSrcLevelButton(row);

    // ピッカーを開いて操作
    await srcLevelBtn.click();
    const levelPickPopover = page.locator('.levelPick__popover');
    await expect(levelPickPopover).toBeVisible();

    // レベルを変更（現在Lvを50に - マルノームはLv55なので55以下を選択）
    const levelChip = levelPickPopover.locator('button').filter({ hasText: '50' });
    await levelChip.click();

    // 閉じる
    const closeBtn = levelPickPopover.locator('button').filter({ hasText: '閉じる' });
    await closeBtn.click();
  });

  test('20. 目標レベル（dstLevel）を変更できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const levelPickPopover = page.locator('.levelPick__popover');

    // 目標Lvピッカーを開く（マルノームはLv55なので55以上を選択可能）
    const dstLevelBtn = calc.getRowDstLevelButton(row);
    await dstLevelBtn.click();
    await expect(levelPickPopover).toBeVisible();

    // 60をクリック（現在Lv55より高いので選択可能）
    await levelPickPopover.locator('button').filter({ hasText: '60' }).click();
    await levelPickPopover.locator('button').filter({ hasText: '閉じる' }).click();
  });

  test('21. あとEXPを入力できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const expInput = calc.getRowExpRemainingInput(row);

    await expInput.fill('500');
    const value = await expInput.inputValue();
    expect(value).toBe('500');
  });

  test('21b. あとEXPを全削除してから入力し直せる（確定はblur）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const expInput = calc.getRowExpRemainingInput(row);

    await expInput.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await page.keyboard.press('Backspace');
    await expect(expInput).toHaveValue('');

    await page.keyboard.type('1064');
    await expect(expInput).toHaveValue('1064');

    await page.locator('#neo-calc .panel__head').click();
    await expect(expInput).toHaveValue('1064');
  });

  test('22. 種族アメ在庫を入力できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const candyInput = calc.getRowSpeciesCandyInput(row);

    await candyInput.fill('100');
    const value = await candyInput.inputValue();
    expect(value).toBe('100');
  });

  // 「在庫を設定してください」はアメ在庫が空のときだけ出す。
  // 実使用アメが 0 かどうかで判定すると、在庫があっても出てしまう状態が2つある。
  test('22b. 在庫があれば、アメを1個も使わない状態でも在庫警告を出さない', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    const warning = page.getByTestId('calc-no-stock-warning');

    await expect(warning, '在庫未設定なら出る').toBeVisible();

    await calc.clickSettings();
    await settings.setUniversalCandy('S', 9999);
    await settings.setTotalShards('9999999');
    await settings.closeByButton();
    await expect(warning, '在庫を設定したら消える').toHaveCount(0);

    // 元Lv = 目標Lv（育てる余地がないのでアメを使わない）
    const srcLevel = Number(await calc.getRowSrcLevelInput(row).inputValue());
    await calc.setRowDstLevel(row, srcLevel);
    await page.waitForTimeout(600);
    await expect(warning, '元Lv=目標Lvでも出さない').toHaveCount(0);

    // 睡眠目標が大きく、睡眠EXPだけで目標に届く（アメの担当分が 0 になる）
    await calc.setRowDstLevel(row, srcLevel + 1);
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });
    await page.waitForTimeout(600);
    await expect(warning, '睡眠だけで目標に届いても出さない').toHaveCount(0);
  });

  test('23. ブースト到達レベルを変更できる（ピッカー）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const boostLevelBtn = calc.getRowBoostReachLevelButton(row);

    await boostLevelBtn.click();
    const levelPickPopover = page.locator('.levelPick__popover');
    await expect(levelPickPopover).toBeVisible();

    const closeBtn = levelPickPopover.locator('button').filter({ hasText: '閉じる' });
    await closeBtn.click();
  });

  // 割合スライダーは廃止。同じ調整はアメブ目標Lv（Lv単位）で行う（設計書§4.2）。
  test('24. アメブ目標Lvを下げるとアメブ個数が減る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    const boostCandyInput = calc.getRowBoostCandyInput(row);
    const before = await boostCandyInput.inputValue();
    const beforeDerived = await boostCandyInput.getAttribute('placeholder');
    expect(before).toBe('');
    expect(Number(beforeDerived)).toBeGreaterThan(0);

    // アメブ目標Lvを現在Lvまで下げると、必要なアメブ個数は0になる
    const boostLevelInput = calc.getRowBoostReachLevelInput(row);
    await boostLevelInput.fill(String(await calc.getRowSrcLevelInput(row).inputValue()));
    await boostLevelInput.blur();
    await page.waitForTimeout(300);

    const after = await boostCandyInput.inputValue();
    const afterDerived = await boostCandyInput.getAttribute('placeholder');
    expect(after).toBe('');
    expect(Number(afterDerived)).toBeLessThan(Number(beforeDerived));
  });

  test('25. アメブ個数を入力できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const boostCandyInput = calc.getRowBoostCandyInput(row);

    await boostCandyInput.fill('100');
    const value = await boostCandyInput.inputValue();
    expect(value).toBe('100');
  });

  test('25a. 画面上側のアメブ個数でEnterを押してもスクロール位置を維持する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const boostCandyInput = calc.getRowBoostCandyInput(calc.getRow(0));

    await page.setViewportSize({ width: 390, height: 700 });
    await page.locator('#neo-calc').evaluate((panel) => {
      const spacer = document.createElement('div');
      spacer.style.height = '1000px';
      panel.appendChild(spacer);
    });
    // BOX→計算機追加直後の位置維持処理を、実際に入力欄へ触れた場合と同様に終了させる。
    await page.locator('body').dispatchEvent('pointerdown');
    await page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'auto';
      document.documentElement.style.overflowAnchor = 'none';
    });

    for (const value of ['', '0', '123']) {
      await boostCandyInput.evaluate((element) => {
        window.scrollBy(0, element.getBoundingClientRect().top - 200);
      });
      await expect.poll(() => boostCandyInput.evaluate((element) => element.getBoundingClientRect().top))
        .toBeGreaterThan(190);
      await expect.poll(() => boostCandyInput.evaluate((element) => element.getBoundingClientRect().top))
        .toBeLessThan(210);

      await boostCandyInput.fill(value);
      const before = await page.evaluate(() => window.scrollY);
      // Locator.press() は要素を自動スクロールするため、実際のユーザー操作と同じく
      // フォーカス済みの入力欄へキーボードイベントだけを送る。
      await page.keyboard.press('Enter');
      await page.waitForTimeout(500);

      expect(
        await page.evaluate(() => window.scrollY),
        `入力値 ${JSON.stringify(value)} のEnter確定で動かない`,
      ).toBe(before);
    }
  });

  // 手法1（同じであるべき2入力）を DOM 経路で回す。アメブ個数欄は `@input` 直結なので
  // 打鍵ごとに再計算が走る。`fill()` は中間状態を1つも通らないため、確定値だけを見ている
  // 既存テストではここを検出できない（設計書 §10.1 / §11.1 / §11.5 と同じ型の穴）。
  test('25b. アメブ個数を1文字ずつ打っても、一括入力と同じ状態に落ち着く', async ({ page, browser }) => {
    const readState = async (calc: CalcPanelPage) => {
      const row = calc.getRow(0);
      return {
        boostCandy: await calc.getRowBoostCandyInput(row).inputValue(),
        dstLevel: await calc.getRowDstLevelInput(row).inputValue(),
        boostReachLevel: await calc.getRowBoostReachLevelInput(row).inputValue(),
      };
    };

    // 1文字ずつ: '1' → '10' → '100' の3回ハンドラが走る
    const calc = new CalcPanelPage(page);
    const input = calc.getRowBoostCandyInput(calc.getRow(0));
    await input.click();
    await input.pressSequentially('100', { delay: 50 });
    await input.blur();
    await expect(input).toHaveValue('100');
    await page.waitForTimeout(400);
    const byKeystroke = await readState(calc);

    // 対照は別コンテキストで作る。同じページで作り直すと localStorage と
    // ラチェット済みの目標Lvが残り、「同じであるべき2入力」が成立しない。
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      const otherBox = new BoxPanelPage(other);
      const otherCalc = new CalcPanelPage(other);
      await other.goto('/');
      await otherBox.openImportPanel();
      await otherBox.fillImportText(testConfig.importData.lowLevelPokemon);
      await otherBox.clickImport();
      await otherBox.selectBoxTile(0);
      await otherBox.clickApplyToCalc();
      await otherCalc.setRowBoostCandy(otherCalc.getRow(0), 100);
      await other.waitForTimeout(400);

      expect(byKeystroke).toEqual(await readState(otherCalc));
    } finally {
      await context.close();
    }

    // 打鍵の往復。桁を足してから消して同じ値へ戻したとき、行の状態も元へ戻る。
    // 途中の打鍵が破壊的な副作用を持つと、ここで戻らなくなる。
    await input.click();
    await input.press('End');
    await input.pressSequentially('00', { delay: 50 });
    await expect(input).toHaveValue('10000');
    await page.waitForTimeout(400);
    for (let i = 0; i < 2; i++) await input.press('Backspace');
    await input.blur();
    await expect(input).toHaveValue('100');
    await page.waitForTimeout(400);

    expect(await readState(calc)).toEqual(byKeystroke);
  });

  test('25c. アメ在庫＋睡眠は保存値を残したまま半ロックし、下スピンで在庫上限へ収束する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    await calc.setBoostKind('full');

    const dstLevel = calc.getRowDstLevelInput(row);
    await dstLevel.fill('70');
    await dstLevel.blur();
    await calc.setRowSpeciesCandy(row, 350);
    await calc.chooseSleepTarget(row, { base: 'sleep', stock: true });
    await calc.setRowBoostCandy(row, 300);

    const boostCandy = calc.getRowBoostCandyInput(row);
    await calc.setRowSpeciesCandy(row, 250);
    await expect(boostCandy).toHaveValue('300');
    await expect(boostCandy).toHaveAttribute('max', '250');
    await expect(boostCandy).toHaveAttribute('placeholder', '250');
    await expect(boostCandy).not.toBeDisabled();
    // 在庫で止まるのはアメを在庫の分だけ使い、残りを睡眠で上げるモードの意図どおりなので、赤枠・案内は出さない。
    // 在庫をアメブにするか通常アメにするかはユーザーが決めるので、アメブ2欄は破線にしない。
    // 破線は、このモードで使えないアメ個数指定欄だけ（2026-09-26）
    await expect(boostCandy).not.toHaveClass(/field__input--sleepCapped/);
    await expect(row.getByTestId('boostReachLevel')).not.toHaveClass(/levelPick--sleepCapped/);
    await expect(calc.getRowCandyTargetInput(row)).toHaveClass(/field__input--allSleep/);
    await expect(calc.getRowCandyTargetInput(row)).toBeDisabled();
    await expect(boostCandy).not.toHaveAttribute('title');
    await expect(row.getByTestId('hintBtn')).not.toHaveClass(/hintIcon--warn/);

    await expect(calc.getRowBoostReachLevelInput(row)).toHaveAttribute('max', '59');
    await calc.openLevelPicker(row, 'boostReachLevel');
    const boostPicker = row.getByTestId('boostReachLevel');
    await expect(boostPicker.getByTestId('level-picker-warn')).toHaveCount(0);
    await expect(boostPicker.getByTestId('level-picker-note')).toHaveCount(0);
    await page.locator('.levelPick__popover').getByRole('button', { name: '閉じる' }).click();

    await boostCandy.focus();
    await page.keyboard.press('ArrowDown');
    await expect(boostCandy).toHaveValue('250');
  });

  test('26. 個数指定後も到達可能行は表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const candyTargetInput = calc.getRowCandyTargetInput(row);

    await candyTargetInput.fill('50');
    await candyTargetInput.blur();

    // 到達可能行が表示される
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow).toBeVisible();
  });

  // 1000h/2000hチップは睡眠目標時間ドロップダウンへ統合（設計書§5.5）
  // 睡眠目標は個数指定を埋めない。目的は「目標Lvへ到達すること」のままで、
  // アメ数は「目標まで」行に導出値として出る（設計書§10.10）
  test('27. 睡眠目標1000hは個数指定を埋めず、必要アメ数だけを減らす', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    const candyTargetInput = calc.getRowCandyTargetInput(row);
    const requiredCandy = async () =>
      Number((await calc.getRowResultValue(row, 'required', 'candy')).replace(/,/g, ''));

    // 現在Lvを25に設定（Lv25→Lv60で十分な必要アメ数が発生するように）
    await calc.setRowSrcLevel(row, 25);
    await calc.setRowSpeciesCandy(row, '2000');
    await calc.clickSettings();
    await settings.setTotalShards('2000000');
    await settings.setDailySleepHours(13);
    await disableGrowthIncense(settings);
    await settings.closeByButton();

    const dstBefore = await calc.getRowDstLevelInput(row).inputValue();
    // planner は debounce するので、睡眠なしの必要アメ数が出そろってから基準値を取る
    await expect.poll(async () => requiredCandy()).toBeGreaterThan(0);
    const candyBefore = await requiredCandy();

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    // 個数指定欄は空のまま（＝目的は目標Lv到達）。目標Lvも動かない
    await expect(candyTargetInput).toHaveValue('');
    await expect.poll(async () => requiredCandy()).toBeLessThan(candyBefore);
    expect(await calc.getRowDstLevelInput(row).inputValue()).toBe(dstBefore);

    const mark = markForSleep({
      targetSleepHours: 1000,
      nature: 'down',
      dailySleepHours: 13,
      sleepExpBonus: 1,
      schedule: maxEventSchedule,
    });
    await expect.poll(async () =>
      Number((await calc.getRowRemainingExp(row)).replace(/,/g, ''))
    ).toBeLessThanOrEqual(mark.sleepExp);

    const sleepTime = await calc.getRowSleepTime(row);
    const displayedDays = Number(sleepTime.match(/約(\d+)日/)?.[1] ?? 0);
    expect(displayedDays).toBeLessThanOrEqual(mark.requiredDays);
    expect(sleepTime).not.toContain('1014時間');

    // 同じ選択肢を選び直しても結果が変わらない（冪等。設計書§5.3）
    const candyAt1000 = await requiredCandy();
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    await page.waitForTimeout(300);
    expect(await requiredCandy()).toBe(candyAt1000);

    // 睡眠目標を上げると、目標Lvは変わらず必要アメ数だけが減る（設計書§9）
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });
    await expect.poll(async () => requiredCandy()).toBeLessThan(candyAt1000);
    await expect(candyTargetInput).toHaveValue('');
    expect(await calc.getRowDstLevelInput(row).inputValue()).toBe(dstBefore);
  });

  test('27b. すべて睡眠はアメ資源を0にし、アメ入力を無効化して必要睡眠時間を表示する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const sleepTarget = calc.getRowSleepTargetSelect(row);
    const candyTarget = calc.getRowCandyTargetInput(row);
    const boostCandy = calc.getRowBoostCandyInput(row);

    await calc.setRowSrcLevel(row, 25);
    await calc.setRowDstLevel(row, 60);
    await calc.setRowBoostCandy(row, 25);
    await calc.setRowCandyTarget(row, 100);
    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });

    // 閉じたときの表示は「睡眠」（アメ在庫のチェックが無いので絵文字は付かない）。一覧の行の名前も「睡眠」
    await expect(sleepTarget).toHaveText('睡眠');
    await calc.openSleepTarget(row);
    await expect(page.getByTestId('sleep-target-dropdown').locator('[data-option="sleep"]')).toHaveText('睡眠');
    await expect(page.getByTestId('sleep-target-stock-check')).not.toBeChecked();
    await calc.closeSleepTarget();
    await expect(candyTarget).toBeDisabled();
    await expect(candyTarget).toHaveValue('');
    await expect(boostCandy).toBeDisabled();
    await expect(row.getByTestId('boostCandyReset')).toBeDisabled();
    await expect(row.getByTestId('boostReachLevel').getByTestId('level-picker-trigger')).toBeDisabled();
    await expect.poll(async () => calc.getRowResultValue(row, 'required', 'candy')).toBe('0');
    await expect.poll(async () => calc.getRowResultValue(row, 'required', 'shards')).toBe('0');
    await expect.poll(async () => calc.getRowSleepTime(row)).not.toBe('');

    await calc.chooseSleepTarget(row, { base: 'none' });
    await expect(candyTarget).toBeEnabled();
    await expect(boostCandy).toBeEnabled();
    await expect(boostCandy).toHaveValue('25');
  });

  test('27c. すべて睡眠で編集できない3欄は破線になり、理由は各欄の場所で読める', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const candyTarget = calc.getRowCandyTargetInput(row);
    const boostCandy = calc.getRowBoostCandyInput(row);
    const boostReach = row.getByTestId('boostReachLevel');
    const allSleepNote = page.getByTestId('calc-hint-all-sleep-note');

    // 対照: すべて睡眠でなければ破線も案内も出ない
    await expect(candyTarget).not.toHaveClass(/field__input--allSleep/);
    await expect(boostCandy).not.toHaveClass(/field__input--allSleep/);
    await expect(boostReach).not.toHaveClass(/levelPick--allSleep/);

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });

    await expect(candyTarget).toHaveClass(/field__input--allSleep/);
    await expect(boostCandy).toHaveClass(/field__input--allSleep/);
    await expect(boostReach).toHaveClass(/levelPick--allSleep/);
    // すべて睡眠の案内は選んだモードの説明で、直すべき問題ではないので ? は赤くしない
    await expect(row.getByTestId('hintBtn')).not.toHaveClass(/hintIcon--warn/);

    // 破線の理由は3欄それぞれの場所で読める。アメ関連はヒント2つ、
    // アメブ目標Lvには ? が無いのでピッカー内の note（disabled でも開ける）で読ませる。
    await row.getByTestId('hintBtn').click();
    await expect(allSleepNote).toContainText('睡眠（アメ在庫なし）ではアメを使いません');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    await row.getByTestId('candyTargetHintBtn').click();
    await expect(allSleepNote).toContainText('睡眠（アメ在庫なし）ではアメを使いません');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 上限（MAX_LEVEL）には余裕があるので、note は disabled 分岐でしか出ない
    await boostReach.getByTestId('level-picker-chevron').click();
    await expect(boostReach.getByTestId('level-picker-note')).toContainText('睡眠（アメ在庫なし）ではアメを使いません');
    await boostReach.getByTestId('level-picker-chevron').click();

    // 解除すれば破線も案内も消える（残ると編集できるのに編集不能に見える）
    await calc.chooseSleepTarget(row, { base: 'none' });
    await expect(candyTarget).not.toHaveClass(/field__input--allSleep/);
    await expect(boostCandy).not.toHaveClass(/field__input--allSleep/);
    await expect(boostReach).not.toHaveClass(/levelPick--allSleep/);
    await row.getByTestId('hintBtn').click();
    await expect(page.getByTestId('calc-hint-popover')).toBeVisible();
    await expect(allSleepNote).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
    await boostReach.getByTestId('level-picker-chevron').click();
    await expect(boostReach.getByTestId('level-picker-note')).toHaveCount(0);
  });

  test('28. 睡眠目標2000hを設定・解除しても個数指定は空のままになる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    const candyTargetInput = calc.getRowCandyTargetInput(row);

    // 現在Lvを25に設定（Lv25→Lv60で十分な必要アメ数が発生するように）
    await calc.setRowSrcLevel(row, 25);
    await calc.setRowSpeciesCandy(row, '2000');
    await calc.clickSettings();
    await settings.setTotalShards('2000000');
    await disableGrowthIncense(settings);
    await settings.closeByButton();

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });
    await expect(candyTargetInput).toHaveValue('');

    const mark = markForSleep({
      targetSleepHours: 2000,
      nature: 'down',
      dailySleepHours: 8.5,
      sleepExpBonus: 1,
      schedule: maxEventSchedule,
    });
    await expect.poll(async () =>
      Number((await calc.getRowRemainingExp(row)).replace(/,/g, ''))
    ).toBeLessThanOrEqual(mark.sleepExp);

    // 睡眠目標を解除しても個数指定には触れない（設計書§10.10）
    await calc.chooseSleepTarget(row, { base: 'none' });
    await page.waitForTimeout(400);
    await expect(candyTargetInput).toHaveValue('');
  });

  test('28b. 累計995h／999hは残りを1日へ切り上げ、1000h以上は0日を使用する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    await calc.setRowSrcLevel(row, 25);
    await calc.setRowSpeciesCandy(row, '2000');
    await calc.clickSettings();
    await settings.setTotalShards('2000000');
    await disableGrowthIncense(settings);
    await settings.closeByButton();

    const roundedOneDay = markForSleep({
      targetSleepHours: 1,
      nature: 'down',
      dailySleepHours: 8.5,
      sleepExpBonus: 1,
      schedule: maxEventSchedule,
    });
    expect(roundedOneDay.requiredDays).toBe(1);

    // 睡眠目標時間はドロップダウン、累計睡眠時間はラベルの添え字リンクから編集する（設計書§5.5）
    const setCurrentSleepHours = async (hours: number) => {
      await calc.getRowSleepTargetCurrentLink(row).click();
      const input = page.getByTestId('sleep-hint-hours-input');
      await input.fill(String(hours));
      await input.blur();
      await page.getByTestId('sleep-hint-overlay').click({ position: { x: 5, y: 5 } });
    };

    // 個数指定は埋まらないので、必要アメ数は「目標まで」行から読む（設計書§10.10）
    const requiredCandy = async () =>
      Number((await calc.getRowResultValue(row, 'required', 'candy')).replace(/,/g, ''));

    const candyTargets: number[] = [];
    for (const currentHours of [995, 999]) {
      await setCurrentSleepHours(currentHours);
      await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });

      await expect.poll(async () =>
        Number((await calc.getRowRemainingExp(row)).replace(/,/g, ''))
      ).toBeLessThanOrEqual(roundedOneDay.sleepExp);
      await expect(calc.getRowCandyTargetInput(row)).toHaveValue('');
      await expect.poll(requiredCandy).toBeGreaterThan(0);
      candyTargets.push(await requiredCandy());
      const usedRow = calc.getRowUsedRow(row);
      await expect(usedRow.getByText('アメ到達Lv', { exact: true })).toBeVisible();
      await expect(usedRow.getByText('到達Lv', { exact: true })).toHaveCount(0);
    }
    // 995h も 999h も「残り1日」へ切り上がるので結果は同じ（冪等）
    expect(candyTargets[0]).toBe(candyTargets[1]);

    // 累計が目標に達していれば、これから寝る時間は0になり睡眠EXPは乗らない
    await setCurrentSleepHours(1000);
    await expect.poll(async () => requiredCandy()).toBeGreaterThan(candyTargets[1]);
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow.getByText('到達Lv', { exact: true })).toBeVisible();
    await expect(usedRow.getByText('アメ到達Lv', { exact: true })).toHaveCount(0);
  });

  test('28c. 睡眠だけで目標を超える行に睡眠到達Lvを出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const usedRow = calc.getRowUsedRow(row);

    await calc.setRowSrcLevel(row, 50);
    await calc.setRowDstLevel(row, 55);
    await expect(usedRow).toBeVisible();

    // 対照: 睡眠目標が無い行では出さない
    await expect(usedRow.getByText('睡眠到達Lv', { exact: true })).toHaveCount(0);
    expect(await calc.getRowSleepReachLevel(row)).toBe('');

    // 累計を先に入れ、睡眠目標そのものではなく「これから寝る時間」が表示されることを固定する。
    // 累計0h では誤って目標値2000hをそのまま出してもテストが通るため、差が出る500hにする。
    await calc.getRowSleepTargetCurrentLink(row).click();
    const currentSleepHoursInput = page.getByTestId('sleep-hint-hours-input');
    await currentSleepHoursInput.fill('500');
    await currentSleepHoursInput.blur();
    await page.getByTestId('sleep-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 残り1500hの睡眠EXPは Lv50→55（8,812EXP）を超える。
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });
    await expect.poll(async () => calc.getRowSleepReachLevel(row)).toMatch(/^約\d+\.\d（1500時間）$/);

    // 小数1桁・切り捨て。整数部は目標Lvより高い（設計書『睡眠育成の拡張』§3.3）
    const sleepReach = await calc.getRowSleepReachLevel(row);
    expect(Number(sleepReach.replace('約', '').replace(/（.*$/, ''))).toBeGreaterThan(55);

    // アメ到達Lvは睡眠前の地点なので現在Lvのまま。別の地点であることを固定する。
    // 結果欄は planner の debounce 後に更新されるので、1回読みではなく待って判定する
    await expect.poll(async () => calc.getRowReachedLevel(row)).toBe('50');

    // 並び順: 残EXP（目標Lvまでの時間）→ 睡眠到達Lv（睡眠目標を寝きった時点）。
    // 逆に置くと、どちらの時間がどちらの到達点のものか読めなくなる
    const orderedSleepResults = await usedRow
      .locator('[data-testid="result-remaining-exp"], [data-testid="result-sleep-reached-level"]')
      .evaluateAll(elements => elements.map(element => element.getAttribute('data-testid')));
    expect(orderedSleepResults).toEqual(['result-remaining-exp', 'result-sleep-reached-level']);

    // 睡眠目標を外すと消え、ラベルも「到達Lv」へ戻る
    await calc.chooseSleepTarget(row, { base: 'none' });
    await expect.poll(async () => calc.getRowSleepReachLevel(row)).toBe('');
    await expect(usedRow.getByText('到達Lv', { exact: true })).toBeVisible();
  });

  /**
   * ボーナス明細は「到達可能」行の**内側**に開く。
   * 外へ出すと到達可能行との所属関係が失われる（回帰）。
   */
  test('28d. ボーナス明細は到達可能行の中に開き、トグルで閉じられる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const usedRow = calc.getRowUsedRow(row);

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });

    const toggle = row.getByTestId('result-bonus-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();

    const details = row.getByTestId('result-bonus-details');
    await expect(details).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // 「結果欄の中」＝到達可能行の子孫であること。ここが外れると取り残しが起きる
    await expect(usedRow.getByTestId('result-bonus-details')).toHaveCount(1);
    await expect(details.getByText('合計', { exact: true })).toBeVisible();

    await toggle.click();
    await expect(details).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  /** ボーナス明細の列ごとのセル数。4列が欠けずに揃っているかを見るために使う。 */
  async function cellCountsByColumn(details: Locator) {
    return {
      name: await details.locator('.calcRow__bonusName').count(),
      mult: await details.locator('.calcRow__bonusMult').count(),
      amount: await details.locator('.calcRow__bonusAmount').count(),
      exp: await details.locator('.calcRow__bonusExp').count(),
    };
  }

  /**
   * 明細の中身。store が正しく返しても画面が組み立て損ねる回帰を止める。
   * 4列（種類 / 倍率 / 日数 / EXP）と合計、素EXPの行名を固定する。
   */
  test('28e. ボーナス明細は種類・倍率・日数・EXPの4列と合計を出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });
    await row.getByTestId('result-bonus-toggle').click();

    const details = row.getByTestId('result-bonus-details');
    await expect(details).toBeVisible();

    // 4列はどの行でも欠けない（合計行も含めて同数）。欠けると grid の桁が総崩れになる
    const cellCounts = await cellCountsByColumn(details);
    expect(cellCounts.name).toBeGreaterThan(1);
    expect(new Set(Object.values(cellCounts)).size).toBe(1);

    // 先頭は素EXPの行。全睡眠日が対象なので日数が入り、加算ぶんではないので「+」は付かない
    const names = details.locator('.calcRow__bonusName');
    await expect(names.first()).toHaveText('素EXP');
    const firstExp = details.locator('.calcRow__bonusExp').first();
    await expect(firstExp).toHaveText(/^[\d,]+EXP$/);
    await expect(details.locator('.calcRow__bonusAmount').first()).toHaveText(/^\d+日$/);
    // 倍率は独立した列のチップ（種類名に混ぜない）
    await expect(details.locator('.calcRow__bonusMultChip').first()).toHaveText(/^×[\d.]+$/);

    // 合計は最終行。この計画を寝きるともらえる睡眠EXP
    await expect(names.last()).toHaveText('合計');
    await expect(details.locator('.calcRow__bonusExp').last()).toHaveText(/^[\d,]+EXP$/);
  });

  test('28f. 1晩の計画は日別の1行になり、睡眠時間とEXPを出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    // 残EXP を1回の睡眠で届く量まで下げる（現在Lvの次のLvを目標にして、あとEXPを小さくする）
    const srcLevel = Number(await calc.getRowSrcLevelInput(row).inputValue());
    await calc.setRowDstLevel(row, srcLevel + 1);
    // この個体はEXP性格下降で1日あたり約82EXP。80なら1晩に収まる。
    await calc.setRowExpRemaining(row, 80);
    // 到達可能行は常時 visible なので、visible を計算完了待ちに使えない。
    // 入力前の結果も「時間」を含み得るため、残EXPの値で更新完了を特定する。
    await expect.poll(async () => calc.getRowRemainingExp(row)).toBe('80');
    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });

    // 実時間は行の見出しに出る（「約N日」ではない）ことがこの行の目印
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow.getByTestId('result-sleep-time')).toHaveText(/時間/);

    await row.getByTestId('result-bonus-toggle').click();
    const details = row.getByTestId('result-bonus-details');
    await expect(details).toBeVisible();

    // 3晩以内は日別だけ。種類別の行は作らない（1晩ぶんの日付行と合計行になる）。
    await expect(details.locator('.calcRow__bonusNightDate')).toHaveCount(1);
    await expect(details.locator('.calcRow__bonusName')).toHaveText(['合計']);
    await expect(details.locator('.calcRow__bonusAmount')).toBeEmpty();

    const nightTimes = details.locator('.calcRow__bonusNightTime');
    await expect(nightTimes.first().locator('> [aria-hidden="true"]')).toHaveText(/^(\d+h)?(\d+m)?$/);
    expect(await nightTimes.first().ariaSnapshot()).toMatch(/睡眠時間/);
    // EXPは「素＋上乗せ」。上乗せの無い晩は素だけ。
    const nightExp = details.locator('.calcRow__bonusNightExp > [aria-hidden="true"]');
    await expect(nightExp).toHaveText([/^[\d,]+(＋[\d,]+)?EXP$/]);
    // 合計は出る
    await expect(details.locator('.calcRow__bonusExp').last()).toHaveText(/^[\d,]+EXP$/);
  });

  test('26c. 睡眠EXPでアメブが頭打ちのとき、アメブ目標Lvピッカーに理由が出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });

    // 値は変えられないが、理由を読むためにピッカーは開ける（title 属性だけでは
    // disabled の欄でホバーしても出ない。設計書 §10.18）
    await calc.openLevelPicker(row, 'boostReachLevel');
    const note = row.getByTestId('boostReachLevel').getByTestId('level-picker-note');
    await expect(note).toBeVisible();
    await expect(note).toContainText('睡眠EXP');
    // アメブ目標Lvは自動（既定値）なので、警告マークは出さない（2026-09-26）
    await expect(row.getByTestId('boostReachLevel').getByTestId('level-picker-warn')).toHaveCount(0);
  });

  test('26c-2. アメブ目標Lvが自動の行は、睡眠の頭打ちを赤くせず注記と破線だけにする', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const hintBtn = row.getByTestId('hintBtn');
    const boostPicker = row.getByTestId('boostReachLevel');
    const boostCandy = calc.getRowBoostCandyInput(row);

    // 既定のアメブ目標Lvは目標Lvと同じ。睡眠目標を入れると T' で頭打ちになる
    // （目標Lvが低いと睡眠だけで届いてアメブ欄が押せなくなるので、Lv70 にする。そちらは 26c-3）
    // アメブ枠が足りないと、リセットで個数が確定して手入力の行と同じ扱いになるので、枠を広げておく
    await hintBtn.click();
    const remaining = page.getByTestId('calc-hint-boost-remaining-input');
    await remaining.fill('9999');
    await remaining.blur();
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
    const dstInput = calc.getRowDstLevelInput(row);
    await dstInput.fill('70');
    await dstInput.blur();
    // アメブ目標Lvを既定値（＝目標Lv）へ戻す。行を追加した直後と同じ状態
    await row.getByTestId('boostCandyReset').click();
    await expect(calc.getRowBoostReachLevelInput(row)).toHaveValue('70');
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    await expect(boostCandy).toBeEnabled();
    await expect(boostPicker).toHaveClass(/levelPick--sleepCapped/);
    await expect(boostCandy).toHaveClass(/field__input--sleepCapped/);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-cap-note')).toContainText('睡眠EXP');
    await expect(page.getByTestId('calc-hint-cap-warn')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // ピッカーで自分で選ぶと、選んだ値が頭打ちになっているので警告文に戻る。? は赤くしない（2026-09-26）
    await calc.openLevelPicker(row, 'boostReachLevel');
    // いまの表示は上限ちょうどなので、1つ下げてから上限へ戻す（同じ値は選び直しても変更にならない）
    const max = Number(await calc.getRowBoostReachLevelInput(row).getAttribute('max'));
    const slide = (value: number) => boostPicker.locator('input[type="range"]').evaluate((element, value) => {
      (element as HTMLInputElement).value = String(value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await slide(max - 1);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
    await slide(max);
    await page.locator('.levelPick__popover').getByRole('button', { name: '閉じる' }).click();
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
    await expect(hintBtn).toHaveAttribute('aria-label', 'アメブ個数のヒント（警告あり）');
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-cap-warn')).toContainText('睡眠EXP');
    await expect(page.getByTestId('calc-hint-cap-note')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // リセットで自動へ戻すと、また注記だけになる
    await row.getByTestId('boostCandyReset').click();
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);

    // アメブ個数を手で上限まで入れても、警告文は出すが ? は赤くしない
    await calc.setRowBoostCandy(row, 99999);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-cap-warn')).toContainText('睡眠EXP');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
  });

  test('26c-3. 睡眠EXPだけで目標に届く行も、アメブ目標Lvが自動なら赤くせず注記と破線だけにする', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const hintBtn = row.getByTestId('hintBtn');
    const src = Number(await row.getByTestId('srcLevel').getByTestId('level-picker-trigger').inputValue());
    const dstInput = calc.getRowDstLevelInput(row);
    await dstInput.fill(String(src + 1));
    await dstInput.blur();
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });

    const boostCandy = calc.getRowBoostCandyInput(row);
    await expect(boostCandy).toBeDisabled();
    await expect(boostCandy).toHaveClass(/field__input--sleepCapped/);
    await expect(row.getByTestId('boostReachLevel')).toHaveClass(/levelPick--sleepCapped/);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-cap-note')).toContainText('睡眠EXP');
    await expect(page.getByTestId('calc-hint-cap-warn')).toHaveCount(0);
  });

  test('26d. アメブ目標Lvを上限まで上げたところで理由が出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    await calc.clickSettings();
    await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: false, afterFullMoon: false });
    await settings.closeByButton();
    const dstInput = calc.getRowDstLevelInput(row);
    await dstInput.fill('65');
    await dstInput.blur();
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });

    await calc.openLevelPicker(row, 'boostReachLevel');
    const note = row.getByTestId('boostReachLevel').getByTestId('level-picker-note');
    const warn = row.getByTestId('boostReachLevel').getByTestId('level-picker-warn');
    // 上限にまだ余裕がある間は、マークも理由も出さない（2026-07-29）。
    // 案内は「目標Lvを上げるか睡眠目標を解除してください」という打ち手なので、
    // まだ自由に上げられる行に出すと誤情報になる
    await expect(note).toHaveCount(0);
    await expect(warn).toHaveCount(0);

    const increment = row.getByTestId('boostReachLevel').getByTestId('level-picker-increment');
    for (let i = 0; i < 20 && await increment.isEnabled(); i++) await increment.click();

    // それ以上上げられなくなった時点で、マークと理由の両方を出す
    await expect(note).toBeVisible();
    await expect(note).toContainText('睡眠EXP');
    await expect(warn).toBeVisible();
  });

  test('26d-2. アメブ目標Lvの上限で▶を押すと、上限のLvの先の端数までアメブ個数を入れる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    await calc.setBoostKind('full');
    const dstInput = calc.getRowDstLevelInput(row);
    await dstInput.fill('60');
    await dstInput.blur();
    // 在庫1個では Lv55 の途中までしか届かない。上限は Lv55（端数はLvでは選べない）
    await calc.setRowSpeciesCandy(row, 1);
    await calc.chooseSleepTarget(row, { base: 'sleep', stock: true });
    const boostCandy = calc.getRowBoostCandyInput(row);
    await calc.setRowBoostCandy(row, 0);
    await expect(calc.getRowBoostReachLevelInput(row)).toHaveAttribute('max', '55');
    await expect(calc.getRowBoostReachLevelInput(row)).toHaveValue('55');

    await calc.openLevelPicker(row, 'boostReachLevel');
    const increment = row.getByTestId('boostReachLevel').getByTestId('level-picker-increment');
    await expect(increment).toBeEnabled();
    await increment.click();

    // Lvは上限のまま、アメブ個数が在庫の分まで入る。これ以上は入らないので▶は押せなくなる
    await expect(boostCandy).toHaveValue('1');
    await expect(calc.getRowBoostReachLevelInput(row)).toHaveValue('55');
    await expect(increment).toBeDisabled();
  });

  test('26f. 未入力のアメブ個数欄は▲▼が自動値を起点に動く', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const input = calc.getRowBoostCandyInput(row);

    const derived = Number(await input.getAttribute('placeholder'));
    expect(derived).toBeGreaterThan(1);
    await expect(input).toHaveValue('');

    // ブラウザ既定では空欄から 1（▲）/ 0（▼）に飛び、目の前の自動値と無関係な数になる
    await input.focus();
    await page.keyboard.press('ArrowUp');
    await expect(input).toHaveValue(String(derived + 1));
    await page.keyboard.press('ArrowUp');
    await expect(input).toHaveValue(String(derived + 2));

    // 未入力へ戻すと ▼ も同じ起点から動く
    await row.getByTestId('boostCandyReset').click();
    await expect(input).toHaveValue('');
    await input.focus();
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveValue(String(derived - 1));
  });

  test('26h. 累計睡眠時間が届いた睡眠目標にチェックが付く（選択肢は消さない）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const sleepTargetRows = page.getByTestId('sleep-target-dropdown').getByTestId('sleep-target-option');

    // 累計0h では全部が未達成
    await calc.openSleepTarget(row);
    await expect(sleepTargetRows).toHaveText(['未設定', '200h', '500h', '1000h', '2000h', '睡眠', 'おひるね島']);
    await calc.closeSleepTarget();

    await calc.getRowSleepTargetCurrentLink(row).click();
    const hoursInput = page.getByTestId('sleep-hint-hours-input');
    await hoursInput.fill('500');
    // 入力中に再描画が走っても打った値が消えないこと（ドラフト保持）。
    // ここが壊れると打っている途中で 0 に巻き戻る。
    await expect(hoursInput).toHaveValue('500');
    await hoursInput.blur();
    await expect(calc.getRowSleepTargetCurrentLink(row)).toContainText('500');
    await page.getByTestId('sleep-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 達成済みは残したままチェックを後ろに付ける（消すと選択中の項目まで消える）
    await calc.openSleepTarget(row);
    await expect(sleepTargetRows).toHaveText(['未設定', '200h ✓', '500h ✓', '1000h', '2000h', '睡眠', 'おひるね島']);
    await calc.closeSleepTarget();
    // 閉じたときの表示にも ✓ が付く（選択中の目標に累計が届いているとき）
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 500 });
    await expect(calc.getRowSleepTargetSelect(row)).toHaveText('500h ✓');
  });

  test('26h-2. ヒントは開いたままページがスクロールしても対象の行に付いて動く', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    // iOS はキーボード表示で入力欄を見せるためにページをスクロールする。ヒントが画面に固定
    // （position: fixed）だと、キーボードを閉じたときヒントだけ元の画面位置に戻り、行が画面外に残る。
    const cases = [
      { trigger: calc.getRowSleepTargetCurrentLink(row), popover: page.getByTestId('sleep-hint-popover'), overlay: 'sleep-hint-overlay' },
      { trigger: row.getByTestId('hintBtn'), popover: page.getByTestId('calc-hint-popover'), overlay: 'calc-hint-overlay' },
    ];
    for (const { trigger, popover, overlay } of cases) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await trigger.click();
      await expect(popover).toBeVisible();
      // fadeIn（translateY -4px から）が終わってから測る
      await expect.poll(async () => popover.evaluate((el) => getComputedStyle(el).transform)).toBe('none');

      const offset = async () => {
        const [t, p] = await Promise.all([trigger.boundingBox(), popover.boundingBox()]);
        return { triggerY: t!.y, gapY: p!.y - t!.y };
      };
      const before = await offset();
      await page.evaluate(() => window.scrollBy(0, 100));
      const after = await offset();

      // ページが実際にスクロールしたうえで、行とヒントの位置関係は変わらない
      expect(after.triggerY).toBeLessThan(before.triggerY - 50);
      expect(after.gapY).toBeCloseTo(before.gapY, 0);
      await page.getByTestId(overlay).click({ position: { x: 5, y: 5 } });
    }
  });

  test('26h-3. ヒントはホイールでスクロールすると閉じる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    // スクロールできる高さを作る
    await page.locator('#neo-calc').evaluate((panel) => {
      const spacer = document.createElement('div');
      spacer.style.height = '1400px';
      panel.appendChild(spacer);
    });

    for (const { open, popover } of [
      { open: () => calc.getRowSleepTargetCurrentLink(row).click(), popover: page.getByTestId('sleep-hint-popover') },
      { open: () => row.getByTestId('hintBtn').click(), popover: page.getByTestId('calc-hint-popover') },
    ]) {
      await open();
      await expect(popover).toBeVisible();
      // アプリ側のスクロール（サマリーの高さ補正など）では閉じない（26h-2 と同じ操作）
      await page.evaluate(() => window.scrollBy(0, 20));
      await page.waitForTimeout(100);
      await expect(popover).toBeVisible();

      await page.mouse.wheel(0, 200);
      await expect(popover).toHaveCount(0);
    }
  });

  test('26i. アメ個数指定にもヒントがあり、アメブ上限の入力欄は出さない', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const hint = page.getByTestId('calc-hint-popover');

    await row.getByTestId('candyTargetHintBtn').click();
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('目標Lv');
    // アメブ上限はアメブ個数ヒント側の入口。こちらへ複製しない
    await expect(page.getByTestId('calc-hint-boost-remaining-input')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 対照: アメブ個数のヒントには従来どおり上限の入力欄がある
    await row.getByTestId('hintBtn').click();
    await expect(page.getByTestId('calc-hint-boost-remaining-input')).toBeVisible();
  });

  test('26i-2. 最小アメブ計算の目標Lvはレベルピッカーで選び、アメ個数が空なら押せない', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const picker = page.getByTestId('candy-target-min-boost-level');
    const trigger = picker.getByTestId('level-picker-trigger');
    const run = page.getByTestId('candy-target-min-boost-run');

    // アメ個数指定が空: 欄・▼・計算ボタンとも押せず、グレーアウトしている
    await row.getByTestId('candyTargetHintBtn').click();
    await expect(trigger).toBeDisabled();
    await expect(run).toBeDisabled();
    await expect(picker).toHaveCSS('opacity', '0.45');
    await expect(picker.getByTestId('level-picker-chevron')).toHaveCSS('pointer-events', 'none');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // アメ個数を入れると選べる。範囲は現在Lvの1つ上から
    await calc.getRowCandyTargetInput(row).fill('100');
    await calc.getRowCandyTargetInput(row).blur();
    await row.getByTestId('candyTargetHintBtn').click();
    await expect(trigger).toBeEnabled();
    await expect(run).toBeEnabled();
    await expect(picker).toHaveCSS('opacity', '1');

    await trigger.fill('65');
    await trigger.blur();
    await expect(trigger).toHaveValue('65');
    // ▼からチップでも選べる。見出しに選んでいるLvを出す（元の欄が隠れていても読める）
    await picker.getByTestId('level-picker-chevron').click();
    const title = picker.locator('.levelPick__title');
    const src = Number(await row.getByTestId('srcLevel').getByTestId('level-picker-trigger').inputValue());
    await expect(title).toHaveText(`目標Lv: Lv${src} → Lv65`);
    await picker.locator('.levelChip', { hasText: /^\s*60\s*$/ }).click();
    await expect(trigger).toHaveValue('60');
    await expect(title).toHaveText(`目標Lv: Lv${src} → Lv60`);
    // スライダーで動かしても見出しが追従する
    const slide = (value: number) => picker.locator('input[type="range"]').evaluate((element, value) => {
      (element as HTMLInputElement).value = String(value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await slide(58);
    await expect(title).toHaveText(`目標Lv: Lv${src} → Lv58`);
    await slide(60);
    await expect(trigger).toHaveValue('60');

    await run.click();
    await expect(page.getByTestId('calc-hint-popover')).toBeVisible();

    // 100個では Lv60 に届かない: 届くのに必要な数を出す（指定した数より多い）
    const unreachable = page.getByTestId('candy-target-min-boost-unreachable');
    await expect(unreachable).toHaveText(/^\s*[\d,]+個以上のアメが必要です\s*$/);
    const needed = Number((await unreachable.textContent())!.replace(/[^\d]/g, ''));
    expect(needed).toBeGreaterThan(100);
    // 目標Lvを変えたら古い結果は消す
    await trigger.fill('59');
    await trigger.blur();
    await expect(unreachable).toHaveCount(0);
  });

  test('26i-3. 睡眠目標がある行では、最小アメブ計算の目標Lvを睡眠込みのLvとして案内する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const note = page.getByTestId('candy-target-min-boost-note');

    await calc.getRowCandyTargetInput(row).fill('100');
    await calc.getRowCandyTargetInput(row).blur();
    await row.getByTestId('candyTargetHintBtn').click();
    await expect(note).toHaveText('指定したアメ個数でこのLvに届く最小限のアメブを計算する：');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 睡眠目標を入れると個数指定が空になるので、入れ直す
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    await calc.getRowCandyTargetInput(row).fill('100');
    await calc.getRowCandyTargetInput(row).blur();
    await row.getByTestId('candyTargetHintBtn').click();
    await expect(note).toHaveText('指定したアメ個数と睡眠でこのLvに届く最小限のアメブを計算する：');
  });

  test('26j. レベルピッカーは同時に1つしか開かず、どれも見出しに項目名を出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const popovers = row.locator('.levelPick__popover');

    await calc.openLevelPicker(row, 'dstLevel');
    await expect(popovers).toHaveCount(1);
    await expect(row.getByTestId('dstLevel').locator('.levelPick__title')).toContainText('目標Lv:');

    // 次を開くと前が閉じる（chevron は @click.stop なので onClickOutside では閉じない）
    await calc.openLevelPicker(row, 'boostReachLevel');
    await expect(popovers).toHaveCount(1);
    await expect(row.getByTestId('boostReachLevel').locator('.levelPick__title')).toContainText('アメブ目標Lv:');

    await row.getByTestId('srcLevel').getByTestId('level-picker-chevron').click();
    await expect(popovers).toHaveCount(1);
    await expect(row.getByTestId('srcLevel').locator('.levelPick__title')).toContainText('現在Lv:');
  });

  test('26e. 睡眠で上限が下がった行はアメブ個数ヒントにも理由が出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);
    const hint = page.getByTestId('calc-hint-popover');
    await calc.clickSettings();
    await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: false, afterFullMoon: false });
    await settings.closeByButton();

    // 対照: 睡眠目標がなければ上限は下がらないので案内も出ない
    await row.getByTestId('hintBtn').click();
    await expect(hint).toBeVisible();
    await expect(hint).not.toContainText('睡眠EXP');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    await row.getByTestId('hintBtn').click();
    await expect(hint).toContainText('睡眠EXP');

    // 対照: 目標Lvを上げると T' が前進してアメブ目標Lvに余裕が戻る。
    // ヒント側の案内はアメブ目標Lvピッカーと同じ条件に連動して消える（2026-07-29）
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
    const dstInput = calc.getRowDstLevelInput(row);
    await dstInput.fill('65');
    await dstInput.blur();
    await row.getByTestId('hintBtn').click();
    await expect(hint).toBeVisible();
    await expect(hint).not.toContainText('睡眠EXP');
  });
});

// ============================================================
// F. 計算結果表示
// ============================================================
test.describe('04-calculator F. 計算結果表示', () => {
  test.beforeEach(async ({ page }) => {
    // ゲーム内日を固定する。**実日付のままだと開催中のイベント倍率やGSDで睡眠時間が動き、
    // 34b の期待値が壊れる**（2026-08 のアニポケコラボ ×1.25 で実際に落ちた）。
    // 2026-05-10 は前後2日にGSD（満月は 5/2 と 5/31）もイベントも無い平常日。
    // J グループが使う 2026-05-02 は満月日なので、ここでは使えない。
    await page.goto('/?gameDate=2026-05-10');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    // 低レベルポケモン（Lv55マルノーム）を使用 - 目標Lvまでの差がないとexpToTarget=0で睡眠時間が表示されない
    await box.fillImportText(testConfig.importData.lowLevelPokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('29. 表示値が同一なら1行になり、到達可能ラベルを出さない', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const settings = new SettingsModalPage(page);

    await calc.setRowSpeciesCandy(row, '99999');
    await calc.clickSettings();
    await settings.setTotalShards('99999999');
    await settings.closeByButton();

    await expect(calc.getRowRequiredRow(row)).toHaveCount(0);
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow).toBeVisible();
    await expect(usedRow.getByTestId('result-reachable-label')).toHaveCount(0);
  });

  test('31. 到達可能行は常に表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow).toBeVisible();
  });

  test('31a. 表示値に差があると2行になり、両方のラベルを出す', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const settings = new SettingsModalPage(page);

    await calc.setRowSpeciesCandy(row, '0');
    await calc.clickSettings();
    await settings.setTotalShards('0');
    await settings.closeByButton();

    const requiredRow = calc.getRowRequiredRow(row);
    const usedRow = calc.getRowUsedRow(row);
    await expect(requiredRow).toBeVisible();
    await expect(requiredRow.getByTestId('result-required-label')).toHaveText('目標まで');
    await expect(usedRow.getByTestId('result-reachable-label')).toHaveText('到達可能');
  });

  /**
   * 背景の濃さは3段階。目標まで行 > 1行に畳まれた到達可能行 > 2行目の到達可能行。
   *
   * 1行のときの到達可能行は「対比相手が居ない結果そのもの」なので、2行目のときの
   * 薄さのままにしない（薄すぎる）。かといって目標まで行と同じにもしない（濃すぎる）。
   * どちらへ寄せる直しも実画面で差し戻された経緯があるので、順序と実値の両方で固定する。
   * 順序だけだと `0.10 / 0.09 / 0.08` のように差が潰れても通ってしまい、
   * 実値だけだと「なぜその値か」が読めない。値は CSS の `--calc-result-tint`（設計書 §4.4）。
   */
  test('31d. 到達可能行の背景は、1行のときだけ濃くなる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const settings = new SettingsModalPage(page);

    // まず1行の状態（アメもかけらも足りていて、目標まで行が出ない）
    await calc.setRowSpeciesCandy(row, '99999');
    await calc.clickSettings();
    await settings.setTotalShards('99999999');
    await settings.closeByButton();
    await expect(calc.getRowRequiredRow(row)).toHaveCount(0);
    const soloAlpha = await bgAlpha(calc.getRowUsedRow(row));

    // 在庫を空にして2行の状態へ
    await calc.setRowSpeciesCandy(row, '0');
    await calc.clickSettings();
    await settings.setTotalShards('0');
    await settings.closeByButton();
    await expect(calc.getRowRequiredRow(row)).toBeVisible();

    const requiredAlpha = await bgAlpha(calc.getRowRequiredRow(row));
    const pairedAlpha = await bgAlpha(calc.getRowUsedRow(row));
    expect(pairedAlpha).toBeLessThan(soloAlpha);
    expect(soloAlpha).toBeLessThan(requiredAlpha);
    expect(requiredAlpha).toBeCloseTo(0.17, 2);
    expect(soloAlpha).toBeCloseTo(0.11, 2);
    expect(pairedAlpha).toBeCloseTo(0.08, 2);
  });

  test('31b. リロード後も到達可能行は表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await expect(calc.getRowUsedRow(calc.getRow(0))).toBeVisible();

    await page.reload();

    await expect(calc.getRowUsedRow(calc.getRow(0))).toBeVisible();
  });

  test('31c. 展開アイコンはDOMに存在しない', async ({ page }) => {
    await expect(page.locator('.calcRow__expandIcon')).toHaveCount(0);
  });

  test('32. アメブ、アメ、かけらの値が表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    const targetRow = await calc.getRowTargetRow(row);
    await expect(targetRow.getByTestId(/^result-(?:required|reachable)-.+-value$/)).not.toHaveCount(0);
  });

  test('33. 到達レベル（reachedLevel）が表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    const usedRow = calc.getRowUsedRow(row);
    const reachedLvText = usedRow.getByTestId('result-reachable-level');
    await expect(reachedLvText).toBeVisible();
    await expect(usedRow.getByText('到達Lv', { exact: true })).toBeVisible();
    await expect(usedRow.getByText('アメ到達Lv', { exact: true })).toHaveCount(0);
  });

  test('34. 残り睡眠時間が表示される（残EXPがある場合）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    // 個数指定を入力して不足状態を作る
    const candyTargetInput = calc.getRowCandyTargetInput(row);
    await candyTargetInput.fill('10');
    await candyTargetInput.blur();

    const usedRow = calc.getRowUsedRow(row);
    const sleepTime = usedRow.getByTestId('result-sleep-time');
    // 睡眠時間が表示されることを確認（残EXPがある場合）
    await expect(sleepTime).toBeVisible();
  });

  test('34b. 3晩までは最後の晩を正確に、4晩から長期概算で表示する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    await calc.setRowDstLevel(row, 56);
    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });
    // 在庫0なのでアメは1個も使えず、残EXPがそのまま睡眠時間になる。
    // （旧テストは個数指定0でアメを止めていたが、新設計では個数指定＝目標なので目標ごと現在地へ落ちる）
    await calc.setRowExpRemaining(row, 24);
    await expect.poll(async () => calc.getRowSleepTime(row)).toBe('2時間31分 ～ 35分');

    await calc.setRowExpRemaining(row, 82);
    await expect.poll(async () => calc.getRowSleepTime(row)).toBe('8時間28分 ～ 30分');

    await calc.setRowExpRemaining(row, 83);
    await expect.poll(async () => calc.getRowSleepTime(row)).toBe('1日（8時間30分）と8分 ～ 12分');

    await calc.setRowExpRemaining(row, 165);
    await expect.poll(async () => calc.getRowSleepTime(row)).toBe('2日（17時間）と8分 ～ 12分');

    // 3晩以内は日別の表。4晩以上へ切り替わると種類別の表になる（§10.5）。
    await row.getByTestId('result-bonus-toggle').click();
    const bonusDetails = row.getByTestId('result-bonus-details');
    const bonusNames = bonusDetails.locator('.calcRow__bonusName');
    const bonusAmounts = bonusDetails.locator('.calcRow__bonusAmount');
    const nightDates = bonusDetails.locator('.calcRow__bonusNightDate');
    const nightTimes = bonusDetails.locator('.calcRow__bonusNightTime');
    // 見出しの「2日（17時間）と8分」＝満額2晩＋最終晩の3行。種類別の行は出さない。
    await expect(nightDates).toHaveCount(3);
    await expect(nightDates.first()).toHaveText(/^\d+\/\d+/);
    await expect(bonusNames).toHaveText(['合計']);
    // 先行の晩は設定どおり満額、最後の晩だけ短い。日本語でも「8h30m」形式。
    await expect(nightTimes.first().locator('> [aria-hidden="true"]')).toHaveText('8h30m');
    await expect(nightTimes.last().locator('> [aria-hidden="true"]')).toHaveText(/^\d+m$/);
    expect(await nightTimes.first().ariaSnapshot()).toMatch(/睡眠時間8時間30分/);
    // 晩ごとのEXPは「素＋上乗せ」。上乗せの無い晩は素だけ。
    const nightExps = bonusDetails.locator('.calcRow__bonusNightExp > [aria-hidden="true"]');
    await expect(nightExps).toHaveCount(3);
    await expect(nightExps.first()).toHaveText(/^[\d,]+(＋[\d,]+)?EXP$/);

    await calc.setRowExpRemaining(row, 247);
    await expect.poll(async () => calc.getRowSleepTime(row)).toBe('約4日（34時間）');
    // 4晩以上は日付列が長大になるので種類別へ畳む。
    await expect(nightDates).toHaveCount(0);
    await expect(bonusNames.first()).toHaveText('素EXP');
    await expect(bonusAmounts.first()).toHaveText(/^\d+日$/);
    await expect(bonusAmounts.last()).toBeEmpty();

    await page.setViewportSize({ width: 390, height: 844 });
    const sleepTime = row.locator('.calcRow__sleepTime');
    await expect(sleepTime).toBeVisible();
    const sleepTimeBox = await sleepTime.boundingBox();
    expect(sleepTimeBox).not.toBeNull();
    expect(sleepTimeBox!.x + sleepTimeBox!.width).toBeLessThanOrEqual(390);
  });

  /**
   * 成長のお香は在庫も律速も持たず、睡眠設定から個数（＝使う睡眠日数）が決まる。
   * 「目標まで」「到達可能」のどちらでも同じ個数になるので、両方の行へ同じ値が出る。
   */
  test('34c. 睡眠目標を設定すると成長のお香の個数が両方の結果行に出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    const settings = new SettingsModalPage(page);
    await calc.setRowSpeciesCandy(row, '0');
    await calc.clickSettings();
    await settings.setTotalShards('0');
    await settings.setGrowthIncenseNormalPerWeek(1);
    await settings.closeByButton();

    // 在庫0・かけら0にしたので2行になる。**設定の反映を待ってから**中身を見る。
    // `getRowTargetRow()` はその瞬間の行数で参照先が決まるので、反映前に呼ぶと到達可能行を掴む。
    await expect(calc.getRowRequiredRow(row)).toBeVisible();

    // 睡眠目標が無いうちは出ない
    await expect(calc.getRowRequiredRow(row)).not.toContainText('成長のお香');
    await expect(calc.getRowUsedRow(row)).not.toContainText('成長のお香');

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 2000 });

    const incense = /成長のお香\s*([\d,]+)/;
    await expect(calc.getRowRequiredRow(row)).toBeVisible();
    await expect.poll(async () => (await calc.getRowRequiredRow(row).textContent()) ?? '')
      .toMatch(incense);
    const requiredCount = (await calc.getRowRequiredRow(row).textContent())?.match(incense)?.[1];
    const usedCount = (await calc.getRowUsedRow(row).textContent())?.match(incense)?.[1];
    expect(Number((requiredCount ?? '0').replace(/,/g, ''))).toBeGreaterThan(0);
    // 在庫に依らない値なので、目標まで行と到達可能行で必ず一致する
    expect(usedCount).toBe(requiredCount);
  });

  /**
   * 「すべて睡眠」はアメを1個も配らない（設計書§2.2）ので、アイテムはお香だけになる。
   * この行は睡眠EXPを導出しない（同§11）ため、個数は必要日数の経路からしか取れない。
   */
  test('34d. 「すべて睡眠」ではアイテムが成長のお香だけになる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const settings = new SettingsModalPage(page);

    await calc.clickSettings();
    await settings.setGrowthIncenseGsd({
      beforeFullMoon: false,
      fullMoon: true,
      afterFullMoon: true,
    });
    await settings.closeByButton();

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });

    const incense = /成長のお香\s*([\d,]+)/;
    const usedRow = calc.getRowUsedRow(row);
    await expect(calc.getRowRequiredRow(row)).toHaveCount(0);
    await expect.poll(async () => (await usedRow.textContent()) ?? '')
      .toMatch(incense);

    const text = (await usedRow.textContent()) ?? '';
    expect(Number((text.match(incense)?.[1] ?? '0').replace(/,/g, ''))).toBeGreaterThan(0);
    // アメは1個も配らないので、アメ系のアイテムは並ばない
    expect(text).not.toMatch(/万能[SML]/);
  });
});

// ============================================================
// G. プログレスバー・サマリー表示
// ============================================================
test.describe('04-calculator G. プログレスバー・サマリー表示', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('35. アメブ使用率バーが表示される（boostKind ≠ none）', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    // サマリーをクリックして展開
    await calc.stickySummary.click();
    await expect(calc.boostCandyBar).toBeVisible();
  });

  test('36. かけら使用率バーが表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    // サマリーをクリックして展開
    await calc.stickySummary.click();
    await expect(calc.shardsBar).toBeVisible();
  });

  test('36b. 全テーマでサマリーのアメブとかけらの横棒に異なる色が付く', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const boostFill = calc.boostCandyBar.locator('.calcBar__fill--active');
    const shardsFill = calc.shardsBar.locator('.calcBar__fill--active');
    const backgroundColor = (el: Element) => getComputedStyle(el).backgroundColor;

    const themePicker = new ThemePickerPage(page);
    const themes = await themePicker.themeIds();
    expect(themes.length).toBeGreaterThanOrEqual(7);

    for (const theme of themes) {
      await page.evaluate((id) => localStorage.setItem('candy-boost-planner:design', id), theme);
      await page.reload();
      await themePicker.expectValue(theme);
      await calc.stickySummary.click();
      const boost = await boostFill.evaluate(backgroundColor);
      const shards = await shardsFill.evaluate(backgroundColor);
      expect(boost, theme).not.toBe('rgba(0, 0, 0, 0)');
      expect(shards, theme).not.toBe('rgba(0, 0, 0, 0)');
      expect(boost, theme).not.toBe(shards);
    }
  });

  test('37. サマリー（合計アメブ、合計かけら）が表示される', async ({ page }) => {
    const summaryInline = page.locator('.calcSumInline:not(.calcSumInline--candy)');
    await expect(summaryInline.first()).toBeVisible();
  });

  test('38. 万能アメ使用率が表示される', async ({ page }) => {
    const candyUsage = page.locator('.calcSumInline--candy');
    await expect(candyUsage.first()).toBeVisible();
  });
});

// ============================================================
// Gb. サマリー合計値の検証
// ============================================================
test.describe('04-calculator Gb. サマリー合計値の検証', () => {
  // ゴローニャ + スイクンの合算サマリーテスト
  test('38b. 複数ポケモンのサマリー合計が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // 在庫設定：かけら100万、万能S500、いわM3
    await calc.clickSettings();
    await settings.setTotalShards('1000000');
    await settings.setUniversalCandy('S', 500);
    await settings.setTypeCandy('いわ', 'M', 3);
    await settings.closeByButton();

    // --- ゴローニャを追加（テストMと同じ設定） ---
    await box.openAddNewPanel();
    await box.fillPokemonName('ゴローニャ');
    await box.confirmPokemonName();
    await box.clickAddToBox();

    const rowGolem = calc.getRow(0);
    // 現在Lv29
    await calc.setRowSrcLevel(rowGolem, 29);
    // あとEXP122
    await calc.setRowExpRemaining(rowGolem, 122);
    // 目標Lv60
    await calc.setRowDstLevel(rowGolem, 60);
    // アメブ0%
    await calc.setRowBoostCandy(rowGolem, '0');
    // 個数指定1500
    await calc.setRowCandyTarget(rowGolem, '1500');

    // --- スイクンを追加（テストMと同じ設定） ---
    await box.openAddNewPanel();
    await box.fillPokemonName('スイクン');
    await box.confirmPokemonName();
    // 性格をEXP下降（▼▼）に設定
    await box.openNatureDropdown();
    await box.selectNatureOption(2);
    await box.clickAddToBox();

    const rowSuicune = calc.getRow(1);
    // 現在Lv58
    await calc.setRowSrcLevel(rowSuicune, 58);
    // あとEXP1362
    await calc.setRowExpRemaining(rowSuicune, 1362);
    // 目標Lv65
    await calc.setRowDstLevel(rowSuicune, 65);
    // 種族アメ147
    await calc.setRowSpeciesCandy(rowSuicune, '147');
    // アメブ在庫350
    await calc.setRowBoostCandy(rowSuicune, '350');
    // 個数指定50
    await calc.setRowCandyTarget(rowSuicune, '50');

    // サマリー値の検証（実使用ベース）
    // アメブ合計: 50
    const boostTotal = page.locator('.calcSumInline:not(.calcSumInline--candy)').first();
    await expect(boostTotal).toContainText('50', { timeout: 10000 });
    const boostTotalText = await boostTotal.textContent();
    expect(boostTotalText).toContain('50');

    // かけら合計（実使用ベース）
    const shardsTotal = page.locator('.calcSumInline:not(.calcSumInline--candy)').nth(1);
    const shardsTotalText = await shardsTotal.textContent();
    // 実使用ベースの値を検証
    expect(shardsTotalText?.replace(/,/g, '')).toBeTruthy();

    // 万能アメ使用率（実使用ベース）
    const candyUsage = page.locator('.calcSumInline--candy');
    const candyUsageText = await candyUsage.first().textContent();
    expect(candyUsageText).toBeTruthy();
  });
});

// ============================================================
// H. 行の並べ替え
// ============================================================
test.describe('04-calculator H. 行の並べ替え', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    // 複数ポケモンをインポート
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.importText);
    await box.clickImport();

    // 2つのポケモンを計算機に追加
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await page.waitForTimeout(100);
    await box.selectBoxTile(1);
    await box.clickApplyToCalc();
  });

  test('39. ↑ボタンで行を上に移動できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    // 2番目の行のタイトルを取得
    const row1 = calc.getRow(1);
    const title1 = await row1.locator('.calcRow__title').textContent();

    // ↑ボタンをクリック
    await calc.moveRowUp(row1);

    // 1番目の行になっていることを確認
    const newRow0 = calc.getRow(0);
    const newTitle0 = await newRow0.locator('.calcRow__title').textContent();
    expect(newTitle0).toBe(title1);
  });

  test('40. ↓ボタンで行を下に移動できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    // 1番目の行のタイトルを取得
    const row0 = calc.getRow(0);
    const title0 = await row0.locator('.calcRow__title').textContent();

    // ↓ボタンをクリック
    await calc.moveRowDown(row0);

    // 2番目の行になっていることを確認
    const newRow1 = calc.getRow(1);
    const newTitle1 = await newRow1.locator('.calcRow__title').textContent();
    expect(newTitle1).toBe(title0);
  });

  test('41. 先頭行では↑が無効', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row0 = calc.getRow(0);
    const upBtn = calc.getRowMoveUpButton(row0);
    await expect(upBtn).toBeDisabled();
  });

  test('42. 末尾行では↓が無効', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const rowCount = await calc.getRowCount();
    const lastRow = calc.getRow(rowCount - 1);
    const downBtn = calc.getRowMoveDownButton(lastRow);
    await expect(downBtn).toBeDisabled();
  });

  test('43. ドラッグハンドルが存在する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row0 = calc.getRow(0);
    const dragHandle = calc.getRowDragHandle(row0);
    await expect(dragHandle).toBeVisible();
  });

  test('43a. Greenテーマの選択行ではドラッグハンドルが行背景になじむ', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await new ThemePickerPage(page).select('green');
    const row = calc.getRow(0);
    await row.click();

    const dragHandle = calc.getRowDragHandle(row);
    await expect(row).toHaveClass(/calcRow--active/);
    await expect(dragHandle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await dragHandle.hover();
    await expect(dragHandle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

  test('43b. ドラッグ中は全行ナビで移動先をプレビューして確定できる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const rowCount = await calc.getRowCount();
    const firstTitle = await calc.getRow(0).locator('.calcRow__title').textContent();
    const handle = calc.getRowDragHandle(calc.getRow(0));
    await handle.scrollIntoViewIfNeeded();
    // 直前の行追加によるスクロール補正中でも、現在の表示位置にあるハンドルを掴む。
    await handle.hover();
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();

    const pointerId = 7;
    const pointerY = box!.y + box!.height / 2;
    await handle.dispatchEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId,
      // 本物の操作と同じく主たるポインター（2本目の指などは並べ替えを始めない）
      isPrimary: true,
      clientY: pointerY,
    });
    const nav = page.getByTestId('calc-reorder-nav');
    await expect(nav).toBeVisible();
    await expect(nav.locator('.calcReorderNav__item')).toHaveCount(rowCount);
    await expect(nav.locator('.calcReorderNav__item').first()).toHaveCSS('gap', '12px');
    await expect(nav.locator('.calcReorderNav__head')).toHaveCSS('padding-left', '14px');
    await expect(nav.locator('.calcReorderNav__head')).toHaveCSS('padding-right', '14px');
    await expect(page.locator('body')).toHaveClass(/calcRowReordering/);
    await expect(calc.getRow(0).locator('.calcRow__title')).toHaveCSS('user-select', 'none');
    const radius = await nav.evaluate((element) => ({
      actual: getComputedStyle(element).borderRadius,
      expected: getComputedStyle(document.documentElement).getPropertyValue('--radius-lg').trim(),
    }));
    expect(radius.actual).toBe(radius.expected);

    const secondItemY = await nav.locator('.calcReorderNav__item').nth(1).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    await page.evaluate(({ id, clientY }) => {
      document.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        pointerId: id,
        clientY,
      }));
    }, { id: pointerId, clientY: secondItemY });
    await expect(nav.locator('.calcReorderNav__head')).toContainText(`2 / ${rowCount}`);
    await page.evaluate(({ id, clientY }) => {
      document.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: id,
        clientY,
      }));
    }, { id: pointerId, clientY: secondItemY });

    await expect(nav).toBeHidden();
    await expect(page.locator('body')).not.toHaveClass(/calcRowReordering/);
    await expect(calc.getRow(1).locator('.calcRow__title')).toHaveText(firstTitle ?? '');
  });

  test('43c. Pointer Events非対応端末ではTouch Eventsで並び替えられる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const firstTitle = await calc.getRow(0).locator('.calcRow__title').textContent();
    const handle = calc.getRowDragHandle(calc.getRow(0));
    await handle.scrollIntoViewIfNeeded();

    await handle.evaluate((element) => {
      Object.defineProperty(window, 'PointerEvent', { configurable: true, value: undefined });
      const rect = element.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      const state = { element, clientX, clientY, identifier: 7 };
      (window as typeof window & { __rowDragTouch?: typeof state }).__rowDragTouch = state;
      const touch = new Touch({ identifier: state.identifier, target: element, clientX, clientY });
      element.dispatchEvent(new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
      }));
    });

    const nav = page.getByTestId('calc-reorder-nav');
    await expect(nav).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/calcRowReordering/);
    await expect(calc.getRow(0).locator('.calcRow__title')).toHaveCSS('user-select', 'none');

    // 移動先はナビの2番目の項目で実測する（43b と同じ）。ハンドル位置からの相対値にすると、
    // ナビが画面端で位置を補正されたとき（負荷でレイアウトがずれてハンドルが端に寄ったとき）に
    // 別の項目へ当たり、間欠的に失敗する。
    const rowCount = await nav.locator('.calcReorderNav__item').count();
    const secondItemY = await nav.locator('.calcReorderNav__item').nth(1).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    const dispatchTouch = (type: 'touchmove' | 'touchend', clientY: number) => page.evaluate(({ type, clientY }) => {
      const state = (window as typeof window & {
        __rowDragTouch?: { element: Element; clientX: number; clientY: number; identifier: number };
      }).__rowDragTouch!;
      const touch = new Touch({
        identifier: state.identifier,
        target: state.element,
        clientX: state.clientX,
        clientY,
      });
      document.dispatchEvent(new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: type === 'touchmove' ? [touch] : [],
        changedTouches: [touch],
      }));
    }, { type, clientY });

    await dispatchTouch('touchmove', secondItemY);
    await expect(nav.locator('.calcReorderNav__head')).toContainText(`2 / ${rowCount}`);
    await dispatchTouch('touchend', secondItemY);

    await expect(nav).toBeHidden();
    await expect(page.locator('body')).not.toHaveClass(/calcRowReordering/);
    await expect(calc.getRow(1).locator('.calcRow__title')).toHaveText(firstTitle ?? '');
  });
});

// ============================================================
// I. BOX連携
// ============================================================
test.describe('04-calculator I. BOX連携', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('44. BOXでLvを変えると計算機の行が変わる（リアルタイム同期）', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const srcLevel = calc.getRowSrcLevelInput(calc.getRow(0));

    await expect(box.detailLevelTrigger).not.toHaveValue('40');
    await box.detailLevelTrigger.fill('40');
    await box.detailLevelTrigger.blur();

    await expect(srcLevel).toHaveValue('40');
  });

  test('45. 計算機でLvを変えるとBOXの個体が変わる（リアルタイム同期）', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await calc.setRowSrcLevel(calc.getRow(0), 30);

    await expect(box.detailLevelTrigger).toHaveValue('30');
    await expect(box.boxTiles.first().locator('.boxTile__lv')).toHaveText('Lv30');
  });
});

// ============================================================
// I2. リンク切れの行
// ============================================================
test.describe('04-calculator I2. リンク切れの行', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await new CalcPanelPage(page).expectRowCount(1);

    // 参照先の個体が無い行を作る（UI からは作れない）。保存済みの行の boxId を、存在しない ID に差し替えて読み込み直す。
    await page.addInitScript(() => {
      const key = 'candy-boost-planner:calc:slots:v1';
      const raw = localStorage.getItem(key);
      if (raw) localStorage.setItem(key, raw.replace(/"boxId":"[^"]*"/g, '"boxId":"missing-box-id"'));
    });
    await page.reload();
  });

  test('46. 赤い強調と案内が出て、個体属性の入力欄だけが無効になる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);

    await expect(row).toHaveClass(/calcRow--linkBroken/);
    await expect(row.getByTestId('calc-row-link-broken')).toHaveText(
      'ポケモンボックスとのリンクが切れています。この行を削除して、ポケモンボックスから登録し直してください。',
    );
    // 強調は計算エリア全体を囲む（テーマの危険色）
    await expect(row).not.toHaveCSS('outline-style', 'none');

    // 個体属性の入力欄は無効
    await expect(calc.getRowSrcLevelInput(row)).toBeDisabled();
    await expect(calc.getRowExpRemainingInput(row)).toBeDisabled();
    await expect(calc.getRowNatureTrigger(row)).toBeDisabled();
    await expect(calc.getRowSleepTargetCurrentLink(row)).toBeDisabled();

    // 計画の入力と行の削除は使える
    await expect(calc.getRowDstLevelInput(row)).toBeEnabled();
    await expect(calc.getRowCandyTargetInput(row)).toBeEnabled();
    await calc.getRowDeleteButton(row).click();
    await calc.expectRowCount(0);
  });

  test('47. 全テーマで案内が出て、強調色が設定されている', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    for (const theme of ['blue', 'booklet', 'candy', 'cyberpunk', 'dark', 'green', 'vivid']) {
      await page.evaluate((id) => localStorage.setItem('candy-boost-planner:design', id), theme);
      await page.reload();
      await expect(row.getByTestId('calc-row-link-broken')).toBeVisible();
      const color = await row.evaluate((el) => getComputedStyle(el).outlineColor);
      expect(color).toMatch(/^rgb\(/);
    }
  });
});

// ============================================================
// J. 設定反映テスト
// ============================================================
test.describe('04-calculator J. 設定反映テスト', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?gameDate=2026-05-02');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    // 低レベルポケモン（Lv55マルノーム）を使用 - 睡眠時間テストに必要
    await box.fillImportText(testConfig.importData.lowLevelPokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    // 既存の設定反映テストはお香なしを基準にする。お香自体は52bで明示的に切り替える。
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.clickSettings();
    await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: false, afterFullMoon: false });
    await settings.closeByButton();
  });

  test('46. ブースト上限が計算機に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    await calc.clickSettings();
    await settings.setBoostCandyRemaining('8000');
    await settings.closeByButton();

    // 計算機のキャップ表示を確認
    const capText = await calc.getBoostCandyCap();
    expect(capText).toContain('8,000');
  });

  test('47. かけら上限が計算機に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    await calc.clickSettings();
    await settings.setTotalShards('500000');
    await settings.closeByButton();

    // 計算機のかけらキャップ表示を確認
    const capText = await calc.getShardsCap();
    expect(capText).toContain('500,000');
  });

  test('48. 万能アメ在庫が計算機に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    await calc.clickSettings();
    await settings.setUniversalCandy('S', 100);
    await settings.closeByButton();

    // 万能アメ使用率の表示を確認
    const candyUsage = page.locator('.calcSumInline--candy');
    await expect(candyUsage.first()).toBeVisible();
  });

  test('49. タイプアメ在庫が計算結果に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    await calc.clickSettings();
    // beforeEach のマルノームに対応する、どくタイプのアメを設定
    await settings.setTypeCandy('どく', 'S', 100);
    await settings.closeByButton();

    // 必要アイテムに反映されることを確認
    const row = calc.getRow(0);
    await calc.waitForRowRequiredItems(row, /どくS\s+\d+/);
  });

  test('50. 睡眠時間設定が計算に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);

    // 個数指定を設定
    const candyTargetInput = calc.getRowCandyTargetInput(row);
    await candyTargetInput.fill('10');
    await candyTargetInput.blur();

    // 睡眠時間を取得
    // 到達可能行は計算中も常時 visible なので、可視性を計算完了待ちに使えない。
    // 値そのものが埋まるのを待ってから基準値を取る（待たないと空文字を掴んで落ちる）。
    await expect.poll(async () => calc.getRowSleepTime(row)).not.toBe('');
    const sleepTime1 = await calc.getRowSleepTime(row);

    // 設定を変更
    await calc.clickSettings();
    await settings.setDailySleepHours(10);
    await settings.closeByButton();

    // 睡眠時間が変わることを確認
    await expect.poll(async () => calc.getRowSleepTime(row), { timeout: 10000 }).not.toBe(sleepTime1);
  });

  test('51. 睡眠EXPボーナスが計算に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);

    const candyTargetInput = calc.getRowCandyTargetInput(row);
    await candyTargetInput.fill('10');
    await candyTargetInput.blur();

    // 到達可能行は計算中も常時 visible なので、可視性を計算完了待ちに使えない。
    // 値そのものが埋まるのを待ってから基準値を取る（待たないと空文字を掴んで落ちる）。
    await expect.poll(async () => calc.getRowSleepTime(row)).not.toBe('');
    const sleepTime1 = await calc.getRowSleepTime(row);

    await calc.clickSettings();
    await settings.setSleepExpBonus(4);
    await settings.closeByButton();

    await expect.poll(async () => calc.getRowSleepTime(row), { timeout: 10000 }).not.toBe(sleepTime1);
  });

  test('52. GSDチェックが計算に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);

    // 在庫0のまま目標Lvまでの不足を睡眠で埋める（GSDの差が出るよう長期になる条件）。
    // 個数指定を入れると新設計では目標がその個数ぶんへ縮み、GSDが効く長さにならない。

    // 到達可能行は計算中も常時 visible なので、可視性を計算完了待ちに使えない。
    // 値そのものが埋まるのを待ってから基準値を取る（待たないと空文字を掴んで落ちる）。
    await expect.poll(async () => calc.getRowSleepTime(row)).not.toBe('');
    const sleepTime1 = await calc.getRowSleepTime(row);

    await calc.clickSettings();
    await settings.toggleIncludeGSD();
    await settings.closeByButton();

    await expect.poll(async () => calc.getRowSleepTime(row), { timeout: 10000 }).not.toBe(sleepTime1);
  });

  test('52b. 満月日の成長のお香が計算に反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);

    await calc.clickSettings();
    await expect(settings.currentGameDate).toContainText('2026-05-02');
    await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: false, afterFullMoon: false });
    await settings.closeByButton();
    await expect.poll(async () => calc.getRowSleepTime(row), { timeout: 10000 }).not.toBe('');
    const withoutIncense = await calc.getRowSleepTime(row);

    await calc.clickSettings();
    await settings.setGrowthIncenseGsd({ beforeFullMoon: false, fullMoon: true, afterFullMoon: false });
    await settings.closeByButton();

    await expect.poll(async () => calc.getRowSleepTime(row), { timeout: 10000 })
      .not.toBe(withoutIncense);
  });
});

test.describe('04-calculator J2. 事前生成した月齢カレンダー', () => {
  test('GSDを使ってもastronomy-engineを追加取得しない', async ({ page }) => {
    const astronomyRequests: string[] = [];
    page.on('request', request => {
      if (request.url().includes('astronomy')) astronomyRequests.push(request.url());
    });
    await page.goto('/?gameDate=2026-05-02');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.lowLevelPokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();

    const settings = new SettingsModalPage(page);
    await settings.openSettingsFromDesktop();
    await expect(settings.lunarCalendarWarning).toHaveCount(0);
    expect(astronomyRequests).toEqual([]);
  });
});



// ============================================================
// K. スロットのコピー/ペースト
// ============================================================
test.describe('04-calculator K. スロットのコピー/ペースト', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('53. 空状態ではコピー・ペーストが無効', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await calc.openSlotMenu();
    await expect(calc.slotMenuCopy).toBeDisabled();
    await expect(calc.slotMenuPaste).toBeDisabled();
  });

  test('54. コピーするとペーストが有効になり、貼り付ける体数が出る', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    // スロット0にポケモンを追加
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.expectRowCount(1);

    // コピー前はペースト無効（薄い字の「ペースト」。押しても閉じない）
    await calc.openSlotMenu();
    await expect(calc.slotMenuCopy).toBeEnabled();
    await expect(calc.slotMenuPaste).toBeDisabled();
    await expect(calc.slotMenuPaste).toHaveText('ペースト');
    expect(Number(await calc.slotMenuPaste.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);
    // Playwright は aria-disabled の要素を押さないので、押せない行を押したときを force で再現する
    await calc.slotMenuPaste.click({ force: true });
    await expect(calc.slotMenu).toBeVisible();
    await calc.closeSlotMenu();

    // コピー後はペースト有効で、貼り付ける体数を添える
    await calc.clickCopySlot();
    await calc.openSlotMenu();
    await expect(calc.slotMenuPaste).toBeEnabled();
    await expect(calc.slotMenuPaste).toHaveText('ペースト（1体）');
    expect(Number(await calc.slotMenuPaste.evaluate((el) => getComputedStyle(el).opacity))).toBe(1);
  });

  test('54b. 別スロットへペーストすると行・アメブ種別が複製される', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // スロット0にポケモンを追加し、スロット固有設定を既定値と異なる値にする
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.setBoostKind('full');
    await settings.openSettingsFromDesktop();
    await settings.setBoostCandyRemaining('123');
    await settings.setItemCompareMode('legacyImproved');
    await settings.closeByButton();
    await calc.expectRowCount(1);

    const slot0Title = await calc.getRow(0).locator('.calcRow__title').textContent();

    // コピー
    await calc.clickCopySlot();

    // スロット1（空・既定 mini）へ切り替え
    await calc.clickSlotTab(1);
    await calc.expectRowCount(0);
    expect(await calc.getBoostKind()).toBe('mini');
    await settings.openSettingsFromDesktop();
    expect(await settings.getBoostCandyRemaining()).toBe('');
    expect(await settings.getItemCompareMode()).toBe('surplusFirst');
    await settings.closeByButton();

    // ペースト
    await calc.clickPasteSlot();

    // 行とスロット固有設定が複製される
    await calc.expectRowCount(1);
    expect(await calc.getRow(0).locator('.calcRow__title').textContent()).toBe(slot0Title);
    expect(await calc.getBoostKind()).toBe('full');
    await settings.openSettingsFromDesktop();
    expect(await settings.getBoostCandyRemaining()).toBe('123');
    expect(await settings.getItemCompareMode()).toBe('legacyImproved');
    await settings.closeByButton();
  });

  test('54c. ペーストは「元に戻す/やり直す」の対象', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // スロット0にポケモンを追加してコピー
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
    await calc.setBoostKind('full');
    await settings.openSettingsFromDesktop();
    await settings.setBoostCandyRemaining('123');
    await settings.setItemCompareMode('legacyImproved');
    await settings.closeByButton();
    await calc.clickCopySlot();

    // スロット1へ切り替えてペースト
    await calc.clickSlotTab(1);
    await calc.expectRowCount(0);
    await calc.clickPasteSlot();
    await calc.expectRowCount(1);
    expect(await calc.getBoostKind()).toBe('full');
    await settings.openSettingsFromDesktop();
    expect(await settings.getBoostCandyRemaining()).toBe('123');
    expect(await settings.getItemCompareMode()).toBe('legacyImproved');
    await settings.closeByButton();

    // 元に戻す → ペースト前（空・mini・既定設定）に戻る
    await calc.clickUndo();
    await calc.expectRowCount(0);
    expect(await calc.getBoostKind()).toBe('mini');
    await settings.openSettingsFromDesktop();
    expect(await settings.getBoostCandyRemaining()).toBe('');
    expect(await settings.getItemCompareMode()).toBe('surplusFirst');
    await settings.closeByButton();

    // やり直す → 再度ペースト適用
    await calc.clickRedo();
    await calc.expectRowCount(1);
    expect(await calc.getBoostKind()).toBe('full');
    await settings.openSettingsFromDesktop();
    expect(await settings.getBoostCandyRemaining()).toBe('123');
    expect(await settings.getItemCompareMode()).toBe('legacyImproved');
    await settings.closeByButton();
  });
});

// ============================================================
// L. ヒント表示
// ============================================================
test.describe('04-calculator L. ヒント表示', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('55. ヒントアイコン（?）をクリックでヒントが表示される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const hintBtn = calc.getRowHintButton(row);

    await hintBtn.click();
    await calc.expectHintVisible();
    // 箇条書きは i18n 文字列の \n と .hintPopover__note の white-space: pre-line で描画する
    // （<br> は使わない）。innerText はレンダリング結果を返すので、pre-line が外れると
    // 1行に潰れてここで落ちる。折り返しによるソフトラップは \n にならないため件数は安定する。
    await expect(calc.hintPopover.locator('.hintPopover__heading')).toHaveText(['アメブ個数', 'アメブ上限']);
    const notes = calc.hintPopover.locator('.hintPopover__note');
    await expect(notes).toHaveCount(2);
    // アメブ上限の本文は箇条書き2つ＋締めの3行
    const capLines = (await notes.nth(1).innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
    expect(capLines).toHaveLength(3);
    // 設定モーダルへのリンクは廃止し、ヒント内で直接アメブ上限を変更する。
    await expect(calc.hintPopover.locator('button')).toHaveCount(0);
    // 設定の最小化が OFF のときは、このポケモンだけ最小化するチェックボックスがある
    await expect(calc.hintPopover.getByTestId('row-minimize-boost-checkbox')).toBeVisible();
    await expect(calc.hintPopover.getByTestId('calc-hint-boost-remaining-input')).toBeVisible();
  });

  test('55b. ヒント内でアメブ上限を直接変更でき、設定モーダルへ反映される', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    const row = calc.getRow(0);

    await calc.getRowHintButton(row).click();
    const input = calc.hintPopover.getByTestId('calc-hint-boost-remaining-input');
    await input.fill('123');
    await page.locator('.hintOverlay').click({ position: { x: 5, y: 5 } });

    await settings.openSettingsFromDesktop();
    await expect(page.getByTestId('settings-boost-remaining-input')).toHaveValue('123');
  });

  test('56. ヒントをクリック外で閉じられる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const hintBtn = calc.getRowHintButton(row);

    await hintBtn.click();
    await calc.expectHintVisible();

    // オーバーレイをクリック
    await calc.hintOverlay.click();
    await calc.expectHintHidden();
  });
});

// ============================================================
// M. 計算結果の期待値検証（具体的なポケモン）
// ============================================================
test.describe('04-calculator M. 計算結果の期待値検証', () => {

  // M-1. ニャローテ（基本計算・在庫未設定）
  test('60. ニャローテの計算結果が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    // ニャローテを新規追加
    await box.openAddNewPanel();
    await box.fillPokemonName('ニャローテ');
    await box.confirmPokemonName();
    await box.clickAddToBox();

    const row = calc.getRow(0);

    // 現在レベル20、あとEXP515を設定
    await calc.setRowSrcLevel(row, 20);
    await calc.setRowExpRemaining(row, 515);

    // 目標レベル60
    await calc.setRowDstLevel(row, 60);

    // アメブ個数0（全て通常アメ）
    await calc.setRowBoostCandy(row, '0');

    // 到達可能行は計算中も常時 visible なので、値そのもので計算完了を待つ。
    await calc.waitForRowResultValue(row, 'required', 'boost', '0');

    // 目標まで行の値を確認
    const reqBoost = await calc.getRowResultValue(row, 'required', 'boost');
    const reqNormal = await calc.getRowResultValue(row, 'required', 'normal');
    const reqCandy = await calc.getRowResultValue(row, 'required', 'candy');
    const reqShards = await calc.getRowResultValue(row, 'required', 'shards');

    expect(reqBoost).toBe('0');
    expect(reqNormal.replace(/,/g, '')).toBe('1745');
    expect(reqCandy.replace(/,/g, '')).toBe('1745');
    expect(reqShards.replace(/,/g, '')).toBe('531268');

    // 必要アイテム
    const reqItems = await calc.getRowRequiredItems(row);
    expect(reqItems).toContain('万能S 582');
    expect(reqItems).toContain('余り 1');
  });

  // M-2. ゴローニャ（個数指定あり）
  test('61. ゴローニャの目標まで行が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // いわタイプアメMを3つ設定
    await calc.clickSettings();
    await settings.setTypeCandy('いわ', 'M', 3);
    await settings.closeByButton();

    // ゴローニャを新規追加
    await box.openAddNewPanel();
    await box.fillPokemonName('ゴローニャ');
    await box.confirmPokemonName();
    await box.clickAddToBox();

    const row = calc.getRow(0);

    // 現在レベル29
    await calc.setRowSrcLevel(row, 29);

    // あとEXP122
    await calc.setRowExpRemaining(row, 122);

    // 目標レベル60
    await calc.setRowDstLevel(row, 60);

    // アメブ0%
    await calc.setRowBoostCandy(row, '0');

    // 個数指定なし: 目標まで行は「目標Lv60ちょうどに届く最小数」を出す
    await calc.waitForRowResultValue(row, 'required', 'normal', '1584');
    const reqBoost = await calc.getRowResultValue(row, 'required', 'boost');
    const reqNormal = await calc.getRowResultValue(row, 'required', 'normal');
    const reqCandy = await calc.getRowResultValue(row, 'required', 'candy');
    const reqShards = await calc.getRowResultValue(row, 'required', 'shards');

    expect(reqBoost).toBe('0');
    expect(reqNormal.replace(/,/g, '')).toBe('1584');
    expect(reqCandy.replace(/,/g, '')).toBe('1584');
    expect(reqShards.replace(/,/g, '')).toBe('515860');

    await calc.waitForRowRequiredItems(row, 'いわM 3');
    const reqItems = await calc.getRowRequiredItems(row);
    expect(reqItems).toContain('いわM 3');
    expect(reqItems).toContain('万能S 503');

    // 個数指定1500: 個数指定＝目標なので、目標まで行はその指定値ちょうどになる（設計書§4.5.1）
    await calc.setRowCandyTarget(row, '1500');
    await calc.waitForRowResultValue(row, 'required', 'candy', '1500');
    expect((await calc.getRowResultValue(row, 'required', 'normal')).replace(/,/g, '')).toBe('1500');
  });

  test('62. ゴローニャの到達可能行が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // 在庫設定：いわM 3, 万能S 500, かけら 400万
    await calc.clickSettings();
    await settings.setTypeCandy('いわ', 'M', 3);
    await settings.setUniversalCandy('S', 500);
    await settings.setTotalShards('4000000');
    await settings.closeByButton();

    // ゴローニャを新規追加
    await box.openAddNewPanel();
    await box.fillPokemonName('ゴローニャ');
    await box.confirmPokemonName();
    await box.clickAddToBox();

    const row = calc.getRow(0);

    // 設定（テスト61と同じ）
    await calc.setRowSrcLevel(row, 29);
    await calc.setRowExpRemaining(row, 122);
    await calc.setRowDstLevel(row, 60);

    await calc.setRowBoostCandy(row, '0');
    await calc.setRowCandyTarget(row, '1500');

    // 個数指定＝目標なので、目標まで行も指定1,500になる
    await calc.waitForRowResultValue(row, 'required', 'candy', '1500');

    // 到達可能行の検証
    const usedBoost = await calc.getRowResultValue(row, 'used', 'boost');
    const usedNormal = await calc.getRowResultValue(row, 'used', 'normal');
    const usedCandy = await calc.getRowResultValue(row, 'used', 'candy');
    const usedShards = await calc.getRowResultValue(row, 'used', 'shards');

    expect(usedBoost).toBe('0');
    expect(usedNormal.replace(/,/g, '')).toBe('1500');
    expect(usedCandy.replace(/,/g, '')).toBe('1500');
    expect(usedShards.replace(/,/g, '')).toBe('466048');

    const usedItems = await calc.getRowUsedItems(row);
    expect(usedItems).toContain('いわM 3');
    expect(usedItems).toContain('万能S 475');

    const reachedLv = await calc.getRowReachedLevel(row);
    expect(reachedLv).toBe('59');

    // 個数指定＝目標なので、指定1,500個を賄えた時点で目標到達となり「残EXP」は出ない。
    // （getRowRemainingExp は残EXPが無いとき到達Lv横の「あとEXP」へフォールバックするため、
    //   ここでは残EXP欄そのものが無いことを直接確認する。設計書§4.5.1）
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow.locator('.calcRow__k--info').filter({ hasText: '残EXP' })).toHaveCount(0);
  });

  // M-3. スイクン（ブースト使用・個数指定あり・EXP下降補正）
  test('63. スイクンの目標まで行が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    // スイクンを新規追加
    await box.openAddNewPanel();
    await box.fillPokemonName('スイクン');
    await box.confirmPokemonName();

    // 性格をEXP下降（▼▼）に設定
    await box.openNatureDropdown();
    // EXP下降は通常 index 2（ひかえめ系など）
    await box.selectNatureOption(2);

    await box.clickAddToBox();

    const row = calc.getRow(0);

    // 現在レベル58
    const srcLevelBtn = calc.getRowSrcLevelButton(row);
    await srcLevelBtn.click();
    await page.locator('.levelPick__range').first().fill('58');
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    // あとEXP1362
    await calc.getRowExpRemainingInput(row).fill('1362');

    // 目標レベル65
    const dstLevelBtn = calc.getRowDstLevelButton(row);
    await dstLevelBtn.click();
    await page.locator('.levelPick__range').first().fill('65');
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    // アメ在庫147
    await calc.setRowSpeciesCandy(row, '147');

    // アメブ個数350
    await calc.setRowBoostCandy(row, '350');

    // 個数指定なし: 目標まで行は目標Lv65ちょうどに届く数を出す
    await calc.waitForRowResultValue(row, 'required', 'normal', '880');

    // 目標まで行の検証
    const reqBoost = await calc.getRowResultValue(row, 'required', 'boost');
    const reqNormal = await calc.getRowResultValue(row, 'required', 'normal');
    const reqCandy = await calc.getRowResultValue(row, 'required', 'candy');
    const reqShards = await calc.getRowResultValue(row, 'required', 'shards');

    expect(reqBoost).toBe('350');
    // Lv58→65の残EXP33,178に対し、ミニブ350個で14,700 EXP、
    // 残り18,478 EXPは下降補正の通常アメ（21 EXP）880個で満たす。
    expect(reqNormal.replace(/,/g, '')).toBe('880');
    expect(reqCandy.replace(/,/g, '')).toBe('1230');
    expect(reqShards.replace(/,/g, '')).toBe('1581800');

    // 理論値補填は「在庫の種族アメ147 → 万能S」の順（147 + 361 * 3 = 1,230）
    const reqItems = await calc.getRowRequiredItems(row);
    expect(reqItems).toContain('万能S 361');

    // 個数指定50: 個数指定＝目標なので、目標まで行は50個ちょうどになり
    // アメブも総アメ数の内数としてクランプされる（設計書§4.3, §4.5.1）
    await calc.setRowCandyTarget(row, '50');
    await calc.waitForRowResultValue(row, 'required', 'candy', '50');
    expect(await calc.getRowBoostCandyInput(row).inputValue()).toBe('50');
  });

  test('64. スイクンの到達可能行が正しい', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);

    // 在庫設定：かけら 200万、睡眠時間 13時間
    await calc.clickSettings();
    await settings.setTotalShards('2000000');
    await settings.setDailySleepHours(13);
    await settings.closeByButton();

    // スイクンを新規追加
    await box.openAddNewPanel();
    await box.fillPokemonName('スイクン');
    await box.confirmPokemonName();

    // 性格をEXP下降（▼▼）に設定
    await box.openNatureDropdown();
    await box.selectNatureOption(2);

    await box.clickAddToBox();

    const row = calc.getRow(0);

    // 設定（テスト63と同じ）
    const srcLevelBtn = calc.getRowSrcLevelButton(row);
    await srcLevelBtn.click();
    await page.locator('.levelPick__range').first().fill('58');
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    await calc.getRowExpRemainingInput(row).fill('1362');

    const dstLevelBtn = calc.getRowDstLevelButton(row);
    await dstLevelBtn.click();
    await page.locator('.levelPick__range').first().fill('65');
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    await calc.setRowSpeciesCandy(row, '147');
    await calc.setRowBoostCandy(row, '350');
    await calc.setRowCandyTarget(row, '50');

    // required は同期計算なので、Worker の到達可能結果が反映されるまで used を待つ。
    await calc.waitForRowResultValue(row, 'used', 'candy', '50');

    // 到達可能行の検証
    const usedBoost = await calc.getRowResultValue(row, 'used', 'boost');
    const usedNormal = await calc.getRowResultValue(row, 'used', 'normal');
    const usedCandy = await calc.getRowResultValue(row, 'used', 'candy');
    const usedShards = await calc.getRowResultValue(row, 'used', 'shards');

    expect(usedBoost).toBe('50');
    expect(usedNormal).toBe('0');
    expect(usedCandy).toBe('50');
    expect(usedShards.replace(/,/g, '')).toBe('111340');

    const reachedLv = await calc.getRowReachedLevel(row);
    expect(reachedLv).toBe('59');

    // 個数指定＝目標なので、指定50個を賄えた時点で目標到達となり「残EXP」は出ない（設計書§4.5.1）
    const usedRow = calc.getRowUsedRow(row);
    await expect(usedRow.locator('.calcRow__k--info').filter({ hasText: '残EXP' })).toHaveCount(0);
  });

  test('65. ドオーのラスイチ交換が自動最適化される', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    await calc.setBoostKind('full');

    await box.openAddNewPanel();
    await box.fillPokemonName('ドオー');
    await box.confirmPokemonName();
    await box.clickAddToBox();

    const row = calc.getRow(0);

    const srcLevelBtn = calc.getRowSrcLevelButton(row);
    await srcLevelBtn.click();
    await page.locator('.levelPick__range').first().fill('30');
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    await calc.getRowExpRemainingInput(row).fill('729');

    const dstLevelBtn = calc.getRowDstLevelButton(row);
    await dstLevelBtn.click();
    await page.locator('.levelPick__popover .levelChip').filter({ hasText: '60' }).click();
    await page.locator('.levelPick__popover button').filter({ hasText: '閉じる' }).click();

    await page.waitForTimeout(200);

    const reqBoost = await calc.getRowResultValue(row, 'required', 'boost');
    const reqNormal = await calc.getRowResultValue(row, 'required', 'normal');
    const reqCandy = await calc.getRowResultValue(row, 'required', 'candy');

    // 割合表示は廃止（設計書§4.2）。内訳そのもので検証する。
    expect(reqBoost).toBe('790');
    expect(reqNormal).toBe('1');
    expect(reqCandy).toBe('791');
  });
});

// ============================================================
// N. アメブ再割当と枠超過の可視化
// ============================================================
test.describe('04-calculator N. アメブ再割当と枠超過', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.singlePokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('64. アメブ再割当ボタンはアメブ種別のときだけ出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);

    await calc.setBoostKind('full');
    await expect(calc.reassignBoostButton).toBeVisible();

    // 通常アメでは配るものが無い
    await calc.setBoostKind('none');
    await expect(calc.reassignBoostButton).toHaveCount(0);
  });

  test('65. アメブ再割当は手入力を捨てて配り直し、undo で戻せる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    await calc.setBoostKind('full');

    const row = calc.getRow(0);
    const input = calc.getRowBoostCandyInput(row);
    await calc.setRowBoostCandy(row, 7);
    await expect(input).toHaveValue('7');

    await calc.reassignBoostButton.click();
    // 未入力（導出モード）へ戻るので value は空になり、導出値は placeholder に出る
    await expect(input).toHaveValue('');

    await calc.clickUndo();
    await expect(input).toHaveValue('7');
  });

  test('66. 上限を下げると導出モードの行はアメブ目標Lv側が赤くなる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');

    const row = calc.getRow(0);
    const picker = row.getByTestId('boostReachLevel');
    await expect(picker).not.toHaveClass(/levelPick--overQuota/);

    // 保存値は触らずに上限だけ下げる（§11.4）。個数は未入力のままなので赤くなるのはピッカー側
    await calc.settingsButton.click();
    await settings.setBoostCandyRemaining('1');
    await settings.closeByButton();

    await expect(picker).toHaveClass(/levelPick--overQuota/);
    await expect(calc.getRowBoostCandyInput(row)).not.toHaveClass(/field__input--overQuota/);

    // 閉じているうちは赤枠が知らせ、開くとマークと打ち手（＝下げるのはアメブ目標Lv）が出る
    await calc.openLevelPicker(row, 'boostReachLevel');
    // マークは制限が重なっても1つ。中身は title で見分ける
    const warn = page.getByTestId('level-picker-warn');
    await expect(warn).toHaveCount(1);
    await expect(warn).toHaveAttribute('title', /アメブ上限を超えています/);
    const alert = page.getByTestId('level-picker-alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('アメブ目標Lvを下げてください');
  });

  test('67. 個数を明示入力して超過させると個数欄が赤くなる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');

    await calc.settingsButton.click();
    await settings.setBoostCandyRemaining('10');
    await settings.closeByButton();

    const row = calc.getRow(0);
    await calc.setRowBoostCandy(row, 500);

    await expect(calc.getRowBoostCandyInput(row)).toHaveClass(/field__input--overQuota/);
    await expect(row.getByTestId('boostReachLevel')).not.toHaveClass(/levelPick--overQuota/);

    // 打ち手はアメブ個数側。ヒントの中から上限そのものも変えられる
    await row.getByTestId('hintBtn').click();
    const warn = page.getByTestId('calc-hint-quota-warn');
    await expect(warn).toBeVisible();
    await expect(warn).toContainText('アメブ個数を減らしてください');

    // ヒントを開いたまま上限を上げたら、その場で警告が消えること。
    // 案内文を開いた時点で焼き付けると、閉じて開き直すまで消えない
    const capInput = page.getByTestId('calc-hint-boost-remaining-input');
    await capInput.fill('5000');
    await capInput.blur();
    await expect(warn).toHaveCount(0);
    await expect(calc.getRowBoostCandyInput(row)).not.toHaveClass(/field__input--overQuota/);
    await expect(row.getByTestId('hintBtn')).not.toHaveClass(/hintIcon--warn/);
  });

  test('67b. ヒントに警告があるときはアメブ個数の ? が赤枠になる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');

    const row = calc.getRow(0);
    const hintBtn = row.getByTestId('hintBtn');
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);

    await calc.settingsButton.click();
    await settings.setBoostCandyRemaining('10');
    await settings.closeByButton();
    await calc.setRowBoostCandy(row, 500);
    await expect(hintBtn).toHaveClass(/hintIcon--warn/);
  });

  test('67d. 設定が OFF でも ? からこのポケモンだけ最小限のアメブ個数にでき、在庫と目標Lvに追従する', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');

    const row = calc.getRow(0);
    const hintBtn = row.getByTestId('hintBtn');
    const boostCandy = calc.getRowBoostCandyInput(row);
    const dstLevel = calc.getRowDstLevelInput(row);
    await dstLevel.fill('70');
    await dstLevel.blur();
    await calc.setRowSpeciesCandy(row, 99999);
    const derived = Number(await boostCandy.getAttribute('placeholder'));

    await hintBtn.click();
    const checkbox = page.getByTestId('row-minimize-boost-checkbox');
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await expect(checkbox).toBeChecked();
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 個数は保存せず（空欄のまま）導出値が最小限になる
    await expect(boostCandy).toHaveValue('');
    await expect.poll(async () => Number(await boostCandy.getAttribute('placeholder'))).toBeLessThan(derived);

    // 在庫を減らすと計算し直し、届かなければ ? が赤枠になる。
    // このポケモンだけ ON にした行は、在庫0でも知らせる
    await calc.setRowSpeciesCandy(row, 0);
    await expect(hintBtn).toHaveClass(/hintIcon--warn/);
    await calc.setRowSpeciesCandy(row, 99999);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);

    // アメブ個数のリセットでは外れない（自動へ戻すと最小限のまま）
    const minimized = await boostCandy.getAttribute('placeholder');
    await row.getByTestId('boostCandyReset').click();
    await expect(boostCandy).toHaveValue('');
    await expect(boostCandy).toHaveAttribute('placeholder', minimized!);
    await hintBtn.click();
    await expect(page.getByTestId('row-minimize-boost-checkbox')).toBeChecked();
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 自分で個数を入れると、このポケモンの最小化は外れる
    await calc.setRowBoostCandy(row, 10);
    await hintBtn.click();
    await expect(page.getByTestId('row-minimize-boost-checkbox')).not.toBeChecked();
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 設定で最小化を ON にすると全行が対象なので、チェックボックスは出さない
    await calc.settingsButton.click();
    await page.getByTestId('settings-minimize-boost-checkbox').check();
    await settings.closeByButton();
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-popover')).toBeVisible();
    await expect(page.getByTestId('row-minimize-boost')).toHaveCount(0);
  });

  test('67c. アメブ最小化で在庫が足りず既定Lvへ戻った行は ? が赤枠になり、理由が読める', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');

    await calc.settingsButton.click();
    await page.getByTestId('settings-minimize-boost-checkbox').check();
    await settings.closeByButton();

    const row = calc.getRow(0);
    const hintBtn = row.getByTestId('hintBtn');
    const dstLevel = calc.getRowDstLevelInput(row);
    await dstLevel.fill('70');
    await dstLevel.blur();

    // 在庫はあるが目標Lvに届かない → 元のアメブ目標Lv（この行は自動なので既定の値）を使い、? が赤枠
    await calc.setRowSpeciesCandy(row, 1);
    await expect(hintBtn).toHaveClass(/hintIcon--warn/);
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-minimize-fallback-note')).toContainText(/[0-9][0-9,]*個以上のアメが必要です。現在は元のアメブ個数・アメブ目標Lvを使用しています。/);
    // 上に同じアメを使う行が無いので、在庫の取り合いの案内は出さない
    await expect(page.getByTestId('calc-hint-minimize-shared-stock-note')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });


    // 在庫で届けば最小化されて警告は消える
    await calc.setRowSpeciesCandy(row, 99999);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);

    // 在庫0（未登録）は警告しない（在庫未入力の警告に任せる）
    await calc.setRowSpeciesCandy(row, 0);
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
  });
});

// ============================================================
// O. 睡眠チーム（1晩5匹）の警告
// ============================================================
test.describe('04-calculator O. 睡眠チーム5匹の警告', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.importText);
    await box.clickImport();
  });

  /**
   * 警告マークは**結果行の最後尾（「内訳」の右）**に置く。
   * 入力欄の見出しへ戻さないこと（幅が無く、英語だと文字が見切れる）。
   * 説明は title ではなくクリックで開くヒントで読ませる（スマホは title を出せない）。
   */
  test('68. 睡眠計画の6行目以降だけに警告を出し、クリックで理由が読める', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);

    for (let index = 0; index < 6; index++) {
      await box.selectBoxTile(index);
      await box.clickApplyToCalc();
    }
    await calc.expectRowCount(6);

    for (let index = 0; index < 6; index++) {
      const row = calc.getRow(index);
      await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });
    }

    // 1晩に睡眠EXPを得られるのは5匹まで。あふれるのは6行目だけ
    await expect(page.getByTestId('rest-capacity-overflow')).toHaveCount(1);
    const overflowRow = calc.getRow(5);
    const warn = overflowRow.getByTestId('rest-capacity-overflow');
    await expect(warn).toBeVisible();

    // 置き場所を固定する。入力欄の見出しへ戻すと英語で見切れる（移設の理由）
    const usedRow = calc.getRowUsedRow(overflowRow);
    await expect(usedRow.getByTestId('rest-capacity-overflow')).toHaveCount(1);
    // 結果の最後尾＝「内訳」より後ろ
    const order = await usedRow
      .locator('[data-testid="result-bonus-toggle"], [data-testid="rest-capacity-overflow"]')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.testid));
    expect(order).toEqual(['result-bonus-toggle', 'rest-capacity-overflow']);

    await warn.click();
    await expect(page.getByTestId('calc-hint-sleep-team-note')).toContainText('5匹');
    // このヒントはアメの話を載せない（他の kind の案内が混ざっていないこと）
    await expect(page.getByTestId('calc-hint-quota-warn')).toHaveCount(0);
    await expect(page.getByTestId('calc-hint-all-sleep-note')).toHaveCount(0);
  });
});

// ============================================================
// P. 睡眠目標の自作ドロップダウン
// ============================================================
test.describe('04-calculator P. 睡眠目標ドロップダウン', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.lowLevelPokemon);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  test('69. 行の名前を押すとその行を選んで閉じ、閉じたときの表示と読み上げが変わる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);

    await expect(trigger).toHaveText('未設定');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: 未設定');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');

    await calc.openSleepTarget(row);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // 中に操作できる要素があるので listbox / option は使わない
    await expect(calc.getSleepTargetDropdown()).toHaveAttribute('role', 'dialog');
    await expect(calc.getSleepTargetDropdown().locator('[role="listbox"], [role="option"]')).toHaveCount(0);
    await calc.getSleepTargetDropdown().locator('[data-option="h1000"]').click();
    await expect(calc.getSleepTargetDropdown()).toHaveCount(0);
    await expect(trigger).toHaveText('1000h');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: 1000h');
    await expect(trigger).toBeFocused();

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: false });
    await expect(trigger).toHaveText('睡眠');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: 睡眠');
  });

  test('70. チェックボックスは押した瞬間に確定し、一覧は閉じない。選んでいない行のチェックでもその行が選ばれる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const dropdown = calc.getSleepTargetDropdown();
    const stockCheck = dropdown.getByTestId('sleep-target-stock-check');

    await calc.chooseSleepTarget(row, { base: 'hours', hours: 500 });
    await calc.openSleepTarget(row);
    await expect(stockCheck).not.toBeChecked();

    // 選んでいない行（睡眠）のチェックを入れると、その行が選ばれてチェックも反映される
    await stockCheck.check();
    await expect(dropdown).toBeVisible();
    await expect(dropdown.locator('[data-option="sleep"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(dropdown.locator('[data-option="h500"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(trigger).toHaveText('睡眠🍬');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: 睡眠（アメ在庫）');

    // 選択中の行のチェックを外すと、閉じずに「睡眠」だけへ戻る
    await stockCheck.uncheck();
    await expect(dropdown).toBeVisible();
    await expect(trigger).toHaveText('睡眠');

    // 行の名前で閉じ、開き直すと、チェックの状態は今の睡眠目標のものになる
    await stockCheck.check();
    await dropdown.locator('[data-option="sleep"]').click();
    await expect(trigger).toHaveText('睡眠🍬');
    await calc.openSleepTarget(row);
    await expect(stockCheck).toBeChecked();
  });

  test('71. 開いて閉じるまでの変更は元に戻す1回でまとまる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const dropdown = calc.getSleepTargetDropdown();
    const stockCheck = dropdown.getByTestId('sleep-target-stock-check');

    await calc.openSleepTarget(row);
    await stockCheck.check();
    await stockCheck.uncheck();
    await stockCheck.check();
    await dropdown.locator('[data-option="h2000"]').click();
    await expect(trigger).toHaveText('2000h');

    await calc.clickUndo();
    await expect(trigger).toHaveText('未設定');

    // 開き直した操作は別の履歴になる
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 200 });
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 500 });
    await calc.clickUndo();
    await expect(trigger).toHaveText('200h');
  });

  test('72. Esc と外側の操作で閉じ、Esc ではトリガーへフォーカスが戻る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const dropdown = calc.getSleepTargetDropdown();

    await calc.openSleepTarget(row);
    // 開いたら選択中の行の名前へフォーカスが移る
    await expect(dropdown.locator('[data-option="none"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dropdown).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText('未設定');

    await calc.openSleepTarget(row);
    await page.mouse.click(5, 5);
    await expect(dropdown).toHaveCount(0);
  });

  test('73. キーボードだけで、Tab で一覧に入り、行を Enter / Space で選び、チェックを Space で切り替えられる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const dropdown = calc.getSleepTargetDropdown();
    const stockCheck = dropdown.getByTestId('sleep-target-stock-check');
    const napStockCheck = dropdown.getByTestId('sleep-target-nap-stock-check');
    const napTicketCheck = dropdown.getByTestId('sleep-target-nap-ticket-check');

    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(dropdown).toBeVisible();
    await expect(dropdown.locator('[data-option="none"]')).toBeFocused();

    // Tab は一覧の中を回る（未設定 → 200h → 500h → 1000h → 2000h → 睡眠 → アメ在庫 → おひるね島 → チケット → アメ在庫 → 未設定）
    for (const option of ['h200', 'h500', 'h1000', 'h2000', 'sleep']) {
      await page.keyboard.press('Tab');
      await expect(dropdown.locator(`[data-option="${option}"]`)).toBeFocused();
    }
    await page.keyboard.press('Tab');
    await expect(stockCheck).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dropdown.locator('[data-option="nap"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(napTicketCheck).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(napStockCheck).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dropdown.locator('[data-option="none"]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(napStockCheck).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(napTicketCheck).toBeFocused();

    // チェックを Space で切り替える（その行を選んで確定し、閉じない）
    await page.keyboard.press('Space');
    await expect(dropdown).toBeVisible();
    await expect(trigger).toHaveText('おひるね島🎫');

    // 行の名前を Space で選ぶと閉じ、トリガーへフォーカスが戻る
    await page.keyboard.press('Shift+Tab');
    await expect(dropdown.locator('[data-option="nap"]')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(dropdown).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText('おひるね島🎫');

    // Enter でも選べる（開くと選択中の行へフォーカスが移る）
    await page.keyboard.press('Enter');
    await expect(dropdown.locator('[data-option="nap"]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(stockCheck).toBeFocused();
    for (const option of ['sleep', 'h2000', 'h1000']) {
      await page.keyboard.press('Shift+Tab');
      await expect(dropdown.locator(`[data-option="${option}"]`)).toBeFocused();
    }
    await expect(dropdown.locator('[data-option="h1000"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dropdown).toHaveCount(0);
    await expect(trigger).toHaveText('1000h');
  });

  test('74. 睡眠から数値へ選び直すと、アメ在庫のチェックは外れる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const stockCheck = calc.getSleepTargetDropdown().getByTestId('sleep-target-stock-check');

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: true });
    await expect(trigger).toHaveText('睡眠🍬');
    await calc.chooseSleepTarget(row, { base: 'hours', hours: 1000 });
    await calc.openSleepTarget(row);
    await expect(stockCheck).not.toBeChecked();
  });

  for (const viewport of [
    { name: '幅320px', width: 320, height: 700 },
    { name: '横向き（568×320）', width: 568, height: 320 },
    { name: '拡大表示相当（200×300）', width: 200, height: 300 },
  ]) {
    test(`75. ${viewport.name}でも一覧が画面に収まり、アメ在庫のチェックまで操作できる`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const calc = new CalcPanelPage(page);
      const row = calc.getRow(0);
      const trigger = calc.getRowSleepTargetSelect(row);
      const dropdown = calc.getSleepTargetDropdown();
      // 一覧でいちばん下にある最後のチェックボックス（おひるね島のアメ在庫）まで操作できる
      const stockCheck = dropdown.getByTestId('sleep-target-nap-stock-check');

      await trigger.scrollIntoViewIfNeeded();
      await calc.openSleepTarget(row);
      await expect(dropdown).toHaveCSS('visibility', 'visible');
      const rect = await dropdown.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
      });
      // 幅は画面に収まり、横にはみ出さない（行の中は折り返す）
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(viewport.width);
      expect(rect.scrollWidth).toBeLessThanOrEqual(rect.clientWidth);

      // 幅320px以上では、おひるね島の行は「名前＋チケット＋アメ在庫」が1段に並ぶ。
      // 古い iPhone（幅320px）で、チケットだけが名前の右端に残りアメ在庫が次の段へ落ちた。組ごと2段目へ回るのも不可（余白を詰めて収める）。
      // 組すら入らない幅（200px）では折り返してよい。日本語表示が対象（英語は320pxに収まらず、組ごと下の段へ回る）
      const expectNapRowOnOneLine = async () => {
        if (viewport.width < 320) return;
        const napNameBox = await dropdown.locator('[data-option="nap"]').boundingBox();
        const ticketBox = await dropdown.getByTestId('sleep-target-nap-ticket-check').boundingBox();
        const napStockBox = await stockCheck.boundingBox();
        const centerY = (box: { y: number; height: number }) => box.y + box.height / 2;
        expect(centerY(ticketBox!)).toBeCloseTo(centerY(napNameBox!), 0);
        expect(centerY(napStockBox!)).toBeCloseTo(centerY(napNameBox!), 0);
        expect(napNameBox!.x).toBeLessThan(ticketBox!.x);
        expect(ticketBox!.x).toBeLessThan(napStockBox!.x);

        // 一覧の幅は中身ぴったりではなく、4px の余裕を足してある。古い iOS Safari はぴったりの幅を端数ぶん狭く出し、
        // チェックの組が次の段へ落ちた（Chromium では再現しないので、余裕が付いていることを確かめる）
        const spare = await dropdown.locator('[data-option="nap"]').evaluate(name => {
          const range = document.createRange();
          range.selectNodeContents(name);
          const style = getComputedStyle(name);
          const nameNatural = range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
          const row = name.parentElement!;
          const checks = row.querySelector('.sleepTargetSelect__checks')!;
          return row.getBoundingClientRect().width - nameNatural - checks.getBoundingClientRect().width;
        });
        expect(spare).toBeGreaterThanOrEqual(4);
      };
      await expectNapRowOnOneLine();

      // 高さが足りなければ一覧の中をスクロールして、最後の行のチェックまで操作できる
      await stockCheck.check();
      await expect(dropdown).toBeVisible();
      await expect(trigger).toHaveText('おひるね島🍬');
      // チェックを押すとおひるね島の行が選ばれて太字になり、幅が広がる。開いたまま測り直して余裕を保つ
      await expectNapRowOnOneLine();
      const checkBox = await stockCheck.boundingBox();
      expect(checkBox).not.toBeNull();
      expect(checkBox!.x + checkBox!.width).toBeLessThanOrEqual(viewport.width);
    });
  }

  test('76. 一覧の中のスクロールでは閉じず、外側のスクロール操作では閉じる', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const dropdown = calc.getSleepTargetDropdown();

    await calc.getRowSleepTargetSelect(row).scrollIntoViewIfNeeded();
    await calc.openSleepTarget(row);
    // 高さが足りないので、一覧は中でスクロールできる
    const scrollable = await dropdown.evaluate(el => el.scrollHeight > el.clientHeight);
    expect(scrollable).toBe(true);

    await dropdown.hover();
    await page.mouse.wheel(0, 120);
    await expect(dropdown).toBeVisible();

    // 外側でホイールを回すと閉じる
    await page.mouse.move(2, 2);
    await page.mouse.wheel(0, 120);
    await expect(dropdown).toHaveCount(0);
  });

  test('82. 高さが足りない画面で Tab が先頭 ⇔ 末尾へ回ると、一覧の中がスクロールしてフォーカス先が見える', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const dropdown = calc.getSleepTargetDropdown();
    const lastCheck = dropdown.getByTestId('sleep-target-nap-stock-check');
    const first = dropdown.locator('[data-option="none"]');

    await calc.getRowSleepTargetSelect(row).scrollIntoViewIfNeeded();
    await calc.openSleepTarget(row);
    await expect(first).toBeFocused();
    expect(await dropdown.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);

    await page.keyboard.press('Shift+Tab');
    await expect(lastCheck).toBeFocused();
    await expect(lastCheck).toBeInViewport();
    await expect.poll(() => isInsideDropdownView(lastCheck)).toBe(true);

    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await expect.poll(() => isInsideDropdownView(first)).toBe(true);

    /** 一覧の見えている範囲（スクロールで隠れていない）に要素が収まっているか */
    async function isInsideDropdownView(target: Locator): Promise<boolean> {
      const box = await target.boundingBox();
      const view = await dropdown.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top + el.clientTop, bottom: r.top + el.clientTop + el.clientHeight };
      });
      return box !== null && box.y >= view.top - 1 && box.y + box.height <= view.bottom + 1;
    }
  });
});

// ============================================================
// Q. おひるね島
// ============================================================
test.describe('04-calculator Q. おひるね島', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    await box.openImportPanel();
    await box.fillImportText(testConfig.importData.importText);
    await box.clickImport();
    await box.selectBoxTile(0);
    await box.clickApplyToCalc();
  });

  /**
   * 残EXP を total にそろえる（現在Lv60 から数Lv上の目標へ。あとEXPの入力は現在Lvの次のLvまでの分だけなので、
   * 1万を超える値は目標を1つ上げ、残りを逆算して入れる）。性格は補正なしにそろえる。
   */
  async function setRemainingExp(calc: CalcPanelPage, row: Locator, total: number): Promise<void> {
    await calc.setRowNature(row, '-');
    await calc.setRowSrcLevel(row, 60);
    if (total <= 1000) {
      await calc.setRowDstLevel(row, 61);
      await calc.setRowExpRemaining(row, total);
    } else {
      const readRemaining = async () => Number((await calc.getRowRemainingExp(row)).replace(/,/g, ''));
      await calc.setRowDstLevel(row, 62);
      const stale = await readRemaining();
      await calc.setRowExpRemaining(row, 1);
      // 計画の更新は遅れて入る。更新前の値（stale）でなく、1 + (次のLvまでのEXP) になるまで待つ
      await expect.poll(async () => {
        const value = await readRemaining();
        return value !== stale && value > 1 && value < 9000;
      }).toBe(true);
      const withOne = await readRemaining();
      const nextLevelExp = withOne - 1;
      if (total > nextLevelExp) {
        await calc.setRowExpRemaining(row, total - nextLevelExp);
      } else {
        // 次のLvまでの分で収まる合計は、1つ上のLvから目標の1つ上までの1Lvぶんで作る
        await calc.setRowSrcLevel(row, 61);
        await calc.setRowDstLevel(row, 62);
        await calc.setRowExpRemaining(row, total);
      }
    }
    await expect.poll(async () => calc.getRowRemainingExp(row)).toBe(total.toLocaleString('en-US'));
  }

  test('77. 「おひるね島」を選ぶと島の所要時間が出て、睡眠時間・睡眠到達Lvは出ず、アメブ欄は無効になる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const usedRow = calc.getRowUsedRow(row);

    await calc.chooseSleepTarget(row, { base: 'napIsland', stock: false, ticket: false });
    await setRemainingExp(calc, row, 600);

    // 補正なし・チケットなし・残EXP 600 は半減のままでは届かず、7日待つ（1,050 EXP もらえて 450 余る）
    const napTime = usedRow.getByTestId('result-nap-time');
    await expect(napTime).toContainText('おひるね島');
    await expect(napTime).toContainText('7日0時間0分');
    await expect(usedRow.getByTestId('result-sleep-time')).toHaveCount(0);
    await expect(usedRow.getByTestId('result-sleep-reached-level')).toHaveCount(0);
    // 余った分は島到達Lv（約61.x）として出る
    await expect(usedRow.getByTestId('result-nap-reached-level')).toBeVisible();
    await expect(usedRow.getByTestId('result-nap-reached-level-value')).toHaveText(/^約61\.\d$/);

    // アメ・かけらは使わず、アメブ欄は無効（破線）。理由は島のヒント
    await expect.poll(async () => calc.getRowResultValue(row, 'used', 'candy')).toBe('0');
    await expect.poll(async () => calc.getRowResultValue(row, 'used', 'shards')).toBe('0');
    await expect(calc.getRowBoostCandyInput(row)).toHaveClass(/field__input--allSleep/);
    await row.getByTestId('hintBtn').click();
    await expect(page.getByTestId('calc-hint-all-sleep-note')).toContainText('おひるね島（アメ在庫なし）ではアメ・ゆめのかけらを使いません');
  });

  test('78. 「おひるね島＋チケット」はアイテム欄に枚数を出し、7日を少し超えると「2枚（2枚目は3分）」になる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const usedRow = calc.getRowUsedRow(row);

    await calc.chooseSleepTarget(row, { base: 'napIsland', stock: false, ticket: true });
    await setRemainingExp(calc, row, 4201);

    await expect(usedRow.getByTestId('result-nap-time')).toContainText('7日0時間3分');
    await expect(usedRow.getByTestId('result-reachable-items-value')).toHaveText('おひるね島＋チケット 2枚（2枚目は3分）');
    // 7日以上なので半減の注記は出ない
    await expect(usedRow.getByTestId('nap-ticket-half-hint')).toHaveCount(0);

    // ちょうど7日分ならチケットは1枚で、使う時間は添えない
    await setRemainingExp(calc, row, 4200);
    await expect(usedRow.getByTestId('result-nap-time')).toContainText('7日0時間0分');
    await expect(usedRow.getByTestId('result-reachable-items-value')).toHaveText('おひるね島＋チケット 1枚');
  });

  test('79. 「おひるね島＋チケット」の答えが7日未満のときだけ「チケットの効果も半分」の注記が出る', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const usedRow = calc.getRowUsedRow(row);

    await calc.chooseSleepTarget(row, { base: 'napIsland', stock: false, ticket: true });
    await setRemainingExp(calc, row, 1000);

    await expect(usedRow.getByTestId('result-nap-time')).toContainText('3日7時間58分');
    const hint = usedRow.getByTestId('nap-ticket-half-hint');
    await expect(hint).toBeVisible();
    await hint.click();
    await expect(page.getByTestId('calc-hint-nap-ticket-half-note')).toContainText('7日未満で引き取るため、チケットの効果も半分になります');
    // アメの案内や定員の警告は混ざらない
    await expect(page.getByTestId('calc-hint-all-sleep-note')).toHaveCount(0);
    await expect(page.getByTestId('calc-hint-sleep-team-note')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // チケットを外した島（同じ残EXP）には注記が出ない
    await calc.chooseSleepTarget(row, { base: 'napIsland', stock: false, ticket: false });
    await expect(usedRow.getByTestId('result-nap-time')).toContainText('7日0時間0分');
    await expect(usedRow.getByTestId('nap-ticket-half-hint')).toHaveCount(0);
    await expect(usedRow.getByTestId('result-reachable-items-value')).toHaveCount(0);
  });

  test('80. 島の行が2つあると2行目に警告が出て、押すと島のヒントが読める。睡眠チームの警告とは別に数える', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await box.selectBoxTile(1);
    await box.clickApplyToCalc();
    await calc.expectRowCount(2);

    await calc.chooseSleepTarget(calc.getRow(0), { base: 'napIsland', stock: false, ticket: false });
    await expect(page.getByTestId('rest-capacity-overflow')).toHaveCount(0);
    await calc.chooseSleepTarget(calc.getRow(1), { base: 'napIsland', stock: false, ticket: true });

    await expect(page.getByTestId('rest-capacity-overflow')).toHaveCount(1);
    const warn = calc.getRow(1).getByTestId('rest-capacity-overflow');
    await expect(warn).toBeVisible();
    await warn.click();
    await expect(page.getByTestId('calc-hint-sleep-team-note')).toContainText('おひるね島に預けられるのは1匹まで');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });

    // 睡眠の行に切り替えると、島の行は1つだけになり警告は消える
    await calc.chooseSleepTarget(calc.getRow(1), { base: 'sleep', stock: false });
    await expect(page.getByTestId('rest-capacity-overflow')).toHaveCount(0);
  });

  test('83. 別の行でそれぞれ1回目に開いて選んだ変更は、undo で1行ずつ戻る（行をまたいで履歴がまとまらない）', async ({ page }) => {
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    await box.selectBoxTile(1);
    await box.clickApplyToCalc();
    await calc.expectRowCount(2);
    const trigger0 = calc.getRowSleepTargetSelect(calc.getRow(0));
    const trigger1 = calc.getRowSleepTargetSelect(calc.getRow(1));

    await calc.chooseSleepTarget(calc.getRow(0), { base: 'napIsland', stock: false, ticket: false });
    await calc.chooseSleepTarget(calc.getRow(1), { base: 'napIsland', stock: false, ticket: false });
    await expect(trigger0).toHaveText('おひるね島');
    await expect(trigger1).toHaveText('おひるね島');

    await calc.clickUndo();
    await expect(trigger1).toHaveText('未設定');
    await expect(trigger0).toHaveText('おひるね島');
    await calc.clickUndo();
    await expect(trigger0).toHaveText('未設定');
  });

  test('81. 睡眠 ⇔ おひるね島でアメ在庫のチェックが引き継がれ、チケットは今が島＋チケットのときだけチェックされる', async ({ page }) => {
    const calc = new CalcPanelPage(page);
    const row = calc.getRow(0);
    const trigger = calc.getRowSleepTargetSelect(row);
    const dropdown = calc.getSleepTargetDropdown();

    await calc.chooseSleepTarget(row, { base: 'sleep', stock: true });
    await calc.openSleepTarget(row);
    await expect(dropdown.getByTestId('sleep-target-nap-stock-check')).toBeChecked();
    await expect(dropdown.getByTestId('sleep-target-nap-ticket-check')).not.toBeChecked();

    // おひるね島の行の名前を押すと、アメ在庫のチェックを引き継いだ島を選ぶ
    await dropdown.locator('[data-option="nap"]').click();
    await expect(dropdown).toHaveCount(0);
    await expect(trigger).toHaveText('おひるね島🍬');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: おひるね島（アメ在庫）');

    // チケットのチェックは閉じずに確定する。表示は絵文字2つ、読み上げは文字で全部言う
    await calc.openSleepTarget(row);
    await dropdown.getByTestId('sleep-target-nap-ticket-check').check();
    await expect(dropdown).toBeVisible();
    await expect(trigger).toHaveText('おひるね島🎫🍬');
    await expect(trigger).toHaveAttribute('aria-label', '睡眠目標: おひるね島（チケット・アメ在庫）');
    await dropdown.getByTestId('sleep-target-nap-stock-check').uncheck();
    await expect(trigger).toHaveText('おひるね島🎫');

    // 睡眠へ戻ると、チケットは持ち越さず、アメ在庫の状態だけが引き継がれる
    await dropdown.getByTestId('sleep-target-nap-stock-check').check();
    await dropdown.locator('[data-option="sleep"]').click();
    await expect(trigger).toHaveText('睡眠🍬');
    await calc.openSleepTarget(row);
    await expect(dropdown.getByTestId('sleep-target-nap-ticket-check')).not.toBeChecked();

    // 開いて閉じるまでの変更は元に戻す1回でまとまる
    await calc.closeSleepTarget();
    await calc.chooseSleepTarget(row, { base: 'none' });
    await calc.openSleepTarget(row);
    await dropdown.getByTestId('sleep-target-nap-ticket-check').check();
    await dropdown.getByTestId('sleep-target-nap-stock-check').check();
    await dropdown.locator('[data-option="nap"]').click();
    await expect(trigger).toHaveText('おひるね島🎫🍬');
    await calc.clickUndo();
    await expect(trigger).toHaveText('未設定');
  });
});

test.describe('04-calculator J. アメブのおすすめ（境界の行）', () => {
  // ヒトカゲ1匹（Lv10→60）。種族アメ300・万能アメL30・かけら100万。かけらで使えるのはアメブ802個まで。
  // 計算機はアメブを余りの都合で減らさず802個（余り98）を配り、減らすと得なことをアメブ個数のヒントで知らせる
  test('アメブを減らすと余りが減る・目標Lvに届くときは、? を赤くしておすすめを出し、ボタンでアメブ個数を変えられる', async ({ page }) => {
    await page.goto('/');
    const box = new BoxPanelPage(page);
    const calc = new CalcPanelPage(page);
    const settings = new SettingsModalPage(page);
    await calc.setBoostKind('full');
    await calc.clickSettings();
    await settings.setUniversalCandy('L', 30);
    await settings.setTotalShards('1000000');
    await settings.setBoostCandyRemaining('3000');
    await settings.closeByButton();
    await box.openAddNewPanel();
    await box.fillPokemonName('ヒトカゲ');
    await box.confirmPokemonName();
    await box.clickAddToBox();
    const row = calc.getRow(0);
    await calc.setRowSrcLevel(row, 10);
    await calc.setRowDstLevel(row, 60);
    await calc.setRowSpeciesCandy(row, '300');
    await calc.waitForPlannerResult();

    const carryover = row.getByTestId('result-reachable-carryover');
    await expect(carryover).toHaveText(/^持ち越し\s*\d+\s*\?$/);
    const carryoverHint = carryover.getByRole('button', { name: '持ち越しの説明' });
    await carryoverHint.click();
    await expect(carryoverHint).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('calc-hint-popover')).toHaveText('交換したアメのうち、かけら不足で使えない分。もともともっていたアメは含まれません。');
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
    await expect(carryoverHint).toHaveAttribute('aria-expanded', 'false');

    const hintBtn = row.getByTestId('hintBtn');
    await expect(hintBtn).toHaveClass(/hintIcon--warn/);
    await expect(hintBtn).toHaveAttribute('aria-label', 'アメブ個数のヒント（警告あり）');
    await hintBtn.click();
    await expect(page.getByTestId('calc-hint-boost-advice-reach')).toContainText('アメブを699個にすると、浮いたかけらで目標Lvに届きます。');
    await expect(page.getByTestId('calc-hint-boost-advice-surplus')).toContainText('アメブを800個にすると、余りと持ち越しの合計が98→0になります（到達Lv57）。');

    // 余りのおすすめを押すと、アメブ個数が800になる。アメブ800個なら余り0なので、余りのおすすめは消える（届くおすすめは残る）
    await page.getByTestId('calc-hint-boost-advice-surplus-apply').click();
    await expect(calc.getRowBoostCandyInput(row)).toHaveValue('800');
    await calc.waitForPlannerResult();
    await expect(row.getByTestId('result-reachable-carryover')).toHaveCount(0);
    await expect(page.getByTestId('calc-hint-boost-advice-surplus')).toHaveCount(0);
    await expect(page.getByTestId('calc-hint-boost-advice-reach')).toBeVisible();

    // 届くおすすめを押すと、アメブ個数が699になり、目標Lvに届くのでおすすめは無くなる
    await page.getByTestId('calc-hint-boost-advice-reach-apply').click();
    await expect(calc.getRowBoostCandyInput(row)).toHaveValue('699');
    await calc.waitForPlannerResult();
    await expect(page.getByTestId('calc-hint-boost-advice-reach')).toHaveCount(0);
    await page.getByTestId('calc-hint-overlay').click({ position: { x: 5, y: 5 } });
    await expect(hintBtn).not.toHaveClass(/hintIcon--warn/);
  });
});
