import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useResidentDashboard } from '../hooks/useResidentDashboard';
import { ApiError } from '../services/api';
import {
  clearDraft, loadDraft, nextScreen, onboarding, places, saveDraft,
  type BlockOption, type Completion, type Draft, type FlatOption, type JoinRequest, type MasterSociety, type Place, type SocietyOption,
} from '../services/onboarding';
import { Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from '../ui';

/*
 * New resident onboarding screens (after the mobile number is verified on /register):
 *   /connect-society   decides where a signed-in resident without a usable membership goes,
 *   /join-society      location → society → block → flat → review & submit (draft kept across restarts),
 *   /join-status       pending / needs information / rejected / approved, with reply and withdraw,
 *   /society-request   the same for another society, for someone who already lives in one,
 *   /complete-profile  name (and optional email) after approval, then the dashboard.
 * Every id is validated by the server; selecting a flat here grants nothing until the society office approves.
 */

const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';
const steps = ['Location', 'Society', 'Block', 'Flat', 'Review'] as const;

export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], keep = false) {
  const [tick, setTick] = useState(0);
  const key = JSON.stringify([...deps, tick]);
  const [state, setState] = useState<{ key?: string; data?: T; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(data => setState({ key, data }), error => {
      if (!controller.signal.aborted) setState(current => ({ key, data: current.data, error: message(error) }));
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Busy until the result for the current inputs arrives. With keep, the previous result stays visible meanwhile
  // (search refinements, pull to refresh); otherwise a list for earlier inputs is never shown for new ones.
  return { data: keep || state.key === key ? state.data : undefined, error: state.key === key ? state.error : undefined, busy: state.key !== key, reload: () => setTick(value => value + 1) };
}

function Steps({ current }: { current: number }) {
  return <View accessibilityRole="progressbar" accessibilityLabel={`Step ${current + 2} of 6: ${steps[current]}`} style={j.steps}>
    {steps.map((label, index) => <View key={label} style={j.step}>
      <View style={[j.dot, index < current && j.dotDone, index === current && j.dotCurrent]}>
        {index < current ? <Icon name="checkmark" size={13} tint="#fff" /> : <Text style={[j.dotText, index === current && { color: '#fff' }]}>{index + 1}</Text>}
      </View>
      <Text numberOfLines={1} style={[j.stepLabel, index === current && { color: color.primary, fontWeight: '700' }]}>{label}</Text>
    </View>)}
  </View>;
}

export function Loading({ label }: { label: string }) {
  return <View style={j.center}><ActivityIndicator color={color.primary} accessibilityLabel={label} /><Text style={s.small}>{label}</Text></View>;
}
export function Problem({ text, onRetry }: { text?: string; onRetry?: () => void }) {
  if (!text) return null;
  return <View accessibilityRole="alert" style={j.alert}><Icon name="alert-circle" size={18} tint="#a52a41" />
    <Text style={[s.error, s.grow]}>{text}</Text>{onRetry && <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}><Text style={s.link}>Retry</Text></Pressable>}</View>;
}
function Empty({ icon, title, text }: { icon: string; title: string; text: string }) {
  return <View style={[s.card, j.empty]}><Glyph name={icon} /><Text style={s.section}>{title}</Text><Text style={[s.body, { textAlign: 'center' }]}>{text}</Text></View>;
}
function Picked({ label, value, onChange }: { label: string; value: string; onChange: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}. Change`} onPress={onChange} style={j.picked}>
    <View style={s.grow}><Text style={s.small}>{label}</Text><Text style={s.label}>{value}</Text></View><Text style={s.link}>Change</Text>
  </Pressable>;
}
function Choices<T extends { id: string }>({ items, title, subtitle, icon, onPick, selected }: {
  items: T[]; title: (item: T) => string; subtitle?: (item: T) => string | undefined; icon: string; onPick: (item: T) => void; selected?: string }) {
  return <View style={j.list}>{items.map(item => <Row key={item.id} icon={icon} title={title(item)} subtitle={subtitle?.(item)}
    selected={selected === undefined ? undefined : selected === item.id} onPress={() => onPick(item)} />)}</View>;
}
const societyCount = (count: number) => count === 1 ? '1 society' : count + ' societies';

// ====================================================================================================
export function OnboardingRouter() {
  const dashboard = useResidentDashboard();
  const action = dashboard.data?.nextAction;
  const usable = action === 'DASHBOARD' || action === 'SELECT_MEMBERSHIP';
  const completion = useLoad(signal => onboarding.completion(signal), [action]);
  if (usable) return <Redirect href="/home" />;
  if (completion.data && action) {
    const target = nextScreen(completion.data);
    // COMPLETED with no usable membership cannot normally happen; stay here rather than bounce between screens.
    if (target !== '/home') return <Redirect href={target} />;
  }
  const error = dashboard.error || completion.error;
  return <Frame header={<Header title="Society Membership" back={false} />}>
    <View style={[s.card, j.empty]}>
      <Glyph name="business-outline" />
      <Text accessibilityRole="header" style={s.section}>Getting things ready</Text>
      {error ? <Problem text={error} onRetry={() => { dashboard.refresh(); completion.reload(); }} /> : <Loading label="Checking your membership…" />}
      {completion.data?.onboardingStatus === 'COMPLETED' && <Button label="Go to home" onPress={() => router.replace('/home')} />}
    </View>
  </Frame>;
}

// ====================================================================================================
export function JoinSocietyScreen() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const opened = useRef(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      // An open or approved request means there is nothing to start: show its status instead.
      try {
        const { request } = await onboarding.myRequest();
        if (active && request && ['PENDING', 'NEEDS_INFORMATION', 'APPROVED'].includes(request.status)) { router.replace('/join-status'); return; }
      } catch { /* the steps below show any connection problem */ }
      const saved = await loadDraft();
      if (active) { opened.current = true; setDraft(saved ?? { step: 0 }); }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => { if (draft && opened.current) void saveDraft(draft); }, [draft]);

  const update = useCallback((values: Partial<Draft>) => {
    setError('');
    setDraft(current => {
      const next = { ...(current ?? { step: 0 }), ...values };
      // A different society needs its postal code confirmed again.
      if ('society' in values && values.society?.id !== current?.society?.id) next.postalConfirmed = false;
      return next;
    });
  }, []);
  if (!draft) return <Frame header={<Header title="Join your society" />}><Loading label="Loading…" /></Frame>;

  const back = () => draft.step > 0 ? update({ step: draft.step === 2 && !draft.city ? 0 : draft.step - 1 }) : (router.canGoBack() ? router.back() : router.replace('/connect-society'));
  async function submit() {
    if (!draft?.society || !draft.block || !draft.flat || !draft.residentType) return;
    setSubmitting(true);
    setError('');
    try {
      await onboarding.submit({ societyId: draft.society.id, blockId: draft.block.id, flatId: draft.flat.id, residentType: draft.residentType });
      await clearDraft();
      router.replace('/join-status');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      if (code === 'REQUEST_ALREADY_OPEN') { await clearDraft(); router.replace('/join-status'); return; }
      if (code === 'ALREADY_MEMBER') { await clearDraft(); router.replace('/home'); return; }
      // The flat or block may have changed since it was chosen: send the resident back to pick again.
      if (code === 'FLAT_NOT_FOUND') update({ step: 3, flat: undefined });
      if (code === 'BLOCK_NOT_FOUND') update({ step: 2, block: undefined, flat: undefined });
      setError(message(cause));
    } finally { setSubmitting(false); }
  }

  const footer = draft.step === 4
    ? <Button label={submitting ? 'Sending request…' : 'Send request to society office'} icon="send-outline"
      disabled={submitting || !draft.residentType || !postalReady(draft)} onPress={() => void submit()} />
    : undefined;
  return <Frame header={<Header title="Join your society" caption={`Step ${draft.step + 2} of 6 · ${steps[draft.step]}`} onBack={back} />} footer={footer}>
    <Steps current={draft.step} />
    <Problem text={error} />
    {draft.step === 0 && <LocationStep draft={draft} update={update} />}
    {draft.step === 1 && <SocietyStep draft={draft} update={update} />}
    {draft.step === 2 && <BlockStep draft={draft} update={update} />}
    {draft.step === 3 && <FlatStep draft={draft} update={update} />}
    {draft.step === 4 && <ReviewStep draft={draft} update={update} />}
  </Frame>;
}

type StepProps = { draft: Draft; update: (values: Partial<Draft>) => void };
/** The review step is complete once the society's postal code is confirmed (or the society has none on record). */
const postalReady = (draft: Draft) => draft.society?.postalCode === null || Boolean(draft.society?.postalCode && draft.postalConfirmed);

function LocationStep({ draft, update }: StepProps) {
  // Countries come from the location master when the server has it, otherwise from society addresses (see services/onboarding).
  const countries = useLoad(signal => places.countries(signal), []);
  const origin = draft.country ? draft.source ?? 'legacy' : countries.data?.source ?? 'legacy';
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTyped(search.trim()), 350); return () => clearTimeout(timer); }, [search]);
  // Lists hold up to 100 places with societies. A longer list is searched on the server instead of only on the phone.
  const [long, setLong] = useState<string | null>(null);
  const parentId = !draft.country ? undefined : !draft.state ? draft.country.id : draft.state.id;
  const serverQuery = long !== null && long === parentId && typed.length >= 2 ? typed : '';
  const empty = Promise.resolve({ items: [] as Place[], pagination: { total: 0 } });
  const states = useLoad(signal => draft.country && !draft.state ? places.states(origin, draft.country.id, serverQuery, signal) : empty, [draft.country?.id, origin, !draft.state && serverQuery]);
  const cities = useLoad(signal => draft.state ? places.cities(origin, draft.state.id, serverQuery, signal) : empty, [draft.state?.id, origin, draft.state && serverQuery]);
  const match = (place: Place) => place.name.toLowerCase().includes(search.trim().toLowerCase());
  // Remembered during render (not in an effect): once a list is known to be longer than one page, search it on the server.
  const shown = (draft.state ? cities : states).data;
  if (parentId && long !== parentId && shown && shown.pagination.total > shown.items.length) setLong(parentId);

  // India is preselected when it is the only country on offer.
  useEffect(() => {
    const items = countries.data?.items;
    if (!draft.country && items?.length === 1) update({ country: items[0], source: countries.data!.source });
  }, [countries.data, draft.country, update]);

  const [byName, setByName] = useState(false);
  const level = !draft.country ? 'country' : !draft.state ? 'state' : 'city';
  if (byName) return <NameSearch draft={draft} update={update} onCancel={() => setByName(false)} />;
  const source = level === 'country' ? countries : level === 'state' ? states : cities;
  const items = (source.data?.items ?? []).filter(match);
  const more = source.data && 'pagination' in source.data && source.data.pagination.total > source.data.items.length;
  return <View style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Where is your society?</Text>
    <Text style={s.body}>Choose the city to see societies on MyEgate that accept new residents.</Text>
    {draft.country && <Picked label="Country" value={draft.country.name} onChange={() => { setSearch(''); update({ country: undefined, source: undefined, state: undefined, city: undefined, society: undefined, block: undefined, flat: undefined }); }} />}
    {draft.state && <Picked label="State" value={draft.state.name} onChange={() => { setSearch(''); update({ state: undefined, city: undefined, society: undefined, block: undefined, flat: undefined }); }} />}
    <Field label={'Search ' + level} placeholder={level === 'country' ? 'e.g. India' : level === 'state' ? 'e.g. Gujarat' : 'e.g. Ahmedabad'} value={search} onChangeText={setSearch}
      autoCorrect={false} prefix={<View style={j.prefix}><Icon name="search" size={18} tint={color.muted} /></View>} />
    {source.busy && !source.data ? <Loading label={'Loading ' + level + ' list…'} /> : <>
      <Problem text={source.error} onRetry={source.reload} />
      {!source.error && (items.length ? <Choices items={items} icon={level === 'city' ? 'business-outline' : 'location-outline'} title={place => place.name}
        subtitle={place => societyCount(place.societyCount)} selected={level === 'city' ? draft.city?.id : undefined}
        onPick={place => {
          setSearch('');
          if (level === 'country') update({ country: place, source: countries.data?.source ?? 'legacy' });
          else if (level === 'state') update({ state: place });
          else update({ city: place, society: draft.city?.id === place.id ? draft.society : undefined, step: 1 });
        }} />
        : <Empty icon="map-outline" title="Nothing found" text={search ? 'Try a different spelling.' : 'No societies are listed by location here yet.'} />)}
      {more && !serverQuery ? <Text style={s.small}>Showing the first {source.data!.items.length}. Type a name to search all of them.</Text> : null}
    </>}
    <Pressable accessibilityRole="button" onPress={() => setByName(true)} style={j.picked}>
      <Icon name="search-outline" size={20} />
      <View style={s.grow}><Text style={s.label}>{"Know your society's name?"}</Text><Text style={s.small}>Search for it directly instead</Text></View>
      <Icon name="chevron-forward" size={18} tint="#7a809a" />
    </Pressable>
  </View>;
}

/** Find a society by name or society code, without choosing a location first. */
function NameSearch({ draft, update, onCancel }: StepProps & { onCancel: () => void }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 350); return () => clearTimeout(timer); }, [search]);
  const result = useLoad(signal => query.length >= 2 ? onboarding.searchByName(query, signal) : Promise.resolve({ items: [] }), [query], true);
  return <View style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Search by society name</Text>
    <Field label="Society name or code" placeholder="Type at least 2 letters" value={search} onChangeText={setSearch} autoCorrect={false} autoFocus
      prefix={<View style={j.prefix}><Icon name="search" size={18} tint={color.muted} /></View>} />
    {query.length < 2 ? null : result.busy && !result.data ? <Loading label="Searching societies…" /> : <>
      <Problem text={result.error} onRetry={result.reload} />
      {result.data?.items.length ? <Choices items={result.data.items} icon="business" title={item => item.name}
        subtitle={item => [item.city, item.state].filter(Boolean).join(', ') || undefined} selected={draft.society?.id}
        onPick={item => update({ society: { id: item.id, name: item.name, address: null, city: item.city, state: item.state },
          block: draft.society?.id === item.id ? draft.block : undefined, flat: draft.society?.id === item.id ? draft.flat : undefined, step: 2 })} />
        : !result.error && <Empty icon="search-outline" title="No society found" text="Check the spelling, or ask your society office whether new registrations are open on MyEgate." />}
    </>}
    <Button label="Choose by location instead" variant="ghost" icon="location-outline" onPress={onCancel} />
  </View>;
}

function SocietyStep({ draft, update }: StepProps) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuery(search), 350); return () => clearTimeout(timer); }, [search]);
  const place = draft.country && draft.state && draft.city ? { countryId: draft.country.id, stateId: draft.state.id, cityId: draft.city.id } : null;
  const master = draft.source === 'master';
  const result = useLoad<{ items: (SocietyOption | MasterSociety)[]; notListedMessage: string }>(signal => !place ? Promise.resolve({ items: [], notListedMessage: '' })
    : master ? places.societies(place, query, signal) : onboarding.societies(place, query, signal), [place?.cityId, query, master], true);
  if (!place) return <Empty icon="location-outline" title="Choose a city first" text="Go back and pick your city." />;
  return <View style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Find your society</Text>
    <Picked label="City" value={[draft.city!.name, draft.state!.name].join(', ')} onChange={() => update({ step: 0, city: undefined })} />
    <Field label="Society name" placeholder="Search by society name" value={search} onChangeText={setSearch} autoCorrect={false}
      prefix={<View style={j.prefix}><Icon name="search" size={18} tint={color.muted} /></View>} />
    {result.busy && !result.data ? <Loading label="Searching societies…" /> : <>
      <Problem text={result.error} onRetry={result.reload} />
      {result.data?.items.length ? <View style={j.list}>{result.data.items.map(item => <Pressable key={item.id} accessibilityRole="button"
        accessibilityState={{ selected: draft.society?.id === item.id }} onPress={() => update({
          society: { id: item.id, name: item.name, address: item.address, city: item.city, state: item.state, postalCode: item.postalCode ?? null,
            postalArea: 'postalArea' in item ? item.postalArea : null, locality: 'locality' in item ? item.locality : null },
          block: draft.society?.id === item.id ? draft.block : undefined, flat: draft.society?.id === item.id ? draft.flat : undefined, step: 2 })}
        style={[j.society, draft.society?.id === item.id && s.selected]}>
        <Glyph name="business" size={44} />
        <View style={s.grow}><Text style={s.label}>{item.name}</Text>
          <Text style={s.small}>{[item.address, 'locality' in item ? item.locality : null, item.city, item.postalCode].filter(Boolean).join(', ')}</Text></View>
        <Icon name={draft.society?.id === item.id ? 'checkmark-circle' : 'chevron-forward'} size={18} tint={draft.society?.id === item.id ? color.primary : '#7a809a'} />
      </Pressable>)}</View> : !result.error && <Empty icon="search-outline" title="No society found" text={search ? 'Try another name or check the spelling.' : 'No societies here accept registrations yet.'} />}
      {result.data?.notListedMessage ? <View style={j.note}><Icon name="information-circle-outline" size={18} tint={color.info} />
        <Text style={[s.small, s.grow]}>{result.data.notListedMessage}</Text></View> : null}
    </>}
  </View>;
}

function BlockStep({ draft, update }: StepProps) {
  const result = useLoad(signal => draft.society ? onboarding.blocks(draft.society.id, signal) : Promise.resolve({ items: [] as BlockOption[] }), [draft.society?.id]);
  return <View style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Select your block or wing</Text>
    {draft.society && <Picked label="Society" value={draft.society.name} onChange={() => update({ step: draft.city ? 1 : 0 })} />}
    {result.busy && !result.data ? <Loading label="Loading blocks…" /> : <>
      <Problem text={result.error} onRetry={result.reload} />
      {result.data?.items.length ? <Choices items={result.data.items} icon="grid-outline" title={block => block.name}
        subtitle={block => block.totalFloors ? block.totalFloors + ' floors' : undefined} selected={draft.block?.id}
        onPick={block => update({ block, flat: draft.block?.id === block.id ? draft.flat : undefined, step: 3 })} />
        : !result.error && <Empty icon="grid-outline" title="No blocks yet" text="This society has not added its blocks. Contact the society office." />}
    </>}
  </View>;
}

function FlatStep({ draft, update }: StepProps) {
  const result = useLoad(signal => draft.block ? onboarding.flats(draft.block.id, signal) : Promise.resolve({ items: [] as FlatOption[] }), [draft.block?.id]);
  const [search, setSearch] = useState('');
  const items = (result.data?.items ?? []).filter(flat => flat.number.toLowerCase().includes(search.trim().toLowerCase()));
  const floors = [...new Set(items.map(flat => flat.floorNumber))];
  return <View style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Select your flat</Text>
    {draft.block && <Picked label="Block" value={draft.block.name} onChange={() => update({ step: 2 })} />}
    <Field label="Flat number" placeholder="e.g. 302" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="characters"
      prefix={<View style={j.prefix}><Icon name="search" size={18} tint={color.muted} /></View>} />
    {result.busy && !result.data ? <Loading label="Loading flats…" /> : <>
      <Problem text={result.error} onRetry={result.reload} />
      {items.length ? floors.map(floor => <View key={floor} style={j.gap}>
        <Text style={s.small}>{floor === 0 ? 'Ground floor' : 'Floor ' + floor}</Text>
        <View style={j.flats}>{items.filter(flat => flat.floorNumber === floor).map(flat => {
          const selected = draft.flat?.id === flat.id;
          return <Pressable key={flat.id} accessibilityRole="button" accessibilityLabel={'Flat ' + flat.number} accessibilityState={{ selected }}
            onPress={() => update({ flat, step: 4 })} style={[j.flat, selected && j.flatSelected]}>
            <Text style={[s.label, selected && { color: '#fff' }]}>{flat.number}</Text></Pressable>;
        })}</View>
      </View>) : !result.error && <Empty icon="home-outline" title="No flat found" text={search ? 'Check the flat number.' : 'This block has no flats listed yet.'} />}
    </>}
  </View>;
}

const types = [['OWNER', 'Owner', 'key-outline', 'I own this flat'], ['TENANT', 'Tenant', 'document-text-outline', 'I rent this flat']] as const;
export function ResidentTypes({ value: current, onChange }: { value?: 'OWNER' | 'TENANT'; onChange: (value: 'OWNER' | 'TENANT') => void }) {
  return <>
    <Text style={s.label}>You live here as</Text>
    <View style={j.types}>{types.map(([value, label, icon, hint]) => {
      const selected = current === value;
      return <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => onChange(value)}
        style={[j.type, selected && j.typeSelected]}>
        <Icon name={icon} size={22} tint={selected ? color.primary : color.muted} />
        <Text style={[s.label, selected && { color: color.primary }]}>{label}</Text><Text style={s.small}>{hint}</Text>
      </Pressable>;
    })}</View>
  </>;
}

function ReviewStep({ draft, update }: StepProps) {
  const reducedMotion = useReducedMotion();
  if (!draft.society || !draft.block || !draft.flat) return <Empty icon="alert-circle-outline" title="Something is missing" text="Go back and choose your society, block and flat." />;
  const society = draft.society;
  return <Animated.View entering={reducedMotion ? undefined : FadeIn.duration(220)} style={j.gap}>
    <Text accessibilityRole="header" style={s.section}>Review and send</Text>
    <View style={s.card}>
      <Summary label="Society" value={society.name} detail={[society.address, society.locality, society.city].filter(Boolean).join(', ')} onChange={() => update({ step: draft.city ? 1 : 0 })} />
      <Summary label="Block" value={draft.block.name} onChange={() => update({ step: 2 })} />
      <Summary label="Flat" value={draft.flat.number + (draft.flat.floorNumber ? ' · Floor ' + draft.flat.floorNumber : '')} onChange={() => update({ step: 3 })} />
    </View>
    <PostalCheck draft={draft} update={update} />
    <ResidentTypes value={draft.residentType} onChange={residentType => update({ residentType })} />
    <View style={j.note}><Icon name="shield-checkmark-outline" size={18} tint={color.info} />
      <Text style={[s.small, s.grow]}>Your society office checks every request against its records and confirms whether you are an owner or a tenant. You get access only after approval.</Text></View>
  </Animated.View>;
}

/** Shows the society's postal code from its record and asks the resident to confirm it is the right society. */
function PostalCheck({ draft, update }: StepProps) {
  const society = draft.society!;
  const missing = society.postalCode === undefined;
  const lookup = useLoad(signal => missing ? places.postalDetails(society, signal) : Promise.resolve(null), [society.id, missing]);
  useEffect(() => {
    if (missing && !lookup.busy && !lookup.error) {
      update({ society: { ...society, postalCode: lookup.data?.postalCode ?? null, postalArea: lookup.data?.postalArea ?? null,
        locality: society.locality ?? lookup.data?.locality ?? null } });
    }
  }, [missing, lookup.busy, lookup.error, lookup.data, society, update]);
  if (missing) return lookup.error ? <Problem text={lookup.error} onRetry={lookup.reload} /> : <Loading label="Checking the society's postal code…" />;
  if (!society.postalCode) {
    return <View style={j.note}><Icon name="information-circle-outline" size={18} tint={color.info} />
      <Text style={[s.small, s.grow]}>This society has no postal code on record. Your society office confirms the address when it reviews your request.</Text></View>;
  }
  const confirmed = Boolean(draft.postalConfirmed);
  return <View style={[s.card, j.gap]}>
    <Text style={s.small}>Society postal code</Text>
    <Text accessibilityLabel={'Postal code ' + society.postalCode.split('').join(' ')} style={j.postal}>{society.postalCode}</Text>
    {society.postalArea || society.locality ? <Text style={s.small}>{[society.postalArea, society.locality].filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(' · ')}</Text> : null}
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: confirmed }} onPress={() => update({ postalConfirmed: !confirmed })}
      style={[j.confirm, confirmed && j.confirmOn]}>
      <Icon name={confirmed ? 'checkbox' : 'square-outline'} size={22} tint={confirmed ? color.primary : color.muted} />
      <Text style={[s.label, s.grow]}>{"This is my society's postal code"}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={() => update({ step: draft.city ? 1 : 0, society: undefined, block: undefined, flat: undefined })} hitSlop={8}>
      <Text style={s.link}>Not right? Choose a different society</Text>
    </Pressable>
  </View>;
}

export function Summary({ label, value, detail, onChange }: { label: string; value: string; detail?: string; onChange?: () => void }) {
  return <View style={j.summary}>
    <View style={s.grow}><Text style={s.small}>{label}</Text><Text style={s.label}>{value}</Text>{detail ? <Text style={s.small}>{detail}</Text> : null}</View>
    {onChange && <Pressable accessibilityRole="button" accessibilityLabel={'Change ' + label.toLowerCase()} onPress={onChange} hitSlop={8}><Text style={s.link}>Change</Text></Pressable>}
  </View>;
}

// ====================================================================================================
const statusCopy: Record<string, { title: string; icon: string; tint: string; background: string }> = {
  PENDING: { title: 'Waiting for approval', icon: 'hourglass-outline', tint: '#9e5200', background: '#fff3e3' },
  NEEDS_INFORMATION: { title: 'Your society office has a question', icon: 'chatbubble-ellipses-outline', tint: '#225fc7', background: '#edf4ff' },
  APPROVED: { title: 'Approved', icon: 'checkmark-circle-outline', tint: '#08723e', background: '#e7f8ef' },
  REJECTED: { title: 'Request not approved', icon: 'close-circle-outline', tint: '#b63243', background: '#fff0f1' },
  CANCELLED: { title: 'Request withdrawn', icon: 'remove-circle-outline', tint: '#475569', background: '#E9EDF4' },
};
const when = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const historyLabel: Record<string, string> = { PENDING: 'Request sent', NEEDS_INFORMATION: 'More information requested', APPROVED: 'Approved', REJECTED: 'Not approved', CANCELLED: 'Withdrawn' };

/** One request: its status, the office's question, the timeline, reply and withdraw. `another`: the resident already has a home. */
function RequestDetails({ request, busy, error, act, another = false }: { request: JoinRequest; busy: boolean; error: string; act: (work: () => Promise<unknown>) => Promise<void>; another?: boolean }) {
  const [reply, setReply] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const copy = statusCopy[request.status] ?? statusCopy.PENDING!;
  return <>
    <View style={[s.card, j.hero]}>
      <Glyph name={copy.icon} tint={copy.tint} background={copy.background} size={58} />
      <Text accessibilityRole="header" style={[s.section, { textAlign: 'center' }]}>{copy.title}</Text>
      <Text style={[s.body, { textAlign: 'center' }]}>{another && request.status === 'APPROVED' ? 'You can now switch to this society.' : request.statusMessage}</Text>
      {request.reference && <View style={j.reference}><Text style={s.small}>Request number</Text><Text selectable style={j.referenceText}>{request.reference}</Text></View>}
    </View>

    <View style={s.card}>
      <Summary label="Society" value={request.society.name ?? 'Your society'} detail={[request.society.city, request.society.state].filter(Boolean).join(', ')} />
      <Summary label="Flat" value={request.flat?.formattedNumber ?? '—'} detail={request.block?.name} />
      <Summary label="Joining as" value={request.residentType === 'OWNER' ? 'Owner' : request.residentType === 'TENANT' ? 'Tenant' : request.residentType} />
      <Summary label="Verified mobile" value={request.verifiedMobile} />
    </View>

    {request.status === 'NEEDS_INFORMATION' && <View style={[s.card, j.gap]}>
      <View style={j.question}><Text style={s.small}>Society office asked</Text><Text style={s.body}>{request.requestedInformation}</Text></View>
      <Field label="Your reply" multiline maxLength={1000} placeholder="Type your answer" value={reply} onChangeText={setReply} />
      <Button label={busy ? 'Sending…' : 'Send reply'} icon="send-outline" disabled={busy || !reply.trim()}
        onPress={() => void act(async () => { await onboarding.provideInformation(request.id, reply.trim()); setReply(''); })} />
    </View>}
    {request.status === 'PENDING' && request.informationResponse && <View style={[s.card, j.question]}>
      <Text style={s.small}>Your reply</Text><Text style={s.body}>{request.informationResponse}</Text></View>}
    {request.status === 'REJECTED' && <View style={[s.card, j.gap]}>
      {request.decisionReason && <View style={j.question}><Text style={s.small}>Reason from your society office</Text><Text style={s.body}>{request.decisionReason}</Text></View>}
      <Button label="Start a new request" icon="refresh-outline" onPress={() => router.replace(another ? '/add-society' : '/join-society')} />
    </View>}
    {request.status === 'CANCELLED' && <Button label="Start a new request" icon="refresh-outline" onPress={() => router.replace(another ? '/add-society' : '/join-society')} />}
    {request.status === 'APPROVED' && !another && <Button label="Complete your profile" icon="person-outline" onPress={() => router.replace('/complete-profile')} />}

    <Problem text={error} />
    <View style={s.card}>
      <Text style={s.label}>Timeline</Text>
      {request.history.map((entry, index) => <View key={index} style={j.event}>
        <View style={[j.eventDot, index === request.history.length - 1 && { backgroundColor: color.primary }]} />
        <View style={s.grow}><Text style={s.label}>{historyLabel[entry.status] ?? entry.status}</Text><Text style={s.small}>{when(entry.at)}</Text>
          {entry.note ? <Text style={s.small}>{entry.note}</Text> : null}</View>
      </View>)}
    </View>

    {(request.status === 'PENDING' || request.status === 'NEEDS_INFORMATION') && (confirmWithdraw
      ? <View style={[s.card, j.gap]}><Text style={s.body}>Withdraw this request? You can start a new one later.</Text>
        <Button label={busy ? 'Withdrawing…' : 'Yes, withdraw'} variant="danger" disabled={busy} onPress={() => void act(() => onboarding.cancel(request.id)).then(() => setConfirmWithdraw(false))} />
        <Button label="Keep my request" variant="outline" onPress={() => setConfirmWithdraw(false)} /></View>
      : <Button label="Withdraw request" variant="ghost" onPress={() => setConfirmWithdraw(true)} />)}
  </>;
}

/** A request for another society, opened from Switch Society. */
export function SocietyRequestScreen({ id }: { id: string }) {
  const status = useLoad(signal => onboarding.request(id, signal), [id], true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try { await work(); } catch (cause) { setError(message(cause)); }
    status.reload();
    setBusy(false);
  }
  return <Frame header={<Header title="Request status" />} refreshControl={<RefreshControl refreshing={status.busy && Boolean(status.data)} onRefresh={status.reload} tintColor={color.primary} />}>
    {status.error && <Problem text={status.error} onRetry={status.reload} />}
    {status.data ? <RequestDetails request={status.data} busy={busy} error={error} act={act} another /> : !status.error && <Loading label="Checking your request…" />}
  </Frame>;
}

export function JoinStatusScreen() {
  const status = useLoad(signal => onboarding.completion(signal), [], true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const data: Completion | undefined = status.data;
  const request: JoinRequest | null | undefined = data?.request;

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try { await work(); status.reload(); }
    catch (cause) { setError(message(cause)); status.reload(); }
    finally { setBusy(false); }
  }
  if (data && !request && data.onboardingStatus === 'NOT_STARTED') return <Redirect href="/join-society" />;
  if (data?.onboardingStatus === 'COMPLETED') return <Redirect href="/home" />;

  return <Frame header={<Header title="Request status" back={false} />} refreshControl={<RefreshControl refreshing={status.busy && Boolean(data)} onRefresh={status.reload} tintColor={color.primary} />}>
    {!data ? (status.error ? <Problem text={status.error} onRetry={status.reload} /> : <Loading label="Checking your request…" />) : request && <>
      <RequestDetails request={request} busy={busy} error={error} act={act} />
      {!data.passwordConfigured && <Row icon="lock-closed-outline" title="Create a password" subtitle="Sign in later with your mobile number and password" onPress={() => router.push('/setup-credentials')} />}
      <Button label={status.busy ? 'Checking…' : 'Check status'} variant="outline" icon="refresh-outline" disabled={status.busy} onPress={status.reload} />
    </>}
  </Frame>;
}

// ====================================================================================================
export function CompleteProfileScreen() {
  const status = useLoad(signal => onboarding.completion(signal), []);
  const [fullName, setFullName] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const data = status.data;
  const name = fullName ?? data?.values.fullName ?? '';
  const mail = email ?? data?.values.email ?? '';
  const nameProblem = name.trim().length < 2 ? 'Enter your full name' : /[<>]/.test(name) ? 'Remove angle brackets' : '';
  const mailProblem = mail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.trim()) ? 'Enter a valid email address' : '';

  if (data && data.onboardingStatus === 'COMPLETED') return <Redirect href="/home" />;
  if (data && data.onboardingStatus !== 'APPROVED') return <Redirect href={nextScreen(data)} />;
  async function save() {
    setBusy(true);
    setError('');
    try {
      await onboarding.completeProfile({ fullName: name.trim(), ...(mail.trim() ? { email: mail.trim() } : {}) });
      router.replace(data?.passwordConfigured ? '/home' : '/setup-credentials');
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <Frame header={<Header title="Complete your profile" caption="Last step" back={false} />}
    footer={data && <Button label={busy ? 'Saving…' : 'Save and continue'} disabled={busy || Boolean(nameProblem || mailProblem)} onPress={() => void save()} />}>
    {!data ? (status.error ? <Problem text={status.error} onRetry={status.reload} /> : <Loading label="Loading your profile…" />) : <>
      <View style={[s.card, j.hero]}>
        <Glyph name="sparkles-outline" tint="#08723e" background="#e7f8ef" size={58} />
        <Text accessibilityRole="header" style={[s.section, { textAlign: 'center' }]}>Welcome home!</Text>
        <Text style={[s.body, { textAlign: 'center' }]}>{data.request?.society.name ? `${data.request.society.name} approved your request` : 'Your society approved your request'}
          {data.request?.flat ? ` for ${data.request.flat.formattedNumber}` : ''}. Tell us your name so your neighbours and guards know you.</Text>
      </View>
      <View style={[s.card, j.gap]}>
        <View><Field label="Full name" autoComplete="name" textContentType="name" maxLength={100} placeholder="As on your ID" value={name} onChangeText={setFullName} />
          {fullName !== null && nameProblem ? <Text style={j.fieldError}>{nameProblem}</Text> : null}</View>
        <View><Field label="Email (optional)" autoComplete="email" keyboardType="email-address" autoCapitalize="none" maxLength={254} placeholder="you@example.com" value={mail} onChangeText={setEmail} />
          {mailProblem ? <Text style={j.fieldError}>{mailProblem}</Text> : null}</View>
        <Summary label="Verified mobile" value={data.verified.mobileNumber} />
      </View>
      <Problem text={error} />
      {!data.passwordConfigured && <View style={j.note}><Icon name="lock-closed-outline" size={18} tint={color.info} />
        <Text style={[s.small, s.grow]}>Next, create a password so you can sign in with your mobile number.</Text></View>}
    </>}
  </Frame>;
}

const j = StyleSheet.create({
  gap: { gap: 12 },
  list: { gap: 10 },
  center: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 24 },
  steps: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: color.paper, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 8, borderWidth: 1, borderColor: color.line },
  step: { alignItems: 'center', gap: 5, flex: 1 },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: color.tint },
  dotDone: { backgroundColor: color.success },
  dotCurrent: { backgroundColor: color.primary },
  dotText: { fontSize: 12, fontWeight: '700', color: color.muted },
  stepLabel: { fontSize: 11, color: color.muted },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, backgroundColor: '#fff0f1', borderWidth: 1, borderColor: '#f6c9d0' },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: color.tint },
  prefix: { paddingLeft: 12 },
  society: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line },
  postal: { fontSize: 28, fontWeight: '800', letterSpacing: 3, color: color.ink, fontVariant: ['tabular-nums'] },
  confirm: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: color.line },
  confirmOn: { borderColor: color.primary, backgroundColor: '#edf4ff' },
  note: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 12, borderRadius: 14, backgroundColor: '#edf4ff', borderWidth: 1, borderColor: '#d4e3ff' },
  flats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  flat: { minWidth: 72, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14, alignItems: 'center', backgroundColor: color.paper, borderWidth: 1, borderColor: color.line },
  flatSelected: { backgroundColor: color.primary, borderColor: color.primary },
  types: { flexDirection: 'row', gap: 12 },
  type: { flex: 1, gap: 4, padding: 14, borderRadius: 18, backgroundColor: color.paper, borderWidth: 1.5, borderColor: color.line },
  typeSelected: { borderColor: color.primary, backgroundColor: '#f3f7ff' },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  hero: { alignItems: 'center', gap: 10, paddingVertical: 22 },
  reference: { alignItems: 'center', gap: 2, marginTop: 4, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 12, backgroundColor: color.bg },
  referenceText: { fontSize: 18, fontWeight: '800', letterSpacing: 1.5, color: color.ink },
  question: { gap: 4, padding: 12, borderRadius: 14, backgroundColor: color.bg },
  event: { flexDirection: 'row', gap: 12, paddingVertical: 8 },
  eventDot: { width: 10, height: 10, borderRadius: 5, marginTop: 6, backgroundColor: color.line },
  fieldError: { color: '#a52a41', fontSize: 12, marginTop: 4 },
});
