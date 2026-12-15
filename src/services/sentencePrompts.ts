import { SyntaxRole, Word } from '../models/types';
import { AUXILIARY_VERB_GLOSS } from '../constants/sentencePresentation';
import { getWordTranslation } from '../utils/words';
import { planSentenceBatch, SentenceDraft, SentenceTask } from './sentenceCurriculum';
import { analysisPrompt, preliminaryAnalyses } from './sentenceAnalysis';
import { contextualKnowledge } from './grammarKnowledge';
import { kazakhGrammarPrompt } from './kazakhGrammarPrompts';

export interface DictionaryCandidate { lemma: string; translation: string }
interface LanguagePrompt { label: string; grammar: string; morphology: string }

const LANGUAGE_PROMPTS: Record<string, LanguagePrompt> = {
  en: {
    label: 'English',
    grammar: 'Natural English: check agreement, tense, articles, collocations and prepositions. Keep neutral word order except where questions require inversion. In complex sentences, follow sequence of tenses (shift back after a past main verb unless stating a general truth), use present rather than will in time/condition clauses (after when, if, before, after, until), and keep normal subject-verb order without do-support in indirect questions.',
    morphology: 'works → ["work","s"], melted → ["melt","ed"]. Keep went and irregular auxiliaries does/did/has/had/is/was whole; never invent stems like doe in does. Surface parts must concatenate to the written form: happier → ["happi","er"], dictionary_form happy, never parts ["happy","er"].',
  },
  kz: {
    label: 'Қазақша',
    grammar: 'Natural Kazakh: prefer neutral SOV order, check vowel harmony and case government. Attributive adjectives precede their noun. In complex sentences, place participial/gerundial/conditional clauses before the main clause (or before the modified noun), express relative time through the participle/gerund/conditional form (-ған/-ген, -атын/-етін, -ып/-іп/-п, -са/-се) and anchor final tense on the main verb; keep original tense in indirect speech with деді, and keep SOV order inside coordinated clauses. Direct-object marking depends on meaning (including specificity) and syntactic position: both кітап оқиды and кітапты оқиды can be appropriate in their respective contexts. Neither negation nor an adjective alone forces accusative. Choose a clear context; do not insert case suffixes mechanically. Direction commonly takes dative. Question particles ма/ме/ба/бе/па/пе are separate words. Nominal predicates need no invented copula. Crucially ensure realistic verb tense and person diversity reflecting everyday frequency: do NOT get stuck in past tense (-ды/-ді) or 3rd person. Actively distribute: 1) transitional present/future (ауыспалы осы шақ: оқиды, жазады, көреді, барамын, сөйлейсің), 2) continuous present and state verbs (нақ осы шақ: отыр, тұр, жатыр, жүр, e.g. үйде отыр, үстелде жатыр, and compound forms оқып отыр, жазып жатыр, жұмыс істеп жүр), 3) past (жедел өткен шақ: -ды/-ді/-ты/-ті), 4) future/intentional (келер шақ: барамыз, жазамын). Balance 1st (мен, біз), 2nd (сен, сіз) and 3rd person subjects.',
    morphology: 'балалар → ["бала","лар"], киімдер → ["киім","дер"], балаларымызға → ["бала","лар","ымыз","ға"], оқиды → ["оқи","ды"], барамын → ["бар","а","мын"], жазбады → ["жаз","ба","ды"], дүкенге → ["дүкен","ге"], үйде отыр → ["үй","де"] + ["отыр"]. Show reliable surface root/allomorph and EACH affix in order, including plural, possession, case, negation, tense and person. dictionary_form is the headword: балалар → бала, киімдер → киім, оқиды → оқу, барамын → бару, жазбады → жазу, оқыды → оқу, отыр → отыру. Do not substitute a lemma for a surface root.',
  },
  de: {
    label: 'Deutsch',
    grammar: 'Natural German: capitalize nouns, finite verb second in neutral main clauses, final in subordinate clauses (with separable prefixes attached); if a subordinate clause opens the sentence, put the main finite verb immediately after the comma (V2); coordinating conjunctions (und, aber, oder, denn) keep position 0; choose clause tenses by meaning (no mechanical backshift, e.g. Plusquamperfekt after nachdem); check article/adjective case and gender, separable verbs and negation scope.',
    morphology: 'gekauft → ["ge","kauf","t"]. Keep opaque forms whole. Separated verb particles belong to the predicate with its verb. dictionary_form is infinitive / nominative singular.',
  },
  es: {
    label: 'Español',
    grammar: 'Natural Spanish: agreement, conjugation, personal a where appropriate, inverted question marks and natural pronoun omission. Do not force an overt subject. In complex sentences, follow tense/mood agreement (Subjuntivo after triggers of wish, doubt, emotion or purpose: present/perfect subjunctive after present/future main verbs, imperfect/pluperfect subjunctive after past/conditional; no future or conditional directly after conditional si).',
    morphology: 'hablas → ["habl","as"]. Keep contractions and attached clitics as written tokens; do not invent whitespace. dictionary_form is the actual lexeme (niña for niña), infinitive for verbs.',
  },
  it: {
    label: 'Italiano',
    grammar: 'Natural Italian: agreement, articles, conjugation and clitic placement. In complex sentences, observe consecutio temporum (shift to imperfetto/trapassato/condizionale passato after a past main verb) and use Congiuntivo in the matching tense after verbs of opinion, doubt, wish or fear, keeping (S)VO order and preverbal clitics. Build complete, concrete scenes: include an explicit nominal or pronominal subject in most sentences so both subject and predicate groups are clear, and do not collapse tasks into bare 2–3 word pro-drop fragments. When subject omission is idiomatic (e.g. in 1st/2nd person or one clause of a complex sentence), include concrete objects, modifiers or circumstances. Ensure realistic verb tense and person diversity: actively distribute 1) presente (legge, scriviamo, lavorano), 2) progressive and state forms (stare + gerundio: sta leggendo, stanno parlando, plus nominal predicates), 3) passato prossimo with both avere and essere (ha comprato, è arrivato, siamo partiti) and imperfetto (abitava, leggevamo), 4) futuro semplice (partiremo, scriverò). Balance 1st, 2nd and 3rd person singular and plural.',
    morphology: 'parli → ["parl","i"]. Keep articulated prepositions (nel, della) whole. dictionary_form is infinitive / singular.',
  },
  fr: {
    label: 'Français',
    grammar: 'Natural standard French: agreement, elision, negation scope (ne … pas), auxiliary choice. Use idiomatic compound forms where normal. In complex sentences, observe concordance des temps (imparfait / plus-que-parfait / conditionnel présent after a past main verb), use Subjonctif where required, avoid futur/conditionnel right after conditional si, and keep direct subject-verb order (no inversion) in subordinate clauses and indirect questions.',
    morphology: 'Elided clitics may be separated at the apostrophe: n’a → tokens n’ and a. n’ has parts ["n’"], dictionary_form ne. Keep du, au whole; explain their composition in the explanation, not by inventing letters in parts.',
  },
  la: {
    label: 'Latin',
    grammar: 'Idiomatic pedagogical Classical Latin: neutral order (predicates typically clause-final, especially in subordinate clauses), case government and agreement, natural implicit subjects. In complex sentences with subjunctive, observe consecutio temporum (primary tenses take present/perfect subjunctive; historical past tenses take imperfect/pluperfect subjunctive). Avoid translating modern idioms word for word.',
    morphology: 'amat → ["am","at"], puellam → ["puell","am"]. Only reliable surface divisions. dictionary_form is nominative singular for nouns, first-person present for verbs.',
  },
};

export const getLanguagePrompt = (code: string): LanguagePrompt => {
  const language = LANGUAGE_PROMPTS[code];
  if (!language) throw new Error(`Генерация для языка «${code}» пока не настроена.`);
  return language;
};

export const getAllDictionaryCandidates = (words: Word[], code: string): DictionaryCandidate[] => {
  const seen = new Set<string>();
  return words.flatMap(word => {
    const lemma = getWordTranslation(word, code).trim().replace(/\s+/g, ' ');
    const key = lemma.toLocaleLowerCase();
    if (!lemma || seen.has(key)) return [];
    seen.add(key);
    return [{ lemma, translation: (word.ru || '').trim() }];
  });
};

export const getSeedWords = (words: Word[], code: string, count = 25): DictionaryCandidate[] => {
  const candidates = getAllDictionaryCandidates(words, code);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  return candidates.slice(0, count);
};

const METHOD = `Papanda follows the author's method, not a vocabulary drill:
The whole sentence is the unit of language and reflects a meaningful real-world action or state.
Find the predicate first, then subject, attributes of the subject, object and its attributes, circumstances; explain markers through word order, affixes and function words.
Within each sentence, recognise the basis and its added meaning. Unknown words are allowed: structure can be recognised before vocabulary is learned.
Short complete sentences are valuable. State/nominal predicates and naturally implicit subjects are valid. Never pad a sentence just to add words.
Prefer typical neutral constructions, affirmative before negative before questions. Maintain a balanced distribution of tenses and grammatical persons reflecting natural language usage (present, state/continuous, past, future; 1st, 2nd and 3rd person); do not get stuck in a single tense such as exclusively simple past. Follow each task; do not cram every construction into a small batch.
Use frequent idiomatic expressions, plausible agents/actions, concrete coherent situations. No accidental surrealism, moral platitudes or unrelated clauses glued together.
Modifiers, predicates and circumstances must be mutually compatible in the stated scene. Do not rescue a contradictory or odd example by imagining an unstated event or unusual conditions. For example, Cold water boils is unsuitable as a neutral beginner statement: the modifier conflicts with the stated action in an ordinary setting. Choose an attribute that adds useful, plausible information. Case/preposition choices must express the ordinary intended relation without requiring an unstated remote-work, metaphorical or other special context.
Preserve the language's own grammar. Do not force a universal SVO order or explicit copula/subject.`;

/** First pass: compose whole utterances without token annotation. */
export const buildSentenceGenerationPrompt = (
  code: string, seeds: DictionaryCandidate[], count: number, avoid: string[] = [], requiredWord?: string,
  tasks = planSentenceBatch(count, false, 'independent', code), feedback: string[] = [], context: SentenceDraft[] = [],
): string => `COMPOSE_SENTENCES
${METHOD}
LANGUAGE: ${getLanguagePrompt(code).label} (${code})
${getLanguagePrompt(code).grammar}${kazakhGrammarPrompt(code, 'DRAFT')}${code === 'kz' ? contextualKnowledge(tasks, []) : ''}
Write one complete sentence per task, return ONLY JSON [{"taskId":"task-1","sentence":"..."}].
For core use a simple affirmative action/state. For attribute/object/circumstance keep it affirmative and make the focused member identifiable.
For negative/question use a simple, natural scene; complex needs a clear relation between two grammatical bases. Reading is an independent simple affirmative.
${tasks.some(task => task.wordCount) ? 'Respect the min or max in each wordCount field. Count written words separated by spaces, excluding punctuation on its own. For a longer simple sentence, use meaningful details of one scene and keep one grammatical base.' : ''}
Follow each task's structural focus and tense hint (present, continuous/state, past, future). Maintain a natural variety of grammatical persons (1st, 2nd, 3rd person) across tasks.
${tasks.some(t => t.grammarTarget) ? 'Follow grammarTarget in addition to the structural task. For varyContext, change the lexical head and vary the action or participants. For possessive-case, put the third-person possessive marker and the target case on the same noun. In a development step, keep the existing scene and put the target in the added detail.\n' : ''}Usage is a natural example of a requested word/expression: allow a question, negation or multiple clauses if that is how it is normally used. Do not force words like why, never or because into a simple affirmative. Other tasks must not develop a usage task.
${tasks.some(task => task.develops) ? `If develops is present, preserve the earlier scene, predicate and participants; add only the indicated detail. Each result must still sound natural on its own. Do not remove obligatory complements to make the base shorter.
Plan the whole development chain BACKWARDS from the object step: first choose one predicate and participant for which both the short core AND an added direct object are natural. Then derive all earlier and later steps from that same predicate and scene. Never switch verbs between task-1 and task-3. Keep the earlier details in every following step. Do not change tense, polarity, or the subject while adding a detail.
In a chain containing an object task, choose a predicate allowing an optional object (reading, drawing, drinking etc.), not an intransitive action like sleeping or arriving. If the verb requires an object, include it from task-1 and make it more specific at the object step. Do not write an incomplete core.` : `These are independent sentences for the main trainer, never a growing series. Use different scenes, participants and predicates across tasks and previously accepted context. Vary sentence length and construction; do not take an earlier sentence and add an adjective, object or circumstance. Structural focus is a property of each independent sentence, not a progression between sentences.`}
For complex, use two closely related actions with an obvious temporal, conditional, causal or coordinating link. Strictly follow the language's rules for sequence of tenses (or mood/aspect choice) and clause word order (e.g. verb-final subordinate clauses and V2 main-clause inversion in German, no inversion in English/French indirect questions, no future/conditional after conditional if/si). Use a causal conjunction only when the second clause really explains the first; the result of an action is not its cause.
For tasks without develops use independent scenes. Avoid exact duplicate sentences and near-duplicate expansions of the same scene.
TASKS: ${JSON.stringify(tasks)}
Already accepted sentences: ${JSON.stringify(context)}
For ordinary tasks choose familiar, concrete words freely. Do not construct a scene from unrelated dictionary entries. Only a requested word is mandatory.
Requested word hint, if any: ${JSON.stringify(seeds)}
${requiredWord ? `The task task-1 must use the lexeme/expression ${JSON.stringify(requiredWord)} naturally, inflected if needed.` : ''}
Avoid exact duplicates: ${JSON.stringify(avoid)}
Correct these problems from the previous attempt: ${JSON.stringify(feedback.slice(0, 8))}`;

export const buildSentenceAnnotationPrompt = (code: string, tasks: SentenceTask[], drafts: SentenceDraft[], context: SentenceDraft[] = [],
  analyses = preliminaryAnalyses(code, drafts)): string => {
  const local = drafts.flatMap(d => {
    const a = analyses.get(d.taskId);
    return a?.sentence === d.sentence ? [a] : [];
  });
  return `REVIEW_AND_ANNOTATE
${METHOD}
${code === 'kz' ? contextualKnowledge(tasks, local) + analysisPrompt(local) : ''}
LANGUAGE: ${getLanguagePrompt(code).label} (${code})
${getLanguagePrompt(code).grammar}${kazakhGrammarPrompt(code, 'ANNOTATION')}
Review drafts independently on three criteria: naturalness/grammar and plausible meaning (natural), fit to assigned structural exercise including development relationship (taskFit), reliability of grammatical analysis AND Russian translation (analysisReliable).
${tasks.some(t => t.grammarTarget) ? 'For a grammarTarget, taskFit also requires the actual form and intended function in this text. Annotate its written morphemes and syntactic role from evidence. For possessive-case, check both markers on the same word. An inflection label or similar-looking ending is insufficient.\n' : ''}Reject doubtful items by omitting them. Do not repair or change sentence text in this pass. A check is not automatically true because a previous model produced the sentence.
Check meaning before annotation: a grammatically well-formed sentence with an incompatible modifier/action or an unexplained unusual circumstance must be omitted. Do not mark natural:true merely because the words have identifiable grammatical roles.
TASKS: ${JSON.stringify(tasks)}
DRAFTS: ${JSON.stringify(drafts)}
Neighbouring drafts or previously accepted context, only for checking development relationships (do not return it): ${JSON.stringify(context)}
For each accepted draft return taskId, sentence unchanged, review {natural:true,taskFit:true,analysisReliable:true}, literalTranslation and words.
literalTranslation: a complete grammatical Russian translation, not an interlinear gloss or list of token translations. Preserve the order of sentence MEMBERS as far as Russian grammar permits, but translate each phrase as a unit with normal Russian word order INSIDE it. She bought a book yesterday → Она купила книгу вчера, not Вчера она купила книгу. Russian prepositions must precede their noun even if the source uses postpositions. Do not concatenate grammatical labels instead of translating.
Choose the closest grammatical Russian wording. Preserve tense, negation, voice, and who performs or undergoes the action wherever Russian allows it. Prefer a direct equivalent for the predicate and use the same sense in its token gloss. Il treno non parte. → Поезд не отходит. The active intransitive parte is glossed «отходит».
Natural Russian word order takes priority over mechanically copying the source order, especially in questions: Қыз кітап оқыды ма? → Читала ли девочка книгу?, not Девочка книгу читала ли? Translate analytical predicates as a unit: Қыз ұйықтаған жоқ → Девочка не спала, never Девочка спавшей нет. Explain the source construction through token glosses, not by breaking the Russian whole-sentence translation.
For example, Кішкентай бала үстел басында хат жазады → Маленький ребёнок за столом письмо пишет. The phrase үстел басында is за столом, never стол у басы. No untranslated source fragments in the Russian sentence except proper names. Before accepting, read the Russian translation independently: every phrase must be meaningful Russian and must express the source meaning; otherwise correct the translation or omit the item.
words in reading order: text, label (part of speech), role, clauseIndex, parts, translation, dictionary_form.
For inflected words, refine label with a reliable grammatical form in parentheses, e.g. Verb (Past Simple), Noun (Dative), Verb (Passato prossimo); use Infinitive, Participle or Gerund for those forms. These labels feed encounter statistics. Describe only the actual form of this token in context; do not copy a compound tense onto every auxiliary. Keep plain part-of-speech labels when the form is uncertain, and keep Pronoun for clitic pronouns.
text must match the written surface exactly, excluding surrounding sentence punctuation. Keep internal hyphens/apostrophes. No missing, added, reordered or merged words. French elisions may split immediately after apostrophe (n’ + a). Keep other written words whole.
role is a sentence member, NOT a part of speech: ${ROLE_VALUES.join(', ')}. A noun is not necessarily Subject. Every piece of a compound predicate, including auxiliaries and predicate negation, has role Predicate, even when separated by the subject. An adjective used predicatively is Predicate, not Attribute. Use Attribute_Subject for a subject's modifier and Attribute_Object for an object's modifier, so the trainer reveals each after its head. Articles retain Article.
predicateExplanation: only on the first Predicate token of a clause, when its predicate has several words working as one verb form (auxiliary, modal or analytical negation). Write one or two short sentences of correct Russian and do two things: (1) give the joint meaning of the whole predicate in this context as a natural Russian translation, e.g. «Вместе — “не пришёл”.» Use the actual contextual sense of these forms, never an approximate or unrelated verb; (2) say what each source form contributes, e.g. «слово «come» называет действие, «did» выражает прошедшее время, «not» отрицает действие». Cite every source-language word only inside «...» with its exact spelling from the sentence: never write a bare foreign word outside quotes, never mix Latin letters into a Russian word, and never start a Russian clause with a bare foreign token. Do not claim that a present-tense auxiliary alone expresses the past: it helps form the compound past. Re-read the Russian before returning — the learner sees this text verbatim, so it must have no typos or truncated words. Leave the field out for single-word predicates or coordinated independent predicates.
clauseIndex: nonnegative integer identifying a grammatical base. Main clause 0, subordinate clauses 1 onwards in dependency order; coordinate clauses in reading order. Embedded clauses may interrupt another clause's tokens. Conjunction of nouns does NOT start a new clause. Put a clause linker in the clause it introduces. Each clause must include its predicate, including nominal predicates. All parts of ONE compound predicate (auxiliary, negation, participle, nominal part) share the same clauseIndex: new number only when a different grammatical base begins, never at «non»/«not»/«жоқ» or at an auxiliary verb inside the same predicate.
parts: surface pieces concatenating EXACTLY to text, preserving capitalization. Highlight all reliably identifiable grammatical markers, including plural, case, possession, agreement, tense, negation and participle prefixes; do not limit segmentation to predicates. Do not hide a transparent ending in [text] or combine a chain of known affixes into one part. Spelling changes belong to the surface stem: stopped → ["stopp","ed"], never ["stop","ped"]. If genuinely unsure keep [text]; this means segmentation unavailable, not proof of indivisibility. Irregular whole-word forms need no invented suffix. ${getLanguagePrompt(code).morphology}
dictionary_form: actual lemma, never a part-of-speech label or unrelated dictionary hint. Each token has its own lemma, not a multiword expression substituted for a single token.
translation: contextual Russian gloss of the token in its current form; concise grammatical gloss allowed for function words. A grammatical article is not a demonstrative or numeral: the ≠ этот, a ≠ один; use short gloss «опред.» for definite articles and «неопред.» for indefinite articles. When an English do/does/has auxiliary accompanies another verb, gloss its auxiliary function as «${AUXILIARY_VERB_GLOSS}», not lexical «делает» or «имеет». In a Kazakh analytical negative with жоқ, the preceding verbal form must not receive an isolated Russian participial gloss such as «спавшая» or «сорвавшая».
${code === 'it' ? `Distinguish articles from homographic clitic pronouns by context, never spelling alone: in La ragazza legge, La is Article; in La vedo and Lo leggo, La/Lo are direct-object pronouns (role Object, label Pronoun); in Gli parlo and Le scrivo, Gli/Le are indirect-object pronouns (role Object, label Pronoun). Pronouns must have label Pronoun, not Article or Predicate. A true article introduces a noun phrase, possibly across adjectives. Translate compound tenses as one predicate. Gloss auxiliary avere/essere «${AUXILIARY_VERB_GLOSS}» and gloss the participle with the action of the whole construction in context. Example: L'amico non ha telefonato ieri. → Друг не позвонил вчера (non → «не», ha → «${AUXILIARY_VERB_GLOSS}», telefonato → «позвонил», label Participle, lemma telefonare); Il treno è partito presto. → Поезд отправился рано (è → «${AUXILIARY_VERB_GLOSS}», partito → «отправился», label Participle, lemma partire). Reject lexical «имеет»/«есть» or participial «позвонивший»/«отправившийся» here even when the whole-sentence translation is correct. In Ha un libro, avere expresses possession and keeps its lexical gloss; in La casa è grande, essere is a copula with a predicative adjective. For Ha abbaiato (the dog barked) predicateExplanation must read like «Вместе — “залаял”. «abbaiato» называет действие, «ha» помогает образовать прошедшее время и указывает на 3-е лицо единственного числа.»` : ''}
Optional syntaxLinks: describe only defensible relationships using zero-based indexes into words, in surface order within each endpoint. Keep all parts of a compound predicate together. Attach an attribute to the word it modifies and use clause links only between different clauses. Give a short Russian question and observable evidence. Omit uncertain links and never create indexes for omitted words. Set status to proposed.
Return ONLY the JSON array. Do not accept weak candidates to fill a quota.`;
};

const ROLE_VALUES: SyntaxRole[] = ['Predicate', 'Subject', 'Attribute', 'Attribute_Subject', 'Object', 'Attribute_Object',
  'Circumstance', 'Adverbial', 'Conjunction', 'Preposition', 'Particle', 'Article', 'Other'];

export const DRAFT_ARRAY_SCHEMA = {
  type: 'array', items: { type: 'object', properties: { taskId: { type: 'string' }, sentence: { type: 'string' } }, required: ['taskId', 'sentence'] },
};
export const TOKEN_SCHEMA = {
  type: 'object', properties: {
    text: { type: 'string' }, label: { type: 'string' }, role: { type: 'string', enum: ROLE_VALUES },
    clauseIndex: { type: 'integer' }, parts: { type: 'array', items: { type: 'string' } },
    translation: { type: 'string' }, dictionary_form: { type: 'string' }, predicateExplanation: { type: 'string' },
  }, required: ['text', 'label', 'role', 'clauseIndex', 'parts', 'translation', 'dictionary_form'],
};
export const SENTENCE_ARRAY_SCHEMA = {
  type: 'array', items: {
    type: 'object', properties: {
      taskId: { type: 'string' }, sentence: { type: 'string' }, literalTranslation: { type: 'string' },
      review: { type: 'object', properties: { natural: { type: 'boolean' }, taskFit: { type: 'boolean' }, analysisReliable: { type: 'boolean' } }, required: ['natural', 'taskFit', 'analysisReliable'] },
      words: { type: 'array', items: TOKEN_SCHEMA },
      syntaxLinks: { type: 'array', items: { type: 'object', properties: {
        head: { type: 'array', items: { type: 'integer' } },
        dependent: { type: 'array', items: { type: 'integer' } },
        kind: { type: 'string', enum: ['subject', 'object', 'modifier', 'circumstance', 'clause', 'coordination'] },
        question: { type: 'string' }, evidence: { type: 'string' },
        status: { type: 'string', enum: ['proposed'] },
      }, required: ['head', 'dependent', 'kind', 'question', 'evidence', 'status'] } },
    }, required: ['taskId', 'sentence', 'literalTranslation', 'review', 'words'],
  },
};
