/**
 * Connect — the pairing deck, built as a machined instrument faceplate:
 * brushed gunmetal under bevelled edges, corner screws, a glowing link LED,
 * engraved spec labels, recessed input wells, and a physical CONNECT key. This
 * is the device you hold to dock with your self-hosted Hermes agent gateway —
 * paste its URL + token (or scan a pairing QR), probe it, and connect.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';

import { Text, Button, Groove } from '@/components/ui';
import { BrushedMetal, EngravedText, Screw, StatusLED, Well, type LedState } from '@/components/Skeuomorph';
import { Breathe, PowerOn, SpecularSweep } from '@/components/motion';
import { QRScanner } from '@/components/QRScanner';
import { useTheme } from '@/theme/ThemeProvider';
import { useConnection } from '@/api/connection';
import { HermesClient } from '@/api/client';
import { normalizeBaseUrl, updateConnection, type Connection } from '@/api/connection';
import { PERSONAS, PERSONA_ORDER, isPersona, type Persona } from '@/lib/personas';
import { templateById } from '@/lib/agentTemplates';
import { loadPreferredTemplate } from '@/lib/firstRun';
import type { PairingPayload } from '@/lib/pairing';

type ProbeState = { state: 'idle' | 'testing' | 'ok' | 'fail'; msg?: string };

export default function ConnectScreen() {
  const { material, colors, fonts, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { connect, refresh } = useConnection();
  const router = useRouter();

  const params = useLocalSearchParams<{ url?: string; token?: string; label?: string; editId?: string; persona?: string }>();
  const editId = params.editId;
  const [label, setLabel] = useState(params.label ?? '');
  const [url, setUrl] = useState(params.url ?? '');
  const [token, setToken] = useState(params.token ?? '');
  const [persona, setPersona] = useState<Persona>(isPersona(params.persona) ? params.persona : 'personal');
  const [probe, setProbe] = useState<ProbeState>({ state: 'idle' });
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const plateWidth = Math.min(width - 28, 460);
  const appVersion = Constants.expoConfig?.version ?? 'dev';

  // Preselect the world from the assistant the user picked at onboarding — a
  // new connection should land on the persona they already chose, not always
  // "personal". A persona from QR/pairing params or an edit always wins.
  useEffect(() => {
    if (editId || isPersona(params.persona)) return;
    let alive = true;
    loadPreferredTemplate()
      .then((id) => {
        if (alive && id) setPersona(templateById(id).persona);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [editId, params.persona]);

  const led: LedState = probe.state === 'ok' ? 'on' : probe.state === 'fail' ? 'off' : 'idle';
  const linkLabel =
    probe.state === 'ok' ? 'LINKED' : probe.state === 'testing' ? 'PROBING' : probe.state === 'fail' ? 'NO LINK' : 'STANDBY';

  const onScanned = (p: PairingPayload) => {
    setScanning(false);
    setUrl(p.url);
    if (p.token) setToken(p.token);
    if (p.label) setLabel(p.label);
    if (p.persona) setPersona(p.persona);
    setProbe({ state: 'idle' });
  };

  const test = async () => {
    if (!url.trim()) return;
    setProbe({ state: 'testing' });
    Haptics.selectionAsync().catch(() => {});
    const conn: Connection = {
      id: 'probe',
      label: 'probe',
      baseUrl: normalizeBaseUrl(url),
      token: token.trim(),
      authMode: 'bearer',
      createdAt: 0,
    };
    const res = await new HermesClient(conn).probe();
    if (res.ok) {
      setProbe({ state: 'ok', msg: res.version ? `Agent ${res.version} · ${res.activeSessions ?? 0} active` : 'Agent reachable' });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else {
      setProbe({ state: 'fail', msg: res.hint ? `${res.error}\n${res.hint}` : (res.error ?? 'Could not reach your agent') });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    }
  };

  const save = async () => {
    if (!url.trim()) return;
    setSaving(true);
    try {
      if (editId) {
        // Editing an existing connection: update in place, then return — the
        // provider rebuilds the gateway off the refreshed connection.
        await updateConnection(editId, { label, baseUrl: url, token, persona });
        await refresh();
        if (router.canGoBack()) router.back();
        else router.replace('/');
        return;
      }
      await connect({ label: label.trim(), baseUrl: url, token, persona });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: material.base }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 28,
            paddingHorizontal: 14,
            gap: 18,
          }}>
          {/* Branded header — engraved wordmark over the deck */}
          <PowerOn delay={40}>
            <View style={{ alignItems: 'center', gap: 4 }}>
              <Text
                style={{
                  fontFamily: fonts.display,
                  fontSize: 52,
                  lineHeight: 56,
                  color: material.bronzeHi,
                  textShadowColor: '#000',
                  textShadowRadius: 12,
                  textShadowOffset: { width: 0, height: 2 },
                }}>
                Hermes
              </Text>
              <EngravedText tracking={3.4} size={10.5}>
                OPEN SOURCE · SELF-HOST
              </EngravedText>
            </View>
          </PowerOn>

          {/* The machined faceplate — paste your agent URL + token, probe, dock. */}
          <PowerOn delay={150}>
            <Faceplate width={plateWidth}>
              {/* status row */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <Breathe active={probe.state === 'testing'}>
                  <StatusLED state={led} size={26} />
                </Breathe>
                <View style={{ flex: 1 }}>
                  <EngravedText size={9.5} tracking={2.4}>
                    AGENT GATEWAY
                  </EngravedText>
                  <Text
                    style={{
                      fontFamily: fonts.monoMedium,
                      fontSize: 15,
                      letterSpacing: 1,
                      color: probe.state === 'ok' ? material.ledOn : probe.state === 'fail' ? colors.danger : material.amber,
                    }}>
                    {linkLabel}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setScanning(true);
                  }}
                  hitSlop={8}
                  style={({ pressed }) => ({
                    width: 46,
                    height: 46,
                    borderRadius: radius.md,
                    backgroundColor: material.steel,
                    borderTopWidth: 1,
                    borderTopColor: material.steelHi,
                    borderBottomWidth: 2,
                    borderBottomColor: material.steelLo,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ translateY: pressed ? 1.5 : 0 }],
                  })}>
                  <SymbolView name="qrcode.viewfinder" size={22} tintColor={material.bronzeHi} fallback={<Text>▣</Text>} />
                </Pressable>
              </View>

              <Groove style={{ marginVertical: 2 }} />

              <Field label="AGENT URL">
                <TextInput
                  value={url}
                  onChangeText={(t) => {
                    setUrl(t);
                    setProbe({ state: 'idle' });
                  }}
                  placeholder="https://agent.example.com  ·  http://100.x.y.z:8080"
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={inputStyle(fonts.mono, colors.text)}
                />
              </Field>

              <Field label="API TOKEN">
                <TextInput
                  value={token}
                  onChangeText={setToken}
                  placeholder="•••• session token (blank if --insecure)"
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  style={inputStyle(fonts.mono, colors.text)}
                />
              </Field>

              <Field label="LABEL">
                <TextInput
                  value={label}
                  onChangeText={setLabel}
                  placeholder="Home VPS · Studio box"
                  placeholderTextColor={colors.textTertiary}
                  style={inputStyle(fonts.sans, colors.text)}
                />
              </Field>

              {/* Which world this agent serves — family box, shop, R&D sandbox… */}
              <View style={{ gap: 6 }}>
                <EngravedText size={9.5} tracking={2.2}>
                  WORLD
                </EngravedText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {PERSONA_ORDER.map((p) => {
                    const meta = PERSONAS[p];
                    const selected = persona === p;
                    return (
                      <Pressable
                        key={p}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setPersona(p);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingHorizontal: 11,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: selected ? meta.tint : material.steel,
                          borderTopWidth: 1,
                          borderTopColor: selected ? meta.tint : material.steelHi,
                          borderBottomWidth: 2,
                          borderBottomColor: selected ? meta.tint : material.steelLo,
                        }}>
                        <View
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 4,
                            backgroundColor: selected ? '#fff' : meta.tint,
                          }}
                        />
                        <Text variant="caption" weight={selected ? 'semibold' : 'medium'} color={selected ? '#fff' : colors.textSecondary}>
                          {meta.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* readout strip */}
              {probe.state !== 'idle' ? (
                <Well style={{ paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', gap: 9, alignItems: 'flex-start' }}>
                  <SymbolView
                    name={probe.state === 'ok' ? 'checkmark.seal.fill' : probe.state === 'fail' ? 'exclamationmark.triangle.fill' : 'dot.radiowaves.left.and.right'}
                    size={15}
                    tintColor={probe.state === 'ok' ? material.ledOn : probe.state === 'fail' ? colors.danger : material.amber}
                  />
                  <Text
                    selectable
                    style={{ flex: 1, fontFamily: fonts.mono, fontSize: 12, lineHeight: 17, color: colors.textSecondary }}>
                    {probe.state === 'testing' ? 'Probing agent…' : probe.msg}
                  </Text>
                </Well>
              ) : null}

              {/* controls */}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 2 }}>
                <Button
                  title={probe.state === 'testing' ? 'TESTING' : 'TEST'}
                  kind="tonal"
                  size="lg"
                  icon={<SymbolView name="bolt.fill" size={15} tintColor={colors.text} />}
                  onPress={test}
                  disabled={!url.trim()}
                  style={{ flex: 1 }}
                />
                <Button
                  title={saving ? (editId ? 'SAVING' : 'DOCKING') : editId ? 'SAVE' : 'CONNECT'}
                  kind="primary"
                  size="lg"
                  loading={saving}
                  icon={!saving ? <SymbolView name="arrow.right.circle.fill" size={17} tintColor={colors.primaryFg} /> : undefined}
                  onPress={save}
                  disabled={!url.trim()}
                  style={{ flex: 1.4 }}
                />
              </View>

              <Groove style={{ marginVertical: 2 }} />

              {/* baseplate spec line */}
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <EngravedText size={9} tracking={1.8} color={colors.textTertiary}>
                  HERMES MOBILE
                </EngravedText>
                <EngravedText size={9} tracking={1.8} color={colors.textTertiary}>
                  MODEL H-1 · v{appVersion}
                </EngravedText>
              </View>
            </Faceplate>
          </PowerOn>

          <EngravedText size={9.5} tracking={2} color={colors.textTertiary} style={{ textAlign: 'center' }}>
            POINT AT ANY HERMES AGENT — DESKTOP OR VPS
          </EngravedText>
        </ScrollView>
      </KeyboardAvoidingView>

      <QRScanner visible={scanning} onClose={() => setScanning(false)} onScanned={onScanned} />
    </View>
  );
}

function inputStyle(family: string, color: string) {
  return {
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontFamily: family,
    fontSize: 14,
    letterSpacing: 0.3,
    color,
  } as const;
}

/** A labelled recessed field: engraved caption above a debossed input well. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <EngravedText size={9.5} tracking={2.2}>
        {label}
      </EngravedText>
      <Well>{children}</Well>
    </View>
  );
}

/** The machined plate: shadow wrapper → clipped brushed face with corner screws. */
function Faceplate({ width, children }: { width: number; children: React.ReactNode }) {
  const { material, radius } = useTheme();
  return (
    <View
      style={{
        width,
        borderRadius: radius.xl,
        shadowColor: '#000',
        shadowOpacity: 0.55,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 16 },
        elevation: 14,
      }}>
      <View
        style={{
          borderRadius: radius.xl,
          overflow: 'hidden',
          borderTopWidth: 1,
          borderTopColor: material.bevelTopStrong,
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: material.hairline,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: material.groove,
          borderBottomWidth: 2,
          borderBottomColor: material.groove,
        }}>
        <BrushedMetal />
        <SpecularSweep width={width} />
        <View style={{ padding: 20, gap: 14 }}>{children}</View>
        {/* corner screws */}
        <View style={{ position: 'absolute', top: 9, left: 9 }}>
          <Screw size={15} angle={28} />
        </View>
        <View style={{ position: 'absolute', top: 9, right: 9 }}>
          <Screw size={15} angle={-40} />
        </View>
        <View style={{ position: 'absolute', bottom: 9, left: 9 }}>
          <Screw size={15} angle={62} />
        </View>
        <View style={{ position: 'absolute', bottom: 9, right: 9 }}>
          <Screw size={15} angle={-15} />
        </View>
      </View>
    </View>
  );
}
