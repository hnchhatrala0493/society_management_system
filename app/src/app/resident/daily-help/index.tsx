import { ResidentOnly } from '../../../resident';
import { DailyHelpScreen } from '../../../dailyHelpScreens';

export default function Screen() {
  return <ResidentOnly><DailyHelpScreen /></ResidentOnly>;
}
