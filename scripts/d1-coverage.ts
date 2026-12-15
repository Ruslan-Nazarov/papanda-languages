// UI-01D1 coverage: every actor × possessor × number × relation on several lemmas.
import { grammarFor, localWordForm } from '../src/services/wordFormGrammar';
import { ACTORS, POSSESSORS, realizeThought, wordThoughtSubject } from '../src/services/wordThought';

const grammar = grammarFor('kz')!;
const lemmas: [string, string, string][] = [
  ['кітап', 'кітапты', 'книгу'], ['мектеп', 'мектепті', 'школу'], ['үй', 'үйді', 'дом'], ['тау', 'тауды', 'гору'],
  ['мәтін', 'мәтінді', 'текст'], ['құжат', 'құжатты', 'документ'], ['сөмке', 'сөмкені', 'сумку'], ['дәптер', 'дәптерді', 'тетрадь'],
  ['хат', 'хатты', 'письмо'], ['қала', 'қаланы', 'город'], ['дүкен', 'дүкенді', 'магазин'], ['саябақ', 'саябақты', 'парк'],
  ['стақан', 'стақанды', 'стакан'], ['бөлме', 'бөлмені', 'комнату'], ['қалам', 'қаламды', 'ручку'],
];
const rows: string[] = [];
const total = { combos: 0, supported: 0, alternatives: 0, insufficient: 0, verified: 0, forms: new Set<string>() };
const byRelation = new Map<string, number>();
const limits = new Map<string, number>();
for (const [lemma, surface, gloss] of lemmas) {
  const token = { text: surface, dictionary_form: lemma, role: 'Object' as const, label: 'Noun', translation: gloss, is_in_my_dict: false, clauseIndex: 0 };
  const reading = localWordForm({ token, sentence: surface, language: 'kz' }).readings.find(item => !item.model);
  const subject = reading && wordThoughtSubject(grammar, reading, surface, { token, tokens: [token], index: 0 });
  if (!subject) { rows.push(`| ${lemma} | — | нет субъекта | | | |`); continue; }
  const counts = { supported: 0, alternatives: 0, insufficient: 0 };
  const classes = new Set<string>();
  for (const relation of subject.relations) for (const actor of ACTORS) for (const possessor of POSSESSORS) for (const plural of [false, true]) {
    const result = realizeThought(subject, { kind: 'nominal', actor: actor.id, possessor: possessor.id, plural, relation: relation.id });
    total.combos++; counts[result.status as keyof typeof counts]++; total[result.status as 'supported']++;
    if (result.form?.verified) { total.verified++; total.forms.add(result.form.text); }
    byRelation.set(relation.id, (byRelation.get(relation.id) ?? 0) + 1);
    for (const limit of result.limits) { const key = limit.slice(0, 70); limits.set(key, (limits.get(key) ?? 0) + 1); }
    classes.add(result.form?.reading.words[0].slice(1).map(part => `${part.ruleId}:${part.text}`).join('+') ?? '');
  }
  rows.push(`| ${lemma} | ${subject.noun?.lemma ?? 'нет в словаре'} | ${subject.relations.map(item => item.id).join(', ')} | ${counts.supported} | ${counts.alternatives} | ${counts.insufficient} |`);
}
console.log('| Лемма | Русское слово | Отношения | supported | alternatives | insufficient |\n|---|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`\nВсего сочетаний: ${total.combos}; supported ${total.supported}; alternatives ${total.alternatives}; insufficient ${total.insufficient}; форм, прочитанных анализатором обратно: ${total.verified}; различных форм: ${total.forms.size}`);
console.log('По отношениям:', JSON.stringify(Object.fromEntries(byRelation)));
console.log('Ограничения:'); for (const [key, value] of limits) console.log(`  ${value} × ${key}…`);
