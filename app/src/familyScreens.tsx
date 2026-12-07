import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { Skeleton } from './components/community';
import { CardLink, Confirm, PhotoField, PrivatePhoto } from './components/household';
import { PickerField } from './resident';
import { apiConfigured } from './services/api';
import { uploadPhoto } from './services/files';
import { familyPhotoPath, getFamilyMember, listFamily, relationshipLabels, removeFamilyMember, saveFamilyMember, type FamilyMember, type Gender, type Relationship } from './services/household';
import { Button, Field, Frame, Header, color, s } from './ui';
import { Chips, Facts, Loading, Notice, message, useLoad, type Option } from './visitorScreens';

const relationshipOptions: readonly Option[] = Object.entries(relationshipLabels).map(([value, label]) => [label, value] as const);
const genderOptions: readonly Option[] = [['Not given', ''], ['Male', 'MALE'], ['Female', 'FEMALE'], ['Other', 'OTHER']];
const yesNo: readonly Option[] = [['No', ''], ['Yes', 'yes']];
const back = () => router.canGoBack() ? router.back() : router.replace('/resident/family');
const photoOf = (member: FamilyMember) => member.hasPhoto ? familyPhotoPath(member.id) : null;

export function FamilyMembers() {
  const { data, error, busy, reload } = useLoad(listFamily);
  return <Frame header={<Header title="Family Members" />} refreshControl={apiConfigured ? <RefreshControl refreshing={Boolean(data) && busy} onRefresh={() => void reload()} tintColor={color.primary} /> : undefined}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title="Family unavailable" text="Your family members will appear when MyEgate is connected." />
      : error ? <Notice icon="alert-circle-outline" title="Could not load your family" text={error} alert><Button label="Retry" onPress={() => void reload()} /></Notice>
        : !data ? <Skeleton label="Loading family members" /> : <>
          {data.canManage ? <Button label="Add Family Member" icon="person-add-outline" onPress={() => router.push('/resident/family/edit')} />
            : <Text style={s.small}>The primary member of your flat manages this list.</Text>}
          {!data.items.length && <Notice icon="people-circle-outline" title="No family members yet" text="Add the people who live with you in this flat." />}
          {data.items.map(member => <CardLink key={member.id} label={member.fullName} onPress={() => router.push(`/resident/family/${member.id}`)}>
            <View style={s.between}>
              <PrivatePhoto path={photoOf(member)} icon="person-outline" label={member.fullName} name={member.fullName} size={48} />
              <View style={s.grow}><Text style={s.section}>{member.fullName}</Text><Text style={s.small}>{relationshipLabels[member.relationship]}{member.mobileNumber ? ' · ' + member.mobileNumber : ''}</Text></View>
            </View>
            {member.isEmergencyContact && <Text style={s.small}>Emergency contact</Text>}
          </CardLink>)}
        </>}
  </Frame>;
}

export function FamilyMemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [removing, setRemoving] = useState(false);
  const { data, error, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const [member, list] = await Promise.all([getFamilyMember(id, signal), listFamily(signal)]);
    return { member, canManage: list.canManage };
  }, [id]));
  const member = data?.member;
  return <Frame header={<Header title="Family Member" onBack={back} />}>
    {error ? <Notice icon="alert-circle-outline" title="Family member unavailable" text={error} alert><Button label="Retry" onPress={() => void reload()} /></Notice> : !member ? <Loading label="Loading family member" /> : <>
      <View style={[s.card, { alignItems: 'center' }]}><PrivatePhoto path={photoOf(member)} icon="person-outline" label={member.fullName} name={member.fullName} size={110} /><Text accessibilityRole="header" style={s.heading}>{member.fullName}</Text>
        <Text style={s.body}>{relationshipLabels[member.relationship]}</Text></View>
      <Facts rows={[['Mobile number', member.mobileNumber], ['Email', member.email], ['Date of birth', member.dateOfBirth], ['Gender', genderOptions.find(option => option[1] === member.gender)?.[0] ?? null],
        ['Emergency contact', member.isEmergencyContact ? 'Yes' : 'No']]} />
      {data.canManage && <>
        <Button label="Edit" icon="create-outline" onPress={() => router.push(`/resident/family/edit?id=${member.id}`)} />
        <Button label="Remove from Flat" icon="person-remove-outline" variant="danger" onPress={() => setRemoving(true)} />
      </>}
      {removing && <Confirm title={'Remove ' + member.fullName + '?'} action="Remove Family Member" onClose={() => setRemoving(false)} run={async () => { await removeFamilyMember(member.id); back(); }}
        text="Their link to this flat will be deactivated and they will leave your list. Earlier records stay with the society. If they have their own MyEgate account, it is not deleted." />}
    </>}
  </Frame>;
}

export function FamilyMemberEditor() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useLoad(useCallback(async (signal: AbortSignal) => ({ member: id ? await getFamilyMember(id, signal) : undefined }), [id]));
  return <Frame header={<Header title={id ? 'Edit Family Member' : 'Add Family Member'} onBack={back} />}>
    {error ? <Notice icon="alert-circle-outline" title="Family member unavailable" text={error} alert><Button label="Retry" onPress={() => void reload()} /></Notice>
      : !data ? <Loading label="Loading" /> : <FamilyForm key={data.member?.id ?? 'new'} member={data.member} />}
  </Frame>;
}

function FamilyForm({ member }: { member?: FamilyMember }) {
  const [form, setForm] = useState({ fullName: member?.fullName ?? '', relationship: member?.relationship ?? '', mobile: member?.mobileNumber ?? '', email: member?.email ?? '', born: member?.dateOfBirth ?? '', gender: member?.gender ?? '', emergency: member?.isEmergencyContact ? 'yes' : '' });
  const [photo, setPhoto] = useState<string | null>(null);
  // Once saved, a retry after a failed photo upload updates the same person instead of adding another.
  const [savedId, setSavedId] = useState(member?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  async function save() {
    const fullName = form.fullName.trim(), mobile = form.mobile.trim(), email = form.email.trim();
    const problem = fullName.length < 2 ? 'Enter the full name.' : !form.relationship ? 'Choose the relationship.' : mobile && mobile.replace(/\D/g, '').length < 10 ? 'Enter a 10-digit mobile number.'
      : email && !/^\S+@\S+\.\S+$/.test(email) ? 'Enter a valid email address.' : form.born && !/^\d{4}-\d{2}-\d{2}$/.test(form.born) ? 'Enter the date of birth as YYYY-MM-DD.' : form.emergency && !mobile ? 'An emergency contact needs a mobile number.' : '';
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    try {
      const saved = await saveFamilyMember({ fullName, relationship: form.relationship as Relationship, mobileNumber: mobile || null, email: email || null, dateOfBirth: form.born || null, gender: (form.gender || null) as Gender | null,
        isEmergencyContact: form.emergency === 'yes' }, savedId);
      setSavedId(saved.id);
      if (photo) await uploadPhoto(familyPhotoPath(saved.id), photo).catch(cause => { throw new Error('The details are saved, but the photo was not: ' + message(cause, 'upload failed') + ' Try again or undo the photo.'); });
      back();
    } catch (cause) { setError(message(cause, 'Could not save.')); setBusy(false); }
  }
  return <>
    <Field label="Full name" value={form.fullName} onChangeText={set('fullName')} maxLength={100} autoComplete="name" />
    <Chips label="Relationship" options={relationshipOptions} value={form.relationship} onChange={set('relationship')} />
    <Field label="Mobile number (optional)" value={form.mobile} onChangeText={set('mobile')} maxLength={15} keyboardType="phone-pad" />
    <Field label="Email (optional)" value={form.email} onChangeText={set('email')} maxLength={254} keyboardType="email-address" autoCapitalize="none" />
    <PickerField mode="date" past label="Date of birth (optional)" placeholder="Choose a date" value={form.born} onChange={set('born')} />
    <Chips label="Gender (optional)" options={genderOptions} value={form.gender} onChange={set('gender')} />
    <Chips label="Emergency contact" options={yesNo} value={form.emergency} onChange={set('emergency')} />
    <PhotoField label="Photo (optional)" uri={photo} path={member?.hasPhoto ? familyPhotoPath(member.id) : null} onChange={setPhoto} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Saving…' : 'Save Family Member'} disabled={busy} onPress={() => void save()} />
  </>;
}
