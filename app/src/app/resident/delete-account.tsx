import { ResidentOnly } from '../../resident';
import { DeleteAccountScreen } from '../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><DeleteAccountScreen /></ResidentOnly>;
}
