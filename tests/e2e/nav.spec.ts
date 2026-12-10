import { test, expect, type Page } from '@playwright/test';
import {
  expectHome,
  openApp,
  seedV2Part,
  setLanguage,
  settings,
  STORAGE,
  DECK_ID,
  v2Session,
  type StoredSession,
} from './helpers/app';
import { expectStats } from './helpers/stats';
import {
  currentHeadword,
  deckEntry,
  deckWords,
  expectDone,
  expectQuiz,
  nextCard,
  progress,
  reloadApp,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import {
  challenge,
  expectChallengeDone,
  expectChallengeQuiz,
  remainingTime,
  secondsOf,
  startChallenge,
} from './helpers/challenge';
import { documentOverflow, overflowAt, WIDTHS } from './helpers/layout';
import {
  appearanceButton,
  boxOf,
  expectCurrentView,
  expectNavLabels,
  gotoView,
  navBar,
  navItem,
  navItemFitsText,
  navRow,
  sameRow,
  scrollTo,
  scrollY,
  topRow,
  VIEWS,
} from './helpers/nav';

/**
 * 用词表铺一批掌握度记录，把统计视图撑到能滚动。
 *
 * 只是数据夹具（与 stats.spec 里的规模用例同一手法），不是被测行为。
 */
async function seedManyStats(page: Page, count = 60): Promise<void> {
  await page.evaluate(
    async ([n, deckId]) => {
      const { DECK } = (await import(new URL('assets/deck.js', document.baseURI).href)) as {
        DECK: { w: string }[];
      };
      const w: Record<string, { ok: number; bad: number; last: string; streak: number }> = {};
      DECK.slice(0, n).forEach((entry, i) => {
        w[`${deckId}\x1f${entry.w}`] = { ok: (i % 5) + 1, bad: i % 2, last: i % 2 ? 'bad' : 'ok', streak: i % 3 };
      });
      const v2 = JSON.parse(localStorage.getItem('kaishi-v2') ?? '{}');
      const deck = v2.byDeck?.[deckId] ?? {};
      deck.stats = { v: 2, n: 0, ok: 0, w };
      v2.byDeck = { ...v2.byDeck, [deckId]: deck };
      localStorage.setItem('kaishi-v2', JSON.stringify(v2));
    },
    [count, DECK_ID] as const,
  );
  await reloadApp(page);
}

/**
 * 在页面脚本运行前挂钩朗读与播放接口，用来观察「离开视图时停止朗读与录音」。
 *
 * 这是浏览器 API 边界上的计数（与 language.spec 的朗读用例同一手法），不读页面内部状态：
 * 页面停下出声只有取消合成语音与暂停录音两条路，所以数 `cancel` 就是数「有没有停」。
 */
async function instrumentAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { cancelled: number; spoken: number; played: number };
    w.cancelled = 0;
    w.spoken = 0;
    w.played = 0;
    const cancel = window.speechSynthesis.cancel.bind(window.speechSynthesis);
    window.speechSynthesis.cancel = () => {
      w.cancelled += 1;
      return cancel();
    };
    const speak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
      w.spoken += 1;
      return speak(u);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function instrumentedPlay(this: HTMLMediaElement) {
      w.played += 1;
      return play.call(this);
    };
  });
}

type AudioCounts = { cancelled: number; spoken: number; played: number };

/** 读当前的朗读/播放/取消计数。 */
async function audioCounts(page: Page): Promise<AudioCounts> {
  return page.evaluate(() => {
    const w = window as unknown as { cancelled: number; spoken: number; played: number };
    return { cancelled: w.cancelled, spoken: w.spoken, played: w.played };
  });
}

test.describe('顶部导航：三个顶级视图', () => {
  test('三项导航始终可见，点「统计」直接看到统计内容', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    // 默认停在「练习」，三个导航项都在
    await expect(navBar(page), '页面顶部应有导航条').toBeVisible();
    for (const view of ['practice', 'stats', 'challenge'] as const) {
      await expect(navItem(page, view), `导航项「${view}」应可见`).toBeVisible();
    }
    await expectNavLabels(page, 'zh');
    await expectCurrentView(page, 'practice');
    await expectHome(page);

    // 点「统计」直达统计内容，导航项仍在
    await gotoView(page, 'stats');
    await expectStats(page);
    await expect(navBar(page), '统计视图里导航条仍应可见').toBeVisible();

    // 回到「练习」仍是设置页
    await gotoView(page, 'practice');
    await expectHome(page);
  });

  test('「自由挑战」独占条件表单，练习设置页不再出现它', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    await expectHome(page);
    await expect(page.locator('#ch-opts'), '练习设置页不该有挑战条件表单').toHaveCount(0);

    await gotoView(page, 'challenge');
    await expect(page.locator('#ch-opts'), '自由挑战视图应有条件表单').toBeVisible();
    await expect(page.locator('#ch-opts [name="countOn"]')).toBeChecked();
    await expect(page.locator('#opts'), '自由挑战视图不该掺进练习设置').toHaveCount(0);

    await gotoView(page, 'practice');
    await expectHome(page);
    const leftover = await page.locator('#ch-opts').count();
    expect(
      leftover,
      `切回练习后练习视图不该出现自由挑战的条件表单，实际 #ch-opts 个数：${leftover}`,
    ).toBe(0);
  });

  test('答题中点「练习」回到同一题，来回切视图不丢本轮进度', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });

    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);
    const word = await currentHeadword(page);

    await gotoView(page, 'stats');
    await expectStats(page);
    await gotoView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page), '切回来应还是同一题').toBe(word);
    expect(await progress(page), '切视图不应丢本轮进度').toEqual({
      done: 0,
      total: 3,
      remaining: 3,
    });

    // 答过一题再切走切回：进度与当前题都保持
    await submitAnswer(page, 's');
    await nextCard(page);
    const next = await currentHeadword(page);
    await gotoView(page, 'stats');
    await gotoView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page)).toBe(next);
    expect(await progress(page)).toEqual({ done: 1, total: 3, remaining: 2 });
  });

  test('结算后点「练习」仍是结算页', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });

    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);
    await submitAnswer(page, 's');
    await nextCard(page);
    await expectDone(page);

    await gotoView(page, 'stats');
    await expectStats(page);
    await gotoView(page, 'practice');
    await expectDone(page);
  });
});

test.describe('导航的交互细节', () => {
  test('点当前项是 no-op：不重绘、不动已输入内容，也不跳回顶部', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);

    // 挑战一份很长的统计，让页面能滚动
    await gotoView(page, 'stats');
    await scrollTo(page, 400);
    const before = await scrollY(page);
    expect(before, '统计页应能滚动').toBeGreaterThan(0);

    // 点当前项：位置不动
    await navItem(page, 'stats').click();
    expect(await scrollY(page), '点当前项不该跳回顶部').toBe(before);
    await expectCurrentView(page, 'stats');

    // 切到练习后回到答题页，输入框里的内容还在（重绘会把 #app 整个换掉、清空输入）
    await gotoView(page, 'practice');
    await expectQuiz(page);
    await page.locator('#in').fill('か');
    await navItem(page, 'practice').click();
    await expect(page.locator('#in'), '点当前项不该重绘答题页').toHaveValue('か');
    await expectCurrentView(page, 'practice');
  });

  test('切换导航项后内容区回到顶部', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    await gotoView(page, 'stats');
    await scrollTo(page, 300);
    expect(await scrollY(page), '切换前应当已经滚下去了').toBeGreaterThan(0);

    await gotoView(page, 'practice');
    expect(await scrollY(page), '切视图后内容区应回到顶部').toBe(0);

    // 练习设置页在宽屏双列下可能不足一屏，回统计页制造滚动再切走
    await gotoView(page, 'stats');
    await scrollTo(page, 300);
    await gotoView(page, 'challenge');
    expect(await scrollY(page), '切到自由挑战也应回到顶部').toBe(0);
  });
});

test.describe('离开视图时停止朗读与录音', () => {
  test('从正在朗读的判定页切到统计，会停止朗读', async ({ page }) => {
    await instrumentAudio(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 5, auto: true }) } });

    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);
    await submitAnswer(page, WRONG_READING);

    // 判定页的自动朗读确实起来了：录音或合成语音至少开了一路
    await expect
      .poll(
        async () => {
          const counts = await audioCounts(page);
          return counts.played + counts.spoken;
        },
        { message: '判定页的自动朗读应已经开始' },
      )
      .toBeGreaterThan(0);

    const before = await audioCounts(page);
    await gotoView(page, 'stats');
    await expectStats(page);

    const after = await audioCounts(page);
    expect(
      after.cancelled,
      `离开视图应停止正在进行的朗读与录音，取消次数本该超过 ${before.cancelled}，实际 ${after.cancelled}`,
    ).toBeGreaterThan(before.cancelled);
  });
});

test.describe('导航与界面语言', () => {
  test('切语言后导航文案立即更新，视图与已输入内容都不丢', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 5 }) } });

    await expectNavLabels(page, 'zh');
    await setLanguage(page, 'en');
    await expectNavLabels(page, 'en');
    await expectCurrentView(page, 'practice');
    await expectHome(page);
    await expect(page.getByRole('heading', { name: 'Practice' })).toBeVisible();

    // 进答题页写一半，再切语言：当前题、输入、导航文案都保住
    await gotoView(page, 'practice');
    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);
    const word = await currentHeadword(page);
    await page.locator('#in').fill('か');

    await setLanguage(page, 'zh');
    await expectNavLabels(page, 'zh');
    await expectQuiz(page);
    expect(await currentHeadword(page)).toBe(word);
    await expect(page.locator('#in')).toHaveValue('か');

    // 统计视图里切语言也不会把人带回别的视图
    await gotoView(page, 'stats');
    await setLanguage(page, 'en');
    await expectNavLabels(page, 'en');
    await expectCurrentView(page, 'stats');
    await expectStats(page);
  });
});

test.describe('导航与自由挑战', () => {
  test('挑战中切到统计再切回来，挑战还在继续，不用重新设置', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 5 }),
      },
    });
    await startChallenge(page);
    const word = await currentHeadword(page);

    await gotoView(page, 'stats');
    await expectStats(page);
    await gotoView(page, 'challenge');

    await expectChallengeQuiz(page);
    expect(await currentHeadword(page), '切回来应还是同一题').toBe(word);
    await expect(page.locator('#ch-opts'), '挑战进行中不该退回条件表单').toHaveCount(0);
  });

  test('挑战计时切走后继续走，到点切回来直接看到结算', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 60 }),
      },
    });
    await startChallenge(page);
    const before = secondsOf(await remainingTime(page));
    expect(before).toBeGreaterThan(0);

    await gotoView(page, 'stats');
    await expectStats(page);
    await expect
      .poll(
        async () => {
          await gotoView(page, 'challenge');
          const left = secondsOf(await remainingTime(page));
          if (left < before) return left;
          await gotoView(page, 'stats');
          return left;
        },
        { message: '切走再切回时倒计时应当继续走', timeout: 15_000 },
      )
      .toBeLessThan(before);
  });

  test('挑战在后台到点时不该掐断当前视图的朗读', async ({ page }) => {
    await instrumentAudio(page);
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 5, auto: true }),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 6 }),
      },
    });

    // 先开一轮练习，进答题页
    await page.locator('#opts .action-bar [data-act="start"]').click();
    await expectQuiz(page);

    // 开一局计时挑战，随即回到练习
    await startChallenge(page);
    await gotoView(page, 'practice');
    await expectQuiz(page);

    // 在练习里答错一题，停在判定页让自动朗读跑起来；挑战还在后台计时
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .verdict'), '答题后应停在判定页').toBeVisible();

    const before = await audioCounts(page);
    expect(
      before.cancelled,
      '计数挂钩应已生效：此前开始挑战与切视图都会停一次朗读',
    ).toBeGreaterThan(0);

    // 有界等待挑战在后台到点：这条用例要断言的是「什么都没发生」，等不到事件
    await page.waitForTimeout(7000);

    const after = await audioCounts(page);
    expect(
      after.cancelled,
      `挑战在后台到点不该取消当前视图的朗读，取消次数从 ${before.cancelled} 变成 ${after.cancelled}`,
    ).toBe(before.cancelled);
    await expect(page.locator('#app .verdict'), '挑战到点不该把人从练习判定页拽走').toBeVisible();
    await expectCurrentView(page, 'practice');

    // 挑战确实已经在后台结算了，否则上面「没取消朗读」只是空断言
    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
  });

  test('挑战在别的视图里到点：不打断当前视图，切回「自由挑战」即见结算', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 2 }),
      },
    });
    await startChallenge(page);
    await remainingTime(page);

    // 停在练习视图等它到点：挑战在后台结算，但不把人拽走
    await gotoView(page, 'practice');
    await expectHome(page);
    await page.waitForTimeout(3000);
    await expectHome(page);
    await expectCurrentView(page, 'practice');
    await expect(page.locator('#ch-done'), '人不自由挑战里时不该弹结算').toHaveCount(0);

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
  });
});

/**
 * 桌面两层导航（容器 ≥720px）：第一层品牌 + 累计 + 「外观与语言」，第二层三个视图标签 + 练习集选择器。
 *
 * 断言只落在用户能看到的位置关系与可读状态上：两层各自成行、层内元素同行、
 * 第二层左对齐、选中项有 3px 下划线且保留 `aria-current`。不读内部视图变量。
 */
test.describe('桌面两层导航', () => {
  for (const width of [720, 768, 1050, 1440] as const) {
    test(`${width}px：第一层品牌+累计+外观按钮，第二层三个视图标签`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, { storage: { [STORAGE.settings]: settings() } });

      // 两层都渲染出来，且上下分开：第二层的顶不低于第一层的底
      const first = await boxOf(topRow(page));
      const second = await boxOf(navRow(page));
      expect(first, `${width}px 应有第一层`).not.toBeNull();
      expect(second, `${width}px 应有第二层`).not.toBeNull();
      expect(
        second!.top,
        `${width}px 第二层应在第一层下方（第一层 ${first!.top}–${first!.bottom}，第二层 top=${second!.top}）`,
      ).toBeGreaterThanOrEqual(first!.bottom);

      // 第一层：品牌、累计、外观按钮三者同行
      const titleBox = await boxOf(page.locator('#title'));
      const tallyBox = await boxOf(page.locator('#tally'));
      const appearanceBox = await boxOf(appearanceButton(page));
      for (const [name, box] of [
        ['品牌', titleBox],
        ['累计统计', tallyBox],
        ['外观与语言按钮', appearanceBox],
      ] as const) {
        expect(box, `${width}px 第一层应有${name}`).not.toBeNull();
        expect(
          sameRow(box!, first!),
          `${width}px 第一层的${name}应与第一层同行（${name} top=${box!.top}，层 ${first!.top}–${first!.bottom}）`,
        ).toBe(true);
      }

      // 第二层：三个标签同行，且都在第二层里
      const tabBoxes = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
      for (const [index, box] of tabBoxes.entries()) {
        expect(box, `${width}px 第二层应有「${VIEWS[index]}」标签`).not.toBeNull();
        expect(
          sameRow(box!, tabBoxes[0]!),
          `${width}px 第二层的「${VIEWS[index]}」应与「${VIEWS[0]}」同行`,
        ).toBe(true);
        expect(
          box!.height,
          `${width}px 标签「${VIEWS[index]}」的点击区域应不小于 44px`,
        ).toBeGreaterThanOrEqual(44);
      }

      // 标签左对齐：首项贴着第二层左内边（允许一点内边距），不是被推到右边
      expect(
        tabBoxes[0]!.left - second!.left,
        `${width}px 三个标签应左对齐（首项 left=${tabBoxes[0]!.left}，第二层 left=${second!.left}）`,
      ).toBeLessThanOrEqual(32);

      // 累计统计与外观按钮在第一层右侧：品牌在左、两者在右
      expect(
        appearanceBox!.left,
        `${width}px 外观按钮应在累计统计右侧（按钮 left=${appearanceBox!.left}，累计 left=${tallyBox!.left}）`,
      ).toBeGreaterThanOrEqual(tallyBox!.right - 1);
      expect(
        titleBox!.left,
        `${width}px 品牌应在累计统计左侧`,
      ).toBeLessThan(tallyBox!.left);

      // 选中项：主色 + 粗体 + 3px 下划线，且保留 aria-current="page"
      const current = navItem(page, 'practice');
      await expect(current, '当前视图仍应标 aria-current="page"').toHaveAttribute(
        'aria-current',
        'page',
      );
      const style = await current.evaluate((el) => {
        const cs = getComputedStyle(el);
        // 主色的独立来源：拿一个探针元素按 var(--primary) 着色，读浏览器解析后的值，
        // 而不是把选中项自己的颜色当成期望值（那是自证）。
        const probe = document.createElement('span');
        probe.style.color = 'var(--primary)';
        el.parentElement!.appendChild(probe);
        const primary = getComputedStyle(probe).color;
        probe.remove();
        return {
          color: cs.color,
          weight: Number(cs.fontWeight),
          borderBottom: cs.borderBottomWidth,
          primary,
        };
      });
      const unselected = await navItem(page, 'stats').evaluate((el) => ({
        weight: Number(getComputedStyle(el).fontWeight),
        borderBottom: getComputedStyle(el).borderBottomWidth,
        borderBottomColor: getComputedStyle(el).borderBottomColor,
      }));
      expect(style.weight, `${width}px 选中标签应加粗`).toBeGreaterThan(unselected.weight);
      expect(style.borderBottom, `${width}px 选中标签应有 3px 下划线`).toBe('3px');
      expect(
        unselected.borderBottomColor,
        `${width}px 未选中标签的下划线应透明（不可见），实际：${unselected.borderBottomColor}`,
      ).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(style.primary, `${width}px 应能读到主色令牌`).toBeTruthy();
      expect(
        style.color,
        `${width}px 选中标签应用主色（期望 ${style.primary}，实际 ${style.color}）`,
      ).toBe(style.primary);

      expect(await overflowAt(page), `${width}px 桌面两层导航不该横向溢出`).toEqual([]);
    });
  }
});

/**
 * 窄容器（<720px）把三个视图移到底部标签栏：固定在视口底、64px 高、选中项顶部 3px 主色线。
 *
 * 断言的是用户能感受到的三件事：底栏始终贴住视口底（滚动也不走）、内容不被它盖住
 * （body 让出高度）、选中态在顶部而不是底部。不读内部视图变量。
 */
test.describe('窄容器底部标签栏', () => {
  for (const width of [320, 390, 719] as const) {
    test(`${width}px：三个视图固定在视口底，64px 高，选中项顶部 3px 主色线`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openApp(page, { storage: { [STORAGE.settings]: settings() } });

      const bar = await boxOf(navBar(page));
      const viewport = page.viewportSize()!;
      expect(bar, `${width}px 应有底部标签栏`).not.toBeNull();
      expect(
        Math.abs(bar!.bottom - viewport.height),
        `${width}px 底栏应贴住视口底（底栏 bottom=${bar!.bottom}，视口高 ${viewport.height}）`,
      ).toBeLessThanOrEqual(1);
      expect(bar!.height, `${width}px 底栏高应为 64px`).toBe(64);
      expect(
        await navBar(page).evaluate((el) => getComputedStyle(el).position),
        `${width}px 底栏应是固定定位`,
      ).toBe('fixed');

      // 三个标签等分底栏、各自 ≥44px 高，且都在视口内
      const tabs = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
      for (const [index, box] of tabs.entries()) {
        expect(box, `${width}px 底栏应有「${VIEWS[index]}」`).not.toBeNull();
        expect(
          box!.height,
          `${width}px 底栏标签「${VIEWS[index]}」的点击区域应不小于 44px`,
        ).toBeGreaterThanOrEqual(44);
        expect(
          sameRow(box!, tabs[0]!),
          `${width}px 底栏标签「${VIEWS[index]}」应与其它标签同行`,
        ).toBe(true);
        expect(box!.right, `${width}px 底栏标签不该伸出视口`).toBeLessThanOrEqual(width);
      }

      // 选中项：顶部 3px 主色线；未选中项顶部线透明
      const current = await navItem(page, 'practice').evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          topWidth: cs.borderTopWidth,
          topColor: cs.borderTopColor,
          bottomWidth: cs.borderBottomWidth,
          bottomColor: cs.borderBottomColor,
          weight: Number(cs.fontWeight),
        };
      });
      const other = await navItem(page, 'stats').evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          topWidth: cs.borderTopWidth,
          topColor: cs.borderTopColor,
          weight: Number(cs.fontWeight),
        };
      });
      expect(current.topWidth, `${width}px 选中项应有 3px 顶部线`).toBe('3px');
      expect(
        current.topColor,
        `${width}px 选中项顶部线应是主色，实际：${current.topColor}`,
      ).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(
        other.topColor,
        `${width}px 未选中项顶部线应透明，实际：${other.topColor}`,
      ).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(current.weight, `${width}px 选中项应加粗`).toBeGreaterThan(other.weight);

      // body 让出底栏高度：内容滚到底时最后一块不被底栏盖住
      const clearance = await page.evaluate(() => ({
        pad: parseFloat(getComputedStyle(document.body).paddingBottom),
        hasSafeArea: getComputedStyle(document.body).paddingBottom.includes('env') ||
          parseFloat(getComputedStyle(document.body).paddingBottom) >= 64,
      }));
      expect(
        clearance.pad,
        `${width}px body 应让出底栏高度，实际 padding-bottom=${clearance.pad}px`,
      ).toBeGreaterThanOrEqual(64);

      // 滚动到底：最后一个内容块（页脚）底边仍在底栏之上
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const foot = await boxOf(page.locator('.foot'));
      const barAfter = await boxOf(navBar(page));
      expect(foot, `${width}px 应有页脚`).not.toBeNull();
      expect(
        foot!.bottom,
        `${width}px 滚到底时页脚不该被底栏盖住（页脚底 ${foot!.bottom}，底栏顶 ${barAfter!.top}）`,
      ).toBeLessThanOrEqual(barAfter!.top + 1);

      // 底栏贴底不随内容走：继续滚也停在视口底
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(
        (await boxOf(navBar(page)))!.bottom,
        `${width}px 回到顶部后底栏仍应贴视口底`,
      ).toBe(viewport.height);
      expect(await overflowAt(page), `${width}px 底部标签栏不该横向溢出`).toEqual([]);
    });
  }

  test('窄容器下三个视图仍可切换，且不出现桌面两层结构', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    // 桌面第二层的横向标签行在窄容器里不再承载标签：三个按钮已移到底栏，
    // 头部只剩品牌行与练习集选择器（选择器仍在页面流里，不被钉进底栏）。
    const viewportHeight = page.viewportSize()!.height;
    for (const view of VIEWS) {
      const box = await boxOf(navItem(page, view));
      expect(
        box!.top,
        `窄容器下标签「${view}」应在底栏（视口底附近），实际 top=${box!.top}`,
      ).toBeGreaterThan(viewportHeight - 80);
    }
    const deckRow = await boxOf(page.locator('.deck-pick-row'));
    expect(
      deckRow!.top,
      '练习集选择器不该被钉进底栏（窄屏仍要可达且不遮内容）',
    ).toBeLessThan(viewportHeight - 80);

    for (const view of VIEWS) {
      await gotoView(page, view);
      const box = await boxOf(navItem(page, view));
      expect(
        Math.abs(box!.bottom - page.viewportSize()!.height),
        `切到「${view}」后该标签仍应在底栏里`,
      ).toBeLessThanOrEqual(1);
    }
  });
});

test.describe('导航的布局与固定形制', () => {
  for (const width of WIDTHS) {
    test(`英文界面在 ${width}px 下三项导航完整可见、不溢出，滚动后仍可达`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, { storage: { [STORAGE.settings]: settings() } });
      await setLanguage(page, 'en');
      await expectNavLabels(page, 'en');

      for (const view of VIEWS) {
        await expect(navItem(page, view), `导航项「${view}」应完整可见`).toBeInViewport();
        expect(
          await navItemFitsText(page, view),
          `导航项「${view}」的文字被截断了`,
        ).toBe(true);
        const box = await boxOf(navItem(page, view));
        expect(box!.height, `导航项「${view}」的点击区域应不小于 44px`).toBeGreaterThanOrEqual(44);
      }
      expect(await overflowAt(page), `${width}px 英文界面首页横向溢出`).toEqual([]);

      // 宽屏：整条头部（两层）钉在视口顶；窄屏：三个视图改由底部标签栏承载
      const wide = width >= 768;
      if (wide) {
        // 第二层的三个标签始终同行：宽屏下把「自由挑战」甩到第二行会让点击位置错位
        const tabBoxes = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
        for (const [index, box] of tabBoxes.entries()) {
          expect(
            sameRow(box!, tabBoxes[0]!),
            `${width}px 宽屏的导航项「${VIEWS[index]}」应与「${VIEWS[0]}」在同一行`,
          ).toBe(true);
        }
        // 第一层与第二层分开：品牌在上、标签在下，不再挤在同一行
        const first = await boxOf(topRow(page));
        const second = await boxOf(navRow(page));
        expect(
          second!.top,
          `${width}px 第二层标签应在第一层品牌之下`,
        ).toBeGreaterThanOrEqual(first!.bottom);
      }

      // 用一页足够长的统计把页面撑开，验证滚动后的固定形制
      await seedManyStats(page);
      await gotoView(page, 'stats');
      await scrollTo(page, 400);

      if (wide) {
        // 宽屏：整条头部钉在视口顶，导航项仍在原处
        const pinned = (await boxOf(navBar(page)))!.top;
        expect(pinned, `${width}px 滚动后导航行应留在视口顶部附近`).toBeGreaterThanOrEqual(0);
        expect(pinned, `${width}px 滚动后导航行应留在视口顶部附近`).toBeLessThanOrEqual(120);

        await scrollTo(page, 800);
        expect(await scrollY(page), '统计视图应能继续往下滚').toBeGreaterThan(400);
        expect(
          (await boxOf(navBar(page)))!.top,
          `${width}px 继续滚动时导航行应钉在原处`,
        ).toBe(pinned);
        await expect(page.locator('#title'), '宽屏整条头部固定，品牌仍应可见').toBeInViewport();
      } else {
        // 窄屏：品牌随内容滚走，三个视图留在视口底部的标签栏里
        await expect(page.locator('#title'), '窄屏品牌应随内容滚走').not.toBeInViewport();
        await expect(page.locator('#tally'), '窄屏累计统计随品牌一起滚走').not.toBeInViewport();
        const bar = (await boxOf(navBar(page)))!;
        expect(
          Math.abs(bar.bottom - page.viewportSize()!.height),
          `${width}px 滚动后底栏仍应贴视口底（底栏 bottom=${bar.bottom}）`,
        ).toBeLessThanOrEqual(1);
        await scrollTo(page, 1200);
        expect(
          Math.abs((await boxOf(navBar(page)))!.bottom - page.viewportSize()!.height),
          `${width}px 继续滚动时底栏不该跟着走`,
        ).toBeLessThanOrEqual(1);
      }

      for (const view of VIEWS) {
        await expect(navItem(page, view), `滚动后导航项「${view}」仍应可见`).toBeInViewport();
      }
      // 统计页的表格是容器内横滚，这里要守的是「页面本身不横向滚动」
      expect(await documentOverflow(page), `${width}px 英文界面统计视图横向溢出`).toBeLessThanOrEqual(1);
    });
  }

  /**
   * 回归：「显示答案」不该改变头部形制。
   *
   * 答案页的累计统计从「尚未开始」变成「累计 N 题 · 正确率 P%」，旧形制里这一长条
   * 会把导航条挤成两行，点错位置还会误切视图。两层形制下品牌与统计在第一层、
   * 标签在第二层，这里钉住：标签仍同行，且第一层仍承载品牌与累计统计。
   */
  for (const width of [1050, 1440] as const) {
    test(`答完一题进入答案页后，${width}px 宽屏头部仍是两层且标签同行`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
      await startRound(page);

      const word = await currentHeadword(page);
      await submitAnswer(page, (await deckEntry(page, word)).a[0]);
      await expect(page.locator('#app .verdict'), '作答后应停在答案页').toBeVisible();

      const tabBoxes = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
      for (const [index, box] of tabBoxes.entries()) {
        expect(
          sameRow(box!, tabBoxes[0]!),
          `${width}px 答案页的导航项「${VIEWS[index]}」应与「${VIEWS[0]}」在同一行：` +
            `top=${box!.top}（首项 top=${tabBoxes[0]!.top}）`,
        ).toBe(true);
      }

      // 第一层仍是品牌 + 累计统计 + 外观按钮那一层（统计变长也不会把标签挤走）
      const first = (await boxOf(topRow(page)))!;
      const tallyBox = (await boxOf(page.locator('#tally')))!;
      expect(
        sameRow(first, tallyBox),
        `${width}px 答案页的累计统计仍应在第一层`,
      ).toBe(true);
      expect(
        (await boxOf(navRow(page)))!.top,
        `${width}px 答案页标签仍在第二层（第一层之下）`,
      ).toBeGreaterThanOrEqual(first.bottom);
      await expect(page.locator('#title'), `${width}px 答案页品牌仍应可见`).toBeInViewport();
    });
  }

  test('容器窄到 200px 时三个标签仍全在视口内且可点，不横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 200, height: 800 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await expectNavLabels(page, 'en');

    // 底栏是固定 64px，折行会把标签顶出视口、点不到（ADR-0014 的硬约束）：
    // 这里守的是「三个标签的上下边都在视口内」，只查左右会漏掉纵向溢出。
    const bar = (await boxOf(navBar(page)))!;
    expect(bar.height, '底栏高度应固定 64px').toBeGreaterThanOrEqual(64);
    expect(bar.bottom, '底栏应贴住视口底部').toBeLessThanOrEqual(800);

    for (const view of VIEWS) {
      expect(
        await navItemFitsText(page, view),
        `导航项「${view}」的文字被截断了`,
      ).toBe(true);
      const box = await boxOf(navItem(page, view));
      expect(box!.height, `「${view}」的点击区域仍应不小于 44px`).toBeGreaterThanOrEqual(44);
      expect(box!.right, `导航项「${view}」不该伸出视口`).toBeLessThanOrEqual(200);
      expect(box!.top, `「${view}」的顶边应在视口内`).toBeGreaterThanOrEqual(0);
      expect(box!.bottom, `「${view}」的底边应在视口内`).toBeLessThanOrEqual(800);
      await expect(navItem(page, view), `「${view}」应可点`).toBeInViewport();
    }
    expect(await documentOverflow(page), '窄容器下页面仍不该横向滚动').toBeLessThanOrEqual(1);
  });
});

test.describe('刷新恢复视图', () => {
  test('在统计视图刷新仍停在统计视图', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await gotoView(page, 'stats');
    await reloadApp(page);
    await expectCurrentView(page, 'stats');
    await expectStats(page);
  });

  test('在自由挑战的条件表单刷新，回到同一处且练习视图照旧', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await gotoView(page, 'challenge');
    await reloadApp(page);
    await expectCurrentView(page, 'challenge');
    await expect(page.locator('#ch-opts')).toBeVisible();

    await gotoView(page, 'practice');
    await expectHome(page);
  });

  test('旧的 kaishi-session 没有 view 字段时按 phase 平滑迁移到练习视图', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    const [first, second, third] = await deckWords(page, 3);
    const legacy = {
      phase: 'quiz',
      total: 3,
      firstOk: 0,
      Q: [
        [first, 0],
        [second, 0],
        [third, 0],
      ],
      missed: [],
      last: null,
      lr: null,
    } as unknown as StoredSession;
    await seedV2Part(page, { stats: null, fsrs: null, session: legacy });

    await reloadApp(page);
    await expectCurrentView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page), '旧会话的当前题应被恢复').toBe(first);
    expect(await progress(page)).toEqual({ done: 0, total: 3, remaining: 3 });
    expect(await v2Session(page)).toMatchObject({ view: 'practice' });
  });

  test('旧会话停在挑战子页时回练习设置页：挑战本来就不持久化', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    const [first] = await deckWords(page, 1);
    const legacy = {
      phase: 'chdone',
      total: 1,
      firstOk: 0,
      Q: [[first, 0]],
      missed: [],
      last: null,
      lr: null,
    } as unknown as StoredSession;
    await seedV2Part(page, { stats: null, fsrs: null, session: legacy });

    await reloadApp(page);
    await expectCurrentView(page, 'practice');
    await expectHome(page);
    await expect(page.locator('#ch-done'), '刷新后没有挑战可回').toHaveCount(0);
  });
});
