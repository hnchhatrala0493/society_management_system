import { ResidentOnly } from '../../resident';
import { VisitScreen } from '../../visitorScreens';

export default function Screen() {
  return <ResidentOnly><VisitScreen /></ResidentOnly>;
}
