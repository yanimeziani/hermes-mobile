/**
 * ToolCall — collapsible card for a single tool invocation. Shows the tool
 * name + key argument, a live status dot, streaming output while running, an
 * inline diff for file edits, and the final result. Auto-expands on error.
 * Web browsing, file ops, shell, image-gen — all flow through this.
 */

import React, { useEffect, useMemo, useState } from 'react';
// useEffect retained for StatusDot animation
import { Animated, LayoutAnimation, Pressable, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import type { ToolBlock } from '@/api/types';

const ICONS: Record<string, string> = {
  web_search: 'magnifyingglass',
  web_extract: 'doc.text',
  x_search: 'magnifyingglass',
  read_file: 'doc.text',
  write_file: 'square.and.pencil',
  edit_file: 'square.and.pencil',
  patch: 'square.and.pencil',
  search_files: 'folder',
  grep: 'magnifyingglass',
  glob: 'folder',
  run_command: 'terminal',
  terminal: 'terminal',
  process: 'terminal',
  execute_code: 'chevron.left.forwardslash.chevron.right',
  image_generate: 'photo',
  video_generate: 'video',
  text_to_speech: 'waveform',
  browser_navigate: 'globe',
  browser_snapshot: 'camera.viewfinder',
  browser_click: 'cursorarrow.click',
  delegate_task: 'person.2',
  memory: 'brain',
  todo: 'checklist',
  cronjob: 'clock',
  send_message: 'paperplane',
};

function iconFor(name: string): string {
  if (ICONS[name]) return ICONS[name];
  if (name.startsWith('browser_')) return 'globe';
  if (name.startsWith('ha_')) return 'house';
  if (name.startsWith('kanban_')) return 'rectangle.split.3x1';
  return 'wrench.and.screwdriver';
}

// parsedArgs returns the call args, parsing agent-core's JSON-string `preview`
// when there's no structured args map.
function parsedArgs(block: ToolBlock): Record<string, any> | undefined {
  if (block.args) return block.args;
  if (block.preview) {
    try {
      const p = JSON.parse(block.preview);
      if (p && typeof p === 'object') return p;
    } catch {
      /* preview isn't JSON */
    }
  }
  return undefined;
}

function summarizeArg(block: ToolBlock): string | undefined {
  const a = parsedArgs(block);
  if (!a) return block.preview;
  return (
    a.query ?? a.url ?? a.path ?? a.command ?? a.pattern ?? a.goal ?? a.prompt ?? a.file ?? a.name ?? block.preview ?? undefined
  );
}

// syntheticDiff builds a +/- diff for the coding tools straight from their args,
// so a dev-mode edit/write renders as a colored diff even though agent-core
// doesn't ship a diff field. edit_file: old→new; write_file: the new content as
// additions (a "created file" view). Returns undefined for other tools.
function syntheticDiff(block: ToolBlock): string | undefined {
  if (block.diff) return block.diff; // prefer a real diff if the gateway sent one
  const a = parsedArgs(block);
  if (!a) return undefined;
  const minus = (s: string) => s.split('\n').map((l) => '-' + l).join('\n');
  const plus = (s: string) => s.split('\n').map((l) => '+' + l).join('\n');
  if (block.name === 'edit_file' && typeof a.old === 'string' && typeof a.new === 'string') {
    return minus(a.old) + '\n' + plus(a.new);
  }
  if (block.name === 'write_file' && typeof a.content === 'string') {
    return plus(a.content);
  }
  return undefined;
}

export function ToolCall({ block }: { block: ToolBlock }) {
  const { colors, fonts, radius } = useTheme();
  const [userOpen, setUserOpen] = useState(false);
  const arg = summarizeArg(block);
  const diff = syntheticDiff(block);
  const hasDetail = !!(block.streaming || block.result || diff || block.args || block.preview);
  // Errors always expand; otherwise honor the user's toggle.
  const open = userOpen || block.status === 'error';

  const dot =
    block.status === 'running' ? colors.warning : block.status === 'error' ? colors.danger : colors.success;

  return (
    <View
      style={{
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: block.status === 'error' ? colors.danger : colors.border,
        backgroundColor: colors.toolTint,
        overflow: 'hidden',
      }}>
      <Pressable
        onPress={() => {
          if (!hasDetail) return;
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          Haptics.selectionAsync().catch(() => {});
          setUserOpen((o) => !o);
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, paddingVertical: 10 }}>
        <StatusDot color={dot} pulsing={block.status === 'running'} />
        <SymbolView name={iconFor(block.name) as any} size={15} tintColor={colors.primary} fallback={<Text>•</Text>} />
        <Text variant="mono" weight="medium" style={{ fontFamily: fonts.monoMedium }}>
          {block.name}
        </Text>
        {arg ? (
          <Text variant="caption" dim numberOfLines={1} style={{ flex: 1 }}>
            {String(arg)}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {block.endedAt && block.startedAt ? (
          <Text variant="caption" color={colors.textTertiary}>
            {((block.endedAt - block.startedAt) / 1000).toFixed(1)}s
          </Text>
        ) : null}
        {hasDetail ? (
          <SymbolView name={open ? 'chevron.up' : 'chevron.down'} size={11} tintColor={colors.textTertiary} />
        ) : null}
      </Pressable>

      {open && hasDetail ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 10 }}>
          {block.args && Object.keys(block.args).length ? (
            <Section label="arguments">
              <Text variant="mono" style={{ fontFamily: fonts.mono, color: colors.textSecondary }}>
                {safeJson(block.args)}
              </Text>
            </Section>
          ) : null}
          {block.streaming ? (
            <Section label="output">
              <Text variant="mono" style={{ fontFamily: fonts.mono, color: colors.textSecondary }}>
                {tail(block.streaming, 2400)}
              </Text>
            </Section>
          ) : null}
          {diff ? <Diff diff={diff} /> : null}
          {block.result ? (
            <Section label={block.isError ? 'error' : 'result'}>
              <Text
                variant="mono"
                style={{ fontFamily: fonts.mono, color: block.isError ? colors.danger : colors.textSecondary }}>
                {tail(block.result, 2400)}
              </Text>
            </Section>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const { colors, radius } = useTheme();
  return (
    <View>
      <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ marginBottom: 4, letterSpacing: 0.6 }}>
        {label.toUpperCase()}
      </Text>
      <View
        style={{
          backgroundColor: colors.surfaceSunken,
          borderRadius: radius.sm,
          padding: 10,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        }}>
        {children}
      </View>
    </View>
  );
}

function Diff({ diff }: { diff: string }) {
  const { colors, fonts, radius } = useTheme();
  const lines = diff.split('\n').slice(0, 80);
  return (
    <View
      style={{
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        overflow: 'hidden',
      }}>
      {lines.map((l, i) => {
        const add = l.startsWith('+') && !l.startsWith('+++');
        const del = l.startsWith('-') && !l.startsWith('---');
        return (
          <Text
            key={i}
            variant="mono"
            style={{
              fontFamily: fonts.mono,
              paddingHorizontal: 10,
              paddingVertical: 1,
              backgroundColor: add ? 'rgba(54,211,153,0.12)' : del ? 'rgba(194,65,12,0.12)' : 'transparent',
              color: add ? colors.success : del ? colors.danger : colors.textSecondary,
            }}>
            {l || ' '}
          </Text>
        );
      })}
    </View>
  );
}

function StatusDot({ color, pulsing }: { color: string; pulsing?: boolean }) {
  const scale = useMemo(() => new Animated.Value(1), []);
  useEffect(() => {
    if (!pulsing) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.6, duration: 600, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulsing, scale]);
  return (
    <Animated.View
      style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color, transform: [{ scale: pulsing ? scale : 1 }] }}
    />
  );
}

function safeJson(o: any): string {
  try {
    return JSON.stringify(o, null, 2);
  } catch {
    return String(o);
  }
}
function tail(s: string, n: number): string {
  return s.length > n ? '…' + s.slice(-n) : s;
}
