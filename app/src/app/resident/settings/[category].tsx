import { ResidentOnly } from '../../../resident';
import { SettingsCategory } from '../../../settingsScreens';

export default function Screen() {
  return <ResidentOnly><SettingsCategory /></ResidentOnly>;
}
