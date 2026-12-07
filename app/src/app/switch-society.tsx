import { ResidentOnly } from '../resident';
import { SwitchSocietyScreen } from '../switchSociety';

export default function Screen() {
  return <ResidentOnly><SwitchSocietyScreen /></ResidentOnly>;
}
