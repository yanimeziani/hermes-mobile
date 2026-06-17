/**
 * ApprovalCard — the tool-approval flow rendered inline in the conversation.
 * This is the gap the official web UI has (it receives approval.request but
 * never renders buttons). Hermes makes it a first-class, tappable moment.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Button } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { approvalCopy } from '@/lib/approvalCopy';
import type { ApprovalBlock, ApprovalChoice } from '@/api/types';

const LABEL: Record<ApprovalChoice, string> = {
  once: 'Allow once',
  session: 'Allow this session',
  always: 'Always allow',
  deny: 'Deny',
};

export function ApprovalCard({
  block,
  onAnswer,
}: {
  block: ApprovalBlock;
  onAnswer: (choice: ApprovalChoice) => void;
}) {
  const { colors, radius } = useTheme();
  const resolved = block.resolved;
  // Read the bare gateway payload as a colleague's ask: what / why / if-yes.
  const copy = approvalCopy(block);

  return (
    <View
      style={{
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: resolved ? colors.border : colors.warning,
        backgroundColor: colors.warningSoft,
        padding: 14,
        gap: 12,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <SymbolView name="lock.shield" size={18} tintColor={colors.warning} fallback={<Text>🔒</Text>} />
        <Text variant="callout" weight="semibold" color={colors.warning}>
          Can I {copy.what.charAt(0).toLowerCase() + copy.what.slice(1)}?
        </Text>
        <View style={{ flex: 1 }} />
        <Text variant="mono" weight="medium" color={colors.textTertiary} numberOfLines={1} style={{ maxWidth: 120 }}>
          {block.toolName}
        </Text>
      </View>

      {/* Why now — the agent's own reason when the gateway sends one. */}
      {copy.why ? (
        <Text variant="sub" dim>
          {copy.why}
        </Text>
      ) : null}

      {copy.detail ? (
        <View
          style={{
            backgroundColor: colors.surfaceSunken,
            borderRadius: radius.sm,
            padding: 10,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
          }}>
          <Text variant="mono" numberOfLines={6}>
            {copy.detail}
          </Text>
        </View>
      ) : null}

      {/* What happens if you say yes — the honest consequence. */}
      {!resolved ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 7 }}>
          <SymbolView
            name={copy.outbound ? 'paperplane.fill' : 'arrow.right.circle'}
            size={13}
            tintColor={copy.outbound ? colors.danger : colors.textSecondary}
            fallback={<Text dim>→</Text>}
          />
          <Text variant="caption" color={copy.outbound ? colors.danger : colors.textSecondary} style={{ flex: 1 }}>
            If you allow: {copy.ifYes}
          </Text>
        </View>
      ) : null}

      {resolved ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <SymbolView
            name={resolved === 'deny' ? 'xmark.circle.fill' : 'checkmark.circle.fill'}
            size={15}
            tintColor={resolved === 'deny' ? colors.danger : colors.success}
          />
          <Text variant="sub" weight="medium" color={resolved === 'deny' ? colors.danger : colors.success}>
            {LABEL[resolved]}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {block.choices.map((c) => (
            <Button
              key={c}
              title={LABEL[c]}
              size="sm"
              kind={c === 'deny' ? 'danger' : c === 'once' ? 'primary' : 'tonal'}
              onPress={() => {
                Haptics.notificationAsync(
                  c === 'deny' ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success,
                ).catch(() => {});
                onAnswer(c);
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
