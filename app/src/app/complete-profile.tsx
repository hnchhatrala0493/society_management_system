import { ResidentOnly } from '../resident';
import { CompleteProfileScreen } from '../onboarding/join';

export default function Screen() {
  return <ResidentOnly><CompleteProfileScreen /></ResidentOnly>;
}
