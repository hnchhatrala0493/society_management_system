import { ResidentOnly } from '../../../resident';
import { HelperScreen } from '../../../dailyHelpScreens';

export default function Screen() {
  return <ResidentOnly><HelperScreen /></ResidentOnly>;
}
