// UI-01D3 coverage: every seed sentence × every word and every multiword endpoint as the centre.
// Invariants: every projected relation is stored in the data (no invented endpoints); each relation is seen from both
// ends with opposite directions and the stored direction is unchanged; forward and reverse questions differ; overlay
// relations are never shown as established; internal relations carry no question; every limit is registered;
// the source sentence is not mutated.
import sentences from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { getKazakhSentenceOverlay, linkEndpoint } from '../src/services/kazakhGrammarOverlay';
import { knowledgeLimit } from '../src/services/knowledgeLimits';
import { projectRelations, relationGroups, relationId, sentenceRelations } from '../src/services/syntaxRelations';
import { sentenceWordReadings } from '../src/services/wordFormGrammar';

const isKazakh = (item: Sentence) => item.language === 'kz' || /[әіңғүұқөһ]/iu.test(item.sentence);
const total = { sentences: 0, withRelations: 0, centres: 0, views: 0, relations: 0, card: 0, overlay: 0, internal: 0, clause: 0, authored: 0, proposed: 0 };
const directions = new Map<string, number>();
const origins = new Map<string, number>();
const limits = new Map<string, number>();
const questions = new Map<string, number>();
const noQuestion = new Map<string, number>();
const failures: string[] = [];
const rows: string[] = [];
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

for (const sentence of sentences as Sentence[]) {
  total.sentences++;
  const frozen = JSON.stringify(sentence);
  const overlay = getKazakhSentenceOverlay(sentence);
  const readingAt = isKazakh(sentence) ? (index: number) => sentenceWordReadings({
    token: sentence.words[index], sentence: sentence.sentence, language: 'kz', tokens: sentence.words, index,
  } as never).filter(reading => !reading.model)[0] : () => undefined;
  const relations = sentenceRelations(sentence, overlay, readingAt);
  if (!relations.length) continue;
  total.withRelations++;
  const stored = new Map(relations.map(relation => [relation.id, relation]));
  const dataEndpoints = new Set([...(sentence.syntaxLinks ?? []), ...(overlay?.syntaxLinks ?? [])].map(link => linkEndpoint(link).replace(':', '>')));
  for (const node of overlay?.graph ?? []) if (node.head !== null) dataEndpoints.add(`${node.head}>${node.index}`);
  for (const relation of relations) {
    total.relations++;
    total[relation.origin]++;
    total[relation.status]++;
    if (relation.level === 'internal') total.internal++;
    if (relation.level === 'clause') total.clause++;
    if (!dataEndpoints.has(relation.id)) failures.push(`${sentence.id}: relation ${relation.id} is not in the data`);
    if (relation.origin === 'overlay' && relation.status !== 'proposed') failures.push(`${sentence.id}: overlay relation ${relation.id} shown as established`);
    if (relationId(relation.head, relation.dependent) !== relation.id) failures.push(`${sentence.id}: direction of ${relation.id} changed`);
  }
  const centres = [...sentence.words.map((_, index) => [index]), ...relationGroups(relations)];
  const seen = new Map<string, Set<string>>();
  let sentenceViews = 0;
  for (const centre of centres) {
    total.centres++;
    for (const view of projectRelations(relations, centre, sentence, overlay, readingAt)) {
      total.views++;
      sentenceViews++;
      const relation = stored.get(view.relation.id);
      if (!relation) { failures.push(`${sentence.id}: projected unknown relation ${view.relation.id}`); continue; }
      if (view.relation.head.join() !== relation.head.join() || view.relation.dependent.join() !== relation.dependent.join())
        failures.push(`${sentence.id}: projection flipped ${relation.id}`);
      const partnerOk = view.direction === 'toHead' ? view.partner.join() === relation.head.join() : view.partner.join() === relation.dependent.join();
      if (!partnerOk) failures.push(`${sentence.id}: partner of ${relation.id} is not its other end`);
      if (relation.level === 'internal' && view.question) failures.push(`${sentence.id}: internal ${relation.id} got a question`);
      if (view.conflict && view.question) failures.push(`${sentence.id}: conflicting ${relation.id} kept its question`);
      if (relation.status === 'proposed' && !/предлож|не проверена/iu.test(view.certainty)) failures.push(`${sentence.id}: proposed ${relation.id} without its status`);
      if (!view.description) failures.push(`${sentence.id}: ${relation.id} without description`);
      for (const id of view.limitIds) { bump(limits, id); if (!knowledgeLimit(id)) failures.push(`${sentence.id}: limit ${id} not registered`); }
      bump(directions, view.direction);
      bump(origins, view.question ? view.questionOrigin! : view.conflict ? 'conflict' : 'none');
      if (view.question) bump(questions, `${view.direction === 'toHead' ? '←' : '→'} ${view.question}`);
      else if (relation.level !== 'internal') bump(noQuestion, `${view.direction} ${relation.rel ?? relation.kind}`);
      const ends = seen.get(relation.id) ?? new Set<string>();
      ends.add(view.direction);
      seen.set(relation.id, ends);
      if (view.direction === 'toDependent') {
        const reverse = projectRelations(relations, relation.dependent, sentence, overlay, readingAt).find(item => item.relation.id === relation.id);
        if (reverse?.question && view.question && reverse.question === view.question) failures.push(`${sentence.id}: ${relation.id} same question both ways`);
      }
    }
  }
  for (const relation of relations) {
    const ends = seen.get(relation.id);
    if (!ends?.has('toDependent') && !ends?.has('inside')) failures.push(`${sentence.id}: ${relation.id} not visible from its head`);
    if (relation.level !== 'internal' && !ends?.has('toHead')) failures.push(`${sentence.id}: ${relation.id} not visible from its dependent`);
  }
  if (JSON.stringify(sentence) !== frozen) failures.push(`${sentence.id}: source mutated`);
  rows.push(`| ${sentence.id} | ${relations.length} | ${relations.filter(item => item.origin === 'card').length} | ${relations.filter(item => item.level === 'clause').length} | ${relations.filter(item => item.level === 'internal').length} | ${centres.length} | ${sentenceViews} |`);
}
const sorted = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]);
console.log('| Фраза | Связей | из карточки | частей | внутренних | центров | проекций |\n|---|---|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`\nФраз: ${total.sentences}; со связями: ${total.withRelations}; связей: ${total.relations} (карточка ${total.card}, разметка ${total.overlay}; частей предложения ${total.clause}; внутренних ${total.internal}; authored ${total.authored}, proposed ${total.proposed})`);
console.log(`Центров: ${total.centres}; проекций: ${total.views}`);
console.log('Направления:', JSON.stringify(Object.fromEntries(directions)));
console.log('Происхождение вопроса:', JSON.stringify(Object.fromEntries(origins)));
console.log('Ограничения в проекциях:', JSON.stringify(Object.fromEntries(limits)));
console.log(`Различных вопросов: ${questions.size}`);
console.log(sorted(questions).map(([text, count]) => `  ${count}\t${text}`).join('\n'));
console.log('Без вопроса (направление и код связи):');
console.log(sorted(noQuestion).map(([text, count]) => `  ${count}\t${text}`).join('\n'));
console.log(failures.length ? `НАРУШЕНИЯ (${failures.length}):\n${failures.slice(0, 40).join('\n')}` : 'Инварианты: нарушений нет.');
if (failures.length) process.exitCode = 1;
