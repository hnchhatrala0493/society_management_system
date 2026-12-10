import createQrCode from 'qrcode-generator';
import { Platform } from 'react-native';

/**
 * Shares a QR code as a picture: the share sheet on a phone, a download in the browser.
 * The picture holds only `value` (an opaque token); nothing else is written into it.
 */
export async function shareQrImage(value: string, name: string, title: string) {
  const qr = createQrCode(0, 'M');
  qr.addData(value);
  qr.make();
  const uri = qr.createDataURL(8, 32);
  if (Platform.OS === 'web') {
    const link = document.createElement('a');
    link.href = uri;
    link.download = name;
    link.click();
    return;
  }
  const [{ File, Paths }, Sharing] = await Promise.all([import('expo-file-system'), import('expo-sharing')]);
  if (!await Sharing.isAvailableAsync()) throw new Error('This device cannot share pictures from MyEgate.');
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), char => char.charCodeAt(0)));
  await Sharing.shareAsync(file.uri, Platform.OS === 'android' ? { mimeType: 'image/gif', dialogTitle: title } : {});
}
