const EDGE_PUNCTUATION_RE = /^[.,;:!?¿¡"«»„“”()…—–\-]+|[.,;:!?¿¡"«»„“”()…—–\-]+$/gu;

// Kazakh auxiliary verbs and particles that combine with a converb or participle
// into one analytical predicate.
const KAZAKH_AUXILIARIES_RE = /^(?:отыр|тұр|жатыр|жүр|отырмын|отырсың|отырсыз|отырмыз|тұрмын|тұрсың|тұрсыз|тұрмыз|жатырмын|жатырсың|жатырсыз|жатырмыз|жүрмін|жүрсің|жүрсіз|жүрміз|еді|едім|едің|едіңіз|едік|екен|екенмін|екенсің|екенбіз|берді|бердім|бердің|беріп|кетті|кеттім|кеттің|кетіп|қалды|қалдым|қалдың|қалып|келді|келдім|келдің|келіп|жөнелді|жөнелдім|бастады|бастадым|шығар|шығармын|шығарсың|шығарсыз|шығармыз|болады|болды|болар|жоқ|емес|емеспін|емессің|емессіз|емеспіз)$/iu;
const KAZAKH_PREDICATE_PARTICLES_RE = /^(?:ғой|қой|ма|ме|ба|бе|па|пе|ау|ай|шы|ші)$/iu;
const KAZAKH_CONVERB_RE = /[а-яәіңғүұқөһ]{2,}(?:ып|іп|п|ғалы|гелі|қалы|келі)$/iu;
const KAZAKH_PARTICIPLE_RE = /[а-яәіңғүұқөһ]{2,}(?:ған|ген|қан|кен|атын|етін|йтын|йтін)$/iu;

export interface KazakhSentenceHints {
  analyticalPredicates: string[];
  converbs: string[];
}

const stripEdgePunctuation = (token: string): string => token.trim().replace(EDGE_PUNCTUATION_RE, '');

/**
 * Rule-based Kazakh morpho-syntactic pre-analyzer.
 * Detects likely analytical predicate chains and converb forms to guide
 * AI annotation and verify clause structure against the dialectical method.
 */
export function analyzeKazakhSentenceHints(sentence: string): KazakhSentenceHints {
  const hints = kazakhHintSpans(sentence);
  return {
    analyticalPredicates: hints.filter(h => h.kind === 'predicate').map(h => h.text),
    converbs: hints.filter(h => h.kind === 'converb').map(h => h.text),
  };
}

export function kazakhHintSpans(sentence: string) {
  const matches = [...sentence.matchAll(/\S+/gu)];
  const rawTokens = matches.map(m => m[0]);
  const hints: { kind: 'predicate' | 'converb'; text: string; start: number; end: number }[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const clean = stripEdgePunctuation(rawTokens[i]);
    if (!clean) continue;
    const start = matches[i].index + rawTokens[i].indexOf(clean);
    const hasTrailingComma = /[,;]$/.test(rawTokens[i]);

    if (!hasTrailingComma && (KAZAKH_CONVERB_RE.test(clean) || KAZAKH_PARTICIPLE_RE.test(clean))) {
      const chain = [clean];
      let j = i + 1;
      while (j < rawTokens.length) {
        const nextClean = stripEdgePunctuation(rawTokens[j]);
        if (!nextClean) {
          break;
        }
        if (KAZAKH_AUXILIARIES_RE.test(nextClean) || (chain.length > 1 && KAZAKH_PREDICATE_PARTICLES_RE.test(nextClean))) {
          chain.push(nextClean);
          j++;
          continue;
        }
        break;
      }
      if (chain.length > 1) {
        const last = chain[chain.length - 1];
        hints.push({ kind: 'predicate', text: chain.join(' '), start,
          end: matches[j - 1].index + rawTokens[j - 1].indexOf(last) + last.length });
        i = j - 1;
        continue;
      }
    }

    if (KAZAKH_CONVERB_RE.test(clean)) {
      hints.push({ kind: 'converb', text: clean, start, end: start + clean.length });
    }
  }

  return hints;
}

interface RawCandidateWord {
  text?: unknown;
  label?: unknown;
  role?: unknown;
  clauseIndex?: unknown;
  parts?: unknown;
  translation?: unknown;
  dictionary_form?: unknown;
  predicateExplanation?: unknown;
}

interface RawSentenceCandidate {
  taskId?: unknown;
  sentence?: unknown;
  literalTranslation?: unknown;
  review?: unknown;
  words?: unknown;
  syntaxLinks?: unknown;
}

const isPurePunctuationToken = (word: RawCandidateWord): boolean => {
  if (typeof word.text !== 'string') return false;
  return stripEdgePunctuation(word.text) === '';
};

const isKazakhConverbToken = (word: RawCandidateWord): boolean => {
  if (typeof word.text !== 'string') return false;
  const clean = stripEdgePunctuation(word.text);
  return KAZAKH_CONVERB_RE.test(clean);
};

/**
 * Deterministic post-repair for Kazakh literary corpus annotations:
 * 1. Drops stray pure-punctuation tokens (e.g. standalone dialogue dashes) that would fail token alignment.
 * 2. Repairs clauses that lack a Predicate:
 *    - If a predicate-less clause has its own Subject AND ends in a Kazakh converb (-ып/-іп/-п)
 *      while the next clause also has a Subject + Predicate, promote the converb to Predicate.
 *    - Otherwise merge the predicate-less clause into an adjacent clause that has a Predicate
 *      (preferring the following clause, since Kazakh dependent converbs precede the main verb).
 * 3. Compacts clauseIndex values to 0, 1, 2... without gaps.
 */
export function repairKazakhCorpusCandidate(candidate: unknown, originalWords?: number[]): unknown {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return candidate;
  const raw = candidate as RawSentenceCandidate;
  if (!Array.isArray(raw.words)) return candidate;

  const positions = new Map<number, number>();
  const words = (raw.words as RawCandidateWord[]).flatMap((word, index) => {
    if (!word || typeof word !== 'object' || isPurePunctuationToken(word)) return [];
    originalWords?.push(index);
    positions.set(index, positions.size);
    return [{ ...word }];
  });

  if (!words.length) return candidate;

  const hasAnyPredicate = words.some(w => w.role === 'Predicate');
  if (!hasAnyPredicate) return { ...raw, words };

  // Normalize missing or invalid clauseIndex values conservatively before clause repair.
  if (words.some(w => typeof w.clauseIndex !== 'number' || !Number.isSafeInteger(w.clauseIndex) || w.clauseIndex < 0)) {
    let lastValid = 0;
    for (const w of words) {
      if (typeof w.clauseIndex === 'number' && Number.isSafeInteger(w.clauseIndex) && w.clauseIndex >= 0) {
        lastValid = w.clauseIndex;
      } else {
        w.clauseIndex = lastValid;
      }
    }
  }

  const getClauseIds = () =>
    [...new Set(words.map(w => w.clauseIndex as number))].sort((a, b) => a - b);

  // Step A: if a predicate-less clause has its own Subject and ends with a converb (-ып/-іп/-п),
  // and another clause has both Subject and Predicate, treat the converb as that clause's Predicate.
  for (const clauseId of getClauseIds()) {
    const clauseWords = words.filter(w => w.clauseIndex === clauseId);
    if (clauseWords.some(w => w.role === 'Predicate')) continue;
    const hasOwnSubject = clauseWords.some(w => w.role === 'Subject');
    const otherHasSubjectAndPredicate = getClauseIds().some(otherId => {
      if (otherId === clauseId) return false;
      const otherWords = words.filter(w => w.clauseIndex === otherId);
      return otherWords.some(w => w.role === 'Subject') && otherWords.some(w => w.role === 'Predicate');
    });
    if (hasOwnSubject && otherHasSubjectAndPredicate) {
      const lastConverb = [...clauseWords].reverse().find(isKazakhConverbToken);
      if (lastConverb) {
        lastConverb.role = 'Predicate';
      }
    }
  }

  // Step B: merge any remaining predicate-less clause into the nearest clause with a Predicate
  // (preferring the following clause for head-final Kazakh).
  const initialIds = getClauseIds();
  const clauseHasPredicate = new Map<number, boolean>(
    initialIds.map(id => [id, words.some(w => w.clauseIndex === id && w.role === 'Predicate')]),
  );

  for (let idx = 0; idx < initialIds.length; idx++) {
    const id = initialIds[idx];
    if (clauseHasPredicate.get(id)) continue;

    let targetId: number | undefined;
    for (let forward = idx + 1; forward < initialIds.length; forward++) {
      if (clauseHasPredicate.get(initialIds[forward])) {
        targetId = initialIds[forward];
        break;
      }
    }
    if (targetId === undefined) {
      for (let backward = idx - 1; backward >= 0; backward--) {
        if (clauseHasPredicate.get(initialIds[backward])) {
          targetId = initialIds[backward];
          break;
        }
      }
    }
    if (targetId !== undefined) {
      for (const w of words) {
        if (w.clauseIndex === id) w.clauseIndex = targetId;
      }
    }
  }

  // Step C: compact clauseIndex values to 0, 1, 2... in order of first appearance.
  const orderMap = new Map<number, number>();
  for (const w of words) {
    const c = w.clauseIndex as number;
    if (!orderMap.has(c)) {
      orderMap.set(c, orderMap.size);
    }
    w.clauseIndex = orderMap.get(c)!;
  }

  if (positions.size === raw.words.length || !Array.isArray(raw.syntaxLinks)) return { ...raw, words };
  // Never let removal of a dash silently redirect an endpoint to the next word.
  const remap = (span: unknown) => Array.isArray(span) ? span.map(i => positions.get(i)) : undefined;
  const syntaxLinks = raw.syntaxLinks.map(link => ({
    ...link, head: remap(link?.head), dependent: remap(link?.dependent),
  }));
  return { ...raw, words, syntaxLinks };
}
