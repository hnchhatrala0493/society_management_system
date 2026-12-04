import { useEffect, useRef, type ComponentRef } from 'react';
import { TextInput, View, type TextInputKeyPressEvent } from 'react-native';
import { useGuardPalette } from './ui';

export const OTP_LENGTH = 6;

/**
 * Six single-digit boxes backed by one string. Typing moves to the next box, Backspace on an empty box
 * moves back, and pasting or SMS autofill (into any box) fills all boxes at once.
 */
export function OtpBoxes({ value, onChange, disabled, error, autoFocus }: {
  value: string; onChange: (code: string) => void; disabled?: boolean; error?: boolean; autoFocus?: boolean;
}) {
  const c = useGuardPalette();
  const refs = useRef<(ComponentRef<typeof TextInput> | null)[]>([]);
  useEffect(() => { if (autoFocus) refs.current[0]?.focus(); }, [autoFocus]);

  function change(index: number, text: string) {
    let digits = text.replace(/\D/g, '');
    // Typing over a filled box gives two characters: keep the new one.
    if (digits.length === 2 && value[index] && digits.includes(value[index]!)) digits = digits.replace(value[index]!, '') || value[index]!;
    if (digits.length > 1) {
      // Paste or autofill: a full code replaces everything, otherwise fill from this box onwards.
      const next = digits.length >= OTP_LENGTH ? digits.slice(0, OTP_LENGTH) : (value.slice(0, index) + digits).slice(0, OTP_LENGTH);
      onChange(next);
      refs.current[Math.min(next.length, OTP_LENGTH - 1)]?.focus();
      if (next.length === OTP_LENGTH) refs.current[OTP_LENGTH - 1]?.blur();
      return;
    }
    if (!digits) { onChange(value.slice(0, index) + value.slice(index + 1)); return; }
    // The code is kept contiguous: typing past the end appends.
    const at = Math.min(index, value.length);
    const next = (value.slice(0, at) + digits + value.slice(at + 1)).slice(0, OTP_LENGTH);
    onChange(next);
    if (at < OTP_LENGTH - 1) refs.current[at + 1]?.focus();
    else refs.current[at]?.blur();
  }
  function key(index: number, event: TextInputKeyPressEvent) {
    if (event.nativeEvent.key === 'Backspace' && !value[index] && index > 0) {
      onChange(value.slice(0, index - 1));
      refs.current[index - 1]?.focus();
    }
  }

  return <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'space-between' }} accessibilityLabel="One-time code, 6 digits">
    {Array.from({ length: OTP_LENGTH }, (_, index) => <TextInput key={index} ref={node => { refs.current[index] = node; }}
      value={value[index] ?? ''} onChangeText={text => change(index, text)} onKeyPress={event => key(index, event)}
      editable={!disabled} keyboardType="number-pad" inputMode="numeric" selectTextOnFocus
      // The first box receives SMS autofill; the others accept a pasted code too.
      textContentType={index === 0 ? 'oneTimeCode' : 'none'} autoComplete={index === 0 ? 'sms-otp' : 'off'}
      maxLength={index === 0 ? OTP_LENGTH : 2} accessibilityLabel={`Digit ${index + 1} of ${OTP_LENGTH}`}
      style={{ flex: 1, maxWidth: 52, height: 56, borderWidth: 1.5, borderRadius: 12, textAlign: 'center', fontSize: 22, fontWeight: '800',
        color: c.text, backgroundColor: c.surface, borderColor: error ? '#C62828' : value[index] ? c.teal : c.line }} />)}
  </View>;
}
