import { ResidentOnly } from '../../../resident';
import { HelperEditor } from '../../../dailyHelpScreens';

export default function Screen() {
  return <ResidentOnly><HelperEditor /></ResidentOnly>;
}
