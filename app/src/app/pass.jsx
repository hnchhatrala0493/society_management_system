import { ResidentOnly } from '../resident';
import { VisitorPassScreen } from '../serviceScreens';

export default function Screen() {
  return <ResidentOnly><VisitorPassScreen /></ResidentOnly>;
}
