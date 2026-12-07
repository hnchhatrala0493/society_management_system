import { ResidentOnly } from '../../resident';
import { NoticeScreen } from '../../noticeScreens';

export default function Screen() {
  return <ResidentOnly><NoticeScreen /></ResidentOnly>;
}
