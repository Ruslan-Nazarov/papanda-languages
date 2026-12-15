// Run from papanda-app with node --require tsx/cjs scripts/benchmark_sentence_analysis.cjs
// Offline only. The same harness can run against the ENG-02A tree.
const { existsSync, readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const seed = [...require('../src/data/sentences.json'), ...require('../src/data/offlineSentences.json')];
const { localWordForm } = require('../src/services/wordFormGrammar');
const { planSentenceBatch } = require('../src/services/sentenceCurriculum');
const prompts = require('../src/services/sentencePrompts');
const quality = require('../src/services/sentenceQuality');
const { tokensMatchSentence } = require('../src/utils/sentenceValidation');
const hybrid = existsSync('src/services/sentenceAnalysis.ts') && require('../src/services/sentenceAnalysis');
const cards = seed.filter(s => s.language === 'Қазақша');
const digest = object => createHash('sha256').update(JSON.stringify(object)).digest('hex').slice(0, 16);
console.log('schemas', digest([prompts.DRAFT_ARRAY_SCHEMA, prompts.SENTENCE_ARRAY_SCHEMA, quality.QUALITY_VERDICT_SCHEMA]));
for (const code of ['kz', 'en', 'de', 'es', 'fr', 'it', 'la']) {
  const task = planSentenceBatch(1, false, 'independent', code);
  const card = seed.find(s => s.id === (code === 'kz' ? 'kz_4' : code + '_1')) ?? seed.find(s => s.id === 'offline_' + code + '_1');

  const draft = { taskId: 'task-1', sentence: card.sentence };
  const strings = [
    prompts.buildSentenceGenerationPrompt(code, [], 1, [], undefined, task),
    prompts.buildSentenceAnnotationPrompt(code, task, [draft]),
    quality.buildSentenceQualityPrompt(code, task, [{ ...card, generationTaskId: draft.taskId }], []),
  ].map(s => s.replace(/\r\n/g, '\n').trim());
  console.log(code, strings.map(s => s.length), digest(strings));
}
function measure(kind) {
  let covered = 0, multiple = 0, competing = 0, total = 0, aligned = 0;
  const start = performance.now();
  for (const { id, sentence, words, syntaxLinks } of cards) {
    const pre = kind.endsWith('pre');
    const analysis = kind.startsWith('hybrid') && hybrid.analyzeSentence({ taskId: id, sentence }, pre ? undefined : { words, syntaxLinks });
    if (analysis ? analysis.elements.length === words.length && analysis.elements.every((e, i) =>
      sentence.slice(e.start, e.end) === e.text && e.text === words[i].text) : tokensMatchSentence(sentence, words)) aligned++;
    for (const [i, token] of words.entries()) {
      const readings = analysis ? analysis.elements[i]?.readings ?? [] : localWordForm({
        sentence, language: 'kz', token: pre ? { text: token.text, role: 'Other', label: '', translation: '' } : token,
        neighbours: pre ? undefined : { before: words[i - 1], after: words[i + 1] },
      }).readings;
      total++;
      if (readings.length) covered++;
      if (readings.length > 1) multiple++;
      if (readings.filter(r => !r.constructionId).length > 1) competing++;
    }
  }
  return { total, covered, multiple, competing, aligned, ms: performance.now() - start };
}
for (const kind of ['local-pre', 'local-full', ...(hybrid ? ['hybrid-pre','hybrid-full'] : [])]) {
  measure(kind);
  const runs = Array.from({length: 9}, () => measure(kind)).sort((a,b) => a.ms - b.ms);
  console.log(kind, cards.length, runs[4]);
}

// Optional independent control. CoNLL-U supplies gold lemmas and features,
// but it does not supply Papanda morpheme boundaries or its teaching roles.
const udFlag = process.argv.indexOf('--ud');
if (udFlag !== -1) {
  const corpusPath = process.argv[udFlag + 1];
  if (!hybrid || !corpusPath) throw new Error('--ud requires the hybrid analyzer and a CoNLL-U file path.');
  const data = readFileSync(corpusPath, 'utf8');
  const cases = new Map([
    ['Acc', 'accusative'], ['Abl', 'ablative'], ['Dat', 'dative'],
    ['Gen', 'genitive'], ['Ins', 'instrumental'], ['Loc', 'locative'],
  ]);
  const caseRules = new Set(cases.values());
  const normalize = value => value.normalize('NFC').toLowerCase();
  const sourceTexts = new Set(cards.map(card => normalize(card.sentence)));
  const totals = { sentences: 0, overlaps: 0, aligned: 0, tokens: 0, pre: 0, contextual: 0, preNouns: 0,
    preWithLemma: 0, preCorrectLemma: 0, caseTargets: 0, caseRecovered: 0, nominalNegatives: 0, nominalFalsePositives: 0,
    caseAssertions: 0, caseAssertionsCorrect: 0 };
  for (const block of data.trim().split(/\r?\n\r?\n/u)) {
    const sentence = block.match(/^# text = (.+)$/mu)?.[1];
    if (!sentence) continue;
    totals.sentences++;
    if (sourceTexts.has(normalize(sentence))) {
      totals.overlaps++;
      continue;
    }
    const tokens = block.split(/\r?\n/u).filter(line => /^\d+\t/u.test(line))
      .map(line => line.split('\t')).filter(row => row[3] !== 'PUNCT');
    const draft = { taskId: 'ud', sentence };
    const pre = hybrid.analyzeSentence(draft);
    if (pre.elements.length !== tokens.length || pre.elements.some((e, i) => normalize(e.text) !== normalize(tokens[i][1]))) continue;
    totals.aligned++;
    const words = tokens.map(([, text, lemma, pos]) => ({
      text, label: pos === 'NOUN' || pos === 'PROPN' ? 'Noun' : pos === 'VERB' || pos === 'AUX' ? 'Verb' : pos,
      dictionary_form: lemma === '_' ? undefined : lemma, role: 'Other', translation: '', is_in_my_dict: false,
    }));
    const refined = hybrid.analyzeSentence(draft, { words }, pre);
    for (const [i, [, , lemma, pos, , features]] of tokens.entries()) {
      const surfaceReadings = pre.elements[i].readings;
      const contextualReadings = refined.elements[i].readings.filter(r => r.phase !== 'surface');
      totals.tokens++;
      if (surfaceReadings.length) totals.pre++;
      if (contextualReadings.length) totals.contextual++;
      if (pos !== 'NOUN' && pos !== 'PROPN') continue;
      if (lemma !== '_') {
        totals.preNouns++;
        const lemmas = surfaceReadings.flatMap(reading => reading.lemma ? [normalize(reading.lemma)] : []);
        if (lemmas.length) totals.preWithLemma++;
        if (lemmas.includes(normalize(lemma))) totals.preCorrectLemma++;
      }
      const feature = features.match(/(?:^|\|)Case=(\w+)(?:\||$)/u)?.[1];
      const goldCase = cases.get(feature);
      if (!goldCase && feature !== 'Nom') continue;
      const predicted = new Set(contextualReadings.flatMap(reading => reading.ruleIds).filter(id => caseRules.has(id)));
      if (goldCase) {
        totals.caseTargets++;
        if (predicted.has(goldCase)) totals.caseRecovered++;
      } else {
        totals.nominalNegatives++;
        if (predicted.size) totals.nominalFalsePositives++;
      }
      totals.caseAssertions += predicted.size;
      if (predicted.has(goldCase)) totals.caseAssertionsCorrect++;
    }
  }
  console.log('UD independent reference', { sha256: createHash('sha256').update(data).digest('hex'), ...totals });
}
