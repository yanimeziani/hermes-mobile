/**
 * Local file helpers — turn a content:// or file:// URI into a base64 data URL
 * so attachments (images, voice memos) can ride along in a message payload.
 */

import { File } from 'expo-file-system';

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  caf: 'audio/x-caf',
  aac: 'audio/aac',
};

function guessMime(uri: string, fallback: string): string {
  const ext = uri.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? fallback;
}

export async function fileToDataUrl(uri: string, kind: 'image' | 'audio'): Promise<string> {
  const mime = guessMime(uri, kind === 'image' ? 'image/jpeg' : 'audio/mp4');
  const b64 = await new File(uri).base64();
  return `data:${mime};base64,${b64}`;
}
