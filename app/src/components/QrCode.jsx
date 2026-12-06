import createQrCode from 'qrcode-generator';
import { useMemo } from 'react';
import { View } from 'react-native';

/** Renders a QR code from plain views (no native module). */
export function QrCode({ value, label = 'Visit pass QR code' }) {
  const matrix = useMemo(() => {
    const qr = createQrCode(0, 'M');
    qr.addData(value);
    qr.make();
    return Array.from({ length: qr.getModuleCount() }, (_, row) => Array.from({ length: qr.getModuleCount() }, (_, col) => qr.isDark(row, col)));
  }, [value]);
  const pixel = Math.floor(194 / matrix.length);
  return <View accessibilityLabel={label} accessible style={{ padding: pixel * 4, backgroundColor: '#fff' }}>{matrix.map((row, y) => <View key={y} style={{ flexDirection: 'row' }}>{row.map((dark, x) => <View key={x} style={{ width: pixel, height: pixel, backgroundColor: dark ? '#111' : '#fff' }} />)}</View>)}</View>;
}
