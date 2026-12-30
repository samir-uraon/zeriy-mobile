import React, { useEffect, useRef } from "react";
import { View, Text, ActivityIndicator, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";

export default function AuthCallbackScreen() {
  const params = useLocalSearchParams();
  const router = useRouter();
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    try {
      WebBrowser.maybeCompleteAuthSession();
    } catch {
      // ignore
    }

    const rawCode = params.code || params.auth_code;
    const code = Array.isArray(rawCode) ? rawCode[0] : rawCode;

    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace({
      pathname: "/",
      params: code ? { code: String(code) } : {},
    });
  }, [params, router]);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#6C3CE9" />
      <Text style={styles.text}>Completing your Zeriy login...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#080824",
    justifyContent: "center",
    alignItems: "center",
  },
  text: {
    color: "#FFFFFF",
    marginTop: 12,
    fontSize: 15,
    fontWeight: "600",
  },
});