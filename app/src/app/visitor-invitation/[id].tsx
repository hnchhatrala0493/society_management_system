import { ResidentOnly } from '../../resident';
import { InvitationScreen } from '../../visitorScreens';

export default function Screen() {
  return <ResidentOnly><InvitationScreen /></ResidentOnly>;
}
