import { ResidentOnly } from '../resident';
import { JoinStatusScreen } from '../onboarding/join';

export default function Screen() {
  return <ResidentOnly><JoinStatusScreen /></ResidentOnly>;
}
