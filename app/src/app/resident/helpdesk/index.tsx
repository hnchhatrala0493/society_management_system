import { ResidentOnly } from '../../../resident';
import { HelpdeskScreen } from '../../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><HelpdeskScreen /></ResidentOnly>;
}
