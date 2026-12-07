import { ResidentOnly } from '../../../resident';
import { InvoiceScreen } from '../../../billingScreens';

export default function Screen() {
  return <ResidentOnly><InvoiceScreen /></ResidentOnly>;
}
