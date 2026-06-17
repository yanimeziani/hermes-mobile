/**
 * QRScanner — full-screen camera modal that reads an agent pairing QR
 * (hermes://connect?url=…&token=…) and returns the decoded connection. Falls
 * back gracefully if camera permission is denied.
 */

import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Button } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { parsePairing, type PairingPayload } from '@/lib/pairing';

export function QRScanner({
  visible,
  onClose,
  onScanned,
}: {
  visible: boolean;
  onClose: () => void;
  onScanned: (payload: PairingPayload) => void;
}) {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [handled, setHandled] = useState(false);

  const handleScan = (data: string) => {
    if (handled) return;
    const payload = parsePairing(data);
    if (!payload) return;
    setHandled(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onScanned(payload);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} onShow={() => setHandled(false)}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => handleScan(data)}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: 14 }}>
            <SymbolView name="qrcode.viewfinder" size={48} tintColor="#fff" />
            <Text variant="h3" color="#fff" style={{ textAlign: 'center' }}>
              Camera access needed
            </Text>
            <Text variant="sub" color="#aaa" style={{ textAlign: 'center' }}>
              Allow the camera to scan an Hermes enrollment QR code.
            </Text>
            <Button title="Grant access" onPress={() => requestPermission()} />
          </View>
        )}

        {/* Reticle */}
        {permission?.granted ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <View
                style={{
                  width: 240,
                  height: 240,
                  borderRadius: 24,
                  borderWidth: 3,
                  borderColor: colors.accent,
                }}
              />
              <Text variant="sub" color="#fff" style={{ marginTop: 18 }}>
                Point at your Hermes QR
              </Text>
            </View>
          </View>
        ) : null}

        <Pressable
          onPress={onClose}
          style={{
            position: 'absolute',
            top: insets.top + 8,
            right: space.lg,
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: 'rgba(0,0,0,0.5)',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <SymbolView name="xmark" size={18} tintColor="#fff" fallback={<Text color="#fff">✕</Text>} />
        </Pressable>
      </View>
    </Modal>
  );
}
