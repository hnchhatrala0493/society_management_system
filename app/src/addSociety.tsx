import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { SelectField, type OptionPage } from './components/SelectField';
import { Problem, ResidentTypes, Summary } from './onboarding/join';
import { ApiError, apiConfigured } from './services/api';
import { onboarding, places, type JoinRequest, type Place } from './services/onboarding';
import { Button, Frame, Header, s } from './ui';
import { choose, complete, type Choices, type Level } from './utils/addSociety';
import { message, Notice } from './visitorScreens';

/*
 * Add Society: a resident asks to join another registered society or flat with the account they are signed in with. Every list
 * comes from the server, which checks the choices again. The membership is PENDING until that society's office approves it.
 */
const SENT = 'Your request has been submitted successfully. Society Admin will review your request.';
const fromPlaces = ({ items, pagination }: { items: Place[]; pagination: { total: number } }): OptionPage => ({ items: items.map(({ id, name }) => ({ id, label: name })), total: pagination.total });
const whole = (items: OptionPage['items']): OptionPage => ({ items, total: items.length });
const SOCIETY_PAGE = 50;

export function AddSocietyScreen() {
  const [choices, setChoices] = useState<Choices>({});
  const [residentType, setResidentType] = useState<'OWNER' | 'TENANT'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<JoinRequest>();
  const sending = useRef(false);
  const { country, state, city, society, block, flat } = choices;
  const source = country?.source ?? 'master';
  const set = (level: Level) => (option: Choices[Level]) => { setError(''); setChoices(current => choose(current, level, option)); };
  const ready = complete(choices) && Boolean(residentType);

  async function societies(search: string, signal: AbortSignal): Promise<OptionPage> {
    const place = { countryId: country!.id, stateId: state!.id, cityId: city!.id };
    const { items } = source === 'master' ? await places.societies(place, search, signal) : await onboarding.societies(place, search, signal);
    // A full page may not be all of them; the rest are found by searching.
    return { total: items.length < SOCIETY_PAGE ? items.length : items.length + 1,
      items: items.map(item => ({ id: item.id, label: item.name, detail: [item.address, item.city, item.state, item.country, item.postalCode].filter(Boolean).join(', ') })) };
  }

  async function submit() {
    if (sending.current || !society || !block || !flat || !residentType) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      setSent(await onboarding.requestMembership({ societyId: society.id, blockId: block.id, flatId: flat.id, residentType }));
    } catch (cause) {
      // The office may have closed the flat or block since it was listed: choose again.
      const code = cause instanceof ApiError ? cause.code : undefined;
      if (code === 'FLAT_NOT_FOUND') setChoices(current => choose(current, 'flat', undefined));
      if (code === 'BLOCK_NOT_FOUND') setChoices(current => choose(current, 'block', undefined));
      setError(message(cause, 'Could not send your request. Try again.'));
    } finally { sending.current = false; setBusy(false); }
  }

  if (!apiConfigured) return <Frame header={<Header title="Add Society" />}><Notice icon="cloud-offline-outline" title="Societies unavailable" text="You can add a society when MyEgate is connected." /></Frame>;
  if (sent) return <Frame header={<Header title="Add Society" />}>
    <Notice icon="checkmark-circle-outline" title="Request sent" text={SENT} alert><Button label="Done" onPress={() => router.canGoBack() ? router.back() : router.replace('/switch-society')} /></Notice>
    <View style={s.card}>
      <Summary label="Society" value={sent.society.name ?? society!.label} />
      <Summary label="Flat" value={sent.flat?.formattedNumber ?? flat!.label} detail={sent.block?.name} />
      {sent.reference && <Summary label="Request number" value={sent.reference} />}
      <Summary label="Status" value="Pending approval" />
    </View>
  </Frame>;

  return <Frame header={<Header title="Add Society" />} footer={<Button label={busy ? 'Submitting…' : 'Submit Request'} icon={busy ? undefined : 'send-outline'} disabled={busy || !ready} onPress={() => void submit()} />}>
    <Text style={s.body}>Choose your flat in another society. Your registered mobile number is used, and the society office approves the request.</Text>
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.section}>Location</Text>
      <SelectField label="Country" icon="globe-outline" placeholder="Select country" waiting="" empty="No societies are open for registration yet." parent="" value={country} disabled={busy} onChange={set('country')}
        load={async (_, signal) => { const found = await places.countries(signal); return whole(found.items.map(({ id, name }) => ({ id, label: name, source: found.source }))); }} />
      <SelectField label="State" icon="map-outline" placeholder="Select state" waiting="Select a country first" empty="No societies are registered in this country yet." parent={country?.id ?? null} value={state} disabled={busy} onChange={set('state')}
        load={async (search, signal) => fromPlaces(await places.states(source, country!.id, search, signal))} />
      <SelectField label="City" icon="location-outline" placeholder="Select city" waiting="Select a state first" empty="No societies are registered in this state yet." parent={state?.id ?? null} value={city} disabled={busy} onChange={set('city')}
        load={async (search, signal) => fromPlaces(await places.cities(source, state!.id, search, signal))} />
    </View>
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.section}>Society and flat</Text>
      <SelectField label="Society Name" icon="business-outline" placeholder="Select society" waiting="Select a city first" empty="No societies are registered in this city yet." parent={city?.id ?? null} value={society} disabled={busy} onChange={set('society')} load={societies} />
      {society?.detail ? <Text style={s.small}>{society.detail}</Text> : null}
      <SelectField label="Wing / Block" icon="layers-outline" placeholder="Select wing or block" waiting="Select a society first" empty="This society has not added its wings or blocks yet. Contact the society office." parent={society?.id ?? null} value={block} disabled={busy} onChange={set('block')}
        load={async (_, signal) => whole((await onboarding.societyBlocks(society!.id, signal)).items.map(({ id, name }) => ({ id, label: name })))} />
      <SelectField label="Flat Number" icon="home-outline" placeholder="Select flat" waiting="Select a wing or block first" empty="No flats are registered in this wing or block yet. Contact the society office." parent={block?.id ?? null} value={flat} disabled={busy} onChange={set('flat')}
        load={async (_, signal) => whole((await onboarding.societyFlats(society!.id, block!.id, signal)).items.map(({ id, formattedNumber }) => ({ id, label: formattedNumber })))} />
    </View>
    {complete(choices) && <>
      <ResidentTypes value={residentType} onChange={value => { if (!busy) setResidentType(value); }} />
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.section}>Your request</Text>
        <Summary label="Society" value={society!.label} detail={[city!.label, state!.label, country!.label].join(', ')} />
        <Summary label="Wing / Block" value={block!.label} />
        <Summary label="Flat" value={flat!.label} />
        {residentType && <Summary label="Joining as" value={residentType === 'OWNER' ? 'Owner' : 'Tenant'} />}
      </View>
      {!residentType && <Text style={s.small}>Choose whether you are the owner or a tenant to submit.</Text>}
    </>}
    <Problem text={error} />
  </Frame>;
}
