/**
 * Markdown — a focused renderer for agent output. Handles fenced code,
 * headings, lists, blockquotes, hr, bold/italic/inline-code/links, plus a
 * blinking caret while a turn is still streaming. Intentionally lightweight
 * (no heavy deps) and tuned to the Hermes type system.
 */

import React, { useEffect, useMemo } from 'react';
import { Animated, Linking, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';

import { Text } from './ui';
import { useConnection } from '@/api/connection';
import { resolveGatewayUri } from '@/api/artifacts';
import { useTheme } from '@/theme/ThemeProvider';

interface Props {
  content: string;
  streaming?: boolean;
}

export function Markdown({ content, streaming }: Props) {
  const blocks = React.useMemo(() => parseBlocks(content), [content]);
  return (
    <View style={{ gap: 10 }}>
      {blocks.map((b, i) => (
        <Block key={i} block={b} last={i === blocks.length - 1} streaming={streaming} />
      ))}
    </View>
  );
}

type Blk =
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; lang?: string; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'ol'; items: string[] }
  | { t: 'quote'; text: string }
  | { t: 'hr' };

function parseBlocks(src: string): Blk[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: Blk[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // fenced code
    const fence = line.match(/^```(\w+)?\s*$/);
    if (fence) {
      const lang = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence
      out.push({ t: 'code', lang, text: body.join('\n') });
      continue;
    }
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }
    if (/^---+\s*$/.test(line) || /^\*\*\*+\s*$/.test(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      out.push({ t: 'h', level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ t: 'quote', text: body.join('\n') });
      continue;
    }
    const ulm = line.match(/^\s*[-*+]\s+/);
    if (ulm) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*+]\s+/, ''));
      out.push({ t: 'ul', items });
      continue;
    }
    const olm = line.match(/^\s*\d+\.\s+/);
    if (olm) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, ''));
      out.push({ t: 'ol', items });
      continue;
    }
    // paragraph (accumulate until blank)
    const body: string[] = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^```/.test(lines[i]) && !/^(#{1,4})\s/.test(lines[i])) {
      body.push(lines[i++]);
    }
    out.push({ t: 'p', text: body.join('\n') });
  }
  return out;
}

function Block({ block, last, streaming }: { block: Blk; last: boolean; streaming?: boolean }) {
  const { colors, type } = useTheme();
  const showCaret = streaming && last;

  switch (block.t) {
    case 'h': {
      const sizes = [type.h2 + 4, type.h2, type.h3, type.callout];
      return (
        <Text variant="title" style={{ fontSize: sizes[block.level - 1], lineHeight: sizes[block.level - 1] * 1.2 }}>
          <Inline text={block.text} />
        </Text>
      );
    }
    case 'hr':
      return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: 4 }} />;
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} />;
    case 'quote':
      return (
        <View
          style={{
            borderLeftWidth: 3,
            borderLeftColor: colors.accent,
            paddingLeft: 12,
            paddingVertical: 2,
          }}>
          <Text variant="body" dim>
            <Inline text={block.text} />
          </Text>
        </View>
      );
    case 'ul':
    case 'ol':
      return (
        <View style={{ gap: 5 }}>
          {block.items.map((it, idx) => (
            <View key={idx} style={{ flexDirection: 'row', gap: 8 }}>
              <Text variant="body" color={colors.primary} style={{ minWidth: 18 }}>
                {block.t === 'ol' ? `${idx + 1}.` : '•'}
              </Text>
              <Text variant="body" style={{ flex: 1 }}>
                <Inline text={it} />
              </Text>
            </View>
          ))}
        </View>
      );
    default:
      return (
        <Text variant="body">
          <Inline text={block.text} />
          {showCaret ? <Caret /> : null}
        </Text>
      );
  }
}

function CodeBlock({ lang, text }: { lang?: string; text: string }) {
  const { colors, fonts, radius } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surfaceSunken,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        overflow: 'hidden',
      }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        }}>
        <Text variant="caption" weight="medium" dim>
          {lang || 'code'}
        </Text>
        <Text
          variant="caption"
          color={colors.primary}
          onPress={() => {
            Clipboard.setStringAsync(text);
            Haptics.selectionAsync().catch(() => {});
          }}>
          Copy
        </Text>
      </View>
      <View style={{ padding: 12 }}>
        <Text variant="mono" style={{ fontFamily: fonts.mono, lineHeight: 19 }}>
          {text}
        </Text>
      </View>
    </View>
  );
}

/** Inline: **bold**, *italic*, `code`, [text](url). */
function Inline({ text }: { text: string }) {
  const { colors, fonts } = useTheme();
  const { connection } = useConnection();
  const parts = tokenizeInline(text);
  return (
    <>
      {parts.map((p, i) => {
        if (p.type === 'code')
          return (
            <Text
              key={i}
              variant="mono"
              style={{
                fontFamily: fonts.mono,
                backgroundColor: colors.surfaceSunken,
                color: colors.primary,
              }}>
              {' '}
              {p.text}{' '}
            </Text>
          );
        if (p.type === 'link')
          return (
            <Text
              key={i}
              color={colors.primary}
              weight="medium"
              onPress={() => Linking.openURL(connection ? resolveGatewayUri(p.href!, connection.baseUrl) : p.href!).catch(() => {})}>
              {p.text}
            </Text>
          );
        return (
          <Text
            key={i}
            weight={p.bold ? 'semibold' : 'regular'}
            italic={p.italic}
            style={p.italic ? { fontFamily: fonts.sans, fontStyle: 'italic' } : undefined}>
            {p.text}
          </Text>
        );
      })}
    </>
  );
}

interface Tok {
  type: 'text' | 'code' | 'link';
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}
function tokenizeInline(src: string): Tok[] {
  const toks: Tok[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) toks.push({ type: 'text', text: src.slice(last, m.index) });
    const tk = m[0];
    if (tk.startsWith('`')) toks.push({ type: 'code', text: tk.slice(1, -1) });
    else if (tk.startsWith('**')) toks.push({ type: 'text', text: tk.slice(2, -2), bold: true });
    else if (tk.startsWith('*')) toks.push({ type: 'text', text: tk.slice(1, -1), italic: true });
    else {
      const lm = tk.match(/\[([^\]]+)\]\(([^)]+)\)/)!;
      toks.push({ type: 'link', text: lm[1], href: lm[2] });
    }
    last = re.lastIndex;
  }
  if (last < src.length) toks.push({ type: 'text', text: src.slice(last) });
  return toks;
}

function Caret() {
  const { colors } = useTheme();
  const op = useMemo(() => new Animated.Value(1), []);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(op, { toValue: 0.1, duration: 480, useNativeDriver: true }),
        Animated.timing(op, { toValue: 1, duration: 480, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [op]);
  return (
    <Animated.Text style={{ opacity: op, color: colors.primary, fontWeight: '700' }}> ▍</Animated.Text>
  );
}
