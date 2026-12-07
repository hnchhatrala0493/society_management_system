import { ResidentOnly } from '../resident';
import { NotificationsScreen } from '../notificationScreen';

export default function Screen() {
  return <ResidentOnly><NotificationsScreen /></ResidentOnly>;
}
