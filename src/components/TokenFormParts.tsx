import React from 'react';
import { Text } from 'react-native';
import type { Token } from '../models/types';
import { getTokenFormSegments } from '../utils/tokenForms';

const AFFIX_COLORS = ['#EF4444', '#3B82F6', '#10B981', '#F59E0B', '#8B5CF6'];

export default function TokenFormParts({ token, languageCode }: { token: Token; languageCode: string }) {
  return getTokenFormSegments(token, languageCode).map(({ text, affixIndex }, index) => (
    <Text key={index} style={affixIndex === null ? undefined : {
      fontWeight: '800',
      color: AFFIX_COLORS[affixIndex % AFFIX_COLORS.length],
    }}>
      {text}
    </Text>
  ));
}
