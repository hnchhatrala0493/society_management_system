import * as SplashScreen from 'expo-splash-screen';
import { Platform } from 'react-native';

let hidden = false;

if (Platform.OS !== 'web') {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
}

export function hideNativeSplash() {
  if (hidden || Platform.OS === 'web') return;
  SplashScreen.hide();
  hidden = true;
}
