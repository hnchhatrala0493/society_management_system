import { Redirect } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';
import { useResidentDashboard } from '../hooks/useResidentDashboard';
import { Button, Frame, Glyph, Header, color, s } from '../ui';
import { ResidentOnly } from '../resident';

function ConnectSociety() {
  const { data, busy, error, refresh } = useResidentDashboard();
  if (data?.nextAction === 'COMPLETE_PROFILE') return <Redirect href="/profile" />;
  if (data?.nextAction === 'DASHBOARD' || data?.nextAction === 'SELECT_MEMBERSHIP') return <Redirect href="/home" />;
  const pending = data?.nextAction === 'PENDING_APPROVAL';
  return <Frame screen="/home" header={<Header title="Society Membership" back={false} />}
    refreshControl={<RefreshControl refreshing={busy} onRefresh={refresh} tintColor={color.primary} />}>
    <View style={s.card}>
      <Glyph name={pending ? 'hourglass-outline' : 'business-outline'} />
      <Text accessibilityRole="header" style={s.section}>{pending ? 'Approval pending' : 'Connect your society'}</Text>
      <Text style={s.body}>{error || (busy ? 'Checking your membership…' : pending
        ? 'Your society office will review your membership.'
        : 'Ask your society office to assign your flat to your verified mobile number.')}</Text>
      <Button label={error ? 'Retry' : 'Check status'} disabled={busy} onPress={refresh} />
    </View>
  </Frame>;
}

export default function Screen() {
  return <ResidentOnly><ConnectSociety /></ResidentOnly>;
}
