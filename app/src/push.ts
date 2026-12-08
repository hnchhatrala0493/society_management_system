import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { NotificationResponse } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { apiRequest, useSession } from './services/api';
import { approveVisit, rejectVisit } from './services/visitors';

/*
 * Push notifications. The Guard API sends them when a visitor waits at the gate; these names match its push.service.ts.
 * The answer buttons act only through a real notification response, never through a link, and the server decides who may answer.
 */
const CATEGORY = 'visitor-approval', CHANNEL = 'visitor-requests';
const requestTypes = ['VISITOR_REQUESTED', 'DELIVERY_REQUEST'];
/** Push does not exist in a browser or in Expo Go; the library is not even loaded there. */
const supported = Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
const library = () => import('expo-notifications');

async function prepare() {
  const Notifications = await library();
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }) });
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Visitors at the gate', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 250, 250, 250] });
  // Answering opens the app, so a locked phone has to be unlocked first and the result is shown.
  const options = { opensAppToForeground: true, isAuthenticationRequired: true };
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: 'approve', buttonTitle: 'Approve', options: { ...options, isDestructive: false } }, { identifier: 'reject', buttonTitle: 'Reject', options: { ...options, isDestructive: true } },
  ]);
}

/** Asks once for permission, then tells the server where this session can be reached. Signing out ends it on the server. */
async function register() {
  if (!projectId) return;
  const Notifications = await library();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await apiRequest('/notifications/device', { method: 'POST', body: JSON.stringify({ token, platform: Platform.OS }) });
}

const handled = new Set<string>();
async function respond(response: NotificationResponse) {
  const { identifier, content } = response.notification.request;
  const key = identifier + response.actionIdentifier;
  if (handled.has(key)) return;
  handled.add(key);
  const Notifications = await library();
  Notifications.clearLastNotificationResponse();
  const { type, resourceId } = (content.data ?? {}) as { type?: unknown; resourceId?: unknown };
  if (typeof type !== 'string' || !requestTypes.includes(type) || typeof resourceId !== 'string' || !/^[a-f0-9]{24}$/.test(resourceId)) return;
  void Notifications.dismissNotificationAsync(identifier).catch(() => {});
  let problem = '';
  try {
    if (response.actionIdentifier === 'approve') await approveVisit(resourceId);
    else if (response.actionIdentifier === 'reject') await rejectVisit(resourceId);
  } catch (error) { problem = error instanceof Error ? error.message : 'Your answer could not be saved.'; }
  router.push({ pathname: '/visitor-request/[id]', params: { id: resourceId, ...(problem && { notice: problem }) } });
}

/** Runs while `ready`: signed in and past the start-up screens. */
export function usePushNotifications(ready: boolean) {
  const session = useSession()?.sessionId;
  const active = supported && ready && Boolean(session);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let subscription: { remove(): void } | undefined, tokens: { remove(): void } | undefined;
    void (async () => {
      await prepare();
      const Notifications = await library();
      if (stopped) return;
      const last = Notifications.getLastNotificationResponse();
      if (last) void respond(last);
      subscription = Notifications.addNotificationResponseReceivedListener(response => void respond(response));
      // The phone may replace its push token at any time.
      tokens = Notifications.addPushTokenListener(() => void register().catch(() => {}));
      await register();
    })().catch(() => { /* Without push the request still shows in the app. */ });
    return () => { stopped = true; subscription?.remove(); tokens?.remove(); };
  }, [active, session]);
}
