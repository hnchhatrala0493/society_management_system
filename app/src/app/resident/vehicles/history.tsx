import { ResidentOnly } from '../../../resident';
import { VehicleHistory } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><VehicleHistory /></ResidentOnly>;
}
