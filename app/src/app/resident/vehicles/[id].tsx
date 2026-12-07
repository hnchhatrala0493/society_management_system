import { ResidentOnly } from '../../../resident';
import { VehicleScreen } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><VehicleScreen /></ResidentOnly>;
}
