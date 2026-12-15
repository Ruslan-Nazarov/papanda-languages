import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextProps } from 'react-native';
import Markdown from 'react-native-markdown-display';
import { ACCENT, UI } from '../constants/theme';
import { grammarTerm, openTerm, termSpans } from '../services/grammarTerms';
import type { WordFormReading } from '../services/wordFormGrammar';
import { StudyButton, studyStyles } from './StudyUI';

const TermActions = createContext<{ open: (id: string) => void; back: () => boolean; layer?: React.ReactNode } | null>(null);
export const useGrammarTerms = () => useContext(TermActions);

export function TermText({ children, termId, ...props }: Omit<TextProps, 'children'> & {
  children: string;
  termId?: string;
}) {
  const actions = useGrammarTerms();
  if (!actions) return <Text {...props}>{children}</Text>;
  const spans = termId ? [{ id: termId, start: 0, text: children }] : termSpans(children);
  let offset = 0;
  return <Text {...props}>{spans.map(span => {
    const leading = children.slice(offset, span.start);
    offset = span.start + span.text.length;
    const keyboard = Platform.OS === 'web' ? {
      tabIndex: 0 as const,
      onKeyDown: (event: { key: string; stopPropagation(): void; preventDefault(): void }) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.stopPropagation();
        event.preventDefault();
        actions.open(span.id);
      },
    } : {};
    return <React.Fragment key={span.start}>{leading}
      <Text {...keyboard} accessibilityRole="link" accessibilityLabel={`Термин: ${span.text}`}
        style={styles.term}
        onPress={event => { event.stopPropagation(); actions.open(span.id); }}>{span.text}</Text>
    </React.Fragment>;
  })}{children.slice(offset)}</Text>;
}

export function TermHelp({ id, title }: { id: string; title: string }) {
  const actions = useGrammarTerms();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Определение: ${title}`}
    style={styles.help} onPress={event => { event.stopPropagation(); actions?.open(id); }}>
    <Text style={styles.term}>?</Text>
  </Pressable>;
}

type MarkdownProps = React.ComponentProps<typeof Markdown>;
export function GrammarMarkdown(props: MarkdownProps) {
  return <Markdown {...props} rules={{
    ...props.rules,
    text: (node, _children, _parents, style, inherited) =>
      <TermText key={node.key} style={[inherited, style.text]}>{node.content}</TermText>,
  }} />;
}

export function GrammarTerms({ children, reading, subject, language, embedded = false }: React.PropsWithChildren<{
  reading?: WordFormReading; subject?: string; language?: string; embedded?: boolean;
}>) {
  const [stack, setStack] = useState<string[]>([]);
  const popover = useRef<View>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const active = stack.at(-1);
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    const frame = requestAnimationFrame(() =>
      (popover.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[data-testid="grammar-term-close"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const restoreFocus = () => {
    if (Platform.OS === 'web' && trigger.current) {
      const target = trigger.current;
      requestAnimationFrame(() => { if (target.isConnected) target.focus(); });
      trigger.current = null;
    }
  };
  const actions = {
    open: (id: string) => {
      if (Platform.OS === 'web' && !active && document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
      setStack(current => openTerm(current, id));
    },
    back: () => {
      if (!stack.length) return false;
      setStack(current => current.slice(0, -1));
      if (stack.length === 1) restoreFocus();
      return true;
    },
  };
  const term = active ? grammarTerm(active, reading, language) : undefined;
  const close = () => { setStack([]); restoreFocus(); };
  const panel = active && <View style={[styles.shade, embedded && styles.embedded]} accessibilityViewIsModal>
    <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
    <View ref={popover} testID="grammar-term-popover" style={styles.popover} accessibilityViewIsModal
      role="dialog" aria-modal>
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={[studyStyles.title, styles.heading]}>{term?.title ?? 'Термин'}</Text>
        {stack.length > 1 && <StudyButton compact title="Назад к термину" onPress={actions.back} />}
        <StudyButton compact title="Закрыть определение" testID="grammar-term-close" onPress={close} />
      </View>
      <ScrollView key={active} keyboardShouldPersistTaps="handled" style={styles.scroll}
        contentContainerStyle={{ gap: 8, paddingBottom: 6 }}>
        <TermText style={studyStyles.text}>{term?.definition || 'Для этого термина пока нет проверенного определения.'}</TermText>
        {term?.definition && !!term.example && <TermText style={studyStyles.text}>{term.example}</TermText>}
        {term?.definition && !!term.contrast && <TermText style={studyStyles.text}>{term.contrast}</TermText>}
        {!!subject && <Text style={studyStyles.small}>В карточке «{subject}»</Text>}
        {term?.definition && term.related.map(id => {
          const related = grammarTerm(id, reading, language);
          return related && <TermText key={id} style={studyStyles.text} termId={id}>{related.title}</TermText>;
        })}
        {term?.definition && !!term.sources.length && <Text style={studyStyles.small}>{term.sources.join(' · ')}</Text>}
      </ScrollView>
    </View>
  </View>;
  return <TermActions.Provider value={{ ...actions, layer: embedded ? panel : undefined }}>
    {children}
    {!embedded && !!active && <Modal transparent visible animationType="fade" onRequestClose={actions.back}>{panel}</Modal>}
  </TermActions.Provider>;
}

const styles = StyleSheet.create({
  term: { textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: '#945926',
  },
  help: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  shade: { flex: 1, backgroundColor: 'rgba(23,32,51,0.23)', justifyContent: 'center', alignItems: 'center', padding: 12 },
  embedded: { ...StyleSheet.absoluteFillObject, zIndex: 10, elevation: 8, borderRadius: 12 },
  popover: { width: '100%', maxWidth: 430, maxHeight: '88%', flexShrink: 1, backgroundColor: UI.surface,
    borderRadius: 12, padding: 12, borderTopColor: ACCENT, borderTopWidth: 3, gap: 8 },
  headingRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  heading: { flexGrow: 1, flexShrink: 1 },
  scroll: { flexShrink: 1 },
});
