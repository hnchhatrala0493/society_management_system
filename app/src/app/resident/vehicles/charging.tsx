import { ResidentOnly } from '../../../resident';
import { EvCharging } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><EvCharging /></ResidentOnly>;
}
