import { ResidentOnly } from '../../../resident';
import { ParkingReports } from '../../../vehicleScreens';

export default function Screen() {
  return <ResidentOnly><ParkingReports /></ResidentOnly>;
}
