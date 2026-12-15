import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { Sentence } from '../models/types';
import { getRoleColor } from '../constants/sentencePresentation';
import { StudyButton, studyStyles } from './StudyUI';
import { TermText } from './GrammarTerms';
import { explanationLinks, linkEndpoint as endpoint, kazakhRelations, kazakhTopic, type KazakhSentenceOverlay } from '../services/kazakhGrammarOverlay';

const internalRelations: Record<string, string> = {
  aux: 'Вспомогательная часть сказуемого', cop: 'Связка', lex: 'Лексическая часть сказуемого',
  motion: 'Компонент движения', cc: 'Сочинительный союз', mark: 'Показатель зависимой части', q: 'Вопросительная частица',
};

export default function SentenceSyntaxLinks({ sentence, kazakh }: { sentence: Sentence; kazakh?: KazakhSentenceOverlay }) {
  const [open, setOpen] = useState(false);
  const { words, syntaxLinks } = sentence;
  const { original, imported } = explanationLinks(words, syntaxLinks, kazakh);
  if (!original.length && !kazakh) return null;
  const group = (indexes: number[]) => indexes.map(index => words[index].text).join(' ');
  const color = (indexes: number[]) => getRoleColor(words[indexes[0]].role);

  return <View style={{ gap: 8 }}>
    <StudyButton compact testID="sentence-syntax-links" title={open ? 'Скрыть связи' : 'Синтаксические связи'} onPress={() => setOpen(value => !value)} />
    {open && kazakh && <View testID="kazakh-syntax-overlay" style={{ gap: 4 }}>
      {kazakh.status === 'editorial_review' && <Text style={studyStyles.small}>На редакционной проверке</Text>}
      {kazakh.clauses.map(clause => <Text key={clause.head} style={studyStyles.text}>
        Сказуемое «{group(clause.predicateTokens)}»
        {kazakh.clauses.length > 1 ? ` · Часть предложения «${group(clause.members)}»` : ''}
        {clause.implicitSubject === 'shared_main_subject' ? ' · Общее подлежащее с главной частью' : ''}
      </Text>)}
      {!!kazakh.noteRu && <TermText style={studyStyles.small}>{kazakh.noteRu}</TermText>}
      {!!kazakh.alternativeRu && <TermText style={studyStyles.small}>{kazakh.alternativeRu}</TermText>}
    </View>}
    {open && [...original, ...imported].map(link => <View key={endpoint(link)} style={{ gap: 3 }}>
      <Text style={studyStyles.text}>
        <Text style={{ color: color(link.head), fontWeight: '700' }}>{group(link.head)}</Text>
        {' → '}
        <Text style={{ color: color(link.dependent), fontWeight: '700' }}>{group(link.dependent)}</Text>
      </Text>
      <TermText style={studyStyles.small}>{link.question + (!imported.includes(link)
        ? ` ${link.evidence}${link.status === 'proposed' ? ' · Разметка ИИ' : ''}` : '')}</TermText>
    </View>)}
    {open && kazakh?.graph.filter(node => node.head !== null && kazakh.sidecarOnly.includes(node.index)).map(node => {
      const rule = kazakhRelations[node.rel];
      const label = internalRelations[node.rel] || rule?.[2] || kazakhTopic(rule?.[3])?.titleRu;
      return <View key={node.index} style={{ gap: 3 }}>
        <Text style={studyStyles.text}>{words[node.head!].text} → {words[node.index].text}</Text>
        {!!label && <TermText style={studyStyles.small}>{label}</TermText>}
      </View>;
    })}
  </View>;
}
