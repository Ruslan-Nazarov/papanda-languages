import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { CorpusPassage } from '../services/kazakhCorpusService';
import type { Sentence } from '../models/types';

export type MainTabParamList = {
  Statistics: NavigatorScreenParams<ProgressStackParamList> | undefined;
  'Word Triples': undefined;
  'Sentence Trainer': undefined;
  'Brain Workout': undefined;
  Reading: undefined;
};

export type ProgressStackParamList = {
  Summary: undefined;
  StatisticsDetails: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  Dictionary: undefined;
  Experiments: undefined;
  SentenceWorkshop: { language?: string } | undefined;
  KazakhReading: { passage: CorpusPassage; rowIndex: number } | undefined;
  /** UI-01E1: the real trainer on one line chosen while reading. */
  ReadingStudy: { sentence: Sentence; sourceLabel: string };
};

export type WordTriplesScreenProps = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'Word Triples'>,
  NativeStackScreenProps<RootStackParamList>
>;
export type DictionaryScreenProps = NativeStackScreenProps<RootStackParamList, 'Dictionary'>;
