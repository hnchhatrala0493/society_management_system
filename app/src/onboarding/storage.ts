import AsyncStorage from '@react-native-async-storage/async-storage';

const key = '@myegate/onboarding_completed';
const legacyKey = '@securepass/onboarding_completed';
let completedThisRun = false;

export async function hasCompletedOnboarding(): Promise<boolean> {
  if (completedThisRun) return true;
  if ((await AsyncStorage.getItem(key)) === 'true') return true;
  if ((await AsyncStorage.getItem(legacyKey)) !== 'true') return false;

  // Keep the legacy key readable by earlier versions and honor it even if migration cannot write.
  completedThisRun = true;
  try {
    await AsyncStorage.setItem(key, 'true');
  } catch {
    // A later launch can retry the migration using the legacy flag.
  }
  return true;
}

export async function completeOnboarding(): Promise<void> {
  await AsyncStorage.setItem(key, 'true');
  completedThisRun = true;
}
