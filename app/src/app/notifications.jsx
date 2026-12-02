import { ResidentOnly, ResidentModule } from '../resident';

export default function Screen() {
  return <ResidentOnly><ResidentModule module="notifications" /></ResidentOnly>;
}
