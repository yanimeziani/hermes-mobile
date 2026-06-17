/**
 * Artifact — renders the rich outputs your agent produces: generated images,
 * browser screenshots, video, audio, HTML pages, and downloadable files.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { ActivityIndicator, Modal, Platform, Pressable, View, StyleSheet, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useAudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as WebBrowser from 'expo-web-browser';
import * as Haptics from 'expo-haptics';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useConnection } from '@/api/connection';
import type { ArtifactBlock } from '@/api/types';
import { isSameGatewayUri, resolveGatewayUri } from '@/api/artifacts';
import { SymbolView } from 'expo-symbols';

export function Artifact({ block }: { block: ArtifactBlock }) {
  switch (block.mime) {
    case 'image':
      return <ImageArtifact block={block} />;
    case 'video':
      return <VideoArtifact block={block} />;
    case 'audio':
      return <AudioArtifact block={block} />;
    case 'html':
      return <HtmlArtifact block={block} />;
    case 'markdown':
    case 'text':
    case 'code':
      return <LinkArtifact block={block} icon="doc.text" label="Open text" />;
    case 'pdf':
      return <LinkArtifact block={block} icon="doc.richtext" label="Open PDF" />;
    case 'document':
    case 'spreadsheet':
    case 'presentation':
      return <LinkArtifact block={block} icon="doc" label="Open document" />;
    case 'archive':
      return <LinkArtifact block={block} icon="archivebox" label="Open archive" />;
    default:
      return <LinkArtifact block={block} icon="doc" label="Open file" />;
  }
}

/** Media never dominates the thread: cap width so a tall generation reads as a
 *  card you can tap to open, not a wall that swallows the conversation. */
const MEDIA_MAX_WIDTH = 440;
type WebViewComponent = React.ComponentType<{
  originWhitelist?: string[];
  source: { html: string; baseUrl?: string } | { uri: string };
  style?: unknown;
  forceDarkOn?: boolean;
}>;
let resolvedWebView: WebViewComponent | null | undefined;

async function resolveWebView(): Promise<WebViewComponent | null> {
  if (resolvedWebView !== undefined) return resolvedWebView;
  try {
    const mod = await import('react-native-webview');
    resolvedWebView = (mod.WebView ?? mod.default ?? null) as WebViewComponent | null;
  } catch {
    resolvedWebView = null;
  }
  return resolvedWebView;
}

type ResolvedArtifactMediaSource = { uri: string; headers?: Record<string, string> };

function artifactAuthHeaders(token?: string): Record<string, string> | undefined {
  if (!token) return undefined;
  return {
    Authorization: `Bearer ${token}`,
    'X-Hermes-Session-Token': token,
  };
}

function useResolvedArtifactMediaSource(raw: string): ResolvedArtifactMediaSource {
  const { connection } = useConnection();
  const baseUrl = connection?.baseUrl;
  const token = connection?.token;
  return useMemo(() => {
    if (!baseUrl) return { uri: raw };
    const uri = resolveGatewayUri(raw, baseUrl);
    const headers =
      /^https?:/i.test(uri) && isSameGatewayUri(raw, baseUrl)
        ? artifactAuthHeaders(token)
        : undefined;
    return headers ? { uri, headers } : { uri };
  }, [baseUrl, raw, token]);
}

function Frame({
  children,
  caption,
  media,
  meta,
}: {
  children: React.ReactNode;
  caption?: string;
  media?: boolean;
  meta?: ArtifactMeta;
}) {
  const { colors, radius } = useTheme();
  const hasFooter = !!caption || !!meta;
  return (
    <View
      style={{
        borderRadius: radius.lg,
        overflow: 'hidden',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surfaceSunken,
        ...(media ? { width: '100%', maxWidth: MEDIA_MAX_WIDTH } : null),
      }}>
      {children}
      {hasFooter ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 5 }}>
          {meta ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ArtifactMetaChip meta={meta} />
              <Text variant="caption" dim>
                {meta.hint}
              </Text>
            </View>
          ) : null}
          {caption ? (
            <Text variant="caption" dim>
              {caption}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function ImageArtifact({ block }: { block: ArtifactBlock }) {
  const source = useResolvedArtifactMediaSource(block.uri);
  const uri = source.uri;
  const [ratio, setRatio] = useState(1.4);
  return (
    <Frame caption={block.caption} media meta={artifactMeta(block)}>
      <Pressable
        onPress={() => Linking.openURL(uri).catch(() => {})}
        onLongPress={() => Haptics.selectionAsync().catch(() => {})}>
        <Image
          source={source}
          style={{ width: '100%', aspectRatio: ratio }}
          contentFit="contain"
          transition={200}
          onLoad={(e) => {
            const { width, height } = e.source;
            if (width && height) setRatio(Math.max(0.75, Math.min(2.2, width / height)));
          }}
        />
      </Pressable>
    </Frame>
  );
}

function VideoArtifact({ block }: { block: ArtifactBlock }) {
  const source = useResolvedArtifactMediaSource(block.uri);
  const player = useVideoPlayer(source, (p) => {
    p.loop = false;
  });
  return (
    <Frame caption={block.caption} media>
      <VideoView style={{ width: '100%', aspectRatio: 16 / 9 }} player={player} nativeControls />
    </Frame>
  );
}

function AudioArtifact({ block }: { block: ArtifactBlock }) {
  const { colors, radius } = useTheme();
  const source = useResolvedArtifactMediaSource(block.uri);
  const uri = source.uri;
  const player = useAudioPlayer(source);
  const [playing, setPlaying] = useState(false);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}>
      <Pressable
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          if (playing) {
            player.pause();
            setPlaying(false);
          } else {
            player.play();
            setPlaying(true);
          }
        }}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <SymbolView name={playing ? 'pause.fill' : 'play.fill'} size={18} tintColor={colors.primaryFg} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text variant="callout" weight="medium">
          {block.caption ?? 'Voice message'}
        </Text>
        <Text variant="caption" dim numberOfLines={1}>
          {uri.split('/').pop()}
        </Text>
      </View>
    </View>
  );
}

/**
 * HTML artifacts render IN the app. Your agent's links for generated pages
 * point at its own web-UI session routes (which demand the dashboard login —
 * the "it sends me to a sessions link" bug), so for same-agent URLs
 * we fetch the raw HTML with our auth headers and feed it to a WebView.
 * Cross-origin public pages load directly.
 */
function HtmlArtifact({ block }: { block: ArtifactBlock }) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { connection } = useConnection();
  const meta = artifactMeta(block);
  const [open, setOpen] = useState(false);
  const [WebViewComponent, setWebViewComponent] = useState<WebViewComponent | null | undefined>(resolvedWebView);
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const uri = connection ? resolveGatewayUri(block.uri, connection.baseUrl) : block.uri;
  const sameGateway = !!connection && isSameGatewayUri(block.uri, connection.baseUrl);

  useEffect(() => {
    if (!open || WebViewComponent !== undefined) return;
    let alive = true;
    resolveWebView().then((Component) => {
      if (alive) setWebViewComponent(() => Component);
    });
    return () => {
      alive = false;
    };
  }, [open, WebViewComponent]);

  useEffect(() => {
    if (!open || !sameGateway || html || failed || !connection || !WebViewComponent) return;
    let alive = true;
    fetch(uri, {
      headers: {
        Authorization: `Bearer ${connection.token}`,
        'X-Hermes-Session-Token': connection.token,
      },
    })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => alive && setHtml(t))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [open, sameGateway, html, failed, connection, uri, WebViewComponent]);

  const waitingForWebView = open && WebViewComponent === undefined;
  const waitingForHtml = !!WebViewComponent && sameGateway && !html && !failed;

  return (
    <Frame caption={block.caption}>
      <Pressable
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          setOpen(true);
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
        <SymbolView name="globe" size={18} tintColor={colors.primary} fallback={<Text>🌐</Text>} />
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text variant="callout" weight="medium" color={colors.primary} style={{ flexShrink: 1 }}>
              View page
            </Text>
            <ArtifactMetaChip meta={meta} />
          </View>
          <Text variant="caption" dim numberOfLines={1}>
            {meta.hint} · {block.uri.split('/').pop()}
          </Text>
        </View>
      </Pressable>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 8 }}>
            <Pressable onPress={() => setOpen(false)} hitSlop={10} style={{ padding: 6 }}>
              <SymbolView name="xmark" size={18} tintColor={colors.text} fallback={<Text>✕</Text>} />
            </Pressable>
            <Text variant="callout" weight="medium" numberOfLines={1} style={{ flex: 1 }}>
              {block.caption ?? uri.split('/').pop()}
            </Text>
            <Pressable
              onPress={() => WebBrowser.openBrowserAsync(uri).catch(() => {})}
              hitSlop={10}
              style={{ padding: 6 }}>
              <SymbolView name="safari" size={18} tintColor={colors.textSecondary} fallback={<Text dim>↗</Text>} />
            </Pressable>
          </View>
          {waitingForWebView || waitingForHtml ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : failed ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 }}>
              <Text variant="sub" dim style={{ textAlign: 'center' }}>
                Couldn&apos;t fetch the page from your agent. Open it in the browser instead.
              </Text>
            </View>
          ) : !WebViewComponent ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
              <Text variant="sub" dim style={{ textAlign: 'center' }}>
                Install the latest preview build to view pages in app.
              </Text>
              <Pressable
                onPress={() => WebBrowser.openBrowserAsync(uri).catch(() => {})}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 9,
                  borderRadius: radius.pill,
                  backgroundColor: colors.primary,
                }}>
                <Text variant="caption" weight="semibold" color={colors.primaryFg}>
                  Open browser
                </Text>
              </Pressable>
            </View>
          ) : (
            <WebViewComponent
              originWhitelist={['*']}
              source={sameGateway ? { html: html ?? '', baseUrl: connection?.baseUrl } : { uri }}
              style={{ flex: 1, backgroundColor: colors.bg, borderRadius: radius.sm }}
              {...(Platform.OS === 'android' ? { forceDarkOn: false } : null)}
            />
          )}
        </View>
      </Modal>
    </Frame>
  );
}

function LinkArtifact({ block, icon, label }: { block: ArtifactBlock; icon: string; label: string }) {
  const { colors, radius } = useTheme();
  const { connection } = useConnection();
  const [busy, setBusy] = useState(false);
  const meta = artifactMeta(block);
  const uri = connection ? resolveGatewayUri(block.uri, connection.baseUrl) : block.uri;
  const sameGateway = !!connection && isSameGatewayUri(block.uri, connection.baseUrl);
  const open = async () => {
    Haptics.selectionAsync().catch(() => {});
    if (sameGateway && connection && /^https?:/i.test(uri)) {
      setBusy(true);
      try {
        const fileName = safeFileName(uri);
        const file = await File.downloadFileAsync(uri, new File(Paths.cache, fileName), {
          idempotent: true,
          headers: {
            Authorization: `Bearer ${connection.token}`,
            'X-Hermes-Session-Token': connection.token,
          },
        });
        await Linking.openURL(file.uri);
      } catch {
        await Linking.openURL(uri).catch(() => {});
      } finally {
        setBusy(false);
      }
      return;
    }
    if (/^https?:/i.test(uri)) WebBrowser.openBrowserAsync(uri).catch(() => {});
    else Linking.openURL(uri).catch(() => {});
  };

  return (
    <Pressable
      onPress={open}
      disabled={busy}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}>
      {busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <SymbolView name={icon as any} size={20} tintColor={colors.primary} fallback={<Text>Open</Text>} />
      )}
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="callout" weight="medium" style={{ flexShrink: 1 }}>
            {label}
          </Text>
          <ArtifactMetaChip meta={artifactMeta(block)} />
        </View>
        <Text variant="caption" dim numberOfLines={1}>
          {meta.hint} · {block.caption ?? block.uri}
        </Text>
      </View>
      <SymbolView name="arrow.up.right" size={14} tintColor={colors.textTertiary} />
    </Pressable>
  );
}

type ArtifactMeta = { type: string; hint: 'opens in app' | 'opens externally'; tint: 'primary' | 'neutral' };

function artifactMeta(block: ArtifactBlock): ArtifactMeta {
  const ext = extensionFromUri(block.uri);
  if (block.mime === 'html') return { type: 'HTML', hint: 'opens in app', tint: 'primary' };
  if (block.mime === 'pdf') return { type: 'PDF', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'document') return { type: ext === 'DOC' ? 'DOC' : 'DOCX', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'spreadsheet') return { type: ext === 'CSV' ? 'CSV' : 'XLSX', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'presentation') return { type: ext === 'KEY' ? 'KEY' : 'PPTX', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'archive') return { type: ext || 'ZIP', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'code') return { type: ext || 'CODE', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'markdown') return { type: 'MD', hint: 'opens externally', tint: 'neutral' };
  if (block.mime === 'text') return { type: 'TXT', hint: 'opens externally', tint: 'neutral' };
  if (ext === 'SVG') return { type: 'SVG', hint: 'opens externally', tint: 'neutral' };
  return { type: ext || 'FILE', hint: 'opens externally', tint: 'neutral' };
}

function ArtifactMetaChip({ meta }: { meta: ArtifactMeta }) {
  const { colors, radius } = useTheme();
  const primary = meta.tint === 'primary';
  return (
    <View
      style={{
        minWidth: 44,
        height: 22,
        paddingHorizontal: 8,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? colors.primarySoft : colors.surfaceSunken,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: primary ? colors.primary : colors.border,
      }}>
      <Text variant="caption" weight="semibold" color={primary ? colors.primary : colors.textSecondary}>
        {meta.type}
      </Text>
    </View>
  );
}

function extensionFromUri(uri: string): string {
  const path = uri.split(/[?#]/)[0] ?? '';
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(path);
  return match?.[1]?.toUpperCase() ?? '';
}

function safeFileName(uri: string): string {
  try {
    const path = new URL(uri).pathname;
    const name = path.split('/').filter(Boolean).pop() ?? 'artifact';
    return name.replace(/[^A-Za-z0-9._-]/g, '_') || 'artifact';
  } catch {
    return 'artifact';
  }
}
