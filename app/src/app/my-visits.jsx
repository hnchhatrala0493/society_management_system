import { ResidentOnly } from '../resident';
import { VisitorDashboard } from '../visitorScreens';

export default function Screen() {
  return <ResidentOnly><VisitorDashboard /></ResidentOnly>;
}
