/**
 * Composer — the chat input bar. Multiline text, slash-command autocomplete
 * (driven by the gateway's complete.slash RPC), image attachment, voice memos
 * (held-to-record), a send / interrupt control, and per-message attachments.
 * Built to feel native: grows with content, respects the keyboard.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import {
  useAudioRecorder,
  useAudioRecorderState,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import type { GatewayClient } from '@/api/gateway';

interface SlashItem {
  display: string;
  text: string;
  meta?: string;
}

export type Attachment = { uri: string; kind: 'image' | 'audio' };

export function Composer({
  gateway,
  busy,
  onSend,
  onInterrupt,
  prefill,
}: {
  gateway: GatewayClient | null;
  busy: boolean;
  onSend: (text: string, attachments?: Attachment[]) => void;
  onInterrupt: () => void;
  /** A suggested prompt tapped elsewhere (empty-state chips). Each new value
   *  drops the text into the field and focuses it, ready to edit or send. */
  prefill?: { text: string; nonce: number } | null;
}) {
  const { colors, radius, fonts, space } = useTheme();
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [slash, setSlash] = useState<SlashItem[]>([]);
  const inputRef = useRef<TextInput>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const isRecording = recorderState.isRecording;

  // Adopt a tapped suggestion. Keyed by nonce so tapping the same prompt twice
  // still re-fills (the field may have been cleared after a send). Deferred a
  // tick so the fill+focus is an event, not a synchronous in-effect setState.
  useEffect(() => {
    if (!prefill) return;
    const t = setTimeout(() => {
      setValue(prefill.text);
      setSlash([]);
      inputRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.nonce]);

  const updateSlash = useCallback(
    (text: string) => {
      if (debounce.current) clearTimeout(debounce.current);
      if (!text.startsWith('/') || text.includes(' ') || !gateway) {
        setSlash([]);
        return;
      }
      debounce.current = setTimeout(async () => {
        try {
          const r = await gateway.completeSlash(text);
          setSlash((r?.items ?? []).slice(0, 6));
        } catch {
          setSlash([]);
        }
      }, 70);
    },
    [gateway],
  );

  const onChange = (t: string) => {
    setValue(t);
    updateSlash(t);
  };

  const submit = () => {
    const text = value.trim();
    if (!text && !attachments.length) return;
    onSend(text, attachments.length ? attachments : undefined);
    setValue('');
    setAttachments([]);
    setSlash([]);
  };

  const pickImage = async () => {
    Haptics.selectionAsync().catch(() => {});
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsMultipleSelection: true,
      selectionLimit: 4,
    });
    if (!res.canceled)
      setAttachments((prev) => [...prev, ...res.assets.map((a) => ({ uri: a.uri, kind: 'image' as const }))].slice(0, 6));
  };

  const startRecording = async () => {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  };

  // Push-to-talk: release sends the audio only. Sub-600ms recordings read as
  // accidental taps and are discarded. Do not transcribe here: injecting that
  // text as prompt context breaks the flow for voice-led chats.
  const stopPtt = async (send: boolean) => {
    const heldMs = recorderState.durationMillis ?? 0;
    try {
      await recorder.stop();
    } catch {
      /* ignore */
    }
    const uri = recorder.uri;
    if (!send || !uri || heldMs < 600) {
      Haptics.selectionAsync().catch(() => {});
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const audio = { uri, kind: 'audio' as const };
    onSend('', [audio]);
  };

  const removeAttachment = (uri: string) => setAttachments((p) => p.filter((a) => a.uri !== uri));

  return (
    <View>
      {slash.length > 0 ? (
        <View
          style={{
            marginHorizontal: space.lg,
            marginBottom: 8,
            backgroundColor: colors.bgElevated,
            borderRadius: radius.md,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            overflow: 'hidden',
          }}>
          {slash.map((it, i) => (
            <Pressable
              key={it.text + i}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setValue(it.text.endsWith(' ') ? it.text : it.text + ' ');
                setSlash([]);
                inputRef.current?.focus();
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.border,
              }}>
              <Text variant="mono" weight="medium" color={colors.primary}>
                {it.display}
              </Text>
              {it.meta ? (
                <Text variant="caption" dim numberOfLines={1} style={{ flex: 1 }}>
                  {it.meta}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}

      {attachments.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: space.lg, marginBottom: 8 }}>
          {attachments.map((att) => (
            <Pressable key={att.uri} onPress={() => removeAttachment(att.uri)}>
              {att.kind === 'image' ? (
                <Image source={{ uri: att.uri }} style={{ width: 52, height: 52, borderRadius: radius.sm }} contentFit="cover" />
              ) : (
                <View
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: radius.sm,
                    backgroundColor: colors.primarySoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <SymbolView name="waveform" size={22} tintColor={colors.primary} fallback={<Text color={colors.primary}>♪</Text>} />
                </View>
              )}
              <View
                style={{
                  position: 'absolute',
                  top: -5,
                  right: -5,
                  backgroundColor: colors.danger,
                  borderRadius: 9,
                  width: 18,
                  height: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Text color="#fff" variant="caption" weight="semibold">
                  ×
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}

      {isRecording ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            marginHorizontal: space.lg,
            marginBottom: 8,
            padding: 12,
            borderRadius: radius.lg,
            backgroundColor: colors.dangerSoft,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.danger,
          }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger }} />
          <Text variant="callout" weight="medium" color={colors.danger} style={{ flex: 1 }}>
            {Math.floor((recorderState.durationMillis ?? 0) / 1000)}s · release to send
          </Text>
          <Pressable onPress={() => stopPtt(false)} hitSlop={8}>
            <Text variant="callout" color={colors.textSecondary}>
              Cancel
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={{
          flexDirection: 'row',
          // Center controls against the (usually single-line) field so the +
          // and mic/send circles sit optically aligned with the text box.
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: space.md,
          paddingVertical: 6,
        }}>
        <Pressable
          onPress={pickImage}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surfaceAlt,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
          }}>
          <SymbolView name="plus" size={18} tintColor={colors.textSecondary} fallback={<Text>+</Text>} />
        </Pressable>

        <View
          style={{
            flex: 1,
            minHeight: 40,
            maxHeight: 150,
            justifyContent: 'center',
            backgroundColor: colors.surface,
            borderRadius: radius.xl,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            paddingHorizontal: 14,
            paddingVertical: 8,
          }}>
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={onChange}
            placeholder="Message Hermes…"
            placeholderTextColor={colors.textTertiary}
            multiline
            style={{
              fontFamily: fonts.sans,
              fontSize: 16,
              lineHeight: 21,
              color: colors.text,
              maxHeight: 130,
            }}
          />
        </View>

        {/* Mic when empty (push-to-talk: hold to record, release to send), Send/Stop otherwise */}
        {!value.trim() && !attachments.length && !busy ? (
          <Pressable
            onPressIn={startRecording}
            onPressOut={() => stopPtt(true)}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: isRecording ? colors.danger : colors.surfaceAlt,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isRecording ? colors.danger : colors.border,
              // The hold micro-interaction: the key swells under the finger.
              transform: [{ scale: isRecording ? 1.4 : 1 }],
            }}>
            <SymbolView name="mic.fill" size={18} tintColor={isRecording ? '#fff' : colors.textSecondary} fallback={<Text>🎙</Text>} />
          </Pressable>
        ) : (
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              if (busy) onInterrupt();
              else submit();
            }}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: busy ? colors.danger : colors.primary,
            }}>
            <SymbolView name={busy ? 'stop.fill' : 'arrow.up'} size={18} tintColor="#fff" fallback={<Text color="#fff">↑</Text>} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
