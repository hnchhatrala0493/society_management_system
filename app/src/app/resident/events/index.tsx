import { ResidentOnly } from '../../../resident';
import { EventsScreen } from '../../../eventScreens';

export default function Screen() {
  return <ResidentOnly><EventsScreen /></ResidentOnly>;
}
