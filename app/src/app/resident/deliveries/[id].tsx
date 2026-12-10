import { ResidentOnly } from '../../../resident';
import { ParcelScreen } from '../../../serviceScreens';

export default function Screen() {
  return <ResidentOnly><ParcelScreen /></ResidentOnly>;
}
