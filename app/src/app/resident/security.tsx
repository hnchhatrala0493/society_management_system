import { ResidentOnly } from '../../resident';
import { ContactSecurityScreen } from '../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><ContactSecurityScreen /></ResidentOnly>;
}
