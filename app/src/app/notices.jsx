import { ResidentOnly } from '../resident';
import { NoticeBoard } from '../noticeScreens';

export default function Screen() {
  return <ResidentOnly><NoticeBoard /></ResidentOnly>;
}
