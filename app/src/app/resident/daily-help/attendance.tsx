import { ResidentOnly } from '../../../resident';
import { HelperAttendanceScreen } from '../../../dailyHelpScreens';

export default function Screen() {
  return <ResidentOnly><HelperAttendanceScreen /></ResidentOnly>;
}
