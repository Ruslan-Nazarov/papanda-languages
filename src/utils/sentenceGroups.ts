import { SyntaxRole, Token } from '../models/types';
import { inferImplicitSubject } from './implicitSubject';

// Reveal / display order of sentence members (Papanda dialectical method).
export const ROLE_DISPLAY_ORDER: SyntaxRole[] = [
  'Predicate', 'Subject', 'Attribute_Subject', 'Object',
  'Attribute_Object', 'Circumstance', 'Adverbial', 'Attribute',
  'Conjunction', 'Preposition', 'Particle', 'Article', 'Other',
];

const MODIFIERS = new Set<SyntaxRole>(['Attribute', 'Attribute_Subject', 'Attribute_Object']);
const ADVERBIALS = new Set<SyntaxRole>(['Circumstance', 'Adverbial']);
const ARTICLE_HEADS = new Set<SyntaxRole>(['Predicate', 'Subject', 'Object', 'Circumstance', 'Adverbial']);
// Degree/intensifier adverbs that form a single phrase with the following adverb/adjective.
const INTENSIFIER_ADVERB_RE = /^(?:very|quite|too|so|really|extremely|rather|fairly|pretty|molto|troppo|abbastanza|poco|assai|sehr|zu|ganz|recht|ziemlich|très|trop|assez|bien|fort|muy|bastante|demasiado|tan|өте|тым|аса|нағыз|ең|valde|nimis|admodum|tam|satis)$/iu;
const PREPOSITION_WORD_RE = /^(?:in|on|at|to|for|by|with|from|of|into|onto|near|over|under|through|during|before|after|since|until|a|da|di|su|per|con|tra|fra|nel|nella|nello|nei|negli|nelle|sul|sulla|sullo|sui|sugli|sulle|al|alla|allo|ai|agli|alle|dal|dalla|dallo|dai|dagli|dalle|del|della|dello|dei|degli|delle|en|de|por|para|sin|sobre|entre|hacia|hasta|dans|sur|sous|avec|sans|pour|par|chez|vers|au|aux|du|des|an|auf|aus|bei|mit|nach|seit|von|zu|zum|zur|im|am|um|durch|für|gegen|ohne|unter|über|vor|hinter|neben|zwischen|ab|ad|ex|cum|pro|sine|sub|inter)$/iu;
// Words that can stand inside one predicate chain without making it a clause:
// negation, a preposition, an article of a nominal predicate, an adverbial.
const PREDICATE_CHAIN_FILLERS = new Set<SyntaxRole>(['Particle', 'Preposition', 'Article', 'Circumstance', 'Adverbial']);
const CLAUSE_BREAKERS = new Set<SyntaxRole>(['Subject', 'Conjunction']);

export interface TokenGroup {
  clauseIndex: number;
  role: SyntaxRole;
  tokenIndices: number[];
}

export interface DashedUnitFrame {
  kind: 'predicate' | 'article';
  role: SyntaxRole;
  indices: number[];
}

/** Attach a misplaced conjunction at a clear clause boundary to the clause it introduces. */
export const normalizeClauseLinkers = (words: Token[]): Token[] => words.map((word, index) => {
  const clause = word.clauseIndex;
  const next = words[index + 1];
  const nextClause = next?.clauseIndex;
  if (word.role !== 'Conjunction' || clause === undefined || nextClause === undefined ||
    nextClause <= clause || next.role === 'Conjunction') return word;

  const before = words.slice(0, index);
  const after = words.slice(index + 1);
  // The preceding clause must end here and the following one must start here.
  // A conjunction in a clause that resumes after an embedded clause stays in place.
  if (before.some(token => token.clauseIndex === nextClause) || after.some(token => token.clauseIndex === clause) ||
    !before.some(token => token.clauseIndex === clause && token.role === 'Predicate') ||
    !after.some(token => token.clauseIndex === nextClause && token.role === 'Predicate')) return word;

  return { ...word, clauseIndex: nextClause };
});

/**
 * The annotation model sometimes starts a "new clause" at the negation or at an
 * auxiliary of one analytical predicate ("Il treno non | è arrivato in orario").
 * Such a split turns every predicate part into its own clause: the reveal order
 * gains a phantom step and the dashed compound-predicate frame disappears,
 * because a frame needs at least two Predicate tokens in one clause.
 *
 * Join a predicate with the previous one when only fillers stand between them
 * (no subject, no conjunction) and the whole later clause is just that
 * continuation. Real clauses keep their own participants and conjunction, so
 * they are never merged.
 */
export const normalizePredicateChains = (words: Token[]): Token[] => {
  if (words.length < 2 || !words.some(word => word.role === 'Predicate') ||
    !words.every(word => Number.isSafeInteger(word.clauseIndex) && word.clauseIndex! >= 0)) return words;

  const byClause = new Map<number, Token[]>();
  for (const word of words) {
    const list = byClause.get(word.clauseIndex!) ?? [];
    list.push(word);
    byClause.set(word.clauseIndex!, list);
  }
  const isContinuation = (clause: number) => {
    const list = byClause.get(clause) ?? [];
    return list.length > 0 && list.every(word => word.role === 'Predicate' || PREDICATE_CHAIN_FILLERS.has(word.role));
  };

  const parent = new Map<number, number>();
  const find = (clause: number): number => {
    const next = parent.get(clause);
    return next === undefined || next === clause ? clause : find(next);
  };
  const merged = new Set<number>();
  const previousPredicate = (index: number) => {
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      const role = words[cursor].role;
      if (role === 'Predicate') return cursor;
      if (CLAUSE_BREAKERS.has(role) || !PREDICATE_CHAIN_FILLERS.has(role)) return -1;
    }
    return -1;
  };
  for (let index = 1; index < words.length; index++) {
    if (words[index].role !== 'Predicate') continue;
    const previous = previousPredicate(index);
    if (previous < 0) continue;
    const first = find(words[previous].clauseIndex!);
    const second = find(words[index].clauseIndex!);
    if (first === second || !isContinuation(second)) continue;
    parent.set(second, first);
    merged.add(second);
  }
  if (!merged.size) return words;

  const survivors = [...byClause.keys()].filter(clause => !merged.has(clause)).sort((a, b) => a - b);
  const renumbered = new Map(survivors.map((clause, order) => [clause, order]));
  return words.map(word => ({ ...word, clauseIndex: renumbered.get(find(word.clauseIndex!))! }));
};

/**
 * Splits a sentence's tokens into clauses, then groups each clause's tokens by
 * syntactic role and orders the groups the way the trainer reveals them.
 * Roles remain separate here for the independent structure exercise.
 * The trainer uses computeSentenceRevealGroups to reveal articles with heads.
 *
 * New annotations carry explicit clause IDs, including interrupted main clauses.
 * Legacy data uses a conservative heuristic: only split at a conjunction when
 * complete subject/predicate bases can be found on both sides.
 * A run of consecutive Predicate tokens is ONE verb group ("did not support",
 * "will not buy") and never starts a new clause.
 */
const startsSubjectPhrase = (words: Token[], index: number): boolean => {
  for (let i = index; i < words.length; i++) {
    if (words[i].role === 'Subject') return true;
    if (words[i].role !== 'Article' && !MODIFIERS.has(words[i].role)) return false;
  }
  return false;
};

const clauseTokens = (words: Token[]) => {
  const hasExplicitClauses = words.every(word => Number.isSafeInteger(word.clauseIndex) && word.clauseIndex! >= 0);
  if (hasExplicitClauses) {
    return normalizePredicateChains(normalizeClauseLinkers(words)).map((word, originalIndex) =>
      ({ role: word.role, clauseIndex: word.clauseIndex!, originalIndex }));
  }

  let currentClause = 0;
  let seenPredicate = false;
  let seenSubject = false;
  let splitAfter = false;
  const leadingSubordinator = words[0]?.role === 'Conjunction';

  return words.map((word, originalIndex) => {
    if (splitAfter) {
      currentClause++;
      seenPredicate = false;
      seenSubject = false;
      splitAfter = false;
    }
    const rest = words.slice(originalIndex + 1);
    const fromHere = words.slice(originalIndex);
    if (word.role === 'Conjunction' && seenPredicate && (seenSubject || /^postposition$/iu.test(word.label)) &&
      rest.some(token => token.role === 'Subject') && rest.some(token => token.role === 'Predicate')) {
      if (/^postposition$/iu.test(word.label)) {
        splitAfter = true;
      } else {
        currentClause++;
        seenPredicate = false;
        seenSubject = false;
      }
    } else if (leadingSubordinator && currentClause === 0 && seenSubject && seenPredicate && word.role !== 'Predicate') {
      const prev = words[originalIndex - 1];
      const afterKazakhConditional = prev?.role === 'Predicate' &&
        /(?:са|се)(?:м|ң|ңыз|ңіз|қ|к|ңдар|ңдер|ңыздар|ңіздер)?$/iu.test(prev.text) &&
        fromHere.some(token => token.role === 'Predicate');
      const atMainClauseSubject = startsSubjectPhrase(words, originalIndex) &&
        prev?.role !== 'Conjunction' &&
        rest.some(token => token.role === 'Predicate') &&
        !fromHere.some(token => token.role === 'Conjunction');
      if (afterKazakhConditional || atMainClauseSubject) {
        currentClause++;
        seenPredicate = false;
        seenSubject = false;
      }
    }

    if (word.role === 'Predicate') seenPredicate = true;
    if (word.role === 'Subject') seenSubject = true;

    return { role: word.role, clauseIndex: currentClause, originalIndex };
  });

};

const articleHeads = (words: Token[], withClause: ReturnType<typeof clauseTokens>) => {
  const heads = new Map<number, number>();
  withClause.forEach((word, index) => {
    if (word.role !== 'Article') return;
    // Look past prenominal modifiers, but never past a clause boundary or
    // another function word. Unknown attachments keep the fallback order.
    const head = withClause.slice(index + 1).find(next =>
      next.clauseIndex !== word.clauseIndex || !MODIFIERS.has(next.role));
    if (head?.clauseIndex === word.clauseIndex && ARTICLE_HEADS.has(head.role) &&
      (head.role !== 'Predicate' || /^(Noun|Adjective)$/iu.test(words[head.originalIndex].label))) {
      heads.set(index, head.originalIndex);
    }
  });
  return heads;
};

/**
 * Maps each token in an adverbial or modifier phrase to a shared anchor index so
 * one multi-word phrase (e.g. "molto bene", "өте жылы", "ағаш астында", "by the teacher")
 * stays together while distinct adverbials or attributes in the same clause become separate steps.
 */
const revealPhraseAnchors = (words: Token[], withClause: ReturnType<typeof clauseTokens>): Map<number, number> => {
  const link = new Map<number, number>();
  for (let i = 0; i < withClause.length; i++) {
    const { role, clauseIndex } = withClause[i];
    const label = words[i].label || '';
    if (MODIFIERS.has(role) && /adverb/iu.test(label)) {
      const next = withClause[i + 1];
      if (next && next.clauseIndex === clauseIndex && next.role === role) {
        link.set(i, i + 1);
      }
    } else if (ADVERBIALS.has(role)) {
      if (/adverb/iu.test(label) && INTENSIFIER_ADVERB_RE.test(words[i].text.trim())) {
        const next = withClause[i + 1];
        if (next && next.clauseIndex === clauseIndex && ADVERBIALS.has(next.role) &&
          /adverb|adjective/iu.test(words[next.originalIndex].label || '')) {
          link.set(i, i + 1);
        }
      } else if (/preposition/iu.test(label) || PREPOSITION_WORD_RE.test(words[i].text.trim())) {
        const head = withClause.slice(i + 1).find(next =>
          next.clauseIndex !== clauseIndex || (next.role !== 'Article' && !MODIFIERS.has(next.role)));
        if (head && head.clauseIndex === clauseIndex && ADVERBIALS.has(head.role)) {
          link.set(i, head.originalIndex);
        }
      } else if (/postposition/iu.test(label)) {
        let headIndex = -1;
        for (let j = i - 1; j >= 0; j--) {
          const prev = withClause[j];
          if (prev.clauseIndex !== clauseIndex) break;
          if (prev.role === 'Article' || MODIFIERS.has(prev.role)) continue;
          if (ADVERBIALS.has(prev.role)) headIndex = prev.originalIndex;
          break;
        }
        if (headIndex >= 0) link.set(i, headIndex);
      }
    }
  }
  const anchors = new Map<number, number>();
  for (let i = 0; i < words.length; i++) {
    let cursor = i;
    const seen = new Set<number>();
    while (link.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = link.get(cursor)!;
    }
    anchors.set(i, cursor);
  }
  return anchors;
};

const ATTRIBUTE_ROLES = new Set<SyntaxRole>(['Attribute', 'Attribute_Subject', 'Attribute_Object']);
const ATTRIBUTE_HEAD_ROLES = new Set<SyntaxRole>(['Subject', 'Object', 'Circumstance', 'Adverbial']);

const findAdjacentAttributeHead = (
  words: Token[],
  tokenIndex: number,
  clauseIndex: number,
  tokenClause: Map<number, number>,
): number | undefined => {
  const scan = (step: 1 | -1, acceptRole: (token: Token) => boolean): number | undefined => {
    for (let cursor = tokenIndex + step; cursor >= 0 && cursor < words.length; cursor += step) {
      if (tokenClause.get(cursor) !== clauseIndex) break;
      const candidate = words[cursor];
      if (ATTRIBUTE_ROLES.has(candidate.role) || candidate.role === 'Article') continue;
      if (acceptRole(candidate)) return cursor;
      break;
    }
    return undefined;
  };

  return (
    scan(1, token => ATTRIBUTE_HEAD_ROLES.has(token.role)) ??
    scan(-1, token => ATTRIBUTE_HEAD_ROLES.has(token.role)) ??
    scan(1, token => token.role === 'Predicate') ??
    scan(-1, token => token.role === 'Predicate')
  );
};

const buildGroups = (words: Token[] | undefined | null, reveal: boolean): TokenGroup[] => {
  if (!words?.length) return [];
  const withClause = clauseTokens(words);
  const heads = reveal ? articleHeads(words, withClause) : new Map<number, number>();
  const anchors = reveal ? revealPhraseAnchors(words, withClause) : new Map<number, number>();
  const tokenClause = new Map(withClause.map(w => [w.originalIndex, w.clauseIndex]));

  const groupsMap = new Map<string, TokenGroup>();
  withClause.forEach(w => {
    const head = heads.get(w.originalIndex);
    const role = head === undefined ? w.role : words[head].role;
    const splitUnit = reveal && (MODIFIERS.has(role) || ADVERBIALS.has(role));
    const unitId = splitUnit ? `-${anchors.get(head ?? w.originalIndex) ?? w.originalIndex}` : '';
    const key = `${w.clauseIndex}-${role}${unitId}`;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, { clauseIndex: w.clauseIndex, role, tokenIndices: [] });
    }
    groupsMap.get(key)!.tokenIndices.push(w.originalIndex);
  });

  const roleIndex = (role: SyntaxRole) => {
    const index = ROLE_DISPLAY_ORDER.indexOf(role);
    return index === -1 ? 99 : index;
  };

  const rank = (group: TokenGroup): number => {
    if (reveal && group.role === 'Attribute' && group.tokenIndices.length > 0) {
      const headIndex = findAdjacentAttributeHead(words, group.tokenIndices[0], group.clauseIndex, tokenClause);
      const headRole = headIndex !== undefined ? words[headIndex].role : undefined;
      if (headRole === 'Predicate') return roleIndex('Predicate') + 0.5;
      if (headRole === 'Subject') return roleIndex('Attribute_Subject');
      if (headRole === 'Object') return roleIndex('Attribute_Object');
      return roleIndex('Attribute');
    }
    const effectiveRole = reveal && group.role === 'Adverbial' ? 'Circumstance' : group.role;
    return roleIndex(effectiveRole);
  };

  return Array.from(groupsMap.values()).sort((a, b) => {
    if (a.clauseIndex !== b.clauseIndex) return a.clauseIndex - b.clauseIndex;
    const roleDiff = rank(a) - rank(b);
    if (roleDiff !== 0) return roleDiff;
    return a.tokenIndices[0] - b.tokenIndices[0];
  });
};

export const computeSentenceGroups = (words: Token[] | undefined | null): TokenGroup[] => buildGroups(words, false);

/** Reveal steps may contain articles; individual tokens keep their own roles. */
export const computeSentenceRevealGroups = (words: Token[] | undefined | null): TokenGroup[] => buildGroups(words, true);

/** A manual tap opens only this word and its articles, or the article and its head. */
export const tokenRevealIndices = (words: Token[], index: number): number[] => {
  const heads = articleHeads(words, clauseTokens(words));
  const head = heads.get(index) ?? index;
  return [head, ...[...heads].filter(([, linkedHead]) => linkedHead === head).map(([article]) => article)]
    .sort((a, b) => a - b);
};

/**
 * Multi-word syntactic units that receive an outer dashed frame of their role's
 * color: compound predicates (auxiliary + main verb / analytical negation) and
 * article + head word pairs.
 */
export const computeDashedFrames = (words: Token[] | undefined | null): Map<number, DashedUnitFrame> => {
  const frames = new Map<number, DashedUnitFrame>();
  if (!words?.length) return frames;
  const withClause = clauseTokens(words);
  const heads = articleHeads(words, withClause);
  const groups = buildGroups(words, true);

  for (const group of groups) {
    if (group.role !== 'Predicate') continue;
    const predicateIndices = group.tokenIndices.filter(index => words[index].role === 'Predicate');
    if (predicateIndices.length < 2) continue;
    const first = predicateIndices[0];
    const last = predicateIndices[predicateIndices.length - 1];
    if (withClause.slice(first, last).some(w => w.role === 'Conjunction' && w.clauseIndex === group.clauseIndex)) {
      continue;
    }
    const indices = [...group.tokenIndices].sort((a, b) => a - b);
    const frame: DashedUnitFrame = { kind: 'predicate', role: 'Predicate', indices };
    for (const index of indices) frames.set(index, frame);
  }

  const articlesByHead = new Map<number, number[]>();
  for (const [articleIndex, headIndex] of heads) {
    if (frames.has(headIndex)) continue;
    const list = articlesByHead.get(headIndex) ?? [];
    list.push(articleIndex);
    articlesByHead.set(headIndex, list);
  }
  for (const [headIndex, articleIndices] of articlesByHead) {
    const indices = [...articleIndices, headIndex].sort((a, b) => a - b);
    const frame: DashedUnitFrame = { kind: 'article', role: words[headIndex].role, indices };
    for (const index of indices) frames.set(index, frame);
  }

  return frames;
};

const DEPENDENT_ROLES = new Set<SyntaxRole>([
  'Object', 'Attribute', 'Attribute_Subject', 'Attribute_Object', 'Circumstance', 'Adverbial',
]);

/** Step badge numbers per group (1-based within each clause). */
export const computeTokenBadgeNumbers = (orderedGroups: TokenGroup[]): Map<number, number> => {
  const map = new Map<number, number>();
  const clauseCounters = new Map<number, number>();
  for (const group of orderedGroups) {
    const next = (clauseCounters.get(group.clauseIndex) || 0) + 1;
    clauseCounters.set(group.clauseIndex, next);
    for (const ti of group.tokenIndices) {
      map.set(ti, next);
    }
  }
  return map;
};

/**
 * For objects, attributes, and adverbials, returns the step badge number of the
 * sentence member they depend on within the same clause (e.g. 1 for Predicate).
 */
export const computeTokenReferenceNumbers = (
  words: Token[] | undefined | null,
  orderedGroups: TokenGroup[],
  badgeNumbers = computeTokenBadgeNumbers(orderedGroups),
): Map<number, number> => {
  const refs = new Map<number, number>();
  if (!words?.length || !orderedGroups.length) return refs;

  const tokenClause = new Map<number, number>();
  const clauseRoleBadges = new Map<number, Map<SyntaxRole, number>>();

  for (const group of orderedGroups) {
    let roleBadges = clauseRoleBadges.get(group.clauseIndex);
    if (!roleBadges) {
      roleBadges = new Map<SyntaxRole, number>();
      clauseRoleBadges.set(group.clauseIndex, roleBadges);
    }
    for (const ti of group.tokenIndices) {
      tokenClause.set(ti, group.clauseIndex);
      const badge = badgeNumbers.get(ti);
      if (badge !== undefined && !roleBadges.has(words[ti].role)) {
        roleBadges.set(words[ti].role, badge);
      }
    }
  }

  for (const group of orderedGroups) {
    const roleBadges = clauseRoleBadges.get(group.clauseIndex);
    if (!roleBadges) continue;

    for (const ti of group.tokenIndices) {
      const role = words[ti].role;
      if (!DEPENDENT_ROLES.has(role)) continue;

      let targetBadge: number | undefined;
      if (role === 'Object' || role === 'Circumstance' || role === 'Adverbial') {
        targetBadge = roleBadges.get('Predicate');
      } else if (role === 'Attribute_Subject') {
        targetBadge = roleBadges.get('Subject');
      } else if (role === 'Attribute_Object') {
        targetBadge = roleBadges.get('Object');
      } else if (role === 'Attribute') {
        const headIndex = findAdjacentAttributeHead(words, ti, group.clauseIndex, tokenClause);
        if (headIndex !== undefined) {
          targetBadge = badgeNumbers.get(headIndex);
        }
      }

      if (targetBadge !== undefined && targetBadge !== badgeNumbers.get(ti)) {
        refs.set(ti, targetBadge);
      }
    }
  }

  return refs;
};

export interface TokenGroupStep {
  kind: 'tokens';
  clauseIndex: number;
  role: SyntaxRole;
  tokenIndices: number[];
  badgeNumber: number;
}

export interface ImplicitSubjectStep {
  kind: 'implicit-subject';
  clauseIndex: number;
  role: 'Subject';
  anchorTokenIndex: number;
  badgeNumber: number;
  text: string;
  translation: string;
}

export type SentenceExerciseStep = TokenGroupStep | ImplicitSubjectStep;

export interface SentenceExercisePlan {
  orderedGroups: TokenGroup[];
  steps: SentenceExerciseStep[];
  implicitSubjectsByAnchor: Map<number, ImplicitSubjectStep[]>;
  tokenBadgeNumbers: Map<number, number>;
  tokenReferenceNumbers: Map<number, number>;
}

/**
 * Builds the step-by-step trainer plan for a sentence, inserting a virtual
 * omitted-subject step right after the predicate in any clause that has a
 * predicate without an explicit Subject token (pro-drop / implicit subject).
 */
export const computeSentenceExercisePlan = (
  words: Token[] | undefined | null,
  languageCode?: string,
): SentenceExercisePlan => {
  const orderedGroups = computeSentenceRevealGroups(words);
  const steps: SentenceExerciseStep[] = [];
  const implicitSubjectsByAnchor = new Map<number, ImplicitSubjectStep[]>();
  const tokenBadgeNumbers = new Map<number, number>();

  if (!words?.length || !orderedGroups.length) {
    return {
      orderedGroups,
      steps,
      implicitSubjectsByAnchor,
      tokenBadgeNumbers,
      tokenReferenceNumbers: new Map(),
    };
  }

  const clausesWithPredicate = new Set<number>();
  const clausesWithSubject = new Set<number>();
  const firstPredicateAnchorByClause = new Map<number, number>();

  for (const group of orderedGroups) {
    if (group.role === 'Predicate') {
      clausesWithPredicate.add(group.clauseIndex);
      if (!firstPredicateAnchorByClause.has(group.clauseIndex) && group.tokenIndices.length > 0) {
        firstPredicateAnchorByClause.set(group.clauseIndex, group.tokenIndices[0]);
      }
    } else if (group.role === 'Subject') {
      clausesWithSubject.add(group.clauseIndex);
    }
  }

  const clauseCounters = new Map<number, number>();
  const insertedImplicit = new Set<number>();

  const nextBadge = (clauseIndex: number) => {
    const next = (clauseCounters.get(clauseIndex) || 0) + 1;
    clauseCounters.set(clauseIndex, next);
    return next;
  };

  for (const group of orderedGroups) {
    const badgeNumber = nextBadge(group.clauseIndex);
    steps.push({
      kind: 'tokens',
      clauseIndex: group.clauseIndex,
      role: group.role,
      tokenIndices: group.tokenIndices,
      badgeNumber,
    });
    for (const ti of group.tokenIndices) {
      tokenBadgeNumbers.set(ti, badgeNumber);
    }

    if (
      group.role === 'Predicate' &&
      !insertedImplicit.has(group.clauseIndex) &&
      clausesWithPredicate.has(group.clauseIndex) &&
      !clausesWithSubject.has(group.clauseIndex)
    ) {
      insertedImplicit.add(group.clauseIndex);
      const anchorTokenIndex = firstPredicateAnchorByClause.get(group.clauseIndex);
      if (anchorTokenIndex !== undefined) {
        const predicateTokens = orderedGroups
          .filter(g => g.clauseIndex === group.clauseIndex && g.role === 'Predicate')
          .flatMap(g => g.tokenIndices)
          .sort((a, b) => a - b)
          .map(i => words[i])
          .filter(token => token.role === 'Predicate');
        const hint = inferImplicitSubject(predicateTokens, languageCode);
        const implicitStep: ImplicitSubjectStep = {
          kind: 'implicit-subject',
          clauseIndex: group.clauseIndex,
          role: 'Subject',
          anchorTokenIndex,
          badgeNumber: nextBadge(group.clauseIndex),
          text: hint.pronoun ? `(${hint.pronoun})` : '(опущено)',
          translation: hint.translation,
        };
        steps.push(implicitStep);
        const list = implicitSubjectsByAnchor.get(anchorTokenIndex) ?? [];
        list.push(implicitStep);
        implicitSubjectsByAnchor.set(anchorTokenIndex, list);
      }
    }
  }

  const tokenReferenceNumbers = computeTokenReferenceNumbers(words, orderedGroups, tokenBadgeNumbers);
  return {
    orderedGroups,
    steps,
    implicitSubjectsByAnchor,
    tokenBadgeNumbers,
    tokenReferenceNumbers,
  };
};
