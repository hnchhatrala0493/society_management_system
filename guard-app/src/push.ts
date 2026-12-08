import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { NotificationResponse } from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { apiRequest } from './services/api';
import { installationId } from './services/credentials';

/*
 * Push notifications for guards: a resident answered, a request expired, a shift is about to start.
 * The Guard API sends them; the channel name matches its push.service.ts.
 * Opening one only shows a screen. Every gate action is still made in the app and checked by the server.
 */
const CHANNEL = 'gate-alerts';
/** Push does not exist in a browser or in Expo Go; the library is not even loaded there. */
const supported = Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
const library = () => import('expo-notifications');

/** What the guard tapped, until the workspace has shown it. An empty visitorId means the notification list. */
export type OpenedAlert = { visitorId: string };
let opened: OpenedAlert | null = null;
const listeners = new Set<() => void>();
const publish = (value: OpenedAlert | null) => { opened = value; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useOpenedAlert = () => useSyncExternalStore(subscribe, () => opened, () => null);
export const clearOpenedAlert = () => publish(null);

async function prepare() {
  const Notifications = await library();
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }) });
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Gate alerts', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 250, 250, 250] });
}

/** Asks once for permission, then tells the server where this session can be reached. Signing out ends it on the server. */
async function register() {
  if (!projectId) return;
  const Notifications = await library();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await apiRequest('/guard/notifications/register-device', { method: 'POST', body: JSON.stringify({ token, platform: Platform.OS, deviceId: await installationId() }) });
}

const handled = new Set<string>();
async function respond(response: NotificationResponse) {
  const { identifier, content } = response.notification.request;
  if (handled.has(identifier)) return;
  handled.add(identifier);
  const Notifications = await library();
  Notifications.clearLastNotificationResponse();
  const { resourceType, resourceId } = (content.data ?? {}) as { resourceType?: unknown; resourceId?: unknown };
  const visitor = resourceType === 'visitor' && typeof resourceId === 'string' && /^[a-f0-9]{24}$/.test(resourceId);
  publish({ visitorId: visitor ? resourceId : '' });
}

/** Runs while a guard is signed in. `session` identifies the sign-in, so a new one registers again. */
export function usePushNotifications(session: string | undefined) {
  useEffect(() => {
    if (!supported || !session) return;
    let stopped = false;
    const subscriptions: { remove(): void }[] = [];
    const quietly = (work: Promise<unknown>) => void work.catch(() => { /* Without push the gate screens still update themselves. */ });
    quietly((async () => {
      await prepare();
      const Notifications = await library();
      if (stopped) return;
      const last = Notifications.getLastNotificationResponse();
      if (last) quietly(respond(last));
      subscriptions.push(Notifications.addNotificationResponseReceivedListener(response => quietly(respond(response))),
        // The phone may replace its push token at any time.
        Notifications.addPushTokenListener(() => quietly(register())));
      await register();
    })());
    // A tap meant for the guard who just signed out must not open for the next one.
    return () => { stopped = true; subscriptions.forEach(subscription => subscription.remove()); publish(null); };
  }, [session]);
}
