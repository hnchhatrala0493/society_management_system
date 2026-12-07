import { ResidentOnly } from '../../../resident';
import { AmenityBookingForm } from '../../../amenityScreens';

export default function Screen() {
  return <ResidentOnly><AmenityBookingForm /></ResidentOnly>;
}
