import { ResidentOnly } from '../../../../resident';
import { AmenityBookingScreen } from '../../../../amenityScreens';

export default function Screen() {
  return <ResidentOnly><AmenityBookingScreen /></ResidentOnly>;
}
