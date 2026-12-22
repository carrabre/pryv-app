import { StyleSheet, Text, View } from 'react-native';

// Development builds with EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT: a fixed banner that no toast or
// screen can replace (docs/SEALED_INFERENCE.md, "Local testing").
export function TestAttestationBanner() {
  return (
    <View pointerEvents="none" accessibilityRole="alert" style={styles.banner}>
      <Text style={styles.text}>TEST attestation root in use. This development build does not verify a real enclave.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingVertical: 6, paddingHorizontal: 12, backgroundColor: '#B42318' },
  text: { color: '#FFFFFF', fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
