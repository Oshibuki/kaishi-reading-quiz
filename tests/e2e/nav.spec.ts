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
  boxOf,
  expectCurrentView,
  expectNavLabels,
  gotoView,
  navBar,
  navItem,
  navItemFitsText,
  sameRow,
  scrollTo,
  scrollY,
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

    await page.locator('[data-act="start"]').first().click();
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

    await page.locator('[data-act="start"]').first().click();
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
    await page.locator('[data-act="start"]').first().click();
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

    await page.locator('[data-act="start"]').first().click();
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
    await page.locator('[data-act="start"]').first().click();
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
    await page.locator('[data-act="start"]').first().click();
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

test.describe('导航的布局与吸顶', () => {
  for (const width of WIDTHS) {
    test(`英文界面在 ${width}px 下三项导航完整可见、不溢出，滚动后导航行贴顶`, async ({ page }) => {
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

      // 宽屏是一条整条固定的头部；窄屏主标头随内容滚走
      const wide = width >= 768;
      const navBox = await boxOf(navBar(page));
      const titleBox = await boxOf(page.locator('#title'));
      if (wide) {
        // 导航条自身永远是单行：整项折行只属于窄屏形制，宽屏下把「自由挑战」甩到第二行
        // 会让点击位置错位（详见下面「显示答案」的回归用例）。
        expect(navBox!.height, `${width}px 宽屏导航条应只有一行高`).toBeLessThanOrEqual(44);
        const navBoxes = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
        for (const [index, box] of navBoxes.entries()) {
          expect(
            sameRow(box!, navBoxes[0]!),
            `${width}px 宽屏的导航项「${VIEWS[index]}」应与「${VIEWS[0]}」在同一行`,
          ).toBe(true);
        }
        // 一行放得下品牌、导航、语言与风格开关和累计统计时，整条头部只有一行；
        // 宽度不够（英文界面 720~900）时第二行是右侧开关与累计统计，导航条不动。
        if (width >= 1000) {
          expect(
            sameRow(navBox!, await boxOf(page.locator('#tally'))),
            `宽屏品牌、导航与累计统计应在同一行`,
          ).toBe(true);
        }
      } else {
        expect(sameRow(navBox!, titleBox!), '窄屏导航行应独占一行').toBe(false);
      }

      // 用一页足够长的统计把页面撑开，验证滚动后的固定形制
      await seedManyStats(page);
      await gotoView(page, 'stats');
      await scrollTo(page, 400);
      const pinned = (await boxOf(navBar(page)))!.top;
      expect(pinned, `${width}px 滚动后导航行应留在视口顶部`).toBeGreaterThanOrEqual(0);
      expect(pinned, `${width}px 滚动后导航行应留在视口顶部`).toBeLessThanOrEqual(40);

      // 再往下滚，导航行不该跟着走：它是钉住的，不是跟着内容滚
      await scrollTo(page, 800);
      expect(await scrollY(page), '统计视图应能继续往下滚').toBeGreaterThan(400);
      expect(
        (await boxOf(navBar(page)))!.top,
        `${width}px 继续滚动时导航行应钉在原处`,
      ).toBe(pinned);

      if (wide) {
        await expect(page.locator('#title'), '宽屏整条头部固定，品牌仍应可见').toBeInViewport();
      } else {
        await expect(page.locator('#title'), '窄屏主标头应随内容滚走').not.toBeInViewport();
        await expect(page.locator('#tally'), '窄屏累计统计随主标头一起滚走').not.toBeInViewport();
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
   * 答案页的累计统计从「尚未开始」变成「累计 N 题 · 正确率 P%」，头部可用宽度不够时
   * 导航条会被挤成两行（练习/统计 一行、自由挑战 另一行），点错位置还会误切视图。
   * 这里钉住两件事：三个导航项始终在同一行，且这一行与品牌、累计统计同处一排。
   */
  for (const width of [1050, 1440] as const) {
    test(`答完一题进入答案页后，${width}px 宽屏头部仍是一整行`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
      await startRound(page);

      const word = await currentHeadword(page);
      await submitAnswer(page, (await deckEntry(page, word)).a[0]);
      await expect(page.locator('#app .verdict'), '作答后应停在答案页').toBeVisible();

      const navBoxes = await Promise.all(VIEWS.map((view) => boxOf(navItem(page, view))));
      for (const [index, box] of navBoxes.entries()) {
        expect(
          sameRow(box!, navBoxes[0]!),
          `${width}px 答案页的导航项「${VIEWS[index]}」应与「${VIEWS[0]}」在同一行：` +
            `top=${box!.top}（首项 top=${navBoxes[0]!.top}）`,
        ).toBe(true);
      }

      const bar = await boxOf(navBar(page));
      expect(bar!.height, `${width}px 答案页导航条应只有一行高`).toBeLessThanOrEqual(44);

      expect(
        sameRow(bar!, (await boxOf(page.locator('#tally')))!),
        `${width}px 答案页的累计统计应与导航条在同一行`,
      ).toBe(true);
      await expect(page.locator('#title'), `${width}px 答案页品牌仍应可见`).toBeInViewport();
    });
  }

  test('容器窄到放不下英文标签时整项折行，不截断也不横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 200, height: 800 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await expectNavLabels(page, 'en');

    const bar = await boxOf(navBar(page));
    expect(bar!.height, '放不下时应折成多行，而不是把标签截掉').toBeGreaterThan(44);

    for (const view of VIEWS) {
      expect(
        await navItemFitsText(page, view),
        `导航项「${view}」的文字被截断了`,
      ).toBe(true);
      const box = await boxOf(navItem(page, view));
      expect(box!.height, `折行后「${view}」的点击区域仍应不小于 44px`).toBeGreaterThanOrEqual(44);
      expect(box!.right, `导航项「${view}」不该伸出视口`).toBeLessThanOrEqual(200);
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
