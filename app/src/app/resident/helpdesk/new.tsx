import { ResidentOnly } from '../../../resident';
import { NewComplaintScreen } from '../../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><NewComplaintScreen /></ResidentOnly>;
}
