import './setup';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { explainPronunciationWithAI } from '../src/services/aiService';
import { aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';

const originalFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await AsyncStorage.clear();
  await clearTestAiHub();
});

it('repairs an overlong short pronunciation once instead of cutting off a sound instruction', async () => {
  configureTestAiHub();
  let calls = 0;
  const short = '**thanks → сэ́нкс**\nПервый звук похож на «с», но кончик языка слегка высунь между зубами.';
  globalThis.fetch = async (_, init) => {
    calls++;
    const prompt = aiHubPrompt(init);
    if (calls === 2) assert.match(prompt, /ИСПРАВЬ ПРЕДЫДУЩИЙ ОТВЕТ:.*ответ слишком длинный/);
    return aiHubReply(calls === 1 ? 'длинное объяснение '.repeat(40) : short);
  };
  assert.equal(await explainPronunciationWithAI('thanks', 'Английский', 'спасибо'), short);
  assert.equal(calls, 2);
});

it('preserves a detailed explanation longer than the short limit', async () => {
  configureTestAiHub();
  let calls = 0;
  const detailed = 'Подробное объяснение '.repeat(40).trim();
  globalThis.fetch = async () => { calls++; return aiHubReply(detailed); };
  assert.equal(await explainPronunciationWithAI('thanks', 'Английский', 'спасибо', undefined, 'detailed'), detailed);
  assert.equal(calls, 1);
});

it('rewrites conversational filler in detailed pronunciation while preserving the original explanation as context', async () => {
  configureTestAiHub();
  const verbose = 'Привет! С удовольствием помогу тебе разобраться.\n\nДавай разберём по звукам, чтобы звучало максимально естественно.\n\n**thanks** — [θæŋks].\nПервый звук произносится с языком между зубами.';
  const edited = '**thanks** — [θæŋks].\n- **Звуки:** для первого звука помести кончик языка между зубами и выдохни без голоса.';
  const prompts: string[] = [];
  globalThis.fetch = async (_, init) => {
    prompts.push(aiHubPrompt(init));
    return aiHubReply(prompts.length === 1 ? verbose : edited);
  };
  assert.equal(await explainPronunciationWithAI('thanks', 'English', 'спасибо', undefined, 'detailed'), edited);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[1].includes(verbose));
  assert.match(prompts[1], /убери приветствие, вступление и разговорные связки/);
  assert.match(prompts[0], /Не считай количество слов и букв/);
});

it('bounds detailed pronunciation without applying the short-mode limit or truncating text', async () => {
  configureTestAiHub();
  let calls = 0;
  const edited = '**word** — [wɜːd].\n- **Звуки:** объяснение артикуляции.';
  globalThis.fetch = async (_, init) => {
    calls++;
    if (calls === 2) assert.match(aiHubPrompt(init), /ответ слишком длинный: не более 180 слов/);
    return aiHubReply(calls === 1 ? 'лишние подробности '.repeat(100) : edited);
  };
  assert.equal(await explainPronunciationWithAI('word', 'English', 'слово', undefined, 'detailed'), edited);
  assert.equal(calls, 2);
});

it('does not mistake a greeting in the word translation for conversational filler', async () => {
  configureTestAiHub();
  let calls = 0;
  const explanation = '**salut** («привет») — [saly].\n- Конечная t не читается.';
  globalThis.fetch = async () => { calls++; return aiHubReply(explanation); };
  assert.equal(await explainPronunciationWithAI('salut', 'Français', 'привет', undefined, 'detailed'), explanation);
  assert.equal(calls, 1);
});

it('cancels a pronunciation request without starting a repair request', async () => {
  configureTestAiHub();
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      controller.abort();
    });
  };
  await assert.rejects(explainPronunciationWithAI('cancel-pronunciation-test', 'Английский', 'отмена', controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

it('repairs Kazakh short pronunciation that keeps non-Russian letters, duplicates a letter, or compares with Ukrainian', async () => {
  configureTestAiHub();
  const buggy = '**жұмыртқа → жұмыртқа́**\nБуквы «ұ» и «ұ» звучат как нечто среднее между русскими «у» и «ы». Звук «қ» похож на твердое украинское «г».';
  const fixed = '**жұмыртқа → жумыртка́**\nОбе «ұ» произнеси очень коротко — между русскими «у» и «ы». Звук «қ» — твёрдый глубокий «к» у самого корня языка.';
  const prompts: string[] = [];
  globalThis.fetch = async (_, init) => {
    prompts.push(aiHubPrompt(init));
    return aiHubReply(prompts.length === 1 ? buggy : fixed);
  };
  assert.equal(await explainPronunciationWithAI('жұмыртқа', 'Қазақша', 'яйцо', undefined, 'short'), fixed);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /ФОНЕТИЧЕСКИЙ ПРОФИЛЬ \(КАЗАХСКИЙ\)/);
  assert.match(prompts[1], /убери сравнения со сторонними языками/);
  assert.match(prompts[1], /не повторяй одну и ту же букву дважды/);
  assert.match(prompts[1], /справа от стрелки «→» запиши произношение только русскими буквами/);
});

it('repairs detailed pronunciation that compares Kazakh sounds with Arabic or uses Arabic script', async () => {
  configureTestAiHub();
  const buggy = '**жұмыртқа** — [ʒʊmɤrtˈqɑ].\n- **Звуки:** Қ [q] — глухой увулярный звук (как арабский قاف).';
  const fixed = '**жұмыртқа** — [ʒʊmɤrtˈqɑ].\n- **Звуки:** Қ [q] — глухой увулярный звук, образуется глубже русского «к» у края мягкого нёба.';
  const prompts: string[] = [];
  globalThis.fetch = async (_, init) => {
    prompts.push(aiHubPrompt(init));
    return aiHubReply(prompts.length === 1 ? buggy : fixed);
  };
  assert.equal(await explainPronunciationWithAI('жұмыртқа', 'Қазақша', 'яйцо', undefined, 'detailed'), fixed);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /убери сравнения со сторонними языками/);
});
