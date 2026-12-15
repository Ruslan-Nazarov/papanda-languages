import bundleData from '../data/kazakh-grammar/prompts.json';

// Explicit shape: the public edition replaces prompts.json with an empty stub.
interface KazakhPromptBundle {
  version: string;
  routing: { languageGate: { app: string }; stages: Array<{ id: string; append: string[] }> };
  fragments: Record<string, string>;
}
const bundle = bundleData as KazakhPromptBundle;

export const KAZAKH_GRAMMAR_VERSION = bundle.version;
const fragments: Record<string, string> = bundle.fragments;

const additions = {
  DRAFT: 'Варьируй окружение изучаемой формы, оставляй и простые примеры. В серии сохраняй сцену. Не придумывай частоты.',
  ANNOTATION: 'LOCAL_ANALYSIS содержит кандидаты по позициям UTF-16 [начало,конец). Пустой список означает отсутствие покрытия. Уточняй лемму, управление, роль и смысл по всей фразе. Не отвергай допустимые варианты. Не добавляй поля. При существенном неразрешимом конфликте укажи analysisReliable=false.',
  AUDIT: 'Проверь представленные варианты, связи и расхождения с исходными частями независимо. rule подтверждает только совпадение формы в пределах правила. Не отклоняй за отсутствие покрытия или допустимую неоднозначность. При существенной неопределённости верни false и укажи в reason, чего не хватает. При дефекте укажи фрагмент и применимый ID, если дан. Не заявляй научную проверку.',
};

export function kazakhGrammarPrompt(code: string, stage: 'DRAFT' | 'ANNOTATION' | 'AUDIT' | 'SENTENCE_EXPLAIN' | 'WORD_FORM'): string {
  if (code !== bundle.routing.languageGate.app) return '';
  const base = bundle.routing.stages.find(item => item.id === stage)!.append.map(file => fragments[file]).join('\n\n');
  if (stage === 'SENTENCE_EXPLAIN' || stage === 'WORD_FORM') return '\n' + base;
  const current = base.replace('верни карточку в редакционную очередь', 'не принимай карточку')
    .replace('нужна редакционная проверка', 'недостаточно оснований');
  return '\n' + current + '\n' + additions[stage];
}
