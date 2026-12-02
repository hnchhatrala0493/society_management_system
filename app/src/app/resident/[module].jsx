import { ResidentOnly, DynamicResidentModule } from '../../resident';

export default function Screen() {
  return <ResidentOnly><DynamicResidentModule /></ResidentOnly>;
}
