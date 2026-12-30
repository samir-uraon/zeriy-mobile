
import * as Location from "expo-location";
import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
} from "react";

import NetInfo from "@react-native-community/netinfo";

import {
  StyleSheet,
  View,
  StatusBar,
  Alert,
  BackHandler,
  Image,
  Text,
  ActivityIndicator,
  Animated,
  TouchableOpacity,
} from "react-native";

import { WebView } from "react-native-webview";
import { SafeAreaView } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { useLocalSearchParams } from "expo-router";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";

import { registerForPushNotifications } from "../../lib/notifications";

// ==========================================
// INITIAL CONFIGURATION
// ==========================================

SplashScreen.preventAutoHideAsync().catch(() => {});

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

WebBrowser.maybeCompleteAuthSession();

// ==========================================
// CONFIGURATION
// ==========================================

const WEBSITE_URL = "https://zeriy.com";
const MOBILE_LOGIN_URL = `${WEBSITE_URL}/mobile-login`;

const AUTH_CALLBACK_URL = Linking.createURL("auth/callback");

const PRIMARY_COLOR = "#6C3CE9";
const SPLASH_BACKGROUND = "#080824";

const processedCodes = new Set();

const LOCATION_TIMEOUT = 25000;

// ==========================================
// HELPER FUNCTIONS
// ==========================================

const isMapsUrl = (url) =>
  (
    /^https?:\/\/(www\.)?google\.[a-z.]+\/maps/i.test(url) ||
    /^https?:\/\/maps\.google\.[a-z.]+/i.test(url) ||
    /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(url)
  ) && !/\/maps\/embed/i.test(url);

const intentToHttps = (url) => {
  const match = url.match(/^intent:\/\/(.*?)#Intent;(.*?)$/i);

  if (!match) return null;

  const scheme =
    (match[2].match(/scheme=([^;]+)/) || [])[1] || "https";

  return `${scheme}://${match[1]}`;
};

const openExternal = async (rawUrl) => {
  let url = rawUrl;

  if (/^intent:/i.test(url)) {
    url = intentToHttps(url) || url;
  }

  try {
    await Linking.openURL(url);
  } catch (error) {
    console.log("Could not open external URL:", url, error);

    Alert.alert(
      "Unable to open",
      "No app was found to open this link."
    );
  }
};

// Safely send native results to the website.
const injectWebsiteEvent = (webView, eventName, detail) => {
  const payload = JSON.stringify(detail);

  const safeEventName = JSON.stringify(eventName);

  webView?.injectJavaScript(`
    window.dispatchEvent(
      new CustomEvent(${safeEventName}, {
        detail: ${payload}
      })
    );
    true;
  `);
};

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function HomeScreen() {
  const routeParams = useLocalSearchParams();

  const webViewRef = useRef(null);

  const fadeAnim = useRef(new Animated.Value(1)).current;
  const splashHidden = useRef(false);

  const previousOffline = useRef(false);

  const loginInProgress = useRef(false);
  const exchangeInProgress = useRef(false);
  const exchangeTimer = useRef(null);
  const exchangeNavigationSeen = useRef(false);

  const [showSplash, setShowSplash] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);

  const [authLoading, setAuthLoading] = useState(false);

  const [webViewFailed, setWebViewFailed] = useState(false);

  const [isOffline, setIsOffline] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);

  const [source, setSource] = useState({
    uri: WEBSITE_URL,
  });

  // ==========================================
  // HIDE SPLASH
  // ==========================================

  const hideSplash = useCallback(() => {
    if (splashHidden.current) return;

    splashHidden.current = true;

    Animated.timing(fadeAnim, {
      toValue: 0,
      duration: 500,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setShowSplash(false);
      }
    });
  }, [fadeAnim]);

  useEffect(() => {
    SplashScreen.hideAsync().catch((error) => {
      console.log("Native splash hide error:", error);
    });
  }, []);

  // ==========================================
  // SESSION EXCHANGE
  // ==========================================

  const performSessionExchange = useCallback((code) => {
    if (!code || processedCodes.has(code)) return;

    processedCodes.add(code);

    exchangeInProgress.current = true;
    exchangeNavigationSeen.current = false;

    setAuthLoading(true);

    const exchangeUrl =
      `${WEBSITE_URL}/api/mobile-auth/exchange?code=` +
      encodeURIComponent(code);

    if (exchangeTimer.current) {
      clearTimeout(exchangeTimer.current);
    }

    exchangeTimer.current = setTimeout(() => {
      if (exchangeInProgress.current) {
        exchangeInProgress.current = false;
        exchangeNavigationSeen.current = false;

        exchangeTimer.current = null;

        setAuthLoading(false);

        Alert.alert(
          "Login failed",
          "Session exchange timed out. Please try again."
        );
      }
    }, 30000);

    setSource({
      uri: exchangeUrl,
    });
  }, []);

  // ==========================================
  // INTERNET CONNECTION
  // ==========================================

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const offline =
        state.isConnected === false ||
        state.isInternetReachable === false;

      setIsOffline(offline);

      if (previousOffline.current && !offline) {
        setWebViewFailed(false);

        setTimeout(() => {
          webViewRef.current?.reload();
        }, 300);
      }

      previousOffline.current = offline;
    });

    return () => unsubscribe();
  }, []);

  // ==========================================
  // RETRY CONNECTION
  // ==========================================

  const handleRetryConnection = async () => {
    if (checkingConnection) return;

    setCheckingConnection(true);

    try {
      const state = await NetInfo.fetch();

      const offline =
        state.isConnected === false ||
        state.isInternetReachable === false;

      setIsOffline(offline);

      if (!offline) {
        setWebViewFailed(false);
        webViewRef.current?.reload();
      } else {
        Alert.alert(
          "No Internet",
          "Please check your Wi-Fi or mobile data and try again."
        );
      }
    } catch (error) {
      setIsOffline(true);
    } finally {
      setCheckingConnection(false);
    }
  };

  // ==========================================
  // ROUTE PARAMETERS
  // ==========================================

  useEffect(() => {
    const code = routeParams?.code || routeParams?.auth_code;

    if (code) {
      performSessionExchange(String(code));
    }
  }, [routeParams?.code, routeParams?.auth_code, performSessionExchange]);

  // ==========================================
  // DEEP LINKS
  // ==========================================

  useEffect(() => {
    const handleUrlEvent = (event) => {
      if (!event?.url) return;

      try {
        const parsed = Linking.parse(event.url);

        const code =
          parsed.queryParams?.code ||
          parsed.queryParams?.auth_code;

        if (code) {
          performSessionExchange(String(code));
          return;
        }
      } catch (error) {
        console.log("Deep link parse error:", error);
      }

      const match = event.url.match(
        /[?&](?:code|auth_code)=([^&]+)/
      );

      if (match?.[1]) {
        try {
          performSessionExchange(decodeURIComponent(match[1]));
        } catch {
          console.log("Invalid authentication code.");
        }
      }
    };

    const subscription = Linking.addEventListener(
      "url",
      handleUrlEvent
    );

    Linking.getInitialURL()
      .then((url) => {
        if (url) handleUrlEvent({ url });
      })
      .catch((error) => {
        console.log("Initial URL error:", error);
      });

    return () => subscription.remove();
  }, [performSessionExchange]);

  // ==========================================
  // GOOGLE LOGIN
  // ==========================================

  const handleGoogleLogin = useCallback(async () => {
    if (
      loginInProgress.current ||
      exchangeInProgress.current
    ) {
      return;
    }

    loginInProgress.current = true;
    setAuthLoading(true);

    try {
      const result = await WebBrowser.openAuthSessionAsync(
        MOBILE_LOGIN_URL,
        AUTH_CALLBACK_URL
      );

      if (result.type === "success" && result.url) {
        let code = null;

        try {
          const parsed = Linking.parse(result.url);

          code =
            parsed.queryParams?.code ||
            parsed.queryParams?.auth_code;
        } catch (error) {
          console.log("Login URL parse error:", error);
        }

        if (!code) {
          const match = result.url.match(
            /[?&](?:code|auth_code)=([^&]+)/
          );

          if (match?.[1]) {
            code = decodeURIComponent(match[1]);
          }
        }

        if (code) {
          performSessionExchange(String(code));
        } else {
          setAuthLoading(false);

          Alert.alert(
            "Login failed",
            "Authentication code was not received."
          );
        }
      } else {
        setAuthLoading(false);
      }
    } catch (error) {
      console.error("Google login error:", error);

      if (!exchangeInProgress.current) {
        setAuthLoading(false);

        Alert.alert(
          "Login failed",
          error.message || "Unable to login."
        );
      }
    } finally {
      loginInProgress.current = false;
    }
  }, [performSessionExchange]);

  // ==========================================
  // GPS LOCATION HANDLER
  // ==========================================

  const getNativeLocation = useCallback(async (requestId) => {
    const sendLocationResult = (result) => {
      injectWebsiteEvent(
        webViewRef.current,
        "zeriy:native-location",
        {
          requestId,
          ...result,
        }
      );
    };

    try {
      // STEP 1: CHECK LOCATION PERMISSION

      let permission =
        await Location.getForegroundPermissionsAsync();

      if (permission.status !== "granted") {
        permission =
          await Location.requestForegroundPermissionsAsync();
      }

      if (permission.status !== "granted") {
        throw new Error(
          "Location permission denied. Please allow location access in your phone settings."
        );
      }

      // STEP 2: CHECK GPS SERVICES

      let servicesEnabled =
        await Location.hasServicesEnabledAsync();

      // STEP 3: ASK ANDROID TO ENABLE LOCATION SERVICES

      if (!servicesEnabled) {
        try {
          await Location.enableNetworkProviderAsync();
        } catch (error) {
          console.log(
            "Location services prompt cancelled:",
            error
          );
        }

        servicesEnabled =
          await Location.hasServicesEnabledAsync();
      }

      if (!servicesEnabled) {
        throw new Error(
          "GPS is turned off. Please enable Location Services on your phone."
        );
      }

      // STEP 4: GET CURRENT LOCATION

      const position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        }),

        new Promise((_, reject) => {
          setTimeout(() => {
            reject(
              new Error(
                "Location request timed out. Please try again."
              )
            );
          }, LOCATION_TIMEOUT);
        }),
      ]);

      // STEP 5: RETURN LOCATION TO WEBSITE

      sendLocationResult({
        success: true,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        timestamp: position.timestamp,
      });

    } catch (error) {
      console.error("Native GPS error:", error);

      sendLocationResult({
        success: false,
        error:
          error.message ||
          "Unable to get current location.",
      });
    }
  }, []);

  // ==========================================
  // WEBSITE MESSAGE HANDLER
  // ==========================================

  const handleWebViewMessage = useCallback(
    async (event) => {
      const message = event.nativeEvent.data;

      // GOOGLE LOGIN

      if (message === "ZERIY_GOOGLE_LOGIN") {
        handleGoogleLogin();
        return;
      }

      // NATIVE PUSH NOTIFICATION

      if (message === "ZERIY_REGISTER_PUSH") {
        try {
          const token = await registerForPushNotifications();

          if (!token) {
            throw new Error(
              "Unable to generate Expo push token."
            );
          }

          injectWebsiteEvent(
            webViewRef.current,
            "ZERIY_PUSH_TOKEN",
            token
          );

        } catch (error) {
          console.error("Native push error:", error);

          injectWebsiteEvent(
            webViewRef.current,
            "ZERIY_PUSH_ERROR",
            error.message || "Push registration failed"
          );
        }

        return;
      }

      // GPS LOCATION REQUEST

      let payload;

      try {
        payload = JSON.parse(message);
      } catch {
        return;
      }

      if (payload?.type !== "ZERIY_GET_CURRENT_LOCATION") {
        return;
      }

      await getNativeLocation(payload.requestId);
    },
    [handleGoogleLogin, getNativeLocation]
  );

  // ==========================================
  // WEBVIEW NAVIGATION
  // ==========================================

  const handleShouldStartLoadWithRequest = useCallback(
    (request) => {
      const { url } = request;

      if (request.isTopFrame === false) {
        return true;
      }

      // Allow authentication exchange.

      if (url.includes("mobile-auth/exchange")) {
        return true;
      }

      // Handle non-web links.

      if (!/^https?:\/\//i.test(url)) {
        if (/^(about:|data:|blob:|javascript:)/i.test(url)) {
          return true;
        }

        openExternal(url);
        return false;
      }

      // Google Maps.

      if (isMapsUrl(url)) {
        openExternal(url);
        return false;
      }

      // Google OAuth.

      if (
        url.includes("accounts.google.com") ||
        (
          url.startsWith(WEBSITE_URL) &&
          url.includes("/mobile-login")
        )
      ) {
        handleGoogleLogin();
        return false;
      }

      return true;
    },
    [handleGoogleLogin]
  );

  // ==========================================
  // NAVIGATION STATE
  // ==========================================

  const handleNavigationChange = useCallback((navState) => {
    setCanGoBack(navState.canGoBack);

    const url = navState.url || "";

    const isExchangeUrl = url.includes(
      "mobile-auth/exchange"
    );

    if (
      exchangeInProgress.current &&
      isExchangeUrl
    ) {
      exchangeNavigationSeen.current = true;
    }

    if (
      exchangeInProgress.current &&
      exchangeNavigationSeen.current &&
      url.startsWith(WEBSITE_URL) &&
      !isExchangeUrl
    ) {
      exchangeInProgress.current = false;
      exchangeNavigationSeen.current = false;

      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
        exchangeTimer.current = null;
      }

      setAuthLoading(false);
    }
  }, []);

  // ==========================================
  // WEBVIEW LOAD END
  // ==========================================

  const handleLoadEnd = useCallback(() => {
    hideSplash();
    setWebViewFailed(false);
  }, [hideSplash]);

  // ==========================================
  // WEBVIEW ERROR
  // ==========================================

  const handleWebViewError = useCallback(
    (event) => {
      console.log(
        "WebView error:",
        event.nativeEvent
      );

      hideSplash();
      setWebViewFailed(true);

      if (exchangeInProgress.current) {
        exchangeInProgress.current = false;
        exchangeNavigationSeen.current = false;

        if (exchangeTimer.current) {
          clearTimeout(exchangeTimer.current);
          exchangeTimer.current = null;
        }

        setAuthLoading(false);

        Alert.alert(
          "Login failed",
          "Unable to establish your session."
        );
      }
    },
    [hideSplash]
  );

  // ==========================================
  // HTTP ERROR
  // ==========================================

  const handleHttpError = useCallback((event) => {
    const { url, statusCode } = event.nativeEvent;

    console.log(
      "HTTP error:",
      statusCode,
      url
    );

    if (
      exchangeInProgress.current &&
      url.includes("/api/mobile-auth/exchange")
    ) {
      exchangeInProgress.current = false;
      exchangeNavigationSeen.current = false;

      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
        exchangeTimer.current = null;
      }

      setAuthLoading(false);

      Alert.alert(
        "Authentication error",
        `Server error: ${statusCode}`
      );
    }
  }, []);

  // ==========================================
  // ANDROID BACK BUTTON
  // ==========================================

  useEffect(() => {
    const backAction = () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }

      return false;
    };

    const handler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );

    return () => handler.remove();
  }, [canGoBack]);

  // ==========================================
  // PUSH NOTIFICATION TAP HANDLING
  // ==========================================

  useEffect(() => {
    const handleNotificationTap = (response) => {
      const data =
        response.notification.request.content.data;

      const notificationUrl = data?.url;

      if (
        typeof notificationUrl !== "string" ||
        !notificationUrl.startsWith("/") ||
        notificationUrl.startsWith("//")
      ) {
        return;
      }

      setSource({
        uri: `${WEBSITE_URL}${notificationUrl}`,
      });
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(
        handleNotificationTap
      );

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          handleNotificationTap(response);
        }
      })
      .catch((error) => {
        console.log(
          "Notification response error:",
          error
        );
      });

    return () => subscription.remove();
  }, []);

  // ==========================================
  // CLEANUP
  // ==========================================

  useEffect(() => {
    return () => {
      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
      }
    };
  }, []);

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <View style={styles.container}>
      <StatusBar
        backgroundColor={SPLASH_BACKGROUND}
        barStyle="light-content"
        translucent={false}
      />

      <SafeAreaView
        style={styles.safeArea}
        edges={["top"]}
      >
        {/* MAIN WEBSITE WEBVIEW */}

        <WebView
          ref={webViewRef}
          source={source}
          style={styles.webview}

          javaScriptEnabled
          domStorageEnabled

          sharedCookiesEnabled
          thirdPartyCookiesEnabled

          allowsBackForwardNavigationGestures
          setSupportMultipleWindows={false}

          originWhitelist={["*"]}
          mixedContentMode="never"
          cacheEnabled

          onMessage={handleWebViewMessage}

          onShouldStartLoadWithRequest={
            handleShouldStartLoadWithRequest
          }

          onNavigationStateChange={
            handleNavigationChange
          }

          onLoadEnd={handleLoadEnd}
          onError={handleWebViewError}
          onHttpError={handleHttpError}

          geolocationEnabled
        />

        {/* OFFLINE SCREEN */}

        {isOffline && !showSplash && (
          <View style={styles.offlineScreen}>
            <View style={styles.offlineContent}>
              <View style={styles.offlineIconCircle}>
                <Text style={styles.offlineIcon}>⌁</Text>
                <Text style={styles.offlineCross}>×</Text>
              </View>

              <Text style={styles.offlineTitle}>
                You're Offline
              </Text>

              <Text style={styles.offlineDescription}>
                Oops! It looks like your internet connection
                is unavailable. Please check your connection
                and try again.
              </Text>

              <TouchableOpacity
                style={[
                  styles.retryButton,
                  checkingConnection && { opacity: 0.7 },
                ]}
                onPress={handleRetryConnection}
                disabled={checkingConnection}
                activeOpacity={0.8}
              >
                {checkingConnection ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.retryButtonText}>
                    Retry Connection
                  </Text>
                )}
              </TouchableOpacity>

              <Text style={styles.offlineFooter}>
                ZERIY
              </Text>

              <Text style={styles.offlineTagline}>
                Made Simpler & Much Faster
              </Text>
            </View>
          </View>
        )}

        {/* AUTH LOADING */}

        {authLoading && (
          <View style={styles.authLoading}>
            <ActivityIndicator
              size="large"
              color={PRIMARY_COLOR}
            />
          </View>
        )}
      </SafeAreaView>

      {/* CUSTOM SPLASH SCREEN */}

      {showSplash && (
        <Animated.View
          style={[
            styles.splashScreen,
            {
              opacity: fadeAnim,
            },
          ]}
        >
          <Image
            source={require("@/assets/images/icon.png")}
            style={styles.logo}
            resizeMode="contain"
          />

          <Text style={styles.splashBrand}>
            ZERIY
          </Text>

          <Text style={styles.tagline}>
            Made Simpler & Much Faster
          </Text>

          <ActivityIndicator
            size="small"
            color="#FFFFFF"
            style={styles.splashLoader}
          />
        </Animated.View>
      )}
    </View>
  );
}

// ==========================================
// STYLES
// ==========================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SPLASH_BACKGROUND,
  },

  safeArea: {
    flex: 1,
    backgroundColor: PRIMARY_COLOR,
  },

  webview: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },

  // SPLASH SCREEN

  splashScreen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SPLASH_BACKGROUND,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
    elevation: 9999,
  },

  logo: {
    width: 180,
    height: 180,
    borderRadius: 40,
    marginBottom: 12,
  },

  splashBrand: {
    fontSize: 27,
    fontWeight: "900",
    color: "#FFFFFF",
    letterSpacing: 4,
    marginBottom: 8,
  },

  tagline: {
    fontSize: 15,
    fontWeight: "600",
    color: "#A5A3C7",
    letterSpacing: 0.8,
    textAlign: "center",
  },

  splashLoader: {
    marginTop: 30,
  },

  // OFFLINE SCREEN

  offlineScreen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SPLASH_BACKGROUND,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 30,
    zIndex: 100,
    elevation: 100,
  },

  offlineContent: {
    width: "100%",
    alignItems: "center",
  },

  offlineIconCircle: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: "#19153D",
    borderWidth: 1,
    borderColor: "#39306C",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 30,
  },

  offlineIcon: {
    fontSize: 65,
    color: "#A78BFA",
    fontWeight: "bold",
  },

  offlineCross: {
    position: "absolute",
    right: 23,
    top: 20,
    color: "#FF6B6B",
    fontSize: 28,
    fontWeight: "bold",
  },

  offlineTitle: {
    color: "#FFFFFF",
    fontSize: 28,
    fontWeight: "800",
    marginBottom: 14,
  },

  offlineDescription: {
    color: "#A5A3C7",
    fontSize: 15,
    lineHeight: 24,
    textAlign: "center",
    marginBottom: 32,
  },

  retryButton: {
    width: "100%",
    height: 54,
    backgroundColor: PRIMARY_COLOR,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
  },

  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700",
  },

  offlineFooter: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "800",
    letterSpacing: 2,
    marginTop: 45,
  },

  offlineTagline: {
    color: "#777393",
    fontSize: 11,
    marginTop: 8,
  },

  // AUTH LOADING

  authLoading: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(8, 8, 36, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 200,
    elevation: 200,
  },
});
