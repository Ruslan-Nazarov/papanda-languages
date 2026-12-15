import { ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import { explanationTerm } from './grammarExplanation';
import { kazakhTopic } from './kazakhGrammarOverlay';
import { grammarFor, type WordFormReading } from './wordFormGrammar';

interface Entry {
  id: string;
  title: string;
  definition?: string;
  example?: string;
  sources: string[];
  related: string[];
  contrast?: string;
  status: 'teaching_definition' | 'local_coverage' | 'editorial_review' | 'unavailable';
  version: number;
}

const shared: Record<string, [title: string, definition: string, example: string, aliases?: string[], related?: string[]]> = {
  'role-Subject': ['Подлежащее', 'Называет того, о ком или о чём говорится в предложении.', 'Птицы летят: «птицы» — подлежащее.', ['подлежащего'], ['role-Predicate']],
  'role-Predicate': ['Сказуемое', 'Выражает действие, состояние или признак того, о ком говорится.', 'Птицы летят: «летят» — сказуемое.', ['сказуемого'], ['role-Subject', 'compound-predicate']],
  'role-Object': ['Дополнение', 'Называет участника ситуации, к которому относится действие.', 'Читаю книгу: «книгу» — дополнение.', ['дополнения'], ['role-Predicate']],
  'role-Attribute': ['Определение', 'Уточняет признак или принадлежность предмета.', 'Новая книга: «новая» — определение.'],
  'role-Circumstance': ['Обстоятельство', 'Уточняет, где, когда, как или при каких условиях происходит действие.', 'Читаю вечером: «вечером» — обстоятельство.', ['обстоятельства']],
  'role-Conjunction': ['Союз', 'Связывает слова или части предложения.', 'Дождь шёл, но мы гуляли: «но» — союз.', ['союза']],
  'role-Preposition': ['Предлог', 'Служебное слово, которое выражает отношение имени к другим словам.', 'В доме: «в» — предлог.'],
  'role-Particle': ['Частица', 'Служебное слово, которое добавляет оттенок значения или участвует в образовании формы.', 'Ты ли пришёл? «Ли» помогает выразить вопрос.'],
  'role-Article': ['Артикль', 'Служебный элемент при имени, который может обозначать его определённость.', 'A book: «a» — неопределённый артикль.'],
  'role-Interjection': ['Междометие', 'Слово или возглас, которым выражают чувство, реакцию или побуждение.', '«Ой!» выражает реакцию, а «упал» сообщает о действии.'],
  'word-form': ['Словоформа', 'Конкретная грамматическая форма слова в тексте. Одному слову может соответствовать несколько словоформ.', 'Кітап и кітаптар — формы слова со значением «книга».', ['форма слова', 'словоформы', 'словоформу'], ['lemma', 'morpheme']],
  lemma: ['Словарная форма', 'Форма, под которой слово приводится в словаре. Её также называют леммой.', 'Для кітаптар словарная форма — кітап.', ['лемма', 'леммы', 'словарную форму'], ['word-form', 'root']],
  morpheme: ['Морфема', 'Наименьшая часть формы, с которой связывается языковое значение или грамматическая функция.', 'В кітаптар выделяются кітап и показатель множественного числа -тар. Буквы т и а внутри -тар здесь отдельного значения не выражают.', ['морфемы', 'морфему', 'морфем'], ['root', 'affix']],
  'lexical-root': ['Корень', 'Морфема, несущая основную часть лексического значения родственных слов.', 'Кітап сохраняется в кітаптар и кітапхана. Основа может включать и другие морфемы.', ['корня'], ['root', 'morpheme']],
  affix: ['Аффикс', 'Морфема, присоединяемая к корню или основе. Она может участвовать в образовании слова или его формы.', 'В кітаптар -тар добавляет значение множественного числа. Кітап несёт лексическое значение.', ['аффикса', 'аффиксы', 'аффиксов'], ['suffix', 'morpheme']],
  suffix: ['Суффикс', 'Аффикс, который следует за основой. В казахской грамматике так называют и показатели, образующие новые формы.', 'Кітап + тар: -тар следует за основой. В русском «пере-» перед основой относится к приставкам.', ['суффикса', 'суффиксы', 'суффиксов'], ['affix', 'grammar-marker']],
  ending: ['Окончание', 'Показатель грамматической формы в конце слова или ряда его морфем. В описании казахского языка часто уточняют, какую категорию передаёт этот показатель.', 'В жаздым -м — личное окончание. Предшествующее -ды выражает время.', ['окончания', 'окончанием', 'окончаний'], ['person', 'grammar-marker']],
  'grammar-marker': ['Грамматический маркер', 'Элемент формы, по которому при данном чтении можно распознать грамматическое значение.', 'В ауылды -ды отмечает винительный падеж. В жазды такая запись связана с прошедшим временем.', ['маркер', 'маркера', 'маркеры', 'грамматического маркера', 'грамматический показатель'], ['morpheme', 'allomorph']],
  allomorph: ['Алломорф', 'Один из вариантов записи или звучания одной морфемы. Его выбор зависит от формы основы или другого условия.', '-тар в кітаптар и -тер в мектептер выражают множественное число. Два -ды с разными функциями могут относиться к разным морфемам.', ['алломорфы', 'вариант морфемы'], ['grammar-marker', 'harmony']],
  'zero-marker': ['Нулевой показатель', 'Грамматическое значение, которое в данной системе форм выражается без отдельного звука или буквы.', 'В сопоставлении жазды и жаздым движок различает третье и первое лицо. Прочерк в матрице означает отсутствие отдельного показателя в ячейке.', ['нулевого показателя'], ['category-person', 'grammar-marker']],
  'stem-alternation': ['Чередование', 'Закономерная смена звука или части основы при образовании родственных слов или форм.', 'Кітап → кітабым: конечное п сменяется б. В кітаптар основа сохраняет п.', ['чередования'], ['root', 'suffix']],
  'grammar-category': ['Грамматическая категория', 'Ряд связанных грамматических значений, различаемых в языке по формам или их сочетаниям.', 'Число включает единственное и множественное. В отличие от числа, значение «книга» относится к самому слову.', ['грамматической категории', 'грамматические категории'], ['category-number', 'category-case']],
  'grammar-construction': ['Грамматическая конструкция', 'Сочетание элементов, которое вместе выражает определённое значение или выполняет общую функцию.', 'В ішіп отыр два элемента передают одно происходящее действие. Случайное соседство слов ещё не образует такую конструкцию.', ['карточка конструкции', 'грамматической конструкции'], ['compound-predicate', 'auxiliary']],
  'compound-predicate': ['Составное сказуемое', 'Единое сказуемое из нескольких частей. Одна может называть действие, а другая добавлять время, возможность или другую характеристику.', 'Ішіп отыр выражает одно действие. В «он вошёл и сел» названы два действия.', ['составного сказуемого'], ['role-Predicate', 'auxiliary']],
  'syn-function': ['Синтаксическая функция', 'Роль слова или группы в предложении, которая определяется по связи с другими частями.', 'В книгу читают слово «книгу» выполняет функцию дополнения. В книга лежит то же слово выполняет функцию подлежащего.', ['синтаксической функции', 'синтаксическая роль'], ['role-Object', 'role-Subject']],
  'tense-agreement': ['Личное окончание настояще-будущего времени', 'Показатель лица в форме настояще-будущего времени. В третьем лице локальная парадигма даёт -ды или -ді.', 'Ол кітап жазады: жаз + а + ды. В жазды -ды относится к показателю прошедшего времени.', [], ['category-person', 'presentFuture']],
  'form-homonymy': ['Омонимия форм', 'Совпадение записи или звучания форм с разными грамматическими функциями или значениями.', 'Ауылды, жазды и жазады заканчиваются на одинаковое -ды. Чтения различаются по основе и строению формы.', ['омонимия', 'омонимии'], ['grammar-marker']],
  verb: ['Глагол', 'Часть речи, которая выражает действие, состояние или процесс.', 'В ол жазады слово жазады обозначает действие. Кітап называют существительным.', ['глагола', 'глаголом'], ['auxiliary', 'word-form']],
  adjective: ['Прилагательное', 'Часть речи, которая обозначает признак предмета.', 'В үлкен үй слово үлкен передаёт признак размера, а үй называет предмет.', ['прилагательного'], ['noun', 'role-Attribute']],
  pronoun: ['Местоимение', 'Слово, которое указывает на участника, предмет или признак по контексту речи.', 'Ол указывает на того, о ком говорят. Кітап называет вид предмета.', ['местоимения', 'местоимений'], ['category-person']],
  adverb: ['Наречие', 'Часть речи, обозначающая обстоятельственный признак действия, состояния или другого признака.', 'В «вернулся вчера» слово «вчера» задаёт время. «Вернулся» называет действие.', ['наречия'], ['role-Circumstance']],
  'sound-sibilant': ['Шипящий', 'Согласный, при произнесении которого возникает характерный шипящий шум.', 'Ж — шипящий. З также участвует в описанном выборе -бен, хотя сам звук называют свистящим.', ['шипящего', 'шипящие'], ['sound-consonant']],
  'category-number': ['Число', 'Показывает, говорится об одном или нескольких предметах или участниках.', 'Кітап — книга, кітаптар — книги.', [], ['plural']],
  'category-possession': ['Принадлежность', 'Указывает на связь предмета с обладателем или другим участником.', 'Кітабым — моя книга.', ['владелец', 'обладатель'], ['possessive']],
  'category-case': ['Падеж', 'Форма имени, с помощью которой язык может выражать его связь с другими словами.', 'Кітапты оқыдым — прочитал книгу. Слово «кітапты» стоит в винительном падеже.', ['падежа'], ['accusative']],
  'category-person': ['Лицо', 'Различает говорящего, собеседника и того, о ком говорят.', 'Мен оқимын — я читаю. Сен оқисың — ты читаешь.', ['первое лицо', 'второе лицо', 'третье лицо', '1-е лицо', '2-е лицо', '3-е лицо', '1-го лица', '2-го лица', '3-го лица', 'лица'], ['person']],
  'category-tense': ['Время', 'Грамматическая категория, соотносящая ситуацию с моментом речи или другой точкой отсчёта.', 'Оқыдым — я читал.', [], ['presentFuture']],
  'category-negation': ['Отрицание', 'Выражает, что действие, состояние или признак отрицаются.', 'Оқымадым — я не читал.', [], ['negation']],
  'hard-series': ['Твёрдый ряд', 'Ряд гласных заднего ряда. В казахских формах он обычно определяет выбор варианта аффикса с гласным заднего ряда.', 'Бала → балалар. Сравните: үй → үйлер.', ['твёрдый ряд', 'твердый ряд', 'твёрдого ряда', 'твердого ряда'], ['harmony', 'soft-series']],
  'soft-series': ['Мягкий ряд', 'Ряд гласных переднего ряда. В казахских формах он обычно определяет выбор варианта аффикса с гласным переднего ряда.', 'Үй → үйлер. Сравните: бала → балалар.', ['мягкого ряда'], ['harmony', 'hard-series']],
  'sound-vowel': ['Гласный', 'Звук, при котором воздух проходит через рот без преграды, характерной для согласных.', 'В «бала» обе буквы а обозначают гласный звук.', ['гласная', 'гласной', 'гласных', 'гласные'], ['sound-consonant']],
  'sound-consonant': ['Согласный', 'При образовании такого звука воздушная струя встречает преграду.', 'В «бала» б и л обозначают согласные.', ['согласного', 'согласные', 'согласных'], ['sound-vowel']],
  'sound-voiced': ['Звонкий согласный', 'При произнесении звонкого согласного голосовые связки вибрируют.', 'В начале «бала» — звонкий б, в начале «пала» — глухой п.', ['звонкого согласного', 'звонкий'], ['sound-voiceless']],
  'sound-voiceless': ['Глухой согласный', 'При произнесении глухого согласного голосовые связки не вибрируют.', 'П — глухой согласный, б — звонкий.', ['глухого согласного', 'глухой'], ['sound-voiced']],
  'sound-sonorant': ['Сонорный согласный', 'Согласный, в звучании которого голос преобладает над шумом.', 'Конечный л в «қол» — сонорный. Қ к сонорным не относится.', ['сонорного согласного', 'сонорный', 'сонорного'], ['sound-consonant']],
};

export function roleTermId(role: keyof typeof ROLE_TRANSLATIONS): string | undefined {
  if (role === 'Other') return;
  if (role === 'Attribute_Subject' || role === 'Attribute_Object') return 'role-Attribute';
  if (role === 'Adverbial') return 'role-Circumstance';
  return `role-${role}`;
}

const kazakh = grammarFor('Қазақша')!;
const names = new Map<string, string>();
for (const [id, [title, , , aliases = []]] of Object.entries(shared)) {
  for (const name of [title, ...aliases]) names.set(name.toLowerCase(), id);
}
for (const term of kazakh.terms.values()) {
  for (const name of [term.title, ...term.aliases]) if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), term.id);
}
names.set('дательный падеж', 'dative');
names.set('собственно-настоящее', 'actualPresent');
names.set('деепричастия', 'converb');
names.set('деепричастием', 'converb');
names.set('причастия', 'participle');

const escaped = Array.from(names.keys()).sort((a, b) => b.length - a.length)
  .map(name => name.replace(/[.*+?{}()|[\]\\^$]/g, '\\$&')).join('|');
const termPattern = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{M}\\p{N}])`, 'giu');

export function termSpans(text: string) {
  return Array.from(text.matchAll(termPattern), match => ({
    id: names.get(match[2].toLowerCase())!, start: match.index + match[1].length, text: match[2],
  }));
}

export function grammarTerm(id: string, reading?: WordFormReading, language = 'Қазақша'): Entry | undefined {
  if (id === 'role-Other') return;
  const common = shared[id];
  if (common) return { id, title: common[0], definition: common[1], example: common[2],
    sources: ['Учебная редакция Papanda'], related: common[4] ?? [], version: 2, status: 'teaching_definition' };
  const role = id.startsWith('role-') && ROLE_TRANSLATIONS[id.slice(5) as keyof typeof ROLE_TRANSLATIONS];
  if (role) return { id, title: role, sources: [], related: [], version: 2, status: 'unavailable' };
  const term = explanationTerm(kazakh, id, reading);
  if (term) {
    if (!grammarFor(language)) return { id, title: term.title, sources: [], related: [], version: kazakh.version, status: 'unavailable' };
    const rules = [...kazakh.rules.values()].filter(rule => rule.id === id ||
      [...kazakh.morphemes.values()].some(part => part.ruleId === rule.id && part.termId === id));
    const constructions = kazakh.constructions.filter(item => item.termId === id);
    const example = [...rules, ...constructions].flatMap(item => item.exampleIds)
      .map(exampleId => kazakh.examples.get(exampleId)).find(Boolean);
    return { id, title: term.title, definition: term.definition, version: kazakh.version,
      status: term.definition ? 'local_coverage' : 'unavailable',
      example: example && `${example.text} · ${example.translation}`,
      sources: [...new Set([...term.sourceIds, ...[...rules, ...constructions].flatMap(item => item.sourceIds),
        ...(example ? [example.sourceId] : [])])].flatMap(sourceId => kazakh.sources.get(sourceId)?.title ?? []),
      related: [...new Set([...rules, ...constructions].flatMap(item => item.related))].filter(related => kazakh.terms.has(related)),
    };
  }
  const topic = grammarFor(language) && kazakhTopic(id);
  if (topic) return { id, title: topic.titleRu, definition: topic.layers.recognition,
    sources: topic.sources.map(source => [source.sourceId, source.locator].filter(Boolean).join(' ')),
    related: topic.relatedIds, contrast: 'contrast' in topic.layers ? topic.layers.contrast : undefined, version: kazakh.version,
    status: 'editorial_review' };
}

/** Revisiting a term focuses the existing level and bounds cycles. */
export function openTerm(stack: string[], id: string): string[] {
  const index = stack.indexOf(id);
  return index >= 0 ? stack.slice(0, index + 1) : [...stack, id];
}
