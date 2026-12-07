import { ResidentOnly } from '../../../resident';
import { SettingsHistory } from '../../../settingsScreens';

export default function Screen() {
  return <ResidentOnly><SettingsHistory /></ResidentOnly>;
}
