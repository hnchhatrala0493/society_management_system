import { ResidentOnly } from '../../../resident';
import { MyVehicles } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><MyVehicles /></ResidentOnly>;
}
