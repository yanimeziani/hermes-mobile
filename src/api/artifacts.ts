/**
 * Artifact extraction.
 *
 * Hermes doesn't have a first-class "artifact" object — generated media is
 * surfaced as (a) markdown image/link syntax, (b) `MEDIA:<path-or-url>` style
 * markers, (c) OpenAI-style content blocks, or (d) JSON-ish tool results with
 * screenshot/file paths.
 * We pull those out so the mobile UI can render real images / video / audio /
 * html instead of raw paths.
 */

import type { ArtifactBlock, ArtifactKind } from './types';

const EXT_KIND: Record<string, ArtifactKind> = {
  avif: 'image',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  bmp: 'image',
  heic: 'image',
  heif: 'image',
  tif: 'image',
  tiff: 'image',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  m4v: 'video',
  mkv: 'video',
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  m4a: 'audio',
  aac: 'audio',
  flac: 'audio',
  opus: 'audio',
  caf: 'audio',
  html: 'html',
  htm: 'html',
  md: 'markdown',
  markdown: 'markdown',
  pdf: 'pdf',
  doc: 'document',
  docx: 'document',
  xls: 'spreadsheet',
  xlsx: 'spreadsheet',
  csv: 'spreadsheet',
  ppt: 'presentation',
  pptx: 'presentation',
  txt: 'text',
  log: 'text',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  rar: 'archive',
  '7z': 'archive',
  c: 'code',
  cpp: 'code',
  css: 'code',
  go: 'code',
  js: 'code',
  json: 'code',
  jsx: 'code',
  py: 'code',
  rb: 'code',
  rs: 'code',
  sh: 'code',
  sql: 'code',
  ts: 'code',
  tsx: 'code',
  yaml: 'code',
  yml: 'code',
};

const MIME_KIND: Record<string, ArtifactKind> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  application: 'file',
};

export function kindForUri(uri: string, hint?: ArtifactKind): ArtifactKind {
  const dataMime = uri.match(/^data:([^/;,]+)\/([^;,]+)/i);
  if (dataMime) {
    const family = dataMime[1].toLowerCase();
    const subtype = dataMime[2].toLowerCase();
    if (family === 'text' && subtype === 'html') return 'html';
    if (family === 'text' && subtype === 'markdown') return 'markdown';
    if (family === 'text' && subtype === 'plain') return 'text';
    if (family === 'application' && subtype === 'pdf') return 'pdf';
    return MIME_KIND[family] ?? hint ?? 'file';
  }
  const clean = uri.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() ?? '';
  return EXT_KIND[ext] ?? hint ?? 'file';
}

/** Resolve any gateway-served URL/path through the phone-reachable gateway origin. */
export function resolveGatewayUri(raw: string, baseUrl: string): string {
  const s = cleanCandidate(raw);
  if (/^https?:/i.test(s)) {
    const uri = rehomeLoopbackUrl(s, baseUrl);
    if (isWebUiArtifactRoute(uri)) return rawArtifactUrl(uri, baseUrl);
    return uri;
  }
  if (/^(data:|file:|content:|asset:|blob:)/i.test(s)) return s;
  // Hermes serves artifacts under the gateway; map absolute server paths through
  // a best-effort /artifact passthrough, otherwise just join.
  if (s.startsWith('/')) {
    if (isWebUiArtifactRoute(s)) return rawArtifactUrl(s, baseUrl);
    return baseUrl ? gatewayBase(baseUrl) + s : s;
  }
  return baseUrl ? `${gatewayBase(baseUrl)}/${s}` : s;
}

/** Resolve a possibly-relative artifact path against the gateway base URL. */
export function resolveArtifactUri(raw: string, baseUrl: string): string {
  return resolveGatewayUri(raw, baseUrl);
}

export function isSameGatewayUri(raw: string, baseUrl: string): boolean {
  if (!baseUrl) return false;
  const uri = resolveGatewayUri(raw, baseUrl);
  if (!/^https?:/i.test(uri)) return false;
  try {
    return new URL(uri).origin === new URL(gatewayBase(baseUrl)).origin;
  } catch {
    return uri.startsWith(gatewayBase(baseUrl));
  }
}

export function isWebUiArtifactRoute(url: string): boolean {
  const path = pathFromUrl(url).toLowerCase();
  if (!path) return false;
  if (path.startsWith('/api/artifacts') || path.includes('/artifacts/raw')) return false;
  return (
    path.includes('/sessions') ||
    path.includes('/dashboard') ||
    path.includes('/web') ||
    path.includes('/session/')
  );
}

function rawArtifactUrl(url: string, baseUrl: string): string {
  const path = pathFromUrl(url);
  const source = path || url;
  return `${gatewayBase(baseUrl)}/api/artifacts/raw?source=${encodeURIComponent(source)}`;
}

function pathFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url.startsWith('/') ? url : '';
  }
}

function rehomeLoopbackUrl(url: string, baseUrl: string): string {
  if (!baseUrl) return url;
  try {
    const parsed = new URL(url);
    if (!isLoopbackHost(parsed.hostname)) return url;
    const base = new URL(gatewayBase(baseUrl));
    parsed.protocol = base.protocol;
    parsed.hostname = base.hostname;
    parsed.port = base.port;
    return parsed.toString();
  } catch {
    return url;
  }
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function gatewayBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

const LABEL_KIND: Record<string, ArtifactKind | undefined> = {
  IMAGE: 'image',
  IMG: 'image',
  AUDIO: 'audio',
  VOICE: 'audio',
  VIDEO: 'video',
  HTML: 'html',
  MEDIA: undefined,
  FILE: 'file',
  ARTIFACT: undefined,
};

const LABELLED_RE = /\b(IMAGE|IMG|AUDIO|VOICE|VIDEO|HTML|MEDIA|FILE|ARTIFACT):\s*([^\s)]+)/gi;
const MD_IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const MD_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const BARE_URI_RE = /\b(?:https?:\/\/|file:\/\/|content:\/\/|data:)[^\s<>)"']+/gi;
const ASSET_PATH_HINT_RE = /\/(?:artifacts?|media|outputs?|files?|screenshots?|attachments?)\//i;

export interface ExtractResult {
  /** text with renderable artifact markers stripped */
  text: string;
  artifacts: ArtifactBlock[];
}

let artifactSeq = 0;

export function extractArtifacts(input: unknown, baseUrl: string): ExtractResult {
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  const artifacts: ArtifactBlock[] = [];
  const seen = new Set<string>();

  const push = (rawUri: string, caption?: string, hint?: ArtifactKind) => {
    if (!rawUri) return;
    const uri = resolveArtifactUri(rawUri, baseUrl);
    if (!isAssetLike(uri, hint)) return;
    if (seen.has(uri)) return;
    seen.add(uri);
    artifacts.push({
      kind: 'artifact',
      id: `art_${++artifactSeq}`,
      mime: kindForUri(uri, hint),
      uri,
      caption: caption || undefined,
    });
  };

  let m: RegExpExecArray | null;

  MD_IMG_RE.lastIndex = 0;
  while ((m = MD_IMG_RE.exec(text))) push(m[2], m[1], 'image');

  MD_LINK_RE.lastIndex = 0;
  while ((m = MD_LINK_RE.exec(text))) push(m[2], m[1]);

  LABELLED_RE.lastIndex = 0;
  while ((m = LABELLED_RE.exec(text))) push(m[2], labelCaption(m[1]), LABEL_KIND[m[1].toUpperCase()]);

  BARE_URI_RE.lastIndex = 0;
  while ((m = BARE_URI_RE.exec(text))) push(m[0]);

  for (const candidate of extractJsonCandidates(text)) push(candidate.uri, candidate.caption, candidate.hint);

  const stripped = stripArtifactMarkup(text).replace(/\n{3,}/g, '\n\n').trim();
  return { text: stripped, artifacts };
}

function cleanCandidate(raw: string): string {
  return raw.trim().replace(/^["'`<]+/, '').replace(/[>"'`.,;:]+$/g, '');
}

function isAssetLike(uri: string, hint?: ArtifactKind): boolean {
  if (hint) return true;
  if (/^data:(image|audio|video|text|application)\//i.test(uri)) return true;
  if (ASSET_PATH_HINT_RE.test(uri)) return true;
  const clean = uri.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() ?? '';
  return ext in EXT_KIND;
}

function labelCaption(label: string): string | undefined {
  const upper = label.toUpperCase();
  if (upper === 'IMG') return 'Image';
  if (upper === 'VOICE') return 'Voice message';
  return upper.charAt(0) + upper.slice(1).toLowerCase();
}

function stripArtifactMarkup(text: string): string {
  let out = text.replace(LABELLED_RE, '');
  out = out.replace(MD_IMG_RE, '');
  out = out.replace(MD_LINK_RE, (full, _caption, uri) => (isAssetLike(cleanCandidate(uri)) ? '' : full));
  return out;
}

function extractJsonCandidates(text: string): { uri: string; caption?: string; hint?: ArtifactKind }[] {
  const trimmed = text.trim();
  if (!trimmed || !/^[\[{]/.test(trimmed)) return [];
  try {
    const parsed = JSON.parse(trimmed);
    const out: { uri: string; caption?: string; hint?: ArtifactKind }[] = [];
    collectJsonCandidates(parsed, out);
    return out;
  } catch {
    return [];
  }
}

function collectJsonCandidates(value: unknown, out: { uri: string; caption?: string; hint?: ArtifactKind }[], keyHint = '') {
  if (typeof value === 'string') {
    const hint = hintFromKey(keyHint);
    if (isAssetLike(value, hint)) out.push({ uri: value, caption: captionFromKey(keyHint), hint });
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectJsonCandidates(item, out, keyHint);
    return;
  }

  const record = value as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  if (type === 'image_url' && typeof (record.image_url as any)?.url === 'string') {
    out.push({ uri: (record.image_url as any).url, caption: 'Image', hint: 'image' });
  }
  if (type === 'input_audio' && record.input_audio && typeof record.input_audio === 'object') {
    const audio = record.input_audio as Record<string, unknown>;
    if (typeof audio.data === 'string') {
      const data = audio.data.startsWith('data:')
        ? audio.data
        : `data:audio/${typeof audio.format === 'string' ? audio.format : 'mpeg'};base64,${audio.data}`;
      out.push({ uri: data, caption: 'Voice message', hint: 'audio' });
    }
  }

  for (const [key, item] of Object.entries(record)) collectJsonCandidates(item, out, key);
}

function hintFromKey(key: string): ArtifactKind | undefined {
  const k = key.toLowerCase();
  if (/(image|screenshot|thumbnail|photo|picture)/.test(k)) return 'image';
  if (/(audio|voice|speech|recording)/.test(k)) return 'audio';
  if (/(video|movie|clip)/.test(k)) return 'video';
  if (/(html|page)/.test(k)) return 'html';
  if (/(file|path|uri|url|artifact|attachment|output)/.test(k)) return undefined;
  return undefined;
}

function captionFromKey(key: string): string | undefined {
  const k = key.toLowerCase();
  if (k.includes('voice')) return 'Voice message';
  if (k.includes('screenshot')) return 'Screenshot';
  if (k.includes('thumbnail')) return 'Thumbnail';
  if (k.includes('image')) return 'Image';
  if (k.includes('audio')) return 'Audio';
  if (k.includes('video')) return 'Video';
  return undefined;
}
