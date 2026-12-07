import { useDeferredValue, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, request } from '../api';
import { Fields } from './Forms';
import { address as addressFields } from './fields';
import type { Values } from './types';

/*
 * The address of a society: Country → State → City → Postal code from the location master (GET /locations/...), then
 * the street details as text. The server validates the choice again. When the master holds no data the plain text
 * fields are shown instead, so registration never depends on an import having been run.
 */
type Page<T> = { items: T[]; pagination: { total: number; hasMore: boolean } };
type Place = { id: string; name: string; iso2?: string };
type Postal = { id: string; postalCode: string; areaName: string; stateId: string | null; cityId: string | null;
  state?: { id: string; name: string | null } | null; city?: { id: string; name: string | null } | null };

const fromMaster = ['country', 'state', 'city', 'postalCode'];
const details = addressFields.filter(field => !fromMaster.includes(field.key)).map(field =>
  field.key === 'area' ? { ...field, label: 'Area / Locality' } : field.key === 'line1' ? { ...field, label: 'Complete address' } : field);
const load = <T,>(path: string, params: Record<string, unknown>, signal: AbortSignal) =>
  request<Page<T>>('/locations/' + path, { signal, params });

function PlaceChoice({ label, kind, parent, value, name, first, required, onChange }: {
  label: string; kind: 'countries' | 'states' | 'cities'; parent?: Record<string, string | undefined>; value?: string; name?: string;
  /** Country code to list first: the form's default, which may be beyond the first page. */
  first?: string; required?: boolean; onChange: (place?: Place) => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const blocked = Boolean(parent && !Object.values(parent)[0]);
  const list = useQuery({ queryKey: ['locations', 'choices', kind, parent, q], enabled: !blocked, staleTime: 60_000,
    queryFn: ({ signal }) => load<Place>(kind, { ...parent, q: q || undefined, limit: 100 }, signal) });
  const preferred = useQuery({ queryKey: ['locations', 'choices', kind, 'first', first], enabled: Boolean(first), staleTime: 60_000,
    queryFn: ({ signal }) => load<Place>(kind, { q: first, limit: 100 }, signal) });
  const matches = list.data?.items ?? [];
  const top = preferred.data?.items.filter(item => item.iso2 === first) ?? [];
  const items = [...top, ...matches.filter(item => !top.some(other => other.id === item.id))];
  const more = (list.data?.pagination.total ?? 0) > matches.length;
  return <div className="setup-place">
    <label htmlFor={id}>{label}</label>
    {(more || text) && !blocked && <input type="search" aria-label={'Search ' + label.toLowerCase()} placeholder={'Search ' + label.toLowerCase()}
      maxLength={60} value={text} onChange={event => setText(event.target.value)} />}
    <select id={id} value={value ?? ''} disabled={blocked} required={required} onChange={event => {
      if (event.target.value !== value) onChange(items.find(item => item.id === event.target.value));
    }}>
      <option value="">{blocked ? 'Choose the one above first' : list.isPending ? 'Loading…' : list.isError ? 'Could not load' : items.length ? 'Select' : 'No matches'}</option>
      {value && !items.some(item => item.id === value) && <option value={value}>{name ?? 'Selected'}</option>}
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {list.isError && <small role="alert">{errorMessage(list.error)}</small>}
  </div>;
}

function PostalChoice({ value, change }: { value: Values; change: (value: Values) => void }) {
  const id = useId();
  const text = String(value.postalCode ?? '');
  const query = useDeferredValue(text.trim());
  const countryId = value.countryId as string | undefined, cityId = value.cityId as string | undefined;
  const codeLike = /^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(query) && query.length >= 3;
  const inCity = useQuery({ queryKey: ['locations', 'choices', 'postal-codes', cityId, query], enabled: Boolean(cityId), staleTime: 60_000,
    queryFn: ({ signal }) => load<Postal>('postal-codes', { cityId, q: query || undefined, limit: 100 }, signal) });
  // No match in the chosen city (or none chosen yet): look across the country, so a code can fill in its state and city.
  const search = useQuery({ queryKey: ['locations', 'choices', 'postal-search', countryId, query], staleTime: 60_000,
    enabled: Boolean(countryId && codeLike && (!cityId || inCity.data?.items.length === 0)),
    queryFn: ({ signal }) => load<Postal>('postal-codes/search', { code: query, countryId, exact: 'false', limit: 50 }, signal) });
  const items = cityId && inCity.data?.items.length ? inCity.data.items : search.data?.items ?? [];
  const searching = inCity.isFetching || search.isFetching;
  function choose(postal?: Postal) {
    if (!postal) return;
    // Another state's code must bring its own city; a code the master gives no city keeps the one chosen.
    const moved = Boolean(postal.stateId && postal.stateId !== value.stateId);
    change({ ...value, postalCodeId: postal.id, postalCode: postal.postalCode, area: postal.areaName,
      ...(moved ? { stateId: postal.stateId!, state: postal.state?.name ?? undefined, cityId: undefined, city: undefined } : {}),
      ...(postal.cityId && postal.cityId !== cityId ? { cityId: postal.cityId, city: postal.city?.name ?? undefined } : {}) });
  }
  return <>
    <div className="setup-place"><label htmlFor={id}>Postal code</label>
      <input id={id} value={text} maxLength={20} disabled={!countryId} autoComplete="off" placeholder={countryId ? 'Type a postal code' : 'Choose the country first'}
        onChange={event => change({ ...value, postalCode: event.target.value || undefined, postalCodeId: undefined })} />
    </div>
    <div className="setup-place"><label htmlFor={id + 'area'}>Locality for this postal code</label>
      <select id={id + 'area'} value={String(value.postalCodeId ?? '')} disabled={!items.length && !value.postalCodeId}
        onChange={event => event.target.value ? choose(items.find(item => item.id === event.target.value)) : change({ ...value, postalCodeId: undefined })}>
        <option value="">{items.length ? 'Select a locality' : searching ? 'Searching…' : cityId || codeLike ? 'No matches; the typed code is used' : 'Type a postal code to see its localities'}</option>
        {value.postalCodeId && !items.some(item => item.id === value.postalCodeId) && <option value={String(value.postalCodeId)}>{text}</option>}
        {items.map(item => <option key={item.id} value={item.id}>{[item.postalCode, item.areaName, item.city?.name, item.state?.name].filter(Boolean).join(' · ')}</option>)}
      </select></div>
  </>;
}

export function AddressFields({ value, change, required }: { value: Values; change: (value: Values) => void; required?: boolean }) {
  const master = useQuery({ queryKey: ['locations', 'choices', 'available'], staleTime: 60_000,
    queryFn: ({ signal }) => load<Place>('countries', { limit: 1 }, signal) });
  const text = (key: string) => value[key] as string | undefined;
  if (master.isPending) return <p role="status">Loading locations…</p>;
  if (master.isError || !master.data.pagination.total) {
    return <><p className="muted">{master.isError ? 'Locations could not be loaded: ' + errorMessage(master.error)
      : 'The Location Master has no data yet, so this address is saved as text.'}</p>
      <Fields fields={addressFields} value={value} change={change} /></>;
  }
  const clearPostal = { postalCodeId: undefined, postalCode: undefined };
  const onRecord = !value.countryId && [value.city, value.state, value.postalCode].filter(Boolean).join(', ');
  return <>
      {onRecord && <p className="muted">On record: {onRecord}. Select the location below to link it to the Location Master.</p>}
      <div className="setup-fields">
        <PlaceChoice label="Country" kind="countries" value={text('countryId')} name={text('country')} first={text('country') ?? 'IN'} required={required}
          onChange={place => change({ ...value, ...clearPostal, countryId: place?.id, country: place?.iso2, stateId: undefined, state: undefined, cityId: undefined, city: undefined })} />
        <PlaceChoice key={'s' + text('countryId')} label="State" kind="states" parent={{ countryId: text('countryId') }} value={text('stateId')} name={text('state')} required={required}
          onChange={place => change({ ...value, ...clearPostal, stateId: place?.id, state: place?.name, cityId: undefined, city: undefined })} />
        <PlaceChoice key={'c' + text('stateId')} label="City" kind="cities" parent={{ stateId: text('stateId') }} value={text('cityId')} name={text('city')} required={required}
          onChange={place => change({ ...value, ...clearPostal, cityId: place?.id, city: place?.name })} />
        <PostalChoice value={value} change={change} />
      </div>
    <Fields fields={required ? details.map(field => field.key === 'line1' ? { ...field, required } : field) : details} value={value} change={change} />
  </>;
}
