import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { FreeSentenceTrainerScreen } from './SentenceTrainerScreen';

/** UI-01E1: the real trainer on a line chosen while reading; Back returns to the same place. */
export default function ReadingStudyScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'ReadingStudy'>) {
  const { sentence, sourceLabel } = route.params;
  return <FreeSentenceTrainerScreen focus={{ sentence, sourceLabel, onBack: () => navigation.goBack() }} />;
}
