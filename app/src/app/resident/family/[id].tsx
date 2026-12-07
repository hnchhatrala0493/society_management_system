import { ResidentOnly } from '../../../resident';
import { FamilyMemberScreen } from '../../../familyScreens';

export default function Screen() {
  return <ResidentOnly><FamilyMemberScreen /></ResidentOnly>;
}
