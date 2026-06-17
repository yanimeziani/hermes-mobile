/**
 * First-use tutorial — lean implementation of docs/onboarding/mobile-onboarding.md.
 * Four steps, skippable at every point, runs once (flag in lib/firstRun.ts):
 *   1 Welcome  ·  2 Approval before action  ·  3 Pick your assistant (templates)
 *   4 Connect (hand off to /connect — paste agent URL + token, or scan a QR).
 */

import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

import { Text, Surface, Button, Divider } from '@/components/ui';
import { Logo } from '@/components/Logo';
import { useTheme } from '@/theme/ThemeProvider';
import { AGENT_TEMPLATES, type TemplateId } from '@/lib/agentTemplates';
import { markOnboardingSeen, savePreferredTemplate } from '@/lib/firstRun';
import { PERSONAS } from '@/lib/personas';

const STEPS = 4;

export default function OnboardingScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [template, setTemplate] = useState<TemplateId>('personal');

  // Onboarding is complete the moment the user leaves the tour — mark it seen +
  // persist their template pick before we navigate away (skip or connect).
  const complete = async () => {
    await markOnboardingSeen().catch(() => {});
    await savePreferredTemplate(template).catch(() => {});
  };

  // Skip from any step: mark complete, then back out of the tour.
  const skip = async () => {
    await complete();
    router.back();
  };

  // Primary CTA on the last step: mark complete, then hand off to the self-host
  // connect screen where the user pastes their agent URL + token, or scans a QR.
  const goConnect = async () => {
    Haptics.selectionAsync().catch(() => {});
    await complete();
    router.replace('/connect');
  };

  const next = () => {
    Haptics.selectionAsync().catch(() => {});
    setStep((s) => Math.min(s + 1, STEPS - 1));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 24,
          paddingHorizontal: space.lg,
          paddingBottom: insets.bottom + 24,
          maxWidth: 560,
          width: '100%',
          alignSelf: 'center',
          gap: 16,
          flexGrow: 1,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {Array.from({ length: STEPS }, (_, i) => (
              <View
                key={i}
                style={{
                  width: i === step ? 22 : 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: i <= step ? colors.primary : colors.surfaceSunken,
                }}
              />
            ))}
          </View>
          <View style={{ flex: 1 }} />
          <Pressable onPress={skip} hitSlop={10}>
            <Text variant="callout" color={colors.textSecondary}>
              Skip
            </Text>
          </Pressable>
        </View>

        {step === 0 ? (
          <View style={{ gap: 14, flex: 1, justifyContent: 'center' }}>
            <Logo size={56} />
            <Text variant="title" style={{ fontSize: 30 }}>
              An open control deck for your own agent.
            </Text>
            <Text variant="body" color={colors.textSecondary}>
              Hermes Mobile is an open-source client for the Hermes agent you run
              yourself — on your desktop or your own VPS. No cloud account, no
              middleman: your agent, your machine. This tour takes a minute, and
              you can skip it anytime.
            </Text>
            <Button title="Begin" onPress={next} />
          </View>
        ) : null}

        {step === 1 ? (
          <View style={{ gap: 14, flex: 1, justifyContent: 'center' }}>
            <Text variant="title" style={{ fontSize: 26 }}>
              Approval before action
            </Text>
            <Text variant="body" color={colors.textSecondary}>
              Reading and organizing happen on their own. Anything that spends
              money, sends a message, or commits you to something arrives as a
              card like this — and waits.
            </Text>
            <Surface bordered style={{ padding: 16, gap: 10 }}>
              <Text variant="callout" weight="semibold">
                Send invoice draft to Atelier Nord?
              </Text>
              <Text variant="caption" dim>
                $480 · drafted from Thursday&apos;s appointment · nothing sends
                until you approve.
              </Text>
              <Divider />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button title="Deny" kind="tonal" size="sm" onPress={next} />
                <Button title="Approve" size="sm" onPress={next} />
              </View>
            </Surface>
            <Text variant="caption" color={colors.textTertiary}>
              Either answer works here — that&apos;s the point. You stay in control.
            </Text>
          </View>
        ) : null}

        {step === 2 ? (
          <View style={{ gap: 12, flex: 1 }}>
            <Text variant="title" style={{ fontSize: 26 }}>
              Pick your assistant
            </Text>
            <Text variant="body" color={colors.textSecondary}>
              Each one comes set up for its job — skills, connections and rules
              included. You can change everything later.
            </Text>
            {AGENT_TEMPLATES.map((t) => {
              const active = t.id === template;
              const tint = PERSONAS[t.persona]?.tint ?? colors.primary;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setTemplate(t.id);
                  }}>
                  <Surface
                    bordered
                    style={{
                      padding: 14,
                      gap: 6,
                      borderColor: active ? tint : colors.border,
                      borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tint }} />
                      <Text variant="callout" weight="semibold">
                        {t.label}
                      </Text>
                    </View>
                    <Text variant="caption" dim>
                      {t.tagline}
                    </Text>
                    {active ? (
                      <>
                        <Divider />
                        <Text variant="caption" color={colors.textSecondary}>
                          Try: {t.exampleChats.map((c) => `“${c.title}”`).join(' · ')}
                        </Text>
                        {t.trust.parentControls ? (
                          <Text variant="caption" color={colors.textSecondary}>
                            Parent controls on: you approve every connection and
                            see everything the agent does for your family.
                          </Text>
                        ) : null}
                      </>
                    ) : null}
                  </Surface>
                </Pressable>
              );
            })}
            <Button title="Continue" onPress={next} />
          </View>
        ) : null}

        {step === 3 ? (
          <View style={{ gap: 14, flex: 1, justifyContent: 'center' }}>
            <Text variant="title" style={{ fontSize: 26 }}>
              Connect to your agent
            </Text>
            <Text variant="body" color={colors.textSecondary}>
              You&apos;re self-hosting, so the last step is to point this app at
              your running Hermes agent. On the next screen, paste your agent&apos;s
              URL and access token — or scan the pairing QR code your agent shows.
            </Text>
            <Button title="Connect to your agent" onPress={goConnect} />
            <Pressable onPress={skip} style={{ alignSelf: 'center', padding: 8 }}>
              <Text variant="callout" color={colors.textSecondary}>
                Just looking for now
              </Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
