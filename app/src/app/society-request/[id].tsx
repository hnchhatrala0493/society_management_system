import { useLocalSearchParams } from 'expo-router';
import { SocietyRequestScreen } from '../../onboarding/join';
import { ResidentOnly } from '../../resident';

export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ResidentOnly><SocietyRequestScreen id={id} /></ResidentOnly>;
}
