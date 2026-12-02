import { ResidentOnly, GuestInvitation } from '../resident';

export default function Screen() {
  return <ResidentOnly><GuestInvitation /></ResidentOnly>;
}
