import React from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import PapandaAction from './PapandaAction';
import { UI } from '../constants/theme';

export default function ProgressHeader({ title }: { title: string }) {
  const navigation = useNavigation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
      <PapandaAction accessibilityRole="button" accessibilityLabel="Назад к сводке"
        onPress={() => navigation.goBack()} style={{ width: 44, height: 44, justifyContent: 'center' }}>
        <Ionicons name="arrow-back-outline" size={24} color={UI.text} />
      </PapandaAction>
      <Text accessibilityRole="header" style={{ ...UI.heading, color: UI.text, flex: 1 }}>{title}</Text>
    </View>
  );
}
