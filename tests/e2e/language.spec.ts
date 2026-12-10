import { test, expect, type Page } from '@playwright/test';
import {
  openApp,
  appearanceButton,
  openAppearanceMenu,
  segOption,
  setLanguage,
  uiStrings,
  cjkStrings,
  tally,
  settings,
  readStored,
  STORAGE,
  v2Session,
  v2Stats,
} from './helpers/app';
import {
  currentHeadword,
  deckEntry,
  dropCurrent,
  expectDone,
  expectQuiz,
  missedWords,
  mutateWordData,
  nextCard,
  progress,
  reloadApp,
  startRound,
  submitAnswer,
  verdict,
  WRONG_READING,
} from './helpers/quiz';

test.describe('语言开关', () => {
  test('界面语言在「外观与语言」菜单里直接选，中英各一项且当前项选中', async ({ page }) => {
    await openApp(page);
    await openAppearanceMenu(page);

    // 界面语言组里正好两枚选项，中文当前选中
    const options = page.locator('#appearance-menu [data-lang-toggle]');
    await expect(options, '界面语言组应有两枚选项').toHaveCount(2);
    await expect(options.nth(0), '第一项应是中文').toHaveText('中文');
    await expect(options.nth(1), '第二项应是 English').toHaveText('English');
    await expect(options.nth(0), '中文态应选中中文').toHaveAttribute('aria-checked', 'true');
    await expect(options.nth(1), '中文态不该选中 English').toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

    // 直接选 English：一步到位，不是点一下循环
    await segOption(page, 'lang', 'en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    await expect(page).toHaveTitle('Kaishi Reading Practice');

    // 再打开菜单：English 选中、中文未选中，按钮名也是英文
    await openAppearanceMenu(page);
    await expect(segOption(page, 'lang', 'en')).toHaveAttribute('aria-checked', 'true');
    await expect(segOption(page, 'lang', 'zh')).toHaveAttribute('aria-checked', 'false');
    await expect(appearanceButton(page), '按钮名应跟随界面语言').toHaveText(
      'Appearance and language',
    );

    // 直接选回中文
    await segOption(page, 'lang', 'zh').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
    await expect(page).toHaveTitle('Kaishi 读音练习');
  });

  test('语言选项在英文界面下仍写「中文」，不随界面语言翻译自身', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');
    await openAppearanceMenu(page);
    // 语言名用各自的写法：中文在英文界面里仍是「中文」，English 仍是 English
    await expect(page.locator('#appearance-menu [data-lang-toggle="zh"]')).toHaveText('中文');
    await expect(page.locator('#appearance-menu [data-lang-toggle="en"]')).toHaveText('English');
  });

  test('英文模式下首页、设置、提示、页脚与累计行全部英文', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');

    const texts = [
      ...(await uiStrings(page, '#app')),
      ...(await uiStrings(page, '#tally')),
      ...(await uiStrings(page, '#sub')),
      ...(await uiStrings(page, '#title')),
      ...(await uiStrings(page, '.foot')),
    ];
    expect(cjkStrings(texts), `英文模式下不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);

    await expect(page.getByLabel(/Only words that contain kanji/)).toBeChecked();
    await expect(page.getByLabel(/At most 3 readings/)).toBeChecked();
    await expect(page.getByLabel(/Of at most 4 characters/)).toBeChecked();
    await expect(page.getByLabel(/Read the readings and example sentences aloud/)).toBeChecked();
    await expect(page.getByRole('button', { name: 'Start · 20 questions' })).toBeEnabled();
    await expect(tally(page)).toHaveText('Not started');
  });

  test('英文模式下答题页全部英文，词头与读音仍是日语原文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);
    const headword = await currentHeadword(page);

    await setLanguage(page, 'en');

    await expectQuiz(page);
    expect(await currentHeadword(page), '词头应保持日语原文').toBe(headword);
    await expect(page.locator('#app h2.head')).toHaveAttribute('lang', 'ja');
    expect(await progress(page)).toEqual({ done: 0, total: 10, remaining: 10 });
    await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skip (type s)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to settings (progress is kept)' })).toBeVisible();
    await expect(page.locator('#in')).toHaveAttribute('aria-label', 'Reading');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `答题页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('英文模式答案页用牌组里的英文释义与例句译文，词头、读音、例句保持日语', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await startRound(page);

    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    const english = entry.e![0];
    expect(english.meaning, '真实牌组应带有英文释义').toBeTruthy();

    await submitAnswer(page, entry.a[0]);

    expect((await verdict(page)).kind).toBe('ok');
    expect((await verdict(page)).title).toBe('Correct');

    await expect(page.locator('#app .mean').first(), '释义应来自牌组的英文字段').toHaveText(english.meaning);
    await expect(page.locator('#app .kana').first(), '读音保持日语原文').toHaveAttribute('lang', 'ja');
    await expect(page.locator('#app .sent').first(), '例句保持日语原文').toHaveAttribute('lang', 'ja');
    await expect(page.locator('#app .sent-zh').first()).toHaveText(english.sentenceMeaning);
    await expect(page.locator('#app .verdict-meta .meta').first(), '释义条数应使用英文单复数').toHaveText(
      entry.r.length === 1 ? '1 sense' : `${entry.r.length} senses`,
    );

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `答案页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('缺少英文内容时显示占位符 —，不回退中文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await startRound(page);

    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    // 模拟「该词条没有英文数据」：清掉它的英文义项后再作答
    //（词条数据现在按分片提供：分片、全量词表与页面词条对象三处都改）
    await mutateWordData(page, word, 'entry.e = [];');

    await submitAnswer(page, entry.a[0]);

    await expect(page.locator('#app .mean').first(), '缺少英文释义时应显示占位符').toHaveText('—');
    await expect(page.locator('#app .note').first(), '缺少英文备注时应显示占位符').toHaveText('—');
    await expect(page.locator('#app .sent-zh').first(), '缺少例句译文时应显示占位符').toHaveText('—');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `缺少英文时不应回退中文：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('英文模式词头优先用英文牌组的词形，中文模式用中文词形', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    // 用一个既不等于中文词形、也不像日语的标记，区分「读了 ew」与「读了 w」。
    // 答题页读的是轻量索引词条（modules/deck.js 的 DECK），变异就落在这里。
    await page.evaluate(async (w) => {
      const { DECK } = (await import(new URL('assets/modules/deck.js', document.baseURI).href)) as {
        DECK: { w: string; ew?: string }[];
      };
      DECK.find((d) => d.w === w)!.ew = 'EW-MARKER';
    }, word);

    await setLanguage(page, 'en');
    await expectQuiz(page);
    await expect(page.locator('#app h2.head').first(), '英文模式应显示英文牌组的词形').toHaveText(
      'EW-MARKER',
    );

    await setLanguage(page, 'zh');
    await expect(page.locator('#app h2.head').first(), '中文模式应显示中文词形').toHaveText(word);
  });

  test('英文模式例句用英文牌组的例句，中文模式用中文原句', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    expect(entry.e?.length, '真实牌组应带有英文义项').toBeTruthy();

    await mutateWordData(
      page,
      word,
      'entry.r[0][4] = "中文原句マーカー";\nentry.e[0].sentence = "英文例句マーカー";',
    );

    await submitAnswer(page, entry.a[0]);
    await expect(page.locator('#app .sent').first(), '中文模式应显示中文原句').toHaveText(
      '中文原句マーカー',
    );

    await setLanguage(page, 'en');
    await expect(page.locator('#app .sent').first(), '英文模式应显示英文牌组的例句').toHaveText(
      '英文例句マーカー',
    );
  });

  test('英文模式结算页全部英文，错词释义用英文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await setLanguage(page, 'en');
    await startRound(page);

    const wrongWord = await currentHeadword(page);
    const english = (await deckEntry(page, wrongWord)).e![0];
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    for (let guard = 0; guard < 3 && (await page.locator('#qf').count()) > 0; guard += 1) {
      await dropCurrent(page);
    }

    await expectDone(page);
    await expect(page.locator('#app .lede').first()).toHaveText('3 questions, 0 correct on the first try.');
    await expect(page.locator('#app .done-missed-title')).toHaveText('Words to review · 1');
    expect(await missedWords(page)).toEqual([wrongWord]);
    await expect(page.locator('#app .done-mean').first(), '错词的释义应来自英文字段').toHaveText(
      english.meaning,
    );
    await expect(page.getByRole('button', { name: 'Practice again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to settings' })).toBeVisible();
    await expect(tally(page)).toHaveText('1 answered · 0% correct');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `结算页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });
});

const stored = async (page: Page) => ({
  settings: await readStored(page, STORAGE.settings),
  stats: await v2Stats(page),
  session: await v2Session(page),
});

test.describe('切换语言不影响正在进行的状态', () => {
  test('切换语言保留当前题目、已输入内容、进度、会话与统计', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);

    const first = await currentHeadword(page);
    const reading = (await deckEntry(page, first)).a[0];
    await submitAnswer(page, reading);
    await nextCard(page);

    const current = await currentHeadword(page);
    const before = await stored(page);
    await page.locator('#in').fill('わた');

    await setLanguage(page, 'en');

    await expectQuiz(page);
    expect(await currentHeadword(page), '切换语言不应换题').toBe(current);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });
    await expect(page.locator('#in'), '切换语言不应清空正在输入的内容').toHaveValue('わた');
    expect(await stored(page), '切换语言不应改写设置、统计与会话').toEqual(before);

    await setLanguage(page, 'zh');

    expect(await currentHeadword(page)).toBe(current);
    expect(await stored(page)).toEqual(before);
  });

  test('切换语言不会重新触发朗读，答案视图仍显示同一题的判定', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { spoken: number; played: number };
      w.spoken = 0;
      w.played = 0;
      const speak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
        w.spoken += 1;
        return speak(u);
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
        w.played += 1;
        return play.call(this);
      };
    });

    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind).toBe('bad');

    const before = await page.evaluate(() => {
      const w = window as unknown as { spoken: number; played: number };
      return { spoken: w.spoken, played: w.played };
    });

    await setLanguage(page, 'en');
    await page.waitForTimeout(400);

    const after = await page.evaluate(() => {
      const w = window as unknown as { spoken: number; played: number };
      return { spoken: w.spoken, played: w.played };
    });
    expect(after, '切换语言不应开始新的朗读').toEqual(before);

    const result = await verdict(page);
    expect(result.kind, '答案视图应仍是同一题的判定').toBe('bad');
    expect(await currentHeadword(page), '答案视图的词头应是同一题').toBe(word);
  });
});

test.describe('语言选择的记忆', () => {
  test('选择会写入 localStorage，刷新后保持英文', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');
    expect(await readStored<string>(page, STORAGE.language)).toBe('en');

    await reloadApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    await openAppearanceMenu(page);
    await expect(
      segOption(page, 'lang', 'en'),
      '刷新后英文选项应选中',
    ).toHaveAttribute('aria-checked', 'true');
    await expect(appearanceButton(page), '刷新后按钮名应是英文').toHaveText(
      'Appearance and language',
    );
  });

  test('预置英文后再切回中文，刷新后保持中文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.language]: 'en' } });
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();

    await setLanguage(page, 'zh');
    await reloadApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
  });
});

test.describe('测试辅助函数', () => {
  test('uiStrings 对不存在的根选择器抛错，而不是静默返回空数组', async ({ page }) => {
    await openApp(page);
    await expect(uiStrings(page, '#missing-root')).rejects.toThrow(/找不到根元素/);
  });
});
