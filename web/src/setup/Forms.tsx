import { useId } from 'react';
import { roleLabel } from '../format';
import type { Field } from './fields';
import type { Values } from './types';

export function Fields({ fields, value, change }: { fields: Field[]; value: Values; change: (value: Values) => void }) {
  const id = useId();
  function update(key: string, next: string | boolean | number) {
    change({ ...value, [key]: next === '' ? undefined : next });
  }
  return <div className="setup-fields">{fields.map(field => {
    const fieldId = id + field.key;
    const raw = value[field.key];
    if (field.type === 'boolean') return <label key={field.key} className="setup-toggle">
      <input type="checkbox" checked={raw === true} onChange={event => update(field.key, event.target.checked)} />{field.label}
    </label>;
    return <label key={field.key} htmlFor={fieldId}>{field.label}
      {field.options ? <select id={fieldId} value={String(raw ?? '')} required={field.required}
        onChange={event => update(field.key, event.target.value)}>
        <option value="">Select</option>{field.options.map(option => <option key={option} value={option}>{roleLabel(option)}</option>)}
      </select> : field.type === 'textarea' ? <textarea id={fieldId} rows={3} value={String(raw ?? '')} onChange={event => update(field.key, event.target.value)} />
        : <input id={fieldId} required={field.required} type={field.type ?? 'text'} step={field.step} value={String(raw ?? '')}
          onChange={event => update(field.key, field.type === 'number' && event.target.value ? Number(event.target.value) : event.target.value)} />}
    </label>;
  })}</div>;
}
