import { ResidentOnly } from '../../../resident';
import { SettingsList } from '../../../settingsScreens';

export default function Screen() {
  return <ResidentOnly><SettingsList /></ResidentOnly>;
}
