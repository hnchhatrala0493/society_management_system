import { ResidentOnly } from '../resident';
import { ServiceDirectory } from '../serviceDirectory';

export default function Screen() {
  return <ResidentOnly><ServiceDirectory /></ResidentOnly>;
}
