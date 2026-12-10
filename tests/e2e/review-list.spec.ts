import { expect, test, type Page } from '@playwright/test';
import { cjkStrings, openApp, STORAGE, uiStrings } from './helpers/app';
import { openStats } from './helpers/stats';
import { dueBadge, FSRS_STATE, fsrsWith, reviewEntry, reviewStartButton } from './helpers/review';
import {
  GROUP_EN,
  GROUP_ZH,
  type ReviewGroup,
  REVIEW_GROUPS,
  reviewGroup,
  reviewGroupCount,
  reviewGroupOrder,
  reviewGroupSummary,
  reviewGroupWords,
  reviewGroupRuby,
  reviewDueLabel,
  reviewList,
  reviewPlayButton,
  scheduleCard,
} from './helpers/review-list';

/**
 * 在页面脚本运行前挂钩媒体播放接口，用来观察「点清单里的播放按钮真的出声」。
 *
 * 这是浏览器 API 边界上的计数（与 nav.spec 的朗读用例同一手法），不读页面内部状态：
 * 页面放录音只有 `HTMLMediaElement.play()` 一条路。
 */
async function instrumentPlayback(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { played: number };
    w.played = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function instrumentedPlay(this: HTMLMediaElement) {
      w.played += 1;
      return play.call(this);
    };
  });
}

/** 读当前的播放次数。 */
async function playbackCounts(page: Page): Promise<{ played: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { played: number };
    return { played: w.played };
  });
}

/** 本工单用到的四个词条（都在卡包里，且本身就是规范词头，不会被别名归并走）。 */
const WORDS: Record<ReviewGroup, string> = {
  New: '私',
  Learning: 'あなた',
  Review: 'さん',
  Relearning: '時間',
};

/** 四张都已到期、调度状态各不相同的卡。 */
function fourDueCards() {
  const now = Date.now();
  return fsrsWith({
    [WORDS.New]: scheduleCard(FSRS_STATE.New, now - 4000),
    [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 3000),
    [WORDS.Review]: scheduleCard(FSRS_STATE.Review, now - 2000),
    [WORDS.Relearning]: scheduleCard(FSRS_STATE.Relearning, now - 1000),
  });
}

test.describe('待复习清单：按调度状态分组', () => {
  test('四张不同状态的到期卡按固定顺序分成四组，各组计数与词条对得上', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fourDueCards() } });
    await openStats(page);

    await expect(page.locator('#stats [data-review="list"]'), '统计视图应有待复习清单').toBeVisible();

    expect(await reviewGroupOrder(page), '四组应固定按 New → Learning → Review → Relearning 排列').toEqual([
      ...REVIEW_GROUPS,
    ]);

    for (const group of REVIEW_GROUPS) {
      await expect(reviewGroupSummary(page, group), `「${group}」组应有中文组名`).toContainText(
        GROUP_ZH[group],
      );
      await expect(reviewGroupCount(page, group), `「${group}」组应显示 1`).toHaveText('1');
      expect(await reviewGroupWords(page, group), `「${group}」组应只列出它自己那个词条`).toEqual([
        WORDS[group],
      ]);
      await expect(
        reviewPlayButton(page, WORDS[group]),
        `「${WORDS[group]}」应带播放按钮`,
      ).toBeVisible();
    }
  });

  test('分组可折叠：点标题收起词条行，再点一次恢复', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fourDueCards() } });
    await openStats(page);

    const play = reviewPlayButton(page, WORDS.Learning);
    await expect(play, '有内容的组默认展开，词条行可见').toBeVisible();

    await reviewGroupSummary(page, 'Learning').click();
    await expect(play, '点标题后该组的词条行应收起（不可见）').toBeHidden();
    await expect(
      reviewGroupSummary(page, 'Learning'),
      '收起后标题行仍在，计数也还在',
    ).toContainText('1');

    await reviewGroupSummary(page, 'Learning').click();
    await expect(play, '再点一次应重新展开').toBeVisible();
  });

  test('只列当前到期的卡：还没到期的词条不进清单，也不计入数量', async ({ page }) => {
    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 1000),
          [WORDS.Review]: scheduleCard(FSRS_STATE.Review, now + 86_400_000),
        }),
      },
    });
    await openStats(page);

    await expect(dueBadge(page), '徽标只数到期的卡').toHaveText('1');
    expect(await reviewGroupWords(page, 'Learning'), '到期的词条在清单里').toEqual([
      WORDS.Learning,
    ]);
    await expect(reviewGroupCount(page, 'Learning'), '到期的那一组计数为 1').toHaveText('1');
    await expect(reviewGroupCount(page, 'Review'), '还没到期的那一组计数为 0').toHaveText('0');
    expect(await reviewGroupWords(page, 'Review'), '还没到期的词条不该出现在清单里').toEqual([]);
  });

  test('空组显示 0 并默认折叠，有内容的组默认展开', async ({ page }) => {
    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 1000),
        }),
      },
    });
    await openStats(page);

    await expect(reviewGroup(page, 'Learning'), '有内容的组默认展开').toHaveAttribute('open', '');
    for (const empty of ['New', 'Review', 'Relearning'] as const) {
      await expect(reviewGroupCount(page, empty), `「${empty}」组显示 0`).toHaveText('0');
      await expect(reviewGroup(page, empty), `空组「${empty}」默认折叠`).not.toHaveAttribute(
        'open',
        '',
      );
      await expect(
        reviewGroup(page, empty).locator(`[data-review-group-empty="${empty}"]`),
        `空组「${empty}」的占位文案默认不可见`,
      ).toBeHidden();
    }

    // 空组也能展开：点开后给出占位文案，而不是空白
    await reviewGroupSummary(page, 'New').click();
    await expect(
      reviewGroup(page, 'New').locator('[data-review-group-empty="New"]'),
      '展开空组应给出占位文案',
    ).toBeVisible();
  });

  test('没有任何调度卡时：徽标为 0、入口禁用、显示空态引导，四组仍都在', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fsrsWith({}) } });
    await openStats(page);

    await expect(dueBadge(page), '没有错词时待复习数量是 0').toHaveText('0');
    await expect(reviewStartButton(page), '数量为 0 时「开始复习」禁用').toBeDisabled();
    await expect(reviewEntry(page), '数量为 0 时显示空态引导').toContainText(
      '先做一轮练习，答错的词条会出现在这里',
    );
    expect(await reviewGroupOrder(page), '空态下四组仍然渲染').toEqual([...REVIEW_GROUPS]);
    for (const group of REVIEW_GROUPS) {
      await expect(reviewGroupCount(page, group), `空态下「${group}」组计数为 0`).toHaveText('0');
      await expect(reviewGroup(page, group), `空态下的「${group}」组默认折叠`).not.toHaveAttribute(
        'open',
        '',
      );
    }
    await expect(page.locator('#stats [data-act="rev-play"]'), '空态下没有可播的词条').toHaveCount(
      0,
    );
    await expect(page.locator('#qf'), '数量为 0 时不进入复习答题页').toHaveCount(0);
  });

  test('清单里的词条可点播音频：播的是该词的录音，且不离开统计视图', async ({ page }) => {
    await instrumentPlayback(page);
    const audio: string[] = [];
    page.on('request', (req) => {
      if (/\/assets\/audio\/\d+\.mp3$/.test(new URL(req.url()).pathname)) audio.push(req.url());
    });

    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 1000),
        }),
      },
    });
    await openStats(page);
    expect((await playbackCounts(page)).played, '统计视图不该自己出声').toBe(0);

    await reviewPlayButton(page, WORDS.Learning).click();
    await expect
      .poll(async () => (await playbackCounts(page)).played, {
        message: '点清单里的播放按钮应真的播放录音',
        timeout: 5000,
      })
      .toBeGreaterThan(0);
    // 「あなた」第一条读音的录音在卡包里是 1 号：清单播的是该词自己的那条录音
    await expect
      .poll(() => audio.filter((url) => url.endsWith('/assets/audio/1.mp3')).length, {
        message: `应请求「${WORDS.Learning}」的录音，实际请求：${audio.join('、') || '无'}`,
        timeout: 5000,
      })
      .toBe(1);

    await expect(page.locator('#stats'), '点播放仍应停在统计视图').toBeVisible();
    await expect(page.locator('#qf'), '点播放不该进入答题页').toHaveCount(0);
  });

  test('每行带到期标记：过期一整天以上给出天数，不足一天只说「已到期」', async ({ page }) => {
    const now = Date.now();
    const threeDays = 3 * 86_400_000;
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          // 过期 3 天多一点：天数是向下取整，多出的那一点不该把它算成 4 天
          [WORDS.Review]: scheduleCard(FSRS_STATE.Review, now - threeDays - 60_000),
          [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 1_000),
        }),
      },
    });
    await openStats(page);

    await expect(
      reviewDueLabel(page, WORDS.Review),
      '过期 3 天的词条应标成「已到期 3 天」',
    ).toHaveText('已到期 3 天');
    await expect(reviewDueLabel(page, WORDS.Learning), '刚过期的词条应标成「已到期」').toHaveText(
      '已到期',
    );
    // 到期标记是行内的独立元素，不混进词头本身
    expect(await reviewGroupWords(page, 'Review'), '到期标记不该混进词头文本').toEqual([
      WORDS.Review,
    ]);
  });

  test('词条带假名 ruby（§4.6.3）：汉字词条标假名，纯假名词条不重复标注', async ({ page }) => {
    // 私→わたし（汉字）、時間→じかん（汉字）、さん 本身就是假名：不该再加 ruby
    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          [WORDS.New]: scheduleCard(FSRS_STATE.New, now - 1000),
          [WORDS.Relearning]: scheduleCard(FSRS_STATE.Relearning, now - 2000),
          [WORDS.Review]: scheduleCard(FSRS_STATE.Review, now - 3000),
        }),
      },
    });
    await openStats(page);

    expect(await reviewGroupRuby(page, WORDS.New), '「私」应带假名 わたし').toBe('わたし');
    expect(await reviewGroupRuby(page, WORDS.Relearning), '「時間」应带假名 じかん').toBe('じかん');
    expect(await reviewGroupRuby(page, WORDS.Review), '纯假名词条「さん」不该重复标注假名').toBeNull();

    // 词头文本仍是纯词头：ruby 的假名与 <rp> 括号不混进词条本身
    expect(await reviewGroupWords(page, 'New'), 'ruby 不该混进词头文本').toEqual([WORDS.New]);
  });

  test('英文界面下清单标题与四组组名用英文，不混入中文', async ({ page }) => {
    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.language]: 'en',
        [STORAGE.fsrs]: fsrsWith({
          [WORDS.Learning]: scheduleCard(FSRS_STATE.Learning, now - 1000),
        }),
      },
    });
    await openStats(page);

    await expect(page.locator('#review-list-title'), '清单标题应跟随界面语言').toHaveText(
      'Due for review',
    );
    for (const group of REVIEW_GROUPS) {
      await expect(reviewGroupSummary(page, group), `「${group}」组应显示英文组名`).toContainText(
        GROUP_EN[group],
      );
    }
    await reviewGroupSummary(page, 'New').click();
    await expect(
      reviewGroup(page, 'New').locator('[data-review-group-empty="New"]'),
      '空组占位文案也应是英文',
    ).toHaveText('None');

    const cjk = cjkStrings(await uiStrings(page, '#stats [data-review="list"]'));
    expect(cjk, `英文模式下清单不该有中日文界面文案，实际：${cjk.join('、')}`).toEqual([]);
  });

  test('清单符合设计基线：触控目标 ≥44px、字号 16px、只引用角色层令牌', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fourDueCards() } });
    await openStats(page);

    for (const group of REVIEW_GROUPS) {
      const summaryBox = await reviewGroupSummary(page, group).boundingBox();
      expect(summaryBox!.height, `「${group}」组标题的触控目标应 ≥44px`).toBeGreaterThanOrEqual(44);
      const summaryFont = await reviewGroupSummary(page, group).evaluate(
        (el) => getComputedStyle(el).fontSize,
      );
      expect(summaryFont, `「${group}」组标题字号应是 16px`).toBe('16px');

      const playBox = await reviewPlayButton(page, WORDS[group]).boundingBox();
      expect(playBox!.width, `「${WORDS[group]}」播放按钮宽度应 ≥44px`).toBeGreaterThanOrEqual(44);
      expect(playBox!.height, `「${WORDS[group]}」播放按钮高度应 ≥44px`).toBeGreaterThanOrEqual(44);
    }
    const wordFont = await reviewList(page)
      .locator('.review-word')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(wordFont, '词条行字号应是 16px').toBe('16px');

    // 组名与计数在 .card 里，会被卡内小字规则命中：组名仍按正文 16px 显示
    const nameFont = await reviewList(page)
      .locator('.review-group-name')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(nameFont, '组名字号应是 16px').toBe('16px');

    // ADR-0006：新增样式只引用角色层令牌，不碰 --ai / --rule 这类旧变量
    const css = await (await page.request.get('/assets/app.css')).text();
    const chunks = css
      .split('}')
      .filter((chunk) => chunk.includes('.review-') || chunk.includes('review-list-title'));
    expect(chunks.length, 'dist/assets/app.css 里应有待复习清单的样式块').toBeGreaterThan(0);
    for (const chunk of chunks) {
      const bad = chunk.match(/--(ai|rule)\b/g);
      expect(bad, `清单样式不该引用旧变量，实际：${bad?.join('、') ?? '无'}\n${chunk}`).toBeNull();
    }
  });
});
