import { ResidentOnly } from '../../../resident';
import { FamilyMemberEditor } from '../../../familyScreens';

export default function Screen() {
  return <ResidentOnly><FamilyMemberEditor /></ResidentOnly>;
}
