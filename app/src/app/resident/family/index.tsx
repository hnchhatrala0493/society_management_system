import { ResidentOnly } from '../../../resident';
import { FamilyMembers } from '../../../familyScreens';

export default function Screen() {
  return <ResidentOnly><FamilyMembers /></ResidentOnly>;
}
