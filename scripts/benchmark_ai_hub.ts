/**
 * Reproducible AI Hub benchmark & quality evaluation script for Papanda Language.
 *
 * Usage:
 *   npx tsx scripts/benchmark_ai_hub.ts --mode=mock
 *   EXPO_PUBLIC_AI_HUB_URL=https://<your-gateway>/v1 \
 *   PAPANDA_TEST_AI_HUB_TOKEN=fg_cloud_... \
 *   npx tsx scripts/benchmark_ai_hub.ts --mode=live
 */
import '../tests/setup';
import {
  clearAiHubUsageHistory,
  fetchAiHubQuota,
  getAiHubUsageHistory,
} from '../src/services/aiHubClient';
import { explainPronunciationWithAI, explainSentenceWithAI } from '../src/services/aiService';
import { discussSentence } from '../src/services/sentenceDiscussion';
import { explainStructuredWordForm, explainWordForm } from '../src/services/wordFormExplanation';
import { translateSentenceWord } from '../src/services/sentenceWordTranslation';
import { auditWordTranslations } from '../src/services/wordAuditService';
import { analyzeStatisticsWithAi } from '../src/services/statisticsAiService';
import { orchestrateCorpusLookup } from '../src/services/corpusOrchestrator';

type Mode = 'mock' | 'live';

interface BenchmarkCase {
  id: string;
  fn: string;
  modelProfile: 'ai-text' | 'ai-fast';
  run: () => Promise<string>;
  validate: (output: string) => {
    grammatical: boolean;
    semantic: boolean;
    methodology: boolean;
    completeness: boolean;
    format: boolean;
  };
}

const args = process.argv.slice(2);
const modeArg = args.find(a => a.startsWith('--mode='))?.split('=')[1];
const mode: Mode = modeArg === 'live' ? 'live' : 'mock';

function installLocalMockFetch() {
  process.env.EXPO_PUBLIC_AI_HUB_URL = 'https://mock-ai-hub.local/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'fg_cloud_mock_benchmark';

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/guard/quota')) {
      return Response.json({ app: { daily_token_limit: 400000, used_today_tokens: 0, remaining_app_tokens: 400000 } });
    }
    if (url.includes('datasets-server.huggingface.co')) {
      return new Response('offline', { status: 503 });
    }
    const body = JSON.parse(String(init?.body || '{}'));
    const taskName = String(body.prompt_cache_key || body.model || '');
    let text = '[MOCK] Ответ сформирован в режиме технической имитации.';

    if (String(body.input).includes('target')) {
      text = JSON.stringify({ needsCorpus: true, query: 'Ботагөз', reason: 'Проверка употребления в корпусе' });
    } else if (body.text?.format?.type === 'json_schema' || body.text?.format?.type === 'json_object' || String(body.instructions || '').includes('JSON')) {
      if (String(body.input).includes('isValid') || String(body.input).includes('Критерии проверки')) {
        text = JSON.stringify({ isValid: true, issues: [] });
      } else if (String(body.input).includes('заполненные_переводы')) {
        text = JSON.stringify({ ru: 'шариковая ручка', de: 'Stift', es: 'bolígrafo', it: 'penna', fr: 'stylo', la: 'calamus' });
      } else {
        text = JSON.stringify({
          translation: 'читал',
          analyses: [{ lemma: 'оқу', words: [[{ text: 'оқы', label: 'основа', meaning: 'читать' }, { text: 'ды', label: 'прош. вр.', meaning: '3 л. ед. ч.' }]], meaning: 'читал' }],
          choice: 'Очевидный глагол прошедшего времени',
          alternative: '',
          uncertainty: '',
        });
      }
    } else if (taskName.includes('pronunciation-short')) {
      text = 'кітап → кита́п\nУдарение падает на последний слог, к мягче перед і.';
    } else if (taskName.includes('explain-sentence')) {
      text = '**Основа предложения**\nСказуемое: оқиды (переходное настоящее/будущее время). Подлежащее: Бала. Дополнение: кітап.';
    } else if (taskName.includes('discuss')) {
      text = 'Сказуемое **оқиды** стоит в конце по схеме SOV; основа **оқы-** + аффикс **-иды**.';
    } else if (taskName.includes('wordform-short')) {
      text = '• Словарная форма: read (глагол) — читать.\n• Форма в предложении: настоящее время, 3-е лицо ед. ч.';
    } else {
      text = '1. **Словарный запас**: стабильный прогресс.\n2. **Синтаксис**: уверенное выделение сказуемого.\n3. **План**: 15 карточек в день.';
    }

    const inTok = Math.max(40, Math.ceil((String(body.input || '').length + String(body.instructions || '').length) / 4));
    const outTok = Math.max(20, Math.ceil(text.length / 4));
    return Response.json({
      id: `resp_mock_${Date.now()}`,
      object: 'response',
      model: body.model === 'ai-fast' ? 'gpt-5.4-nano-2026-03-17' : 'gpt-5.4-mini-2026-03-17',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
      usage: {
        input_tokens: inTok,
        output_tokens: outTok,
        total_tokens: inTok + outTok,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    });
  };
}

const CASES: BenchmarkCase[] = [
  {
    id: 'explain-kz-summary',
    fn: 'explainSentenceWithAI',
    modelProfile: 'ai-text',
    run: () => explainSentenceWithAI('Бала кітап оқиды.', 'Қазақша', 'Ребёнок читает книгу.', undefined, undefined, 'summary'),
    validate: out => ({
      grammatical: /оқиды|сказуем/i.test(out),
      semantic: /чита|книг|реб/i.test(out) || out.length > 20,
      methodology: /сказуем/i.test(out) && !/\|.*\|/.test(out),
      completeness: out.trim().length >= 30,
      format: !/<\/?(table|tr|td|div|span)\b/i.test(out),
    }),
  },
  {
    id: 'discuss-sentence-kz',
    fn: 'discussSentence',
    modelProfile: 'ai-text',
    run: () => discussSentence(
      { sentence: 'Бала кітап оқиды.', language: 'Қазақша', translation: 'Ребёнок читает книгу.', tokens: [], explanation: 'Основа: оқиды.' },
      [],
      'Почему сказуемое стоит в конце?',
    ),
    validate: out => ({
      grammatical: /оқиды|SOV|поряд/i.test(out),
      semantic: out.trim().length > 20,
      methodology: !/\|.*\|/.test(out),
      completeness: out.trim().length >= 25,
      format: !/<\/?(table|div)\b/i.test(out),
    }),
  },
  {
    id: 'structured-wordform-kz',
    fn: 'explainStructuredWordForm',
    modelProfile: 'ai-text',
    run: async () => JSON.stringify(await explainStructuredWordForm({
      language: 'kz',
      sentence: 'Ол маған сирек кездесетін кітап берді.',
      token: { text: 'кездесетін', label: 'Participle', role: 'Attribute', translation: '', is_in_my_dict: false },
    })),
    validate: out => {
      try {
        const parsed = JSON.parse(out);
        return {
          grammatical: Array.isArray(parsed.readings) || Array.isArray(parsed.analyses),
          semantic: Boolean(parsed.translation),
          methodology: true,
          completeness: out.length > 30,
          format: true,
        };
      } catch {
        return { grammatical: false, semantic: false, methodology: false, completeness: false, format: false };
      }
    },
  },
  {
    id: 'wordform-short-en',
    fn: 'explainWordForm',
    modelProfile: 'ai-fast',
    run: () => explainWordForm({
      language: 'en',
      sentence: 'She reads books.',
      token: { text: 'reads', label: 'Verb', role: 'Predicate', translation: 'читает', dictionary_form: 'read', is_in_my_dict: false },
    }),
    validate: out => ({
      grammatical: /read/i.test(out),
      semantic: /чита/i.test(out),
      methodology: /•/.test(out),
      completeness: out.trim().length >= 25,
      format: !/\|.*\|/.test(out),
    }),
  },
  {
    id: 'pronunciation-kz-short',
    fn: 'explainPronunciationWithAI',
    modelProfile: 'ai-fast',
    run: () => explainPronunciationWithAI('кітап', 'Қазақша', 'книга', undefined, 'short'),
    validate: out => ({
      grammatical: /→/.test(out),
      semantic: out.trim().length > 10,
      methodology: !/украинск|арабск/i.test(out),
      completeness: out.trim().split(/\s+/).length <= 60,
      format: /→/.test(out),
    }),
  },
  {
    id: 'translate-sentence-word',
    fn: 'translateSentenceWord',
    modelProfile: 'ai-fast',
    run: async () => JSON.stringify(await translateSentenceWord(
      { text: 'шариковая', label: 'Noun', role: 'Object', translation: 'шариковая ручка', is_in_my_dict: false },
      'ballpoint pen',
      'en',
      'I bought a ballpoint pen.',
      { kz: 'қалам' },
    )),
    validate: out => {
      try {
        const parsed = JSON.parse(out);
        return {
          grammatical: typeof parsed.de === 'string',
          semantic: typeof parsed.es === 'string',
          methodology: true,
          completeness: Object.keys(parsed).length >= 5,
          format: true,
        };
      } catch {
        return { grammatical: false, semantic: false, methodology: false, completeness: false, format: false };
      }
    },
  },
  {
    id: 'audit-word-translations',
    fn: 'auditWordTranslations',
    modelProfile: 'ai-fast',
    run: async () => JSON.stringify(await auditWordTranslations(
      { word: 'book', eng: 'book', ru: 'книга', count: 0, is_learned: 0, translations: { en: 'book', kz: 'кітап' } },
      ['en', 'kz'],
      undefined,
      true,
    )),
    validate: out => {
      try {
        const parsed = JSON.parse(out);
        return {
          grammatical: parsed.status === 'verified' || parsed.status === 'flagged',
          semantic: Array.isArray(parsed.issues),
          methodology: true,
          completeness: true,
          format: true,
        };
      } catch {
        return { grammatical: false, semantic: false, methodology: false, completeness: false, format: false };
      }
    },
  },
  {
    id: 'analyze-statistics',
    fn: 'analyzeStatisticsWithAi',
    modelProfile: 'ai-fast',
    run: () => analyzeStatisticsWithAi({
      summary: {
        totalWords: 120, seenWords: 80, learnedWords: 35, showsToday: 12,
      },
      activity: { totalShows14Days: 140, activeDays: 7 },
      languages: [{ code: 'kz', label: 'Қазақша', knownWords: 15 }],
      repetition: { unseenWords: 40, buckets: [{ label: '1-3', count: 30 }] },
      imw: { overall: 3.3, byLanguage: [{ code: 'kz', label: 'Қазақша', score: 2.1 }] },
    }),
    validate: out => ({
      grammatical: out.trim().length > 30,
      semantic: /словар|синтакс|план|прогресс/i.test(out),
      methodology: true,
      completeness: out.trim().length >= 40,
      format: !/<\/?(table|div)\b/i.test(out),
    }),
  },
  {
    id: 'corpus-orchestrator',
    fn: 'orchestrateCorpusLookup',
    modelProfile: 'ai-fast',
    run: async () => JSON.stringify(await orchestrateCorpusLookup('Ботагөз соның қолында тұрып')),
    validate: out => {
      try {
        const parsed = JSON.parse(out);
        return {
          grammatical: typeof parsed.plan?.needsCorpus === 'boolean',
          semantic: Array.isArray(parsed.examples),
          methodology: true,
          completeness: true,
          format: true,
        };
      } catch {
        return { grammatical: false, semantic: false, methodology: false, completeness: false, format: false };
      }
    },
  },
];

async function main() {
  if (mode === 'mock') {
    installLocalMockFetch();
  } else if (!process.env.PAPANDA_TEST_AI_HUB_TOKEN) {
    throw new Error('For --mode=live, set PAPANDA_TEST_AI_HUB_TOKEN and EXPO_PUBLIC_AI_HUB_URL.');
  }

  console.log(`Running Papanda AI Hub benchmark in ${mode.toUpperCase()} mode...`);
  if (mode === 'live') {
    const quota = await fetchAiHubQuota();
    console.log('Initial AI Hub quota:', JSON.stringify(quota.app));
  }

  const results = [];
  for (const testCase of CASES) {
    clearAiHubUsageHistory();
    const start = Date.now();
    const output = await testCase.run();
    const latencyMs = Date.now() - start;
    const checks = testCase.validate(output);
    const usage = getAiHubUsageHistory();
    const totalTokens = usage.reduce((sum, u) => sum + u.totalTokens, 0);
    results.push({
      id: testCase.id,
      fn: testCase.fn,
      profile: testCase.modelProfile,
      latencyMs,
      totalTokens,
      ...checks,
      passed: Object.values(checks).every(Boolean),
    });
  }

  console.table(results);
  const failed = results.filter(r => !r.passed);
  if (failed.length) {
    console.error(`Benchmark failed ${failed.length} case(s).`);
    process.exitCode = 1;
  } else {
    console.log(`All ${results.length} benchmark cases passed (${mode} mode).`);
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
