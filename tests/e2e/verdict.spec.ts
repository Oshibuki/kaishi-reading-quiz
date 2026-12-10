import { expect, test, type Page } from '@playwright/test';
import {
  SECOND_DECK_ID,
  STORAGE,
  openApp,
  seedV2Part,
  selectDeck,
  settings,
  type StoredSession,
} from './helpers/app';
import {
  WRONG_READING,
  acceptedReadings,
  currentHeadword,
  deckEntry,
  deckWords,
  mutateWordData,
  nextCard,
  reloadApp,
  startRound,
  submitAnswer,
} from './helpers/quiz';
import { COLORS, contrast } from './helpers/four-theme';
import { startChallenge } from './helpers/challenge';

/**
 * 判定页改版（spec #87 Stories 11–17 / ticket #91）的浏览器验收。
 *
 * 断言只落在用户可见行为：题头 ruby 的假名与字号比例、判定标签的文字+图标+填充、
 * 「你的答案」标出的错误假名、例句独立区的 3 条与展开、关联词/反义词卡片与空态、
 * Nadeshiko 入口的描边按钮与深链、底部吸附的下一题。不读令牌名或内部实现。
 */

/**
 * 预置一轮只有一道指定题目的会话，刷新后停在答题页。
 *
 * 刷新会重建整个模块上下文，所以数据变异（夹具手术）必须在刷新之后、提交之前做，
 * 因此把它拆成两步，由调用方在中间插入 `mutateWordData`。
 */
async function openQuizFor(page: Page, word: string): Promise<void> {
  const session: StoredSession = {
    phase: 'quiz', total: 1, firstOk: 0, Q: [[word, 0]], missed: [], last: null, lr: null,
  };
  await seedV2Part(page, { stats: null, fsrs: null, session });
  await reloadApp(page);
}

/** 预置一轮只有一道指定题目的会话并提交，直接停在判定页。 */
async function openVerdictFor(page: Page, word: string, answer: string): Promise<void> {
  await openQuizFor(page, word);
  await submitAnswer(page, answer);
}

/**
 * 把当前题的义项改成 5 条各带一句例句（测试夹具手术，不是被测行为）。
 *
 * 真实词表每个词最多 2 条例句，折叠阈值（默认 3 条）在真实数据上永远触发不到，
 * 所以这里用 `mutateWordData` 造一个例句够多的词条来验证折叠行为本身。
 */
async function seedFiveSentences(page: Page, word: string): Promise<void> {
  await mutateWordData(
    page,
    word,
    `entry.r = [0,1,2,3,4].map((i) => ['よみ' + i, '义' + i, '名', '', '例句' + i + '。', '译文' + i, null, i]);`,
  );
}

test.describe('判定页题头与判定标签', () => {
  test('题头把假名标在汉字上方，rt 取该词的首个受容读音', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    await openVerdictFor(page, word, entry.a[0]);

    const head = page.locator('#app h2.head').first();
    const ruby = head.locator('ruby');
    await expect(ruby, '判定页题头应是汉字上方标假名的 ruby').toHaveCount(1);
    await expect(ruby.locator('rt'), 'rt 应是该词的首个受容读音').toHaveText(entry.a[0]);
    // <rp> 是不支持 ruby 的环境里的退化括号：基底两侧各一个
    await expect(ruby.locator('rp'), 'ruby 应带两个 <rp> 退化括号').toHaveCount(2);
    expect(await currentHeadword(page), '读出的词头不应混进假名').toBe(word);

    const box = await ruby.evaluate((el) => {
      const rt = el.querySelector('rt')!;
      return {
        base: parseFloat(getComputedStyle(el).fontSize),
        rt: parseFloat(getComputedStyle(rt).fontSize),
        color: getComputedStyle(rt).color,
        bg: getComputedStyle(el.closest('.quiz-head')!).backgroundColor,
      };
    });
    const ratio = box.rt / box.base;
    expect(ratio, `假名字号应约为汉字的 40%，实际 ${box.rt}/${box.base}px`).toBeGreaterThan(0.35);
    expect(ratio, `假名字号应约为汉字的 40%，实际 ${box.rt}/${box.base}px`).toBeLessThan(0.45);
    // #104：ruby 提亮到 AA 对比，不再用弱化前景；anime-light 题头是主色块，字色为反色。
    expect(box.color, `假名应取反色前景 ${COLORS['anime-light'].onPrimary}，实际：${box.color}`)
      .toBe(COLORS['anime-light'].onPrimary);
    const cr = contrast(box.color, box.bg);
    expect(cr, `假名 ${box.color} 在 ${box.bg} 上应 ≥4.5:1，实际 ${cr.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });

  test('答对的标签在题头右侧：实心主色 + ✓ + 文字', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    await openVerdictFor(page, word, entry.a[0]);

    const head = page.locator('#app h2.head').first();
    const tag = page.locator('#app .verdict-tag');
    await expect(tag, '判定页应有一个判定标签').toHaveCount(1);
    await expect(tag, '答对标签应带 .ok').toHaveClass(/verdict-tag ok/);
    await expect(tag, '标签必须写出判定文字，不能只靠颜色').toContainText('答对了');
    await expect(tag.locator('svg'), '答对标签应有 ✓ 图标').toHaveCount(1);
    await expect(tag.locator('svg'), '图标是装饰，读屏只读文字').toHaveAttribute('aria-hidden', 'true');

    const headBox = (await head.boundingBox())!;
    const tagBox = (await tag.boundingBox())!;
    expect(
      tagBox.x,
      `标签应在题头右侧，题头 x=${headBox.x} 宽=${headBox.width}、标签 x=${tagBox.x}`,
    ).toBeGreaterThanOrEqual(headBox.x + headBox.width - 1);
    expect(
      Math.abs(tagBox.y + tagBox.height / 2 - (headBox.y + headBox.height / 2)),
      '标签应与题头同一行居中对齐',
    ).toBeLessThan(24);

    const style = await tag.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color };
    });
    expect(style.bg, `答对标签应实心主色 ${COLORS['anime-light'].primary}，实际：${style.bg}`)
      .toBe(COLORS['anime-light'].primary);
    expect(style.color, `答对标签文字应为反色 ${COLORS['anime-light'].onPrimary}，实际：${style.color}`)
      .toBe(COLORS['anime-light'].onPrimary);
  });

  test('答错与跳过的标签靠描边、图标与文字区分，不只靠颜色', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await openVerdictFor(page, word, WRONG_READING);

    const bad = page.locator('#app .verdict-tag');
    await expect(bad, '答错标签应带 .bad').toHaveClass(/verdict-tag bad/);
    await expect(bad, '标签必须写出判定文字').toContainText('不对');
    await expect(bad.locator('svg'), '答错标签应有 ✗ 图标').toHaveCount(1);
    const badStyle = await bad.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color };
    });
    // --error 在四主题里与 --primary 同色：填充方式与图标才是可区分通道
    expect(badStyle.bg, `答错标签应描边不填充，实际底色：${badStyle.bg}`).toBe('rgba(0, 0, 0, 0)');
    expect(badStyle.color, `答错标签文字应取错误色，实际：${badStyle.color}`)
      .toBe(COLORS['anime-light'].primary);

    await nextCard(page);
    await page.locator('[data-act="skip"]').click();
    const skip = page.locator('#app .verdict-tag');
    await expect(skip, '跳过标签应带 .skip').toHaveClass(/verdict-tag skip/);
    await expect(skip, '跳过要写出「已跳过」').toContainText('已跳过');
    await expect(skip.locator('svg'), '跳过标签也应有图标').toHaveCount(1);
  });
});

test.describe('判定页「你的答案」', () => {
  test('答错时只把打错的那个假名用 <mark> 标出，其余原样显示', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    // 近错一字的输入：只有那一个假名是差异，标记范围才可断言
    const reading = entry.a[0];
    const nearMiss = `${reading.slice(0, -1)}ぽ`;
    expect(entry.a, '近错输入不应恰好命中受容读音').not.toContain(nearMiss);
    await openVerdictFor(page, word, nearMiss);

    const ans = page.locator('#app .verdict-ans-v');
    await expect(ans, '「你的答案」应把打错的假名标出来').toContainText(nearMiss);
    const marks = ans.locator('mark');
    expect(await marks.count(), '只差一个假名时只标一个').toBeGreaterThan(0);
    const marked = (await marks.allInnerTexts()).join('');
    expect(marked, '标出的应正好是打错的那个假名').toBe('ぽ');
    for (const ch of marked) {
      expect(nearMiss.includes(ch), `标出的「${ch}」应来自原输入`).toBe(true);
    }
    expect((await ans.innerText()).replace(/\s/g, ''), '标记不应改动原输入文字').toBe(nearMiss);
    expect(entry.a.length, '该词应有读音').toBeGreaterThan(0);
  });

  test('少打一个假名时也在该位置标出（设计稿的「差一个促音」情形）', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    const reading = entry.a[0];
    // 删掉中间一个假名：diffOps 只产生 ins（正确读音多一个字），旧的 mark 逻辑会漏标
    expect(reading.length, '需要至少三个假名才能从中间删一个').toBeGreaterThanOrEqual(3);
    const shorter = reading.slice(0, 1) + reading.slice(2);
    expect(entry.a, '少打的输入不应恰好命中受容读音').not.toContain(shorter);
    await openVerdictFor(page, word, shorter);

    const ans = page.locator('#app .verdict-ans-v');
    expect((await ans.innerText()).replace(/\s/g, ''), '标记不应改动原输入文字').toBe(shorter);
    const marks = ans.locator('mark');
    expect(await marks.count(), '少打假名时也应有 mark，不能一个都不标').toBeGreaterThan(0);
  });

  test('整串都对不上时整串标出，且不显示任何正确读音的字', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await openVerdictFor(page, word, WRONG_READING);

    const ans = page.locator('#app .verdict-ans-v');
    const marked = (await ans.locator('mark').allInnerTexts()).join('');
    expect(marked, '与正确读音毫无共同字时应整串标出').toBe(WRONG_READING);
    expect((await ans.innerText()).replace(/\s/g, ''), '标记不应改动原输入文字').toBe(WRONG_READING);
  });

  test('答对时「你的答案」不标任何假名', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    await openVerdictFor(page, word, entry.a[0]);

    const ans = page.locator('#app .verdict-ans-v');
    await expect(ans).toContainText(entry.a[0]);
    await expect(ans.locator('mark'), '答对时没有差异可标').toHaveCount(0);
  });
});

test.describe('判定页例句独立区', () => {
  test('默认显示 3 条，其余折在「展开另外 N 条」里，义项区不再平铺例句', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await openQuizFor(page, word);
    await seedFiveSentences(page, word);
    await submitAnswer(page, 'よみ0');
    const total = 5;

    // 义项区只留读音/词性/义项数：例句搬到独立区
    await expect(
      page.locator('#app .rd-list .sent'),
      '义项区不应再内联例句',
    ).toHaveCount(0);
    await expect(page.locator('#app .rd-list .sent-zh'), '义项区不应再内联译文').toHaveCount(0);
    await expect(page.locator('#app .rd-list > li'), '义项条数应与夹具一致').toHaveCount(total);

    const section = page.locator('#app .examples');
    await expect(section, '判定页应有独立的例句区').toBeVisible();
    await expect(section.locator('.ex-title'), '标题应写出例句条数').toHaveText(`例句 · ${total} 条`);

    const items = section.locator('.ex-item');
    await expect(items, '全部例句都在列表里').toHaveCount(total);
    for (let i = 0; i < 3; i += 1) {
      await expect(items.nth(i), `第 ${i + 1} 条例句应默认可见`).toBeVisible();
    }
    for (let i = 3; i < total; i += 1) {
      expect(await items.nth(i).isVisible(), `第 ${i + 1} 条例句应默认折叠`).toBe(false);
    }

    const toggle = section.locator('.ex-more > summary');
    await expect(toggle, '其余例句应有展开开关').toHaveText(`展开另外 ${total - 3} 条`);
    await toggle.click();
    for (let i = 3; i < total; i += 1) {
      await expect(items.nth(i), `展开后第 ${i + 1} 条例句应可见`).toBeVisible();
    }

    // 每条都有朗读按钮 + 原句 + 译文
    const first = items.first();
    await expect(first.locator('[data-act="say"]'), '每条例句应有朗读按钮').toHaveCount(1);
    await expect(first.locator('.sent'), '例句原句保持日语').toHaveAttribute('lang', 'ja');
    await expect(first.locator('.sent-zh'), '例句应带译文').not.toBeEmpty();
  });

  test('例句不足 3 条时不出现展开开关', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    await openVerdictFor(page, word, entry.a[0]);

    const section = page.locator('#app .examples');
    await expect(section).toBeVisible();
    const count = await section.locator('.ex-item').count();
    expect(count, '该词至少应有一条例句').toBeGreaterThan(0);
    if (count <= 3) {
      await expect(section.locator('.ex-more'), '例句不超过 3 条时不该有展开开关').toHaveCount(0);
    }
  });
});

test.describe('判定页关联词/反义词卡片', () => {
  test('关联词与反义词是独立卡片：胶囊标签带 ruby，反义词为空时给一句话', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    // 样本数据的关系词 reading 与词头相同（不是假名），这里换成带假名的关联词，
    // 验证胶囊标签里假名确实标在汉字上方
    await page.evaluate(async () => {
      const url = new URL('assets/decks/eggrolls-sample/deck-slices/slice-00.js', document.baseURI).href;
      const mod = (await import(url)) as { SLICE: [unknown, unknown][] };
      mod.SLICE[0][0][0] = {
        ...(mod.SLICE[0][0][0] as Record<string, unknown>),
        relations: [{ headword: '学生', reading: 'がくせい', meaning: '学生', kind: 'synonym' }],
      };
    });
    await startRound(page);
    expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);

    const card = page.locator('#app .rel-card');
    await expect(card, '关系词应做成独立卡片').toBeVisible();
    await expect(card, '卡片的读屏名称应为「关系词」').toHaveAttribute('aria-label', '关系词');
    await expect(page.locator('#app .rels'), '不应再有旧的内嵌关系词块').toHaveCount(0);

    await expect(card.locator('.rel-h').first(), '关联词分组应有标题').toHaveText('关联词');
    const tags = card.locator('.rel-tag');
    await expect(tags, '每个关系词是一枚胶囊标签').toHaveCount(1);
    await expect(tags.first().locator('ruby rt'), '胶囊标签里假名应标在汉字上方').toHaveText('がくせい');
    await expect(tags.first().locator('ruby rp'), '胶囊标签的 ruby 也要有退化括号').toHaveCount(2);

    await expect(card, '反义词分组即使为空也要有标题').toContainText('反义词');
    await expect(card.locator('.rel-empty'), '没有反义词时应给一句话说明')
      .toHaveText('这个词暂无反义词。');
  });

  test('英文界面下卡片与空态文案同步切换', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .rel-card')).toBeVisible();

    await page.locator('#appearance-btn').click();
    await page.locator('[data-lang-toggle="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const card = page.locator('#app .rel-card');
    await expect(card.locator('.rel-empty'), '英文界面的空态文案').toHaveText(
      'No antonyms for this word yet.',
    );
    await expect(card, '英文界面下关系词内容仍在').toContainText('高等学校');
  });
});

test.describe('判定页 Nadeshiko 入口', () => {
  test('说明文案加描边按钮，深链与无障碍名称沿用既有生成逻辑', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    const entry = await deckEntry(page, word);
    await openVerdictFor(page, word, entry.a[0]);

    const block = page.locator('#app .nade-block');
    await expect(block, 'Nadeshiko 入口应是独立区块').toBeVisible();
    await expect(block.locator('.nade-hint'), '应有一句说明文案').toHaveText(
      '想知道这个词在动画里怎么用？',
    );
    const cta = block.locator('.nade');
    await expect(cta, '入口应是按钮形态而不是纯文字链接').toHaveClass(/btn/);
    await expect(cta).toHaveAttribute('href', `https://nadeshiko.co/zh/search/${encodeURIComponent(word)}`);
    await expect(cta).toHaveAttribute('target', '_blank');
    await expect(cta).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(cta).toHaveAttribute('aria-label', `在 Nadeshiko 查看「${word}」的例句（在新标签页打开）`);
    await expect(cta, '按钮文案沿用既有键').toHaveText('在 Nadeshiko 看更多例句');

    const style = await cta.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, width: s.borderTopWidth, bg: s.backgroundColor };
    });
    expect(style.border, `描边按钮应取主色，实际：${style.border}`).toBe(COLORS['anime-light'].primary);
    expect(style.width, `描边应是 2px，实际：${style.width}`).toBe('2px');
  });
});

test.describe('判定页底部吸附的主操作', () => {
  test('下一题固定在视口底部，末题换成「查看结果」', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const words = await deckWords(page, 2);
    const first = await deckEntry(page, words[0]);
    const second = await deckEntry(page, words[1]);
    const session: StoredSession = {
      phase: 'quiz', total: 2, firstOk: 0, Q: [[words[0], 0], [words[1], 0]], missed: [], last: null, lr: null,
    };
    await seedV2Part(page, { stats: null, fsrs: null, session });
    await reloadApp(page);
    await submitAnswer(page, first.a[0]);

    const nav = page.locator('#app .answer > .nav');
    await expect(nav, '判定页的主操作栏应吸附在底部').toHaveCSS('position', 'sticky');
    await expect(nav.locator('[data-act="next"]'), '非末题应写「下一题 · Enter」')
      .toContainText('下一题');
    await expect(nav.locator('[data-act="next"] kbd'), '键位提示仍应可见').toHaveText('Enter');

    // 滚到顶也仍钉在视口底：主操作不必滚动才能点到
    await page.evaluate(() => window.scrollTo(0, 0));
    const pinned = await nav.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: window.innerHeight };
    });
    expect(pinned.top, `主操作栏应在视口内：${JSON.stringify(pinned)}`).toBeGreaterThanOrEqual(0);
    expect(pinned.bottom, `主操作栏应贴在视口底部：${JSON.stringify(pinned)}`)
      .toBeLessThanOrEqual(pinned.height + 1);

    await page.locator('[data-act="next"]').click();
    await submitAnswer(page, second.a[0]);
    await expect(
      page.locator('#app .answer > .nav [data-act="next"]'),
      '最后一题的主操作应换成「查看结果」',
    ).toContainText('查看结果');
  });

  test('练习判定页只有主操作，自由挑战保留「结束挑战」次操作', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await openVerdictFor(page, word, WRONG_READING);
    // 练习判定页只有一个主操作按钮
    await expect(page.locator('#app .answer > .nav .btn')).toHaveCount(1);

    // 自由挑战判定页沿用既有契约：主操作之外还有「结束挑战」
    await startChallenge(page);
    await submitAnswer(page, WRONG_READING);
    const nav = page.locator('#app .answer > .nav');
    await expect(nav.locator('[data-act="next"]'), '挑战判定页仍有主操作').toBeVisible();
    await expect(nav.locator('[data-act="ch-end"]'), '挑战判定页保留「结束挑战」').toBeVisible();
    await expect(nav.locator('[data-act="next"]'), '挑战主操作仍是「下一题」')
      .toContainText('下一题');
  });
});
