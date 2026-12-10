import { ResidentOnly } from '../../../resident';
import { ComplaintScreen } from '../../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><ComplaintScreen /></ResidentOnly>;
}
