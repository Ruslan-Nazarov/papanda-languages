import type { SyntaxLink, Token } from '../models/types';

export const SYNTAX_LINK_KINDS = ['subject', 'object', 'modifier', 'circumstance', 'clause', 'coordination'] as const;

export function isValidSyntaxLinks(value: unknown, words: Token[]): value is SyntaxLink[] {
  if (!Array.isArray(value) || value.length > words.length * 3) return false;
  const matchesSpan = (span: unknown): span is number[] => Array.isArray(span) &&
    span.length > 0 && span.length <= words.length &&
    span.every((index, position) => Number.isInteger(index) && !!words[index] &&
      (position === 0 || index > span[position - 1]) &&
      words[index].clauseIndex === words[span[0]].clauseIndex);
  const usefulText = (text: unknown) => typeof text === 'string' && text.length <= 300 && !!text.trim();
  const edges = new Map<number, Set<number>>();
  const seen = new Set<string>();
  for (const link of value) {
    if (!link || !matchesSpan(link.head) || !matchesSpan(link.dependent) ||
      !SYNTAX_LINK_KINDS.includes(link.kind) || !usefulText(link.question) || !usefulText(link.evidence) ||
      !['authored', 'proposed'].includes(link.status) || link.head.some((index: number) => link.dependent.includes(index))) return false;
    const headClause = words[link.head[0]].clauseIndex;
    const dependentClause = words[link.dependent[0]].clauseIndex;
    if (headClause !== undefined && dependentClause !== undefined &&
      (headClause !== dependentClause) !== ['clause', 'coordination'].includes(link.kind)) return false;
    const endpoints = [link.head.join(','), link.dependent.join(',')];
    const key = (link.kind === 'coordination' ? endpoints.sort() : endpoints).join(':');
    if (seen.has(key)) return false;
    seen.add(key);
    if (link.kind === 'coordination') continue;
    for (const index of link.head) {
      const targets = edges.get(index) ?? new Set<number>();
      for (const target of link.dependent) targets.add(target);
      edges.set(index, targets);
    }
  }
  const active = new Set<number>();
  const visited = new Set<number>();
  const visit = (index: number): boolean => {
    if (active.has(index)) return false;
    if (visited.has(index)) return true;
    active.add(index);
    for (const child of edges.get(index) ?? []) if (!visit(child)) return false;
    active.delete(index);
    visited.add(index);
    return true;
  };
  return [...edges.keys()].every(visit);
}
