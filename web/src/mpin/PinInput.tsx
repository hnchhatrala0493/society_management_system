import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

export function PinInput({ label, value, onChange, disabled = false, loading = false, error }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; loading?: boolean; error?: string;
}) {
  const id = useId();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [reveal, setReveal] = useState(false);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');
  const blocked = disabled || loading;

  function update(index: number, data: string) {
    if (blocked || (data && !/^\d+$/.test(data))) return;
    const next = [...digits];
    const start = data.length === 6 ? 0 : index;
    if (!data) next[index] = ' ';
    else [...data.slice(0, 6 - start)].forEach((digit, offset) => { next[start + offset] = digit; });
    onChange(next.join('').trimEnd());
    if (data) inputs.current[Math.min(start + data.length, 5)]?.focus();
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key === 'Backspace' && digits[index] === ' ' && index > 0) {
      event.preventDefault();
      update(index - 1, '');
      inputs.current[index - 1]?.focus();
    }
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: 5 }[event.key];
    if (target !== undefined && target >= 0 && target <= 5) {
      event.preventDefault();
      inputs.current[target]?.focus();
    }
  }

  return <fieldset className="mpin-field" disabled={blocked} aria-busy={loading}>
    <legend>{label}</legend>
    <div id={id} className="mpin-digits">
      {digits.map((digit, index) => <input key={index} ref={node => { inputs.current[index] = node; }}
        type={reveal ? 'text' : 'password'} inputMode="numeric" autoComplete="off" spellCheck={false}
        aria-label={label + ' digit ' + (index + 1) + ' of 6'} aria-invalid={Boolean(error)}
        aria-describedby={error ? id + '-error' : undefined} value={digit.trim()}
        onFocus={event => event.currentTarget.select()} onChange={event => update(index, event.currentTarget.value)}
        onKeyDown={event => navigate(event, index)} onPaste={event => {
          event.preventDefault();
          const payload = event.clipboardData.getData('text').trim();
          if (/^\d{1,6}$/.test(payload)) update(index, payload);
        }}
      />)}
    </div>
    <button type="button" className="mpin-reveal" aria-controls={id} aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
      {reveal ? 'Hide digits' : 'Show digits'}
    </button>
    {error && <p id={id + '-error'} className="field-error" role="alert">{error}</p>}
  </fieldset>;
}
