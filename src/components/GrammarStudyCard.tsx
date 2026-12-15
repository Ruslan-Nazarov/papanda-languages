import React, { useLayoutEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';

export interface StudySection {
  id: string;
  title: string;
}

/** The fixed header and the active section are independent of document scroll. */
export default function GrammarStudyCard({
  header, context, summary, sections, active, onChange, insideContext, toolbar, pinned, children,
}: React.PropsWithChildren<{
  header: React.ReactNode;
  context?: React.ReactNode;
  summary?: React.ReactNode;
  sections: StudySection[];
  active?: StudySection;
  insideContext?: boolean;
  toolbar?: React.ReactNode;
  /** Active-section parts: an intro that scrolls away and a bar that stays pinned while the section scrolls. */
  pinned?: { intro: React.ReactNode; bar: React.ReactNode };
  onChange: (id?: string) => void;
}>) {
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef(new Map<string, number>());
  const current = active?.id ?? 'overview';
  useLayoutEffect(() => {
    scroll.current?.scrollTo({ y: offsets.current.get(current) ?? 0, animated: false });
  }, [current]);
  const choose = (id?: string) => {
    if (id && id !== active?.id) offsets.current.delete(id);
    onChange(id);
  };
  const sectionButton = (section: StudySection, selected = false) => <Pressable
    key={section.id} testID={`word-study-section-${section.id}`} style={[styles.section, selected && styles.active]}
    accessibilityRole="button" aria-expanded={selected}
    onPress={() => choose(selected ? undefined : section.id)}>
    <Text style={styles.sectionTitle}>{section.title}</Text>
    <Text accessible={false} style={styles.chevron}>{selected ? '⌃' : '⌄'}</Text>
  </Pressable>;
  return <View style={styles.card} testID="word-study">
    {!active && !insideContext && context}
    <View style={styles.fixed} testID="word-study-header">{header}</View>
    {active && sectionButton(active, true)}
    {active && pinned ? <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled"
      onScroll={event => offsets.current.set(current, event.nativeEvent.contentOffset.y)} scrollEventThrottle={16}
      // Every slot is a non-null view so the sticky index is the same on web and native.
      stickyHeaderIndices={[2]} contentContainerStyle={styles.content} testID="word-study-scroll">
      <View>{toolbar}</View>
      <View style={styles.pinnedIntro}>{pinned.intro}</View>
      <View style={styles.pinnedBar} testID="word-study-pinned">{pinned.bar}</View>
      <View style={styles.area} testID="word-study-active">{children}</View>
      {sections.filter(section => section.id !== active.id).map(section => sectionButton(section))}
    </ScrollView> : <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled"
      onScroll={event => offsets.current.set(current, event.nativeEvent.contentOffset.y)} scrollEventThrottle={16}
      contentContainerStyle={styles.content} testID="word-study-scroll">
      {!active && insideContext && context}
      {toolbar}
      {active ? <View style={styles.area} testID="word-study-active">{children}</View> : summary}
      {sections.filter(section => section.id !== active?.id).map(section => sectionButton(section))}
    </ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  card: { flex: 1, minHeight: 0, gap: 6 },
  fixed: { flexShrink: 0, gap: 6 },
  scroll: { flex: 1, minHeight: 0 },
  content: { gap: 4, paddingBottom: 8 },
  area: { gap: 8, paddingVertical: 6, paddingBottom: 12 },
  pinnedIntro: { paddingTop: 6 },
  pinnedBar: { backgroundColor: UI.surface, zIndex: 2 },
  section: { minHeight: 44, paddingVertical: 7, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center',
    borderBottomColor: UI.border, borderBottomWidth: 1, gap: 8 },
  active: { backgroundColor: '#FFF3E5', borderRadius: 8, borderBottomColor: ACCENT },
  sectionTitle: { flex: 1, color: UI.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  chevron: { color: UI.muted, fontSize: 16 },
});
