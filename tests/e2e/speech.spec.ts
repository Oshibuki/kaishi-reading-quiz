import { expect, test, type Page } from '@playwright/test';
import { openApp, STORAGE, setLanguage, settings } from './helpers/app';
import { answerCorrectly, startRound, submitAnswer } from './helpers/quiz';

/**
 * 朗读用例：例句没有录音，只能靠系统语音合成（`say()`）。
 *
 * 无头 Chromium 里没有真实语音，这里用 addInitScript 替换 `getVoices()` 与
 * `speak()`：前者模拟「设备装了哪些语言的语音」，后者记录每次朗读的
 * utterance（lang / voice），并异步触发 onend 让 `say()` 的 Promise 结束。
 */

/** 一次朗读的记录：utterance 的 lang 与所选 voice 的 lang。 */
export type Spoken = { text: string; lang: string; voiceLang: string | null };

/** 页面脚本运行前替换语音接口：`langs` 是设备「已安装」的语音语言列表。 */
async function stubVoices(page: Page, langs: string[]): Promise<void> {
  await page.addInitScript((langs: string[]) => {
    const w = window as unknown as { __kaishiVoices: { lang: string }[]; __spoken: Spoken[] };
    w.__kaishiVoices = langs.map((lang) => ({ lang }));
    w.__spoken = [];
    window.speechSynthesis.getVoices = () => w.__kaishiVoices;
    // 真实 SpeechSynthesisVoice 只能由浏览器构造：替身构造函数让 voice 赋值不校验类型
    window.SpeechSynthesisUtterance = class {
      text: string;
      constructor(text: string) { this.text = text; }
    } as unknown as typeof SpeechSynthesisUtterance;
    window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
      const voice = u.voice as { lang?: string } | null;
      w.__spoken.push({
        text: u.text,
        lang: u.lang,
        voiceLang: voice ? voice.lang ?? null : null,
      });
      setTimeout(() => u.onend && u.onend(), 0);
    };
    // 无头环境放不出声音：让录音播放直接失败，逼出 say() 的 TTS 兜底路径
    HTMLMediaElement.prototype.play = function () {
      return Promise.reject(new Error('test: no audio output'));
    };
  }, langs);
}

/** 已发生的全部朗读记录。 */
async function spoken(page: Page): Promise<Spoken[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __spoken: Spoken[] };
    return w.__spoken;
  });
}

/**
 * 连答几题直到出现一次目标语言的朗读。
 *
 * 并非每个词的首个义项都有例句（英文模式还可能缺英文例句），用例不赌
 * 第一题一定有：答对后看有没有目标语言的朗读，没有就看下一题。
 */
async function answerUntilSpoken(page: Page, lang: string, tries = 5): Promise<Spoken[]> {
  for (let i = 0; i < tries; i++) {
    await answerCorrectly(page);
    await page.waitForTimeout(600);
    const list = await spoken(page);
    if (list.some((s) => s.lang === lang)) return list;
    if (i < tries - 1) await page.locator('[data-act="next"]').click();
  }
  throw new Error(`连答 ${tries} 题都没有出现 lang=${lang} 的朗读`);
}

test.describe('朗读的语音选择', () => {
  test('设备没有日语语音时，首页给出提示而不是静默按中文朗读', async ({ page }) => {
    await stubVoices(page, ['zh-CN']);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    await expect(
      page.locator('[data-tts-hint]'),
      '设备装了语音但没有日语语音时，首页应提示例句会按默认语音朗读',
    ).toBeVisible();
  });

  test('语音表未就绪时，朗读等语音表就绪后再用日语语音', async ({ page }) => {
    // 模拟安卓：朗读发起时 getVoices() 还是空的，voiceschanged 随后才把语音送进来
    await stubVoices(page, []);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: true }) } });

    await startRound(page);
    // 提交后朗读随即发起：此刻语音表仍为空
    await submitAnswer(page, 'ちがうよみ');
    await page.evaluate(() => {
      const w = window as unknown as { __kaishiVoices: { lang: string }[] };
      w.__kaishiVoices.push({ lang: 'ja-JP' });
      window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    await page.waitForTimeout(800);

    const spokenList = await spoken(page);
    expect(spokenList.length, '应至少朗读读音或例句一次').toBeGreaterThan(0);
    expect(spokenList[0].lang, `朗读应标记为日语：${JSON.stringify(spokenList)}`).toBe('ja-JP');
    expect(
      spokenList[0].voiceLang,
      '语音表就绪后应显式选用日语语音，而不是发起时就用默认语音（中文设备会按中文读）',
    ).toBe('ja-JP');
  });

  test('英文模式的例句按英文语音朗读，而不是日语语音', async ({ page }) => {
    await stubVoices(page, ['ja-JP', 'en-US']);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: true }) } });
    await setLanguage(page, 'en');

    await startRound(page);
    const spokenList = await answerUntilSpoken(page, 'en-US');

    const sentence = spokenList.find((s) => s.lang === 'en-US');
    expect(sentence, `英文例句应标记为英语，实际：${JSON.stringify(spokenList)}`).toBeDefined();
    expect(sentence!.voiceLang, '英语语音已装好时应显式选用它').toBe('en-US');
  });
});
