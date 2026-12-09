import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, apiRequest } from '../services/api';
import { Chip } from './guest-ui';
import { vehicleTypes, type ApiVisitor, type VisitorChanges } from './model';
import { GuardButton, GuardField, GuardNotice, GuardText, GuardTitle, guardStyles, useGuardPalette } from './ui';

/*
 * Edit visitor details through PATCH /guard/visitors/:id. The server is the authority: it accepts every listed field while the
 * request is still pending, only notes after the resident decision, and nothing once the visit is over or at another gate.
 * Society, flat, approval status and check-in/out times are not editable (the endpoint rejects them).
 */

const TERMINAL = ['CHECKED_OUT', 'REJECTED', 'CANCELLED'];
export type EditMode = 'all' | 'notes' | null;
/** Mirrors the PATCH rules so the button only appears when the server would accept a change. */
export function editMode(visit: Pick<ApiVisitor, 'status' | 'gateId'>, gateId?: string): EditMode {
  if (TERMINAL.includes(visit.status) || (gateId && visit.gateId && visit.gateId !== gateId)) return null;
  return visit.status === 'PENDING' ? 'all' : 'notes';
}

type Form = { name: string; purpose: string; mobileNumber: string; visitorCount: string; company: string; vehicleNumber: string; vehicleType: string; notes: string };
const fromVisit = (visit: ApiVisitor): Form => ({
  name: visit.name ?? '', purpose: visit.purpose ?? '', mobileNumber: visit.mobileNumber ?? '', visitorCount: String(visit.visitorCount ?? 1),
  company: visit.company ?? '', vehicleNumber: visit.vehicleNumber ?? '', vehicleType: visit.vehicleType ?? '', notes: visit.notes ?? '',
});
const labels: Record<keyof Form, string> = { name: 'Visitor name', purpose: 'Purpose', mobileNumber: 'Mobile number', visitorCount: 'Number of people',
  company: 'Company', vehicleNumber: 'Vehicle number', vehicleType: 'Vehicle type', notes: 'Gate notes' };
const controls = /[\u0000-\u001F\u007F]/;

/** Same limits as the server's validator; returns the changed fields or the problems per field. */
export function validateChanges(initial: Form, form: Form, mode: Exclude<EditMode, null>): { changes: VisitorChanges; errors: Partial<Record<keyof Form, string>> } {
  const errors: Partial<Record<keyof Form, string>> = {};
  const changes: VisitorChanges = {};
  const keys: (keyof Form)[] = mode === 'notes' ? ['notes'] : ['name', 'purpose', 'mobileNumber', 'visitorCount', 'company', 'vehicleNumber', 'vehicleType', 'notes'];
  for (const key of keys) {
    const value = form[key].trim();
    if (value === initial[key].trim()) continue;
    // The API has no "clear" for these fields: an empty value is refused, so say so before sending.
    if (!value) { errors[key] = initial[key].trim() ? labels[key] + ' cannot be removed.' : labels[key] + ' is required.'; continue; }
    if (key !== 'notes' && controls.test(value)) { errors[key] = 'Remove special characters.'; continue; }
    switch (key) {
      case 'name': if (value.length > 80) errors.name = 'Use at most 80 characters.'; else changes.name = value; break;
      case 'purpose': if (value.length > 120) errors.purpose = 'Use at most 120 characters.'; else changes.purpose = value; break;
      case 'company': if (value.length > 80) errors.company = 'Use at most 80 characters.'; else changes.company = value; break;
      case 'mobileNumber':
        if (!/^\+?[\d ()-]{6,24}$/.test(value) || value.replace(/\D/g, '').length < 10) errors.mobileNumber = 'Enter a valid mobile number.';
        else changes.mobileNumber = value;
        break;
      case 'visitorCount': {
        const count = Number(value);
        if (!/^\d+$/.test(value) || count < 1 || count > 50) errors.visitorCount = 'Enter a number from 1 to 50.'; else changes.visitorCount = count;
        break;
      }
      case 'vehicleNumber': {
        const plate = value.toUpperCase().replace(/\s+/g, ' ');
        if (!/^[A-Z0-9 -]{4,16}$/.test(plate)) errors.vehicleNumber = 'Use 4–16 letters, digits, spaces or dashes.'; else changes.vehicleNumber = plate;
        break;
      }
      case 'vehicleType': changes.vehicleType = value; break;
      case 'notes': if (value.length > 500) errors.notes = 'Use at most 500 characters.'; else changes.notes = value; break;
    }
  }
  return { changes, errors };
}

const stateMessages: Record<string, string> = {
  VISITOR_LOCKED: 'The resident has already answered, so only notes can be changed now.',
  VISITOR_STATE_CHANGED: 'This visitor changed while you were editing. The latest details are loaded; check them and try again.',
  NOT_FOUND: 'This visitor can only be edited at the gate where they were registered.',
  INVALID_MOBILE: 'Enter a valid mobile number.',
};

/** Bottom sheet with the editable fields, pre-filled from the visitor. Saves once; the sheet stays open with the reason when the server refuses. */
export function VisitorEditSheet({ visit, mode, onClose, onSaved, onStale }: {
  visit: ApiVisitor; mode: Exclude<EditMode, null>; onClose: () => void; onSaved: (next: ApiVisitor) => void; onStale: () => void;
}) {
  const c = useGuardPalette();
  const insets = useSafeAreaInsets();
  const [initial] = useState(() => fromVisit(visit));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const set = (key: keyof Form) => (value: string) => { setForm(current => ({ ...current, [key]: value })); setErrors(current => ({ ...current, [key]: undefined })); };
  const close = () => { if (!sending.current) onClose(); };

  async function save() {
    if (sending.current) return;
    const result = validateChanges(initial, form, mode);
    setErrors(result.errors);
    setProblem('');
    if (Object.keys(result.errors).length) return;
    if (!Object.keys(result.changes).length) { setProblem('Nothing has changed.'); return; }
    sending.current = true;
    setBusy(true);
    try {
      const next = await apiRequest<ApiVisitor>('/guard/visitors/' + encodeURIComponent(visit.id), { method: 'PATCH', body: JSON.stringify(result.changes) });
      sending.current = false;
      onSaved(next);
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      setProblem((code && stateMessages[code]) || (cause instanceof Error ? cause.message : 'Could not save the changes.'));
      if (code === 'VISITOR_LOCKED' || code === 'VISITOR_STATE_CHANGED') onStale();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const field = (key: keyof Form, extra: Partial<Parameters<typeof GuardField>[0]> = {}) => <View style={{ gap: 4 }}>
    <GuardField label={labels[key]} value={form[key]} onChangeText={set(key)} editable={!busy} {...extra} />
    {!!errors[key] && <Text accessibilityRole="alert" style={e.error}>{errors[key]}</Text>}
  </View>;

  return <Modal visible transparent animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={e.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close without saving" onPress={close} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[e.sheet, { backgroundColor: c.canvas, paddingBottom: Math.max(insets.bottom, 14) }]}>
        <View style={[e.handle, { backgroundColor: c.line }]} />
        <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardTitle>Edit visitor</GuardTitle>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} disabled={busy} onPress={close}><Ionicons name="close" size={26} color={c.text} /></Pressable></View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
          {mode === 'notes' && <GuardNotice text="The resident has answered this request, so only gate notes can be changed." />}
          {mode === 'all' && <>
            {field('name', { maxLength: 80, autoCapitalize: 'words' })}
            {field('mobileNumber', { keyboardType: 'phone-pad', maxLength: 24, autoComplete: 'off' })}
            {field('purpose', { maxLength: 120 })}
            {field('visitorCount', { keyboardType: 'number-pad', maxLength: 2 })}
            {field('company', { maxLength: 80 })}
            {field('vehicleNumber', { maxLength: 16, autoCapitalize: 'characters', autoCorrect: false })}
            <View style={{ gap: 6 }}><Text style={{ color: c.text, fontWeight: '800' }}>{labels.vehicleType}</Text>
              <View style={guardStyles.wrap}>{vehicleTypes.map(type => <Chip key={type} label={type} selected={form.vehicleType === type}
                onPress={() => { if (!busy) set('vehicleType')(form.vehicleType === type && !initial.vehicleType ? '' : type); }} />)}</View>
              {!!errors.vehicleType && <Text accessibilityRole="alert" style={e.error}>{errors.vehicleType}</Text>}</View>
          </>}
          {field('notes', { maxLength: 500, multiline: true })}
          <GuardText muted>Flat, approval status and entry or exit times cannot be changed here.</GuardText>
          {!!problem && <GuardNotice text={problem} error />}
        </ScrollView>
        <View style={guardStyles.wrap}>
          <View style={{ flex: 1 }}><GuardButton label="Cancel" secondary disabled={busy} onPress={close} /></View>
          <View style={{ flex: 1 }}><GuardButton label={busy ? 'Saving…' : 'Save changes'} icon="checkmark" disabled={busy} onPress={() => void save()} /></View>
        </View>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const e = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#071A36B0' },
  sheet: { width: '100%', maxWidth: 720, maxHeight: '90%', alignSelf: 'center', borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 18, paddingTop: 10, gap: 13 },
  handle: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  error: { color: '#9D2028', fontSize: 13, fontWeight: '700' },
});
