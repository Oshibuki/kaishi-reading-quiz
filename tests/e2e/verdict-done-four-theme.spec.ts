import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, setLanguage, STORAGE, type Art } from './helpers/app';
import {
  currentHeadword, deckEntry, expectDone, nextCard, reloadApp, startRound, submitAnswer,
  verdict, verdictHeadword, WRONG_READING,
} from './helpers/quiz';
import { endChallenge, expectChallengeDone, startChallenge } from './helpers/challenge';
import { overflowAt } from './helpers/layout';
import { CASES, COLORS, contrast, type Theme, type Scheme } from './helpers/four-theme';

/**
 * 判定页与结算页四组合迁移的浏览器验收（工单 05）。
 * 断言只落在用户可见行为：朱印的色值与字形、读音与义项出现的位置、明朝体词头、
 * 浏览器算出的真实色值与 AA 对比、横向溢出与触控尺寸；不读令牌名或内部实现。
 *
 * #106 复审把文字标签 `.verdict-tag` 整个删掉：判定结论由题头右上角的朱印独占
 * （字形 正/誤/跳 + 填充方式 + `role="img"` 的 aria-label）。因此下面的断言改成
 * 「朱印可见 + 字形正确 + 无障碍名称是判定文案 + 答对实心/答错描边」，
 * 「四组合都要能区分对错」这条保证不变。
 */
type Kind = 'ok' | 'bad' | 'skip';

/** 预置风格与主题后开始一轮，提交一种作答进入判定页。同一页可重复调用：每次从干净存储重开。 */
async function openVerdict(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390, kind: Kind = 'ok',
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  // 先落到 http 源，才能读写 localStorage；随后写干净存储并刷新让页面按新偏好重绘。
  await page.goto('/index.html', { waitUntil: 'load' });
  const set = settings({ count: 5 });
  await page.evaluate(
    ({ art, theme, set, keys }) => {
      localStorage.clear();
      localStorage.setItem(keys.art, JSON.stringify(art));
      localStorage.setItem(keys.theme, JSON.stringify(theme));
      localStorage.setItem(keys.settings, JSON.stringify(set));
    },
    { art, theme, set, keys: { art: STORAGE.art, theme: STORAGE.theme, settings: STORAGE.settings } },
  );
  await reloadApp(page);
  await startRound(page);
  if (kind === 'ok') {
    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
  } else if (kind === 'bad') {
    await submitAnswer(page, WRONG_READING);
  } else {
    await page.locator('[data-act="skip"]').click();
    await expect(page.locator('#app .verdict')).toBeVisible();
  }
  expect((await verdict(page)).kind, `应进入 ${kind} 判定页`).toBe(kind);
}

test.describe('判定页朱印跨主题出现且无吉祥物', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：朱印可见且答对实心，无吉祥物`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const seal = page.locator('#app .verdict-head .seal');
      await expect(seal, `${combo} 判定页应有朱印`).toBeVisible();
      await expect(seal, `${combo} 答对朱印应带 .ok`).toHaveClass(/seal ok/);
      await expect(seal, `${combo} 答对朱印的可见字是「正」`).toHaveText('正');
      await expect(seal, `${combo} 朱印应带判定语义的 aria-label`).toHaveAttribute('aria-label', '答对了');
      const style = await seal.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, color: s.color };
      });
      const want = COLORS[combo];
      expect(style.bg, `${combo} 答对朱印应实心主色 ${want.primary}，实际：${style.bg}`).toBe(want.primary);
      expect(style.color, `${combo} 答对朱印字色期望 ${want.onPrimary}，实际：${style.color}`).toBe(want.onPrimary);
      await expect(page.locator('#app .mascot'), `${combo} 判定页不应出现吉祥物`).toHaveCount(0);
      // 文字标签已删除：判定语义只由朱印一处承担，不再有第二个可读结论
      await expect(page.locator('#app .verdict-tag'), `${combo} 文字判定标签已删除`).toHaveCount(0);
    });
  }

  test('二次元判定页没有 WebP 背景立绘；纸墨朱印随答错/跳过换字形与填充', async ({ page }) => {
    await openVerdict(page, 'anime', 'light', 'light');
    const image = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
    expect(image, `二次元判定页不应有背景立绘，实际：${image}`).toBe('none');

    await openVerdict(page, 'paper', 'light', 'light', 390, 'bad');
    const badSeal = page.locator('#app .verdict-head .seal');
    await expect(badSeal, '答错朱印应对读屏播报「不对」').toHaveAttribute('aria-label', '不对');
    await expect(badSeal, '答错朱印的可见字是「誤」').toHaveText('誤');
    await expect(badSeal, '答错朱印应带 .bad').toHaveClass(/seal bad/);
    const badStyle = await badSeal.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, inset: s.boxShadow };
    });
    expect(badStyle.bg, `答错朱印应为空心，实际底色：${badStyle.bg}`).toBe('rgba(0, 0, 0, 0)');
    expect(badStyle.inset, `答错朱印应有内描边，实际：${badStyle.inset}`).toContain('inset');
    expect(badStyle.color, `答错朱印字色期望 ${COLORS['paper-light'].primary}，实际：${badStyle.color}`).toBe(
      COLORS['paper-light'].primary,
    );

    await openVerdict(page, 'paper', 'light', 'light', 390, 'skip');
    const skipSeal = page.locator('#app .verdict-head .seal');
    await expect(skipSeal, '跳过朱印应对读屏播报「已跳过」').toHaveAttribute('aria-label', '已跳过');
    await expect(skipSeal, '跳过朱印的可见字是「跳」').toHaveText('跳');
    const skipColor = await skipSeal.evaluate((el) => getComputedStyle(el).color);
    expect(skipColor, `跳过朱印字色期望 ${COLORS['paper-light'].soft}，实际：${skipColor}`).toBe(
      COLORS['paper-light'].soft,
    );
  });
});

test.describe('读音与义项只在判定页出现，词头保持明朝体小号', () => {
  test('答题页不泄题，判定页才显示读音与义项', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: 'paper',
      [STORAGE.theme]: 'light',
    } });
    await startRound(page);
    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    const quizText = await page.locator('#app').innerText();
    for (const reading of entry.a) {
      expect(quizText.includes(reading), `答题页泄题：出现读音「${reading}」`).toBe(false);
    }
    await expect(page.locator('#app .kana'), '答题页不应有答案读音行').toHaveCount(0);
    await expect(page.locator('#app .rd-list'), '答题页不应有义项列表').toHaveCount(0);
    await expect(page.locator('#app .verdict-head .seal'), '朱印不应出现在答题页').toHaveCount(0);
    await expect(page.locator('#app .diff-compare'), '差异对比不应出现在答题页').toHaveCount(0);

    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .verdict-head .seal'), '纸墨判定页应出现朱印').toBeVisible();
    await expect(page.locator('#app .diff-compare'), '答错时应有差异对比块').toBeVisible();
    await expect(page.locator('#app .rd-list'), '判定页应有义项列表').toBeVisible();
    const kana = await page.locator('#app .kana').allInnerTexts();
    expect(kana.length, `判定页应列出 ${entry.r.length} 条读音，实际 ${kana.length}：${kana.join('/')}`).toBe(
      entry.r.length,
    );
    for (const reading of entry.a) {
      expect(kana.includes(reading), `判定页应显示读音「${reading}」，实际：${kana.join('/')}`).toBe(true);
    }
  });

  test('判定页词头是明朝体且比答题页小', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: 'anime',
      [STORAGE.theme]: 'light',
    } });
    await startRound(page);
    const quizHead = page.locator('h2.quiz-head');
    const quizFont = await quizHead.evaluate((el) => getComputedStyle(el).fontFamily);
    const quizSize = parseFloat(await quizHead.evaluate((el) => getComputedStyle(el).fontSize));
    expect(quizFont, `答题页题面应为明朝体，实际：${quizFont}`).toMatch(/Mincho|YuMincho|PMincho|Songti|SimSun|serif/);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    const verdictHead = page.locator('#app .verdict-head h2.head.sm[lang="ja"]');
    await expect(verdictHead, '判定页应有小号词头').toBeVisible();
    expect(await verdictHeadword(page), '判定页词头应与题目一致').toBe(word);
    const verdictFont = await verdictHead.evaluate((el) => getComputedStyle(el).fontFamily);
    const verdictSize = parseFloat(await verdictHead.evaluate((el) => getComputedStyle(el).fontSize));
    expect(verdictFont, `判定页词头应保持明朝体，实际：${verdictFont}`).toMatch(/Mincho|YuMincho|PMincho|Songti|SimSun|serif/);
    expect(verdictSize, `判定页词头应比答题页小，实际判定 ${verdictSize}px、答题 ${quizSize}px`).toBeLessThan(quizSize);
    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(bodyFont, `其余文字应为无衬线，实际：${bodyFont}`).toMatch(/PingFang|YaHei|sans-serif/);
  });
});

test.describe('判定页小号词头按 D1 呈现', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：判定题面用与答题页同一套色块或短横线`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const want = COLORS[combo];
      const head = page.locator('#app .verdict-head h2.quiz-head');
      const style = await head.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, color: s.color, after: getComputedStyle(el, '::after').content };
      });
      if (combo.startsWith('anime')) {
        expect(style.bg, `${combo} 判定题面应落在实色块 ${want.headBlock}，实际：${style.bg}`).toBe(want.headBlock);
        expect(style.color, `${combo} 判定题面反色字期望 ${want.onPrimary}，实际：${style.color}`).toBe(want.onPrimary);
        expect(style.after, `${combo} 二次元判定题面不应有短横线，实际：${style.after}`).toBe('none');
      } else {
        expect(style.bg, `${combo} 纸墨判定题面应落在底色上，实际：${style.bg}`).toBe('rgba(0, 0, 0, 0)');
        expect(style.color, `${combo} 纸墨判定题面文字期望 ${want.ink}，实际：${style.color}`).toBe(want.ink);
        const rule = await head.evaluate((el) => {
          const s = getComputedStyle(el, '::after');
          return { width: s.width, height: s.height, bg: s.backgroundColor };
        });
        expect(
          rule,
          `${combo} 判定题面下应有 220×2 的 ${want.primary} 短横线，实际：${JSON.stringify(rule)}`,
        ).toEqual({ width: '220px', height: '2px', bg: want.primary });
      }
      const size = parseFloat(await head.evaluate((el) => getComputedStyle(el).fontSize));
      expect(size, `${combo} 判定词头应仍为小号（<60px），实际 ${size}px`).toBeLessThan(60);
    });
  }
});

test.describe('判定页四组合取修正后色值且关键色对过 AA', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：判定页底色、描边、义项与播放键都取组合稿色值`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const want = COLORS[combo];
      const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bodyBg, `${combo} 页面底色期望 ${want.bg}，实际：${bodyBg}`).toBe(want.bg);

      const verdictBorder = await page.locator('#app .verdict').evaluate((el) => getComputedStyle(el).borderBottomColor);
      expect(verdictBorder, `${combo} 判定区分隔线期望 ${want.outline}，实际：${verdictBorder}`).toBe(want.outline);

      const itemBorder = await page.locator('#app .rd-list>li').first().evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(itemBorder, `${combo} 义项分隔线期望 ${want.outline}，实际：${itemBorder}`).toBe(want.outline);

      const iconBg = await page.locator('#app .rd-list .icon').first().evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(iconBg, `${combo} 播放键表面期望 ${want.card}，实际：${iconBg}`).toBe(want.card);

      const soft = await page.locator('#app .meta').first().evaluate((el) => getComputedStyle(el).color);
      expect(soft, `${combo} 次要文字期望 ${want.soft}，实际：${soft}`).toBe(want.soft);
    });

    test(`${combo}：朱印字形与差异对比在其真实背景上的对比达到 AA 4.5:1`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      // 朱印的字形是判定结论的唯一载体：实心时字在自身底色上，描边时字落在判定卡底色上
      const seal = await page.locator('#app .verdict-head .seal').evaluate((el) => {
        const own = getComputedStyle(el).backgroundColor;
        const transparent = own === 'rgba(0, 0, 0, 0)' || own === 'transparent';
        const bgEl = transparent ? (el.closest('.verdict') || el.parentElement!) : el;
        return { fg: getComputedStyle(el).color, bg: getComputedStyle(bgEl).backgroundColor };
      });
      const ratio = contrast(seal.fg, seal.bg);
      expect(ratio, `${combo} 朱印 ${seal.fg} 在 ${seal.bg} 上应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1`)
        .toBeGreaterThanOrEqual(4.5);
    });

    test(`${combo}：答错页的差异对比两行文字过 AA 4.5:1`, async ({ page }) => {
      // 差异对比是答错页的主信息：两行的标签与内容都要看得清
      await openVerdict(page, art, theme, scheme, 390, 'bad');
      const rows = await page.evaluate(() => {
        const pick = (sel: string) => {
          const el = document.querySelector(sel) as HTMLElement | null;
          if (!el) return null;
          const cs = getComputedStyle(el);
          const own = cs.backgroundColor;
          const transparent = own === 'rgba(0, 0, 0, 0)' || own === 'transparent';
          const bgEl = transparent ? (el.closest('.verdict') || el.parentElement!) : el;
          return { fg: cs.color, bg: getComputedStyle(bgEl).backgroundColor };
        };
        return {
          mineLabel: pick('#app .diff-mine .verdict-ans-l'),
          mineValue: pick('#app .diff-mine .verdict-ans-v'),
          rightLabel: pick('#app .diff-right .verdict-ans-l'),
          rightValue: pick('#app .diff-right .verdict-ans-v'),
        };
      });
      for (const [name, pair] of Object.entries(rows)) {
        expect(pair, `${combo} 差异对比应有 ${name}`).not.toBeNull();
        const r = contrast(pair!.fg, pair!.bg);
        expect(r, `${combo} 差异对比 ${name} 的 ${pair!.fg} 在 ${pair!.bg} 上应 ≥4.5:1，实际 ${r.toFixed(2)}:1`)
          .toBeGreaterThanOrEqual(4.5);
      }
    });

    test(`${combo}：次要文字、强调色、反色与正文的对比达到 AA 4.5:1`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const want = COLORS[combo];
      const pairs: [string, string, string][] = [
        [want.soft, want.bg, '次要文字/底色'],
        [want.primary, want.bg, '强调色/底色'],
        [want.onPrimary, want.primary, '反色文字/强调色'],
        [want.ink, want.bg, '正文/底色'],
      ];
      for (const [fg, bg, label] of pairs) {
        const ratio = contrast(fg, bg);
        expect(ratio, `${combo} 的 ${label} 应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

/** 走到练习结算页：答完两题后从判定页进入结算。 */
async function openDone(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/index.html', { waitUntil: 'load' });
  const set = settings({ count: 2 });
  await page.evaluate(
    ({ art, theme, set, keys }) => {
      localStorage.clear();
      localStorage.setItem(keys.art, JSON.stringify(art));
      localStorage.setItem(keys.theme, JSON.stringify(theme));
      localStorage.setItem(keys.settings, JSON.stringify(set));
    },
    { art, theme, set, keys: { art: STORAGE.art, theme: STORAGE.theme, settings: STORAGE.settings } },
  );
  await reloadApp(page);
  await startRound(page);
  for (let i = 0; i < 2; i++) {
    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    await nextCard(page);
  }
  await expectDone(page);
}

/** 走到带错词的练习结算页：答错一题后把剩下的题答完，进入「需要再看的词」非空结算页。 */
async function openDoneMissed(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/index.html', { waitUntil: 'load' });
  const set = settings({ count: 2 });
  await page.evaluate(
    ({ art, theme, set, keys }) => {
      localStorage.clear();
      localStorage.setItem(keys.art, JSON.stringify(art));
      localStorage.setItem(keys.theme, JSON.stringify(theme));
      localStorage.setItem(keys.settings, JSON.stringify(set));
    },
    { art, theme, set, keys: { art: STORAGE.art, theme: STORAGE.theme, settings: STORAGE.settings } },
  );
  await reloadApp(page);
  await startRound(page);
  await submitAnswer(page, WRONG_READING);
  await nextCard(page);
  // 错词被插回队列；把剩下的题做完（有上限，避免死循环）
  for (let guard = 0; guard < 10 && (await page.locator('#qf').count()) > 0; guard += 1) {
    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    await nextCard(page);
  }
  await expectDone(page);
  await expect(page.locator('#app .done-missed'), '应进入带错词列表的结算页').toBeVisible();
}

test.describe('结算页四组合共用统计卡令牌', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：练习结算摘要与错词列表取组合稿色值`, async ({ page }) => {
      await openDone(page, art, theme, scheme);
      await expect(page.locator('#app .seal'), '朱印不应出现在结算页').toHaveCount(0);
      const want = COLORS[combo];
      const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bodyBg, `${combo} 结算页底色期望 ${want.bg}，实际：${bodyBg}`).toBe(want.bg);
      const summary = await page.locator('#app .lede').first().evaluate((el) => getComputedStyle(el).color);
      expect(summary, `${combo} 结算摘要文字期望 ${want.ink}，实际：${summary}`).toBe(want.ink);
      // 结算页改版（#92）：首次答对率进度条的填充取主色、轨道取弱描边、文字说明取弱化前景
      const rate = page.locator('#app .done-rate');
      await expect(rate, `${combo} 应有首次答对率进度条`).toBeVisible();
      await expect(rate, `${combo} 进度条应有 role="img"`).toHaveAttribute('role', 'img');
      const rateFill = await page.locator('#app .done-rate-fill').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(rateFill, `${combo} 进度条填充期望 ${want.primary}，实际：${rateFill}`).toBe(want.primary);
      const rateTrack = await page.locator('#app .done-rate-track').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(rateTrack, `${combo} 进度条轨道期望 ${want.outline}，实际：${rateTrack}`).toBe(want.outline);
      const rateText = await page.locator('#app .done-rate-text').evaluate((el) => getComputedStyle(el).color);
      expect(rateText, `${combo} 进度条文字期望 ${want.soft}，实际：${rateText}`).toBe(want.soft);
    });

    test(`${combo}：结算页需要再看的词卡片与深链取组合稿色值`, async ({ page }) => {
      await openDoneMissed(page, art, theme, scheme);
      const want = COLORS[combo];
      const card = page.locator('#app .done-missed');
      await expect(card, `${combo} 结算页应有需要再看的词卡片`).toBeVisible();
      const cardBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(cardBg, `${combo} 需要再看的词卡片表面期望 ${want.card}，实际：${cardBg}`).toBe(want.card);
      const head = page.locator('#app .done-head').first();
      const headColor = await head.evaluate((el) => getComputedStyle(el).color);
      expect(headColor, `${combo} 词头颜色期望 ${want.ink}，实际：${headColor}`).toBe(want.ink);
      const nade = page.locator('#app .done-row .nade').first();
      await expect(nade, `${combo} 错词行应有 Nadeshiko 深链`).toBeVisible();
      const nadeColor = await nade.evaluate((el) => getComputedStyle(el).color);
      expect(nadeColor, `${combo} 深链颜色期望 ${want.primary}，实际：${nadeColor}`).toBe(want.primary);
    });

    test(`${combo}：挑战结算统计卡背景与圆角按组合规整`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      await startChallenge(page);
      await endChallenge(page);
      await expectChallengeDone(page);
      const want = COLORS[combo];
      const card = page.locator('#ch-done .cards .card').first();
      await expect(card, `${combo} 挑战结算应有统计卡`).toBeVisible();
      const style = await card.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, radius: s.borderTopLeftRadius };
      });
      expect(style.bg, `${combo} 统计卡表面期望 ${want.card}，实际：${style.bg}`).toBe(want.card);
      const radius = combo.startsWith('anime') ? '8px' : '4px';
      expect(style.radius, `${combo} 统计卡圆角期望 ${radius}，实际：${style.radius}`).toBe(radius);
    });
  }
});

test.describe('判定与结算四组合切换后刷新保持', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：判定页朱印与色值刷新后不变`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const read = async () => ({
        bg: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
        primary: await page.locator('#app .verdict-head .seal').evaluate((el) => getComputedStyle(el).color),
        glyph: (await page.locator('#app .verdict-head .seal').innerText()).trim(),
      });
      const before = await read();
      await reloadApp(page);
      await expect(page.locator('#app .verdict')).toBeVisible();
      const after = await read();
      expect(after, `${combo} 判定页刷新后色值应保持，刷新前 ${JSON.stringify(before)}、后 ${JSON.stringify(after)}`).toEqual(before);
      expect(before.bg, `${combo} 底色期望 ${COLORS[combo].bg}，实际：${before.bg}`).toBe(COLORS[combo].bg);
      expect(before.glyph, `${combo} 刷新后朱印字形仍是「正」`).toBe('正');
    });

    test(`${combo}：结算页卡片色值刷新后不变`, async ({ page }) => {
      await openDone(page, art, theme, scheme);
      const read = async () => page.locator('#app .lede').first().evaluate((el) => getComputedStyle(el).color);
      const before = await read();
      await reloadApp(page);
      await expectDone(page);
      expect(await read(), `${combo} 结算页文字色刷新后应保持`).toBe(before);
    });
  }
});

test.describe('判定与结算在四种宽度下无横向溢出且触控达标', () => {
  for (const width of [320, 390, 720, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下判定页无横向溢出且触控目标 ≥44px`, async ({ page }) => {
        await openVerdict(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 判定页在 ${width}px 下横向溢出`).toEqual([]);
        await expect(page.locator('#app .verdict-head .seal').first(), `${combo} 判定页应有朱印`).toBeVisible();
        for (const selector of ['#app .rd-list .icon', '#app .nav .btn.primary']) {
          const box = await page.locator(selector).first().boundingBox();
          expect(
            box && box.height >= 44,
            `${combo} 的 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`,
          ).toBeTruthy();
        }
      });
    }
  }

  test('手机宽度下吸附的「下一题」不被底部标签栏盖住', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVerdict(page, 'anime', 'light', 'light', 390);
    const boxes = await page.evaluate(() => {
      const btn = document.querySelector('#app .answer > .nav .btn.primary')?.getBoundingClientRect();
      const bar = document.querySelector('.nav-bar')?.getBoundingClientRect();
      return {
        btn: btn ? { top: Math.round(btn.top), bottom: Math.round(btn.bottom) } : null,
        bar: bar ? { top: Math.round(bar.top), bottom: Math.round(bar.bottom) } : null,
      };
    });
    expect(boxes.btn, '判定页应有吸附的下一题按钮').not.toBeNull();
    expect(boxes.bar, '手机应有底部标签栏').not.toBeNull();
    expect(boxes.btn!.bottom, '下一题按钮应抬到底栏之上，不能被盖住')
      .toBeLessThanOrEqual(boxes.bar!.top);
  });

  for (const width of [320, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下结算页无横向溢出`, async ({ page }) => {
        await openDone(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 结算页在 ${width}px 下横向溢出`).toEqual([]);
      });
    }
  }

  for (const width of [320, 390, 1440]) {
    test(`二次元浅色在 ${width}px 下带错词的结算页无横向溢出且触控目标 ≥44px`, async ({ page }) => {
      await openDoneMissed(page, 'anime', 'light', 'light', width);
      expect(await overflowAt(page), `带错词结算页在 ${width}px 下横向溢出`).toEqual([]);
      for (const selector of ['#app .done-row .icon', '#app .done-row .nade']) {
        const box = await page.locator(selector).first().boundingBox();
        expect(
          box && box.height >= 44,
          `带错词结算页 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`,
        ).toBeTruthy();
      }
    });
  }
});

test.describe('判定文案沿用语言切换语义', () => {
  test('切到英文再切回中文，朱印字形与无障碍名称同步且不换主题', async ({ page }) => {
    await openVerdict(page, 'paper', 'light', 'light');
    const seal = page.locator('#app .verdict-head .seal');
    await expect(seal, '中文朱印的无障碍名称应写「答对了」').toHaveAttribute('aria-label', '答对了');
    await expect(seal, '中文朱印的可见字是「正」').toHaveText('正');

    await setLanguage(page, 'en');
    await expect(seal, '英文朱印的无障碍名称应写「Correct」').toHaveAttribute('aria-label', 'Correct');
    await expect(seal, '英文朱印的可见字是「OK」').toHaveText('OK');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg, '切语言不应改变主题组合，底色仍为浅色纸墨').toBe(COLORS['paper-light'].bg);

    await setLanguage(page, 'zh');
    await expect(seal, '切回中文应恢复「答对了」').toHaveAttribute('aria-label', '答对了');
    await expect(seal, '切回中文朱印字形恢复「正」').toHaveText('正');
  });
});
