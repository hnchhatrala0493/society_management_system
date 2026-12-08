import { useNavigation } from 'expo-router';
import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/**
 * The Android Back button for steps inside one route. Return true when the press was used; false leaves it to the
 * router (the previous route, or leaving the app). Android asks the latest subscriber first, so the subscription is
 * made once per mount: a step opened later is always asked before the screen around it.
 */
export function useAndroidBack(onBack: () => boolean) {
  const navigation = useNavigation();
  const latest = useRef(onBack);
  useEffect(() => { latest.current = onBack; });
  useEffect(() => {
    // A route pushed on top keeps this one mounted, but then Back belongs to that route.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => navigation.isFocused() && latest.current());
    return () => subscription.remove();
  }, [navigation]);
}
