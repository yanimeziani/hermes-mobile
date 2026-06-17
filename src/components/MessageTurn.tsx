/**
 * MessageTurn — renders one conversational turn: a user bubble, or an
 * assistant/system stream of mixed blocks (thinking, text, tool calls,
 * approvals, artifacts) laid out as a vertical transcript.
 */

import React, { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInUp } from 'react-native-reanimated';
import { SymbolView } from 'expo-symbols';

import { Text } from './ui';
import { Markdown } from './Markdown';
import { ToolCall } from './ToolCall';
import { ApprovalCard } from './ApprovalCard';
import { Artifact } from './Artifact';
import { useTheme } from '@/theme/ThemeProvider';
import { groupTurnBlocks, type ActivityNarrative } from '@/lib/activityNarrative';
import type { ApprovalChoice, Block, ThinkingBlock as TThink, ToolBlock, Turn } from '@/api/types';

export function MessageTurn({
  turn,
  onApprove,
}: {
  turn: Turn;
  onApprove: (block: Block & { kind: 'approval' }, choice: ApprovalChoice) => void;
}) {
  const { colors, radius } = useTheme();

  if (turn.role === 'user') {
    return (
      <Animated.View
        entering={FadeInUp.springify().damping(18).mass(0.7)}
        style={{ alignItems: 'flex-end', marginVertical: 6, gap: 8 }}>
        {turn.blocks.map((block) => (
          <UserBlock key={block.id} block={block} />
        ))}
      </Animated.View>
    );
  }

  if (turn.role === 'system') {
    const text = turn.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('');
    return (
      <Animated.View
        entering={FadeIn.duration(200)}
        style={{
          marginVertical: 6,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: radius.md,
          backgroundColor: colors.surfaceAlt,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        }}>
        <Text variant="mono" dim>
          {text}
        </Text>
      </Animated.View>
    );
  }

  // assistant — fold consecutive tool runs into a human narrative line, with the
  // machined per-tool detail tucked behind a tap. Everything else renders inline,
  // in conversational order.
  const groups = groupTurnBlocks(turn.blocks);
  return (
    <Animated.View entering={FadeInUp.duration(260)} style={{ marginVertical: 8, gap: 10 }}>
      {groups.map((g, i) =>
        g.kind === 'activity' ? (
          <ActivitySummary key={`act_${g.tools[0].id}`} tools={g.tools} narrative={g.narrative} />
        ) : (
          <BlockView key={g.block.id ?? `b_${i}`} block={g.block} streaming={!turn.complete} onApprove={onApprove} />
        ),
      )}
    </Animated.View>
  );
}

/**
 * ActivitySummary — the narrative line for a run of tool calls. Collapsed by
 * default: one human sentence + a live/done glyph. Tapping reveals the existing
 * per-tool ToolCall cards (the machined detail). No raw JSON above the fold.
 */
function ActivitySummary({ tools, narrative }: { tools: ToolBlock[]; narrative: ActivityNarrative }) {
  const { colors, radius } = useTheme();
  const [open, setOpen] = useState(false);
  const tint = narrative.hasError ? colors.danger : narrative.active ? colors.warning : colors.textSecondary;

  return (
    <View style={{ gap: open ? 8 : 0 }}>
      <Pressable
        onPress={() => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setOpen((o) => !o);
        }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          borderRadius: radius.md,
          backgroundColor: colors.toolTint,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: narrative.hasError ? colors.danger : colors.border,
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}>
        {narrative.active ? (
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.warning }} />
        ) : (
          <SymbolView
            name={narrative.hasError ? 'exclamationmark.triangle.fill' : 'checkmark.circle.fill'}
            size={14}
            tintColor={tint}
            fallback={<Text>{narrative.hasError ? '!' : '✓'}</Text>}
          />
        )}
        <Text variant="sub" weight="medium" color={colors.text} style={{ flex: 1 }} numberOfLines={open ? undefined : 2}>
          {narrative.text}
        </Text>
        <Text variant="caption" color={colors.textTertiary}>
          {narrative.count}
        </Text>
        <SymbolView name={open ? 'chevron.up' : 'chevron.down'} size={11} tintColor={colors.textTertiary} />
      </Pressable>
      {open ? (
        <View style={{ gap: 8 }}>
          {tools.map((t) => (
            <ToolCall key={t.id} block={t} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function UserBlock({ block }: { block: Block }) {
  const { colors, radius } = useTheme();
  if (block.kind === 'text') {
    if (!block.text.trim()) return null;
    return (
      <View
        style={{
          maxWidth: '86%',
          backgroundColor: colors.userBubble,
          borderRadius: radius.lg,
          borderBottomRightRadius: 6,
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}>
        <Text variant="body" color={colors.userBubbleFg}>
          {block.text}
        </Text>
      </View>
    );
  }
  if (block.kind === 'artifact') {
    return (
      <View style={{ width: '86%', maxWidth: 360 }}>
        <Artifact block={block} />
      </View>
    );
  }
  return null;
}

function BlockView({
  block,
  streaming,
  onApprove,
}: {
  block: Block;
  streaming?: boolean;
  onApprove: (block: Block & { kind: 'approval' }, choice: ApprovalChoice) => void;
}) {
  switch (block.kind) {
    case 'text':
      return <Markdown content={block.text} streaming={streaming} />;
    case 'thinking':
      return <Thinking block={block} />;
    case 'tool':
      return <ToolCall block={block} />;
    case 'approval':
      return <ApprovalCard block={block} onAnswer={(c) => onApprove(block, c)} />;
    case 'artifact':
      return <Artifact block={block} />;
    default:
      return null;
  }
}

function Thinking({ block }: { block: TThink }) {
  const { colors, radius } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      onPress={() => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setOpen((o) => !o);
      }}
      style={{
        borderRadius: radius.md,
        backgroundColor: colors.thinkingTint,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        paddingHorizontal: 12,
        paddingVertical: 9,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <SymbolView name="sparkles" size={13} tintColor={colors.warning} fallback={<Text>✶</Text>} />
        <Text variant="caption" weight="medium" color={colors.warning} style={{ letterSpacing: 0.5 }}>
          THINKING
        </Text>
        <View style={{ flex: 1 }} />
        <SymbolView name={open ? 'chevron.up' : 'chevron.down'} size={10} tintColor={colors.textTertiary} />
      </View>
      {open ? (
        <Text variant="sub" dim style={{ marginTop: 8, fontStyle: 'italic' }}>
          {block.text}
        </Text>
      ) : (
        <Text variant="sub" dim numberOfLines={1} style={{ marginTop: 4, fontStyle: 'italic' }}>
          {block.text.slice(-90)}
        </Text>
      )}
    </Pressable>
  );
}
