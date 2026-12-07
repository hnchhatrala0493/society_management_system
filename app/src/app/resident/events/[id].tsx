import { ResidentOnly } from '../../../resident';
import { EventScreen } from '../../../eventScreens';

export default function Screen() {
  return <ResidentOnly><EventScreen /></ResidentOnly>;
}
