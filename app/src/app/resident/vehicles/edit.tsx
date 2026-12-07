import { ResidentOnly } from '../../../resident';
import { VehicleEditor } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><VehicleEditor /></ResidentOnly>;
}
