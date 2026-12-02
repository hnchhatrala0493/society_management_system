import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, queryClient } from '../api';
import { Button } from '../components/ui/button';
import { getSocietySettings, saveSocietySettings, settingLabels, type SocietySettings as Settings } from '../services/society.service';
import { refreshSetup } from './support';

function SettingsForm({ initial, societyId }: { initial: Settings & { lockedFeatures?: Array<keyof typeof settingLabels> }; societyId: string }) {
  const [data, setData] = useState<Settings>(() => ({
    ...Object.fromEntries(Object.keys(settingLabels).map(key => [key, initial[key as keyof Settings]])),
    defaultLanguage: initial.defaultLanguage, timezone: initial.timezone,
  }) as Settings);
  const locked = new Set(initial.lockedFeatures);
  const mutation = useMutation({ mutationFn: saveSocietySettings, onSuccess: async settings => {
    queryClient.setQueryData(['society', societyId, 'settings'], settings);
    await refreshSetup();
    toast.success('Settings saved.');
  } });
  return <form className="panel setup-section" onSubmit={event => { event.preventDefault(); mutation.mutate(Object.fromEntries(Object.entries(data).filter(([key]) => !locked.has(key as keyof typeof settingLabels)))); }}>
    <h1>Society Settings</h1>
    <fieldset className="setup-fields" disabled={mutation.isPending}>
      {(Object.keys(settingLabels) as Array<keyof typeof settingLabels>).map(key => <label key={key} className="setup-toggle">
        <input type="checkbox" checked={locked.has(key) ? false : data[key]} disabled={locked.has(key)} onChange={event => setData({ ...data, [key]: event.target.checked })} />{settingLabels[key]}{locked.has(key) && <small>Disabled by the platform</small>}</label>)}
      <label>Default language code<input required value={data.defaultLanguage} onChange={event => setData({ ...data, defaultLanguage: event.target.value })} /></label>
      <label>IANA timezone<input required value={data.timezone} onChange={event => setData({ ...data, timezone: event.target.value })} /></label>
    </fieldset>
    {mutation.isError && <p role="alert">{errorMessage(mutation.error)}</p>}
    <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Save settings'}</Button>
  </form>;
}
export default function SocietySettings({ societyId }: { societyId: string }) {
  const settings = useQuery({ queryKey: ['society', societyId, 'settings'], queryFn: ({ signal }) => getSocietySettings(signal) });
  if (settings.isPending) return <div className="skeleton skeleton-banner" role="status" aria-label="Loading society settings" />;
  if (settings.isError) return <p role="alert">{errorMessage(settings.error)}</p>;
  return <SettingsForm key={societyId} initial={settings.data} societyId={societyId} />;
}
