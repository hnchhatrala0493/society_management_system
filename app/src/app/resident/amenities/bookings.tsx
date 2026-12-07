import { ResidentOnly } from '../../../resident';
import { AmenityBookings } from '../../../amenityScreens';

export default function Screen() {
  return <ResidentOnly><AmenityBookings /></ResidentOnly>;
}
