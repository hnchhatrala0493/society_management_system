import { AddSocietyScreen } from '../addSociety';
import { ResidentOnly } from '../resident';

export default function Screen() {
  return <ResidentOnly><AddSocietyScreen /></ResidentOnly>;
}
