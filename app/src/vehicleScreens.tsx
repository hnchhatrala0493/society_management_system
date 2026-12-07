import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { Skeleton } from './components/community';
import { CardLink, Confirm, LoadMore, PhotoField, PrivatePhoto, usePages } from './components/household';
import { QrCode } from './components/QrCode';
import { PickerField } from './resident';
import { ApiError, apiConfigured } from './services/api';
import { uploadPhoto } from './services/files';
import {
  bookCharging, findVehicle, generateVehicleQr, getVehicle, listCharging, listFamily, listStations, listTags, listVehicles, listViolations, moveCharging, ownershipLabels, removeVehicle, reportTagLost, reportViolation, saveVehicle, searchFlats,
  setVehicleActive, vehicleHistory, vehiclePhotoPath, vehicleStatusLabels, vehicleTypeLabels, violationPhotoPath,
  type Charging, type FamilyMember, type Ownership, type ReportableFlat, type ResidentVehicle, type VehicleTag, type VehicleType, type VehicleVisit, type Violation,
} from './services/household';
import { Badge, Button, Field, Frame, Header, Row, color, s } from './ui';
import { Chips, Facts, Loading, Notice, message, useLoad, when, type Option } from './visitorScreens';

const options = (labels: Record<string, string>): readonly Option[] => Object.entries(labels).map(([value, label]) => [label, value] as const);
const yesNo: readonly Option[] = [['No', ''], ['Yes', 'yes']];
const back = () => router.canGoBack() ? router.back() : router.replace('/resident/vehicles');
const photoOf = (vehicle: ResidentVehicle) => vehicle.hasPhoto ? vehiclePhotoPath(vehicle.id) : null;
const iconOf = (type: string | null) => type === 'TWO_WHEELER' ? 'bicycle-outline' : 'car-outline';
const describe = (vehicle: ResidentVehicle) => [vehicle.vehicleType && vehicleTypeLabels[vehicle.vehicleType], [vehicle.brand, vehicle.model].filter(Boolean).join(' '), vehicle.colour, vehicle.isElectric && 'Electric'].filter(Boolean).join(' · ');
const slotOf = (vehicle: ResidentVehicle) => vehicle.parkingSlot ? [vehicle.parkingSlot.name, vehicle.parkingSlot.location].filter(Boolean).join(', ') : null;
const statusText: Partial<Record<ResidentVehicle['displayStatus'], string>> = { PENDING: 'Waiting for the society office to approve it.', REJECTED: 'The society office rejected it. Edit it to ask again.', BLOCKED: 'Blocked by the society. It cannot enter.', INACTIVE: 'Switched off. Switch it on to use it again.' };
const refresher = (busy: boolean, reload: () => void) => apiConfigured ? <RefreshControl refreshing={busy} onRefresh={reload} tintColor={color.primary} /> : undefined;
const Failed = ({ title, text, retry }: { title: string; text: string; retry: () => void }) => <Notice icon="alert-circle-outline" title={title} text={text} alert><Button label="Retry" onPress={retry} /></Notice>;

/* --------------------------------------------------------------------- list */

export function MyVehicles() {
  const { data, error, busy, reload } = useLoad(listVehicles);
  return <Frame header={<Header title="My Vehicles" />} refreshControl={refresher(Boolean(data) && busy, () => void reload())}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title="Vehicles unavailable" text="Your vehicles will appear when MyEgate is connected." />
      : error ? <Failed title="Could not load your vehicles" text={error} retry={() => void reload()} />
        : !data ? <Skeleton label="Loading vehicles" /> : <>
          {data.canManage ? <Button label="Add Vehicle" icon="add-circle-outline" onPress={() => router.push('/resident/vehicles/edit')} />
            : <Text style={s.small}>An owner or the primary member of your flat manages the vehicles.</Text>}
          {!data.items.length && <Notice icon="car-outline" title="No vehicles yet" text="Add a vehicle so the gate recognises it." />}
          {data.items.map(vehicle => <CardLink key={vehicle.id} label={vehicle.registrationNumber + ', ' + vehicleStatusLabels[vehicle.displayStatus]} onPress={() => router.push(`/resident/vehicles/${vehicle.id}`)}>
            <View style={s.between}>
              <PrivatePhoto path={photoOf(vehicle)} icon={iconOf(vehicle.vehicleType)} label={vehicle.registrationNumber} name={vehicle.brand ?? vehicle.registrationNumber} single size={48} />
              <View style={s.grow}><Text style={s.section}>{vehicle.registrationNumber}</Text><Text style={s.small}>{describe(vehicle)}</Text>
                <Text style={s.small}>{slotOf(vehicle) ? 'Parking ' + slotOf(vehicle) : 'No parking slot'}</Text></View>
              <Badge status={vehicleStatusLabels[vehicle.displayStatus]} />
            </View>
          </CardLink>)}
          <Row icon="time-outline" title="Entry and Exit History" subtitle="When your vehicles came and went" onPress={() => router.push('/resident/vehicles/history')} />
          <Row icon="alert-circle-outline" title="Parking Problems" subtitle="Find a vehicle's flat or report a violation" onPress={() => router.push('/resident/vehicles/violations')} />
          {data.items.some(vehicle => vehicle.isElectric) && <Row icon="flash-outline" title="EV Charging" subtitle="Book a charging station" onPress={() => router.push('/resident/vehicles/charging')} />}
        </>}
  </Frame>;
}

/* ------------------------------------------------------------------ details */

type Question = { title: string; text: string; action: string; danger?: boolean; run: () => Promise<unknown> };

export function VehicleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [question, setQuestion] = useState<Question>();
  const { data, error, busy, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const [vehicle, list, tags, history] = await Promise.all([getVehicle(id, signal), listVehicles(signal), listTags(id, signal), vehicleHistory({ page: 1, vehicleId: id }, signal)]);
    return { vehicle, canManage: list.canManage, tags: tags.items, visits: history.items.slice(0, 5) };
  }, [id]));
  const vehicle = data?.vehicle;
  const then = (run: () => Promise<unknown>) => async () => { await run(); void reload(true); };
  return <Frame header={<Header title="Vehicle" onBack={back} />} refreshControl={refresher(Boolean(data) && busy, () => void reload())}>
    {error ? <Failed title="Vehicle unavailable" text={error} retry={() => void reload()} /> : !data || !vehicle ? <Loading label="Loading vehicle" /> : <>
      <View style={s.card}>
        {vehicle.hasPhoto && <PrivatePhoto path={photoOf(vehicle)} icon={iconOf(vehicle.vehicleType)} label={'Photo of ' + vehicle.registrationNumber} wide />}
        <View style={s.between}><Text accessibilityRole="header" style={s.heading}>{vehicle.registrationNumber}</Text><Badge status={vehicleStatusLabels[vehicle.displayStatus]} /></View>
        {statusText[vehicle.displayStatus] && <Text style={s.body}>{statusText[vehicle.displayStatus]}</Text>}
        {vehicle.decisionReason && ['REJECTED', 'BLOCKED'].includes(vehicle.displayStatus) && <Text style={s.error}>Reason: {vehicle.decisionReason}</Text>}
      </View>
      <Facts rows={[['Type', vehicle.vehicleType && vehicleTypeLabels[vehicle.vehicleType]], ['Make and model', [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || null], ['Colour', vehicle.colour], ['Electric', vehicle.isElectric ? 'Yes' : 'No'],
        ['Belongs to', vehicle.familyMember?.fullName ?? (vehicle.ownershipType && ownershipLabels[vehicle.ownershipType])], ['Flat', vehicle.flat], ['Parking slot', slotOf(vehicle) ?? 'Not assigned'], ['Parking preference', vehicle.parkingPreference],
        ['Notes', vehicle.notes]]} />
      {vehicle.displayStatus === 'APPROVED' && <Tags vehicle={vehicle} tags={data.tags} canManage={data.canManage} ask={setQuestion} done={then} />}
      <Text accessibilityRole="header" style={s.section}>Recent entries</Text>
      {data.visits.length ? data.visits.map(visit => <VisitCard key={visit.id} visit={visit} />) : <Text style={s.body}>The gate has not recorded this vehicle yet.</Text>}
      {data.canManage && <>
        <Button label="Edit Vehicle" icon="create-outline" onPress={() => router.push(`/resident/vehicles/edit?id=${vehicle.id}`)} />
        {vehicle.status === 'ACTIVE' ? <Button label="Switch Off" icon="pause-circle-outline" variant="outline" onPress={() => setQuestion({ title: 'Switch off ' + vehicle.registrationNumber + '?', action: 'Switch Off',
          text: 'The gate will not admit it until you switch it on again. It stays in your list.', run: then(() => setVehicleActive(vehicle.id, false)) })} />
          : <Button label="Switch On" icon="play-circle-outline" variant="outline" onPress={() => setQuestion({ title: 'Switch on ' + vehicle.registrationNumber + '?', action: 'Switch On', danger: false,
            text: 'The vehicle can be used again once the society office has approved it.', run: then(() => setVehicleActive(vehicle.id, true)) })} />}
        <Button label="Remove Vehicle" icon="trash-outline" variant="danger" onPress={() => setQuestion({ title: 'Remove ' + vehicle.registrationNumber + '?', action: 'Remove Vehicle',
          text: 'It will lose its parking slot, QR code and RFID tag, and the gate will no longer admit it. Its entry history stays with the society.', run: async () => { await removeVehicle(vehicle.id); back(); } })} />
      </>}
      {question && <Confirm {...question} onClose={() => setQuestion(undefined)} />}
    </>}
  </Frame>;
}

const tagLabels: Record<VehicleTag['status'], string> = { ACTIVE: 'Active', INACTIVE: 'Inactive', LOST: 'Lost', REPLACED: 'Replaced' };
function Tags({ vehicle, tags, canManage, ask, done }: { vehicle: ResidentVehicle; tags: VehicleTag[]; canManage: boolean; ask: (question: Question) => void; done: (run: () => Promise<unknown>) => () => Promise<void> }) {
  const qr = tags.find(tag => tag.type === 'QR' && tag.status === 'ACTIVE');
  const generate: Question = { title: qr ? 'Make a new QR code?' : 'Make a QR code?', text: qr ? 'The present code stops working at once.' : 'The guard scans it at the gate and still compares the number plate.', action: qr ? 'Make New Code' : 'Make QR Code', danger: Boolean(qr), run: done(() => generateVehicleQr(vehicle.id)) };
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Gate tags</Text>
    {qr && <View style={{ alignItems: 'center', gap: 8 }}><QrCode value={qr.code} label={'QR code of ' + vehicle.registrationNumber} /><Text style={s.small}>Show this to the guard at the gate.</Text></View>}
    {canManage && <Button label={qr ? 'Make a New QR Code' : 'Make a QR Code'} icon="qr-code-outline" variant="outline" onPress={() => ask(generate)} />}
    {tags.filter(tag => tag.status !== 'REPLACED').map(tag => <View key={tag.id} style={s.between}>
      <View style={s.grow}><Text style={s.label}>{tag.type === 'QR' ? 'QR code' : 'RFID ' + tag.code}</Text></View><Badge status={tagLabels[tag.status]} />
      {canManage && tag.status === 'ACTIVE' && <Button label="Lost" variant="danger" onPress={() => ask({ title: 'Report this tag lost?', text: 'It stops working at once and the society office is told.', action: 'Report Lost', run: done(() => reportTagLost(tag.id)) })} />}
    </View>)}
  </View>;
}

const VisitCard = ({ visit }: { visit: VehicleVisit }) => <View style={s.card}>
  <View style={s.between}><Text style={s.label}>{visit.vehicleNumber}</Text><Badge status={visit.status === 'INSIDE' ? 'Inside' : 'Outside'} /></View>
  <Text style={s.small}>In: {when(visit.entryAt)}{visit.entryGate ? ' · ' + visit.entryGate : ''}{visit.entryMethod !== 'MANUAL' ? ' · ' + visit.entryMethod : ''}</Text>
  {visit.exitAt && <Text style={s.small}>Out: {when(visit.exitAt)}{visit.exitGate ? ' · ' + visit.exitGate : ''}</Text>}
  {visit.guard && <Text style={s.small}>Guard: {visit.guard}</Text>}
</View>;

/* --------------------------------------------------------------------- form */

export function VehicleEditor() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const [vehicle, family] = await Promise.all([id ? getVehicle(id, signal) : undefined, listFamily(signal)]);
    return { vehicle, family: family.items };
  }, [id]));
  return <Frame header={<Header title={id ? 'Edit Vehicle' : 'Add Vehicle'} onBack={back} />}>
    {error ? <Failed title="Vehicle unavailable" text={error} retry={() => void reload()} /> : !data ? <Loading label="Loading" /> : <VehicleForm key={data.vehicle?.id ?? 'new'} vehicle={data.vehicle} family={data.family} />}
  </Frame>;
}

function VehicleForm({ vehicle, family }: { vehicle?: ResidentVehicle; family: FamilyMember[] }) {
  const [form, setForm] = useState({ type: vehicle?.vehicleType ?? '', number: vehicle?.registrationNumber ?? '', electric: vehicle?.isElectric ? 'yes' : '', brand: vehicle?.brand ?? '', model: vehicle?.model ?? '', colour: vehicle?.colour ?? '',
    ownership: vehicle?.ownershipType ?? 'OWNED', member: vehicle?.familyMember?.id ?? '', preference: vehicle?.parkingPreference ?? '', notes: vehicle?.notes ?? '' });
  const [photo, setPhoto] = useState<string | null>(null);
  // Once saved, a retry after a failed photo upload updates the same vehicle instead of adding another.
  const [savedId, setSavedId] = useState(vehicle?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  async function save() {
    const problem = !form.type ? 'Choose the type of vehicle.' : form.number.replace(/[^A-Za-z0-9]/g, '').length < 4 ? 'Enter the registration number.' : form.ownership === 'FAMILY' && !form.member ? 'Choose the family member.' : '';
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    const text = (value: string) => value.trim() || null;
    try {
      const saved = await saveVehicle({ vehicleType: form.type as VehicleType, registrationNumber: form.number.trim(), isElectric: form.electric === 'yes', brand: text(form.brand), model: text(form.model), colour: text(form.colour),
        ownershipType: form.ownership as Ownership, familyMemberId: form.ownership === 'FAMILY' ? form.member : null, parkingPreference: text(form.preference), notes: text(form.notes) }, savedId);
      setSavedId(saved.id);
      if (photo) await uploadPhoto(vehiclePhotoPath(saved.id), photo).catch(cause => { throw new Error('The vehicle is saved, but the photo was not: ' + message(cause, 'upload failed') + ' Try again or undo the photo.'); });
      back();
    } catch (cause) { setError(message(cause, 'Could not save.')); setBusy(false); }
  }
  return <>
    <Chips label="Type" options={options(vehicleTypeLabels)} value={form.type} onChange={set('type')} />
    <Field label="Registration number" placeholder="Enter a Registration Number" value={form.number} onChangeText={set('number')} maxLength={20} autoCapitalize="characters" autoCorrect={false} />
    {vehicle && <Text style={s.small}>Changing the number or type asks the society office to approve the vehicle again.</Text>}
    <Chips label="Electric vehicle" options={yesNo} value={form.electric} onChange={set('electric')} />
    <Field label="Brand (optional)" placeholder="Brand" value={form.brand} onChangeText={set('brand')} maxLength={60} />
    <Field label="Model (optional)" placeholder="Model" value={form.model} onChangeText={set('model')} maxLength={60} />
    <Field label="Colour (optional)" placeholder="Colour" value={form.colour} onChangeText={set('colour')} maxLength={40} />
    <Chips label="Belongs to" options={options(ownershipLabels)} value={form.ownership} onChange={set('ownership')} />
    {form.ownership === 'FAMILY' && (family.length ? <Chips label="Family member" options={family.map(member => [member.fullName, member.id] as const)} value={form.member} onChange={set('member')} />
      : <Text style={s.small}>Add the person under Family Members first.</Text>)}
    <Field label="Parking preference (optional)" placeholder="Near Tower A" value={form.preference} onChangeText={set('preference')} maxLength={120} />
    <Field label="Notes (optional)" value={form.notes} onChangeText={set('notes')} maxLength={300} multiline />
    <PhotoField label="Photo (optional)" uri={photo} path={vehicle?.hasPhoto ? vehiclePhotoPath(vehicle.id) : null} onChange={setPhoto} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Saving…' : vehicle ? 'Save Vehicle' : 'Submit for Approval'} disabled={busy} onPress={() => void save()} />
  </>;
}

/* ------------------------------------------------------------------ history */

const dayOptions: readonly Option[] = [['Any date', ''], ['Today', '0'], ['7 days', '7'], ['30 days', '30']];
export function VehicleHistory() {
  const [vehicleId, setVehicleId] = useState('');
  const [days, setDays] = useState('');
  const { data: mine } = useLoad(listVehicles);
  const load = useCallback((page: number, signal?: AbortSignal) => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - Number(days));
    return vehicleHistory({ page, vehicleId, from: days ? from.toISOString() : undefined }, signal);
  }, [vehicleId, days]);
  const pages = usePages<VehicleVisit, Awaited<ReturnType<typeof vehicleHistory>>>(vehicleId + '|' + days, load);
  return <Frame header={<Header title="Vehicle History" onBack={back} />} refreshControl={refresher(pages.refreshing, pages.reload)}>
    {mine && mine.items.length > 1 && <Chips label="Vehicle" options={[['All', ''], ...mine.items.map(vehicle => [vehicle.registrationNumber, vehicle.id] as const)]} value={vehicleId} onChange={setVehicleId} />}
    <Chips label="Date" options={dayOptions} value={days} onChange={setDays} />
    {pages.error ? <Failed title="Could not load the history" text={pages.error} retry={pages.reload} /> : !pages.first ? <Loading label="Loading history" />
      : !pages.items.length ? <Notice icon="time-outline" title="No entries" text="Entries and exits recorded at the gate appear here." />
        : <>{pages.items.map(visit => <VisitCard key={visit.id} visit={visit} />)}<LoadMore pages={pages} /></>}
  </Frame>;
}

/* --------------------------------------------------------- parking problems */

const violationLabels: Record<Violation['status'], string> = { OPEN: 'Pending', ASSIGNED: 'Active', RESOLVED: 'Resolved', REJECTED: 'Closed' };
export function ParkingReports() {
  const pages = usePages<Violation, Awaited<ReturnType<typeof listViolations>>>('', listViolations);
  const [report, setReport] = useState<{ number: string; flat?: ReportableFlat }>();
  return <Frame header={<Header title="Parking Problems" onBack={back} />} refreshControl={refresher(pages.refreshing, pages.reload)}>
    <FindFlat onSelect={flat => setReport(current => ({ number: current?.number ?? '', flat }))} />
    <FindVehicle onReport={number => setReport(current => ({ ...current, number }))} />
    {report ? <ReportForm key={report.number} number={report.number} flat={report.flat} onClearFlat={() => setReport({ number: report.number })} onDone={() => { setReport(undefined); pages.reload(); }} /> : <Button label="Report a Violation" icon="alert-circle-outline" variant="outline" onPress={() => setReport({ number: '' })} />}
    <Text accessibilityRole="header" style={s.section}>Reports</Text>
    {pages.error ? <Failed title="Could not load the reports" text={pages.error} retry={pages.reload} /> : !pages.first ? <Loading label="Loading reports" />
      : !pages.items.length ? <Text style={s.body}>You have reported nothing, and nobody has reported your flat or vehicles.</Text>
        : <>{pages.items.map(item => <View key={item.id} style={s.card}>
          <View style={s.between}><Text style={[s.label, s.grow]}>{[item.vehicleNumber, item.reportedFlat && 'Flat ' + item.reportedFlat].filter(Boolean).join(' · ') || 'Vehicle not known'} · {item.location}</Text><Badge status={violationLabels[item.status]} /></View>
          <Text style={s.body}>{item.description}</Text>
          {item.hasPhoto && <PrivatePhoto path={violationPhotoPath(item.id)} icon="image-outline" label="Photo evidence" wide />}
          {item.resolution && <Text style={s.small}>Society office: {item.resolution}</Text>}
          <Text style={s.small}>{item.mine ? 'Reported by you' : 'About your flat or vehicle'} · {when(item.createdAt)}</Text>
        </View>)}<LoadMore pages={pages} /></>}
  </Frame>;
}

const residentsOf = (flat: ReportableFlat) => flat.residents.map(person => person.name + ' (' + (person.type === 'OWNER' ? 'Owner' : 'Tenant') + ')').join(', ') || 'No registered resident';
function FindFlat({ onSelect }: { onSelect: (flat: ReportableFlat) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ text: string; items: ReportableFlat[] }>();
  const wanted = text.trim();
  async function find() {
    if (!wanted || busy) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    try { setResult({ text: wanted, items: (await searchFlats(wanted)).items }); }
    catch (cause) { setError(message(cause, 'Could not search.')); }
    finally { setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Find a flat</Text>
    <Field label="Flat number, with or without the building" placeholder="A-101 or Tower A 101" value={text} onChangeText={setText} maxLength={60} autoCapitalize="characters" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void find()} />
    <Button label={busy ? 'Searching…' : 'Search Flat'} icon="search-outline" disabled={busy || !wanted} onPress={() => void find()} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    {result && !result.items.length && <Text accessibilityRole="alert" style={s.label}>No flat matches “{result.text}” in this society.</Text>}
    {result?.items.map(flat => <Row key={flat.id} icon="home-outline" title={'Flat ' + flat.label + ' · ' + flat.block.name} subtitle={residentsOf(flat)} onPress={() => { setResult(undefined); setText(''); onSelect(flat); }} />)}
  </View>;
}

function FindVehicle({ onReport }: { onReport: (number: string) => void }) {
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ number: string; text: string; error?: boolean }>();
  const compact = number.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  async function find() {
    setBusy(true);
    try {
      const found = await findVehicle(compact);
      setResult({ number: compact, text: found.registered ? compact + ' belongs to flat ' + (found.flat ?? '—') + (found.colour ? ' (' + found.colour + ')' : '') + '.' : 'No approved vehicle ' + compact + ' in this society. To find a flat, use the flat search above.' });
    } catch (error) { setResult({ number: compact, text: message(error, 'Could not search.'), error: true }); }
    finally { setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Whose vehicle is it?</Text>
    <Field label="Complete vehicle number" placeholder="Enter Vehicle Registration no" value={number} onChangeText={setNumber} maxLength={20} autoCapitalize="characters" autoCorrect={false} />
    <Button label={busy ? 'Searching…' : 'Find Vehicle'} icon="search-outline" disabled={busy || compact.length < 6} onPress={() => void find()} />
    {result && <><Text accessibilityRole="alert" style={result.error ? s.error : s.label}>{result.text}</Text>
      {!result.error && <Button label="Report This Vehicle" variant="ghost" onPress={() => onReport(result.number)} />}</>}
  </View>;
}

function ReportForm({ number, flat, onClearFlat, onDone }: { number: string; flat?: ReportableFlat; onClearFlat: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ number, location: '', description: '' });
  const [photo, setPhoto] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  async function send() {
    const problem = !form.location.trim() ? 'Enter where it is.' : !form.description.trim() ? 'Describe the problem.' : form.number.trim() && form.number.trim().length < 4 ? 'Enter the whole vehicle number, or leave it empty.' : '';
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    try {
      // After a failed photo upload the report already exists: only the photo is sent again.
      const id = saved || (await reportViolation({ location: form.location.trim(), description: form.description.trim(), ...(form.number.trim() && { vehicleNumber: form.number.trim() }), ...(flat && { reportedFlatId: flat.id }) })).id;
      setSaved(id);
      if (photo) await uploadPhoto(violationPhotoPath(id), photo).catch(cause => { throw new Error('Your report was sent, but the photo was not: ' + message(cause, 'upload failed') + ' Try again or undo the photo.'); });
      onDone();
    } catch (cause) { setError(message(cause, 'Could not send the report.')); setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Report a violation</Text>
    {flat ? <><Text style={s.label}>Flat {flat.label} · {flat.block.name}</Text><Text style={s.small}>{residentsOf(flat)}</Text><Button label="Remove Flat" variant="ghost" disabled={busy || Boolean(saved)} onPress={onClearFlat} /></>
      : <Text style={s.small}>To report a flat, find and select it above.</Text>}
    <Field label="Vehicle number (optional)" value={form.number} onChangeText={set('number')} maxLength={20} autoCapitalize="characters" autoCorrect={false} />
    <Field label="Where" placeholder="Visitor parking, Tower B" value={form.location} onChangeText={set('location')} maxLength={120} />
    <Field label="What happened" value={form.description} onChangeText={set('description')} maxLength={1000} multiline />
    <PhotoField label="Photo (optional)" uri={photo} path={null} onChange={setPhoto} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Sending…' : 'Send Report'} disabled={busy} onPress={() => void send()} />
    <Button label="Close" variant="ghost" disabled={busy} onPress={onDone} />
  </View>;
}

/* -------------------------------------------------------------- EV charging */

const chargingLabels: Record<Charging['status'], string> = { BOOKED: 'Booked', CHARGING: 'Charging', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
const hourOptions: readonly Option[] = [['30 min', '0.5'], ['1 hour', '1'], ['2 hours', '2'], ['3 hours', '3'], ['4 hours', '4'], ['6 hours', '6']];
const WEEK_MS = 7 * 86_400_000;

export function EvCharging() {
  const [problem, setProblem] = useState('');
  const { data, error, busy, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const now = Date.now();
    try {
      const [stations, bookings, vehicles] = await Promise.all([listStations(new Date(now).toISOString(), new Date(now + WEEK_MS).toISOString(), signal), listCharging(signal), listVehicles(signal)]);
      return { stations: stations.items, bookings: bookings.items, canManage: vehicles.canManage, vehicles: vehicles.items.filter(vehicle => vehicle.isElectric && vehicle.displayStatus === 'APPROVED') };
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'EV_CHARGING_DISABLED') return null;
      throw cause;
    }
  }, []));
  async function move(id: string, step: 'cancel' | 'start' | 'stop') {
    setProblem('');
    try { await moveCharging(id, step); } catch (cause) { setProblem(message(cause, 'Please try again.')); }
    void reload(true);
  }
  return <Frame header={<Header title="EV Charging" onBack={back} />} refreshControl={refresher(Boolean(data) && busy, () => void reload())}>
    {error ? <Failed title="Could not load charging" text={error} retry={() => void reload()} /> : data === undefined ? <Loading label="Loading charging stations" />
      : data === null ? <Notice icon="flash-off-outline" title="Charging is not available" text="Your society has not switched on EV charging." /> : <>
        {problem ? <Text accessibilityRole="alert" style={s.error}>{problem}</Text> : null}
        {!data.stations.length ? <Notice icon="flash-outline" title="No charging stations" text="Your society has not added a charging station yet." />
          : !data.vehicles.length ? <Notice icon="car-outline" title="No electric vehicle" text="You can book when the society office has approved your electric vehicle." />
            : data.canManage && <ChargingForm stations={data.stations} vehicles={data.vehicles} onDone={() => void reload(true)} />}
        <Text accessibilityRole="header" style={s.section}>Your bookings</Text>
        {!data.bookings.length && <Text style={s.body}>No bookings yet.</Text>}
        {data.bookings.map(item => <View key={item.id} style={s.card}>
          <View style={s.between}><Text style={[s.label, s.grow]}>{item.station ?? 'Station'} · {item.vehicle}</Text><Badge status={chargingLabels[item.status]} /></View>
          <Text style={s.small}>{when(item.startsAt)} to {when(item.endsAt)} · connector {item.connector}</Text>
          {item.amount !== null && <Text style={s.small}>{item.energyKwh !== null ? item.energyKwh + ' kWh · ' : ''}₹{item.amount}</Text>}
          {data.canManage && item.status === 'BOOKED' && <><Button label="Start Charging" icon="flash-outline" onPress={() => void move(item.id, 'start')} /><Button label="Cancel Booking" variant="outline" onPress={() => void move(item.id, 'cancel')} /></>}
          {data.canManage && item.status === 'CHARGING' && <Button label="Finish Charging" icon="stop-circle-outline" onPress={() => void move(item.id, 'stop')} />}
        </View>)}
      </>}
  </Frame>;
}

function ChargingForm({ stations, vehicles, onDone }: { stations: Awaited<ReturnType<typeof listStations>>['items']; vehicles: ResidentVehicle[]; onDone: () => void }) {
  const [form, setForm] = useState({ station: stations[0]!.id, vehicle: vehicles[0]!.id, date: '', time: '', hours: '1' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  const station = stations.find(item => item.id === form.station) ?? stations[0]!;
  async function book() {
    const starts = new Date(form.date + 'T' + form.time + ':00');
    const problem = Number.isNaN(starts.getTime()) ? 'Choose the date and time.' : starts.getMinutes() % 30 ? 'Start on the hour or half hour.' : '';
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    try {
      await bookCharging({ stationId: station.id, vehicleId: form.vehicle, startsAt: starts.toISOString(), endsAt: new Date(starts.getTime() + Number(form.hours) * 3_600_000).toISOString() });
      onDone();
    } catch (cause) { setError(message(cause, 'Could not book.')); }
    finally { setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Book a charger</Text>
    <Chips label="Station" options={stations.map(item => [item.name, item.id] as const)} value={form.station} onChange={set('station')} />
    <Text style={s.small}>{[station.location, station.powerKw && station.powerKw + ' kW', station.connectors + (station.connectors === 1 ? ' connector' : ' connectors'), station.ratePerHour > 0 && '₹' + station.ratePerHour + '/hour', station.ratePerKwh > 0 && '₹' + station.ratePerKwh + '/kWh'].filter(Boolean).join(' · ')}</Text>
    {station.booked.length > 0 && <Text style={s.small}>Taken: {station.booked.map(item => when(item.startsAt) + '–' + when(item.endsAt)).join('; ')}</Text>}
    <Chips label="Vehicle" options={vehicles.map(item => [item.registrationNumber, item.id] as const)} value={form.vehicle} onChange={set('vehicle')} />
    <PickerField mode="date" label="Date" placeholder="Choose a date" value={form.date} onChange={set('date')} />
    <PickerField mode="time" label="Start" placeholder="Choose a time" value={form.time} onChange={set('time')} />
    <Chips label="For" options={hourOptions} value={form.hours} onChange={set('hours')} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Booking…' : 'Book Charger'} icon="flash-outline" disabled={busy} onPress={() => void book()} />
  </View>;
}
