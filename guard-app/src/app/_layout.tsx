import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { GlobalPageLoader } from '../loading/GlobalPageLoader';

export default function Layout() {
  // Bumped by Retry on the global loader's error screen: remounts the screens so they request their data again.
  const [reloadKey, setReloadKey] = useState(0);
  return <View style={{ flex: 1 }}>
    <StatusBar style="auto" />
    <Stack screenLayout={({ children }) => <Fragment key={reloadKey}>{children}</Fragment>}
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#F4F7FB' } }} />
    <GlobalPageLoader onRetry={() => setReloadKey(key => key + 1)} />
  </View>;
}
