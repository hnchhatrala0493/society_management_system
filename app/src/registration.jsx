import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Field, Frame, Glyph, Header, Icon, IconButton, Row, color, s } from './ui';
import { companies, dateKey, dateLabel, hosts, useVisits } from './visits';

const steps = [
  ['company', 'Create New Visit'], ['host', 'Select Host'], ['purpose', 'Visit Purpose'],
  ['schedule', 'Select Date & Time'], ['visitor', 'Visitor Details'],
  ['attachments', 'Upload ID & Photo'], ['review', 'Review Visit'],
];
const purposes = ['Business Meeting', 'Interview', 'Site Visit', 'Delivery', 'Other'];
const idTypes = ['Aadhaar Card', 'Passport', 'Driving Licence', 'Other ID'];
const times = Array.from({ length: 21 }, (_, index) => {
  const hour = 8 + Math.floor(index / 2);
  return String(hour % 12 || 12).padStart(2, '0') + ':' + (index % 2 ? '30' : '00') + (hour >= 12 ? ' PM' : ' AM');
});

export function Registration() {
  const { step } = useLocalSearchParams();
  return <RegistrationStep key={typeof step === 'string' ? step : 'unknown'} step={typeof step === 'string' ? step : ''} />;
}

function RegistrationStep({ step }) {
  const index = steps.findIndex(([key]) => key === step);
  const { edit } = useLocalSearchParams();
  const { draft, updateDraft, submit, ready } = useVisits();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(values) {
    setError('');
    updateDraft(values);
  }

  const previousStep = edit === 'review' ? '/review' : index > 0 ? '/' + steps[index - 1][0] : undefined;

  async function continueVisit() {
    const validVisitor = draft.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()) && draft.phone.replace(/\D/g, '').length >= 7;
    const validSchedule = draft.date >= dateKey(new Date()) && times.includes(draft.time);
    const validation = {
      company: !draft.company && 'Choose a company to continue.',
      host: !draft.host && 'Choose a host to continue.',
      purpose: !draft.purpose && 'Choose a visit purpose.',
      schedule: !validSchedule && 'Choose an upcoming date and a time.',
      visitor: !validVisitor && 'Enter your name, a valid email address, and mobile number.',
      review: (!draft.company || !draft.host || !draft.purpose || !validSchedule || !validVisitor) && 'Complete the earlier steps before submitting.',
    };
    if (validation[step]) return setError(validation[step]);
    if (step !== 'review') return router.replace(edit === 'review' && (step !== 'company' || draft.host) ? '/review' : '/' + steps[index + 1][0] + (edit === 'review' ? '?edit=review' : ''));
    setBusy(true);
    try {
      if (await submit()) router.replace('/submitted');
      else setError('Could not save your visit. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function pick(kind) {
    try {
      if (kind === 'id') {
        const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: false });
        if (!result.canceled) update({ idFile: result.assets[0].name });
      } else {
        if (kind === 'camera') {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted) return setError('Camera access is required to take a photo. You can choose an existing photo instead.');
        }
        const result = kind === 'camera' ? await ImagePicker.launchCameraAsync({ quality: 0.7 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
        if (!result.canceled) update({ photo: result.assets[0].uri });
      }
    } catch {
      setError('Could not open the picker. Please try again.');
    }
  }

  if (index < 0) return <Frame header={<Header title="Page unavailable" />}><Button label="Go to Home" onPress={() => router.replace('/home')} /></Frame>;

  const matches = (items) => items.filter((item) => item.slice(0, 2).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const options = step === 'company' ? matches(companies) : matches(hosts);
  const title = steps[index][1];

  return <Frame header={<Header title={title} caption={`Step ${index + 1} of 8`} onBack={previousStep ? () => router.replace(previousStep) : undefined} />} footer={<Button label={step === 'review' ? (busy ? 'Saving…' : 'Submit Visit Request') : edit === 'review' ? 'Save Changes' : 'Continue'} onPress={continueVisit} disabled={busy || (step === 'review' && !ready) || (step === 'company' && !draft.company) || (step === 'host' && !draft.host)} />}>
    <ProgressStepper index={index} />

    {(step === 'company' || step === 'host') && <>
      {step === 'company' && <Text style={s.section}>Select Company</Text>}
      <Field placeholder={step === 'company' ? 'Search company…' : 'Search host by name or department…'} value={query} onChangeText={setQuery} action={<View style={{ paddingRight: 12 }}><Icon name="search-outline" size={19} tint={color.muted} /></View>} />
      <View style={w.list}>
        {options.map(([name, subtitle, icon, tint]) => <Row key={name} title={name} subtitle={subtitle} icon={icon || 'person-outline'} tint={tint} selected={draft[step] === name} onPress={() => update(step === 'company' && draft.company !== name ? { company: name, host: '' } : { [step]: name })} />)}
        {!options.length && <Text style={s.body}>No matches for “{query.trim()}”.</Text>}
      </View>
    </>}

    {step === 'purpose' && <>
      <Text style={s.section}>Why are you visiting?</Text>
      <View style={w.list}>{purposes.map((purpose) => <Row key={purpose} title={purpose} icon="briefcase-outline" selected={draft.purpose === purpose} onPress={() => update({ purpose })} />)}</View>
      <Field label="Additional notes (optional)" placeholder="Add details for your host" value={draft.notes} onChangeText={(notes) => update({ notes })} multiline maxLength={500} />
    </>}



    {step === 'schedule' && <Schedule draft={draft} update={update} />}

    {step === 'visitor' && <>
      {(/** @type {const} */ ([
        ['name', 'Full Name', 'default', 'words'], ['email', 'Email Address', 'email-address', 'none'],
        ['phone', 'Mobile Number', 'phone-pad', 'none'], ['organization', 'Company / Organization (optional)', 'default', 'words'],
      ])).map(([key, label, keyboardType, autoCapitalize]) => <Field key={key} label={label} value={draft[key]} onChangeText={(value) => update({ [key]: value })} keyboardType={keyboardType} autoCapitalize={autoCapitalize} />)}
      <Field label="Vehicle registration (optional)" placeholder="e.g. GJ01AB1234" value={draft.vehicle} autoCapitalize="characters" onChangeText={(vehicle) => update({ vehicle })} />
      <View style={s.between}><Text style={s.label}>People Visiting</Text><View style={w.counter}><IconButton name="remove" label="Remove a visitor" onPress={() => update({ people: Math.max(1, draft.people - 1) })} /><Text style={s.section}>{draft.people}</Text><IconButton name="add" label="Add a visitor" onPress={() => update({ people: draft.people + 1 })} /></View></View>
    </>}

    {step === 'attachments' && <>
      <Text style={s.section}>ID Proof (optional)</Text>
      <View style={w.choices}>{idTypes.map((type) => <Choice key={type} label={type} selected={draft.idType === type} onPress={() => update({ idType: type, idFile: undefined })} />)}</View>
      {draft.idType ? <Row title={draft.idFile ? 'ID document selected' : 'Choose ID file'} subtitle={draft.idFile ? draft.idType : 'Image or PDF'} icon="cloud-upload-outline" onPress={() => pick('id')} /> : null}
      {draft.idFile && <Button label="Remove ID file" variant="ghost" onPress={() => update({ idFile: undefined })} />}
      <Text style={s.section}>Visitor Photo (optional)</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={draft.photo ? 'Replace visitor photo' : 'Choose visitor photo'} onPress={() => pick('photo')} style={w.photo}>
        {draft.photo ? <Image source={{ uri: draft.photo }} style={w.photoImage} resizeMode="cover" /> : <><Glyph name="camera-outline" size={55} /><Text style={s.link}>Choose a photo</Text></>}
      </Pressable>
      {Platform.OS !== 'web' && <Button label="Capture Photo" variant="outline" icon="camera-outline" onPress={() => pick('camera')} />}
      {draft.photo && <Button label="Remove photo" variant="ghost" onPress={() => update({ photo: undefined })} />}
      <Text style={s.small}>This demo previews attachments during registration.</Text>
    </>}

    {step === 'review' && <View style={s.card}>
      <View style={s.between}><Text style={[s.section, s.grow]}>Visit information</Text><Button label="Edit Details" variant="ghost" icon="create-outline" onPress={() => router.replace('/visitor?edit=review')} /></View>
      <Details rows={[
        ['Company', draft.company], ['Host', draft.host], ['Designation / Department', hosts.find(([name]) => name === draft.host)?.[1] || '?'], ['Purpose', draft.purpose],
        ['Date & Time', [dateLabel(draft.date), draft.time].filter(Boolean).join(', ')],
        ['Visitor', draft.name], ['People', draft.people], ['ID Proof', draft.idFile ? draft.idType : '—'],
        ['Visitor Photo', draft.photo ? 'Selected' : '—'], ['Vehicle', draft.vehicle || '—'],
      ]} />
    </View>}
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </Frame>;
}

const detailIcons = { Company: 'business-outline', Host: 'person-outline', 'Designation / Department': 'people-outline', Purpose: 'briefcase-outline', 'Date & Time': 'calendar-outline', Visitor: 'person-outline', People: 'people-outline', 'ID Proof': 'id-card-outline', 'Visitor Photo': 'camera-outline', Vehicle: 'car-outline', Gate: 'location-outline', 'Pass ID': 'qr-code-outline' };

function ProgressStepper({ index }) {
  const reducedMotion = useReducedMotion();
  const percentage = (index + 1) / 8 * 100;
  const value = useSharedValue(reducedMotion ? percentage : index / 8 * 100);
  useEffect(() => {
    value.set(reducedMotion ? percentage : withTiming(percentage, { duration: 250 }));
  }, [percentage, reducedMotion, value]);
  const progress = useAnimatedStyle(() => ({ width: `${value.get()}%` }));
  return <View style={w.progress} accessible accessibilityLabel={`Step ${index + 1} of 8`}>
    <Animated.View style={[w.activeSegment, progress]} />
  </View>;
}

export function Details({ rows }) {
  return rows.map(([label, value]) => <View key={label} style={w.detail}><Glyph name={detailIcons[label] || 'document-text-outline'} size={28} /><Text style={[s.small, { flex: 2 }]}>{label}</Text><Text style={[s.label, { flex: 3 }]}>{value}</Text></View>);
}

function Choice({ label, selected, onPress, disabled = false }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={[w.choice, selected && s.selected, disabled && { opacity: 0.35 }]}><Text style={selected ? s.link : s.label}>{label}</Text></Pressable>;
}

function Schedule({ draft, update }) {
  const today = new Date();
  const initial = draft.date ? new Date(draft.date + 'T12:00:00') : today;
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));
  const [showTimes, setShowTimes] = useState(false);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const offset = (month.getDay() + 6) % 7;
  const days = new Date(year, monthIndex + 1, 0).getDate();
  return <>
    <Text style={s.section}>Select Date</Text>
    <View style={s.card}>
      <View style={s.between}>
        <IconButton name="chevron-back" label="Previous month" onPress={() => setMonth(new Date(year, monthIndex - 1, 1))} />
        <Text style={s.label}>{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</Text>
        <IconButton name="chevron-forward" label="Next month" onPress={() => setMonth(new Date(year, monthIndex + 1, 1))} />
      </View>
      <View style={w.calendar}>
        {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) => <View style={w.dayCell} key={day}><Text style={w.weekday}>{day}</Text></View>)}
        {Array.from({ length: offset }, (_, i) => <View style={w.dayCell} key={'blank' + i} />)}
        {Array.from({ length: days }, (_, i) => {
          const key = dateKey(new Date(year, monthIndex, i + 1));
          const selected = key === draft.date;
          const isToday = key === dateKey(today);
          const disabled = key < dateKey(today);
          return <View style={w.dayCell} key={key}><Pressable accessibilityRole="button" accessibilityLabel={dateLabel(key)} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => update({ date: key })} style={[w.day, isToday && w.today, selected && w.selectedDay]}><Text style={{ color: selected ? '#fff' : disabled ? '#9699ae' : color.ink, fontWeight: selected ? '800' : '500' }}>{i + 1}</Text></Pressable></View>;
        })}
      </View>
    </View>
    <Text style={s.section}>Select Time</Text>
    <Row title={draft.time || 'Choose a time'} onPress={() => setShowTimes(!showTimes)} end={<Icon name={showTimes ? 'chevron-up' : 'chevron-down'} size={18} />} />
    {showTimes && <View style={w.choices}>{times.map((time) => <Choice key={time} label={time} selected={draft.time === time} onPress={() => { update({ time }); setShowTimes(false); }} />)}</View>}
  </>;
}

const w = StyleSheet.create({
  progress: { height: 7, borderRadius: 5, backgroundColor: '#E1EBFC', overflow: 'hidden', marginBottom: 7 },
  activeSegment: { height: '100%', borderRadius: 5, backgroundColor: color.primary },
  list: { gap: 8 },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: 1, borderColor: color.line, borderRadius: 24, backgroundColor: '#fff' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 11, borderWidth: 1, borderColor: color.line, borderRadius: 10, backgroundColor: '#fff' },
  photo: { height: 152, borderRadius: 13, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: color.tint },
  photoImage: { width: '100%', height: '100%' },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line, paddingVertical: 10 },
  calendar: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: { width: '14.2857%', height: 43, alignItems: 'center', justifyContent: 'center' },
  day: { width: '100%', maxWidth: 43, height: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  today: { borderWidth: 1, borderColor: '#8FBAFF' },
  selectedDay: { backgroundColor: color.primary },
  weekday: { fontSize: 10, fontWeight: '700', color: color.muted },
});
