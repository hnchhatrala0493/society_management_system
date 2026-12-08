import { ResidentOnly } from '../../resident';
import { VisitorRequestScreen } from '../../visitorRequest';

export default function Screen() {
  return <ResidentOnly><VisitorRequestScreen /></ResidentOnly>;
}
