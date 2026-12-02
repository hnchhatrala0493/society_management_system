import { ResidentOnly } from '../resident';
import { Profile } from '../screens';

export default function ProfileScreen() {
  return (
    <ResidentOnly>
      <Profile />
    </ResidentOnly>
  );
}
