import { ResidentOnly } from '../../../resident';
import { MaintenanceScreen } from '../../../billingScreens';

export default function Screen() {
  return <ResidentOnly><MaintenanceScreen /></ResidentOnly>;
}
