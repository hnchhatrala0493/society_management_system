import { ResidentOnly } from '../resident';
import { OnboardingRouter } from '../onboarding/join';

export default function Screen() {
  return <ResidentOnly><OnboardingRouter /></ResidentOnly>;
}
