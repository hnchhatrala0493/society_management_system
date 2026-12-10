import { ResidentOnly } from '../../../resident';
import { DeliveriesScreen } from '../../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><DeliveriesScreen /></ResidentOnly>;
}
