// UI-01D2 coverage: every Kazakh seed sentence × clause × actor × tense × polarity × owner mode.
// Invariants: verified output only; words outside the plan untouched; ranges exact; source not mutated; limits registered;
// an owner not stated to be the actor never changes with the actor.
import sentences from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { knowledgeLimit } from '../src/services/knowledgeLimits';
import { realizeSentence, sentenceThoughtSubject, type ClauseActor, type Polarity, type Tense } from '../src/services/sentenceThought';
import { ACTORS } from '../src/services/wordThought';

const kazakh = (sentences as Sentence[]).filter(item => item.language === 'kz' || /[әіңғүұқөһ]/iu.test(item.sentence));
const total = { sentences: 0, clauses: 0, open: 0, combos: 0, ownCombos: 0, keptOwners: 0, followedOwners: 0, supported: 0, alternatives: 0, insufficient: 0, incompatible: 0, changes: 0, texts: new Set<string>() };
const limits = new Map<string, number>();
const boundaries = new Map<string, number>();
const failures: string[] = [];
const rows: string[] = [];
for (const sentence of kazakh) {
  const subject = sentenceThoughtSubject(sentence);
  if (!subject) { rows.push(`| ${sentence.id} | — | нет разбора | | | | |`); continue; }
  total.sentences++;
  const frozen = JSON.stringify(sentence);
  const counts = { supported: 0, alternatives: 0, insufficient: 0, incompatible: 0 };
  const axes: string[] = [];
  subject.clauses.forEach((plan, c) => {
    total.clauses++;
    const open = (['actor', 'tense', 'polarity'] as const).filter(axis => plan.axes[axis] === true);
    if (open.length) total.open++;
    for (const axis of ['actor', 'tense', 'polarity'] as const) if (plan.axes[axis] !== true) {
      const key = (plan.axes[axis] as { limitId?: string }).limitId ?? 'структура';
      boundaries.set(key, (boundaries.get(key) ?? 0) + 1);
    }
    axes.push(open.map(axis => axis[0]).join('') || '—');
    const actors: ClauseActor[] = [...(plan.subject?.kind === 'noun' ? ['source' as const] : []), ...ACTORS.map(actor => actor.id)];
    const owners = plan.possessives.map(possessive => possessive.index);
    for (const own of owners.length ? [false, true] : [false])
    for (const actor of actors) for (const tense of ['presentFuture', 'definitePast'] as Tense[]) for (const polarity of ['affirmative', 'negative'] as Polarity[]) {
      const state = { possession: { ...subject.initial.possession, ...Object.fromEntries(owners.map(index => [index, own ? 'follow' : 'keep'])) },
        clauses: subject.initial.clauses.map((clause, i) => i === c ? { actor, tense, polarity } : clause) };
      const result = realizeSentence(subject, state);
      total.combos++; total[result.status]++; counts[result.status]++;
      if (own) total.ownCombos++;
      if (result.text && !own && result.changes.some(change => change.kind === 'possessive' || change.kind === 'genitive'))
        failures.push(`${sentence.id}: an owner word changed without stated identity: ${result.text}`);
      if (result.text) for (const index of owners) {
        const changed = result.changes.some(change => change.index === index);
        if (own) total.followedOwners += changed ? 1 : 0;
        else if (changed) failures.push(`${sentence.id}: owner changed with the actor without stated identity: ${result.text}`);
        else total.keptOwners++;
      }
      for (const id of result.limitIds) {
        limits.set(id, (limits.get(id) ?? 0) + 1);
        if (!knowledgeLimit(id)) failures.push(`${sentence.id}: unregistered limit ${id}`);
      }
      if (!result.text) continue;
      total.changes += result.changes.length;
      if (!result.pristine) total.texts.add(result.text);
      if (!result.checks.every(check => check.ok)) failures.push(`${sentence.id}: unverified form in ${result.text}`);
      for (const change of result.changes) {
        if (sentence.sentence.slice(...change.oldRange) !== change.before) failures.push(`${sentence.id}: old range ${change.before}`);
        if (result.text.slice(...change.newRange) !== change.after) failures.push(`${sentence.id}: new range ${change.after}`);
      }
      // Put the original words back at the changed ranges: the rest must be the source sentence.
      let restored = result.text;
      for (const change of [...result.changes].sort((a, b) => b.newRange[0] - a.newRange[0]))
        restored = restored.slice(0, change.newRange[0]) + change.before + restored.slice(change.newRange[1]);
      if (restored !== sentence.sentence) failures.push(`${sentence.id}: words outside the plan changed: ${result.text}`);
    }
  });
  if (JSON.stringify(sentence) !== frozen) failures.push(`${sentence.id}: source mutated`);
  rows.push(`| ${sentence.id} | ${subject.clauses.length} | ${axes.join(' / ')} | ${counts.supported} | ${counts.alternatives} | ${counts.insufficient} | ${counts.incompatible} |`);
}
console.log('| Фраза | Частей | Открытые оси (a — лицо, t — время, p — отрицание) | supported | alternatives | insufficient | incompatible |\n|---|---|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`\nКазахских фраз: ${kazakh.length}; с разбором: ${total.sentences}; частей: ${total.clauses}; частей с открытой осью: ${total.open}`);
console.log(`Сочетаний: ${total.combos}; supported ${total.supported}; alternatives ${total.alternatives}; insufficient ${total.insufficient}; incompatible ${total.incompatible}`);
console.log(`Из них с владельцем «свой»: ${total.ownCombos}; владелец следовал за лицом: ${total.followedOwners}; владелец без установленного совпадения сохранён: ${total.keptOwners}`);
console.log(`Изменённых слов в выданных предложениях: ${total.changes}; различных новых предложений: ${total.texts.size}`);
console.log('Границы осей по реестру:', JSON.stringify(Object.fromEntries(boundaries)));
console.log('Ограничения в результатах:', JSON.stringify(Object.fromEntries(limits)));
console.log(failures.length ? `НАРУШЕНИЯ (${failures.length}):\n${failures.slice(0, 40).join('\n')}` : 'Инварианты: нарушений нет.');
if (failures.length) process.exitCode = 1;
