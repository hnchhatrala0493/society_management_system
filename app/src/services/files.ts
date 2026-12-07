import { Platform } from 'react-native';
import { apiRequest } from './api';

/* Private files (photos, notice attachments). They need the session, so they cannot be loaded by a plain image URL. */
const bytes = (path: string, signal?: AbortSignal) => apiRequest<Blob>(path, { signal }, response => response.blob());

/** A private image as a data URI. */
export async function loadImage(path: string, signal?: AbortSignal) {
  const blob = await bytes(path, signal);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be opened.'));
    reader.readAsDataURL(blob);
  });
}

/** Shrinks a photo to a small JPEG (the API accepts up to 512 KB) and uploads it. */
export async function uploadPhoto<T>(path: string, uri: string) {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const image = await ImageManipulator.manipulate(uri).resize({ width: 960 }).renderAsync();
  const saved = await image.saveAsync({ compress: 0.6, format: SaveFormat.JPEG });
  const blob = await (await fetch(saved.uri)).blob();
  return apiRequest<T>(path, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
}

/** Downloads a file in the browser; on a phone opens the share sheet, where it can be saved, opened or sent. */
export async function saveFile(path: string, name: string, mime: string) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(await bytes(path));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
  const [content, { File, Paths }, Sharing] = await Promise.all([apiRequest(path, {}, response => response.arrayBuffer()), import('expo-file-system'), import('expo-sharing')]);
  if (!await Sharing.isAvailableAsync()) throw new Error('This device cannot open files from MyEgate.');
  const file = new File(Paths.cache, name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || 'attachment');
  file.create({ overwrite: true });
  await file.write(new Uint8Array(content));
  // The name already carries its extension, and iOS would append a second one for a MIME type.
  await Sharing.shareAsync(file.uri, Platform.OS === 'android' ? { mimeType: mime, dialogTitle: name } : {});
}
