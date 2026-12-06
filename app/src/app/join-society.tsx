import { ResidentOnly } from '../resident';
import { JoinSocietyScreen } from '../onboarding/join';

export default function Screen() {
  return <ResidentOnly><JoinSocietyScreen /></ResidentOnly>;
}
