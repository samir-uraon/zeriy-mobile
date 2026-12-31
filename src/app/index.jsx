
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

// Keep your existing website URL.
// For the owner portal, use: https://owner.zeriy.com
const WEBSITE_URL = "https://www.zeriy.com";
const MOBILE_LOGIN_URL = `${WEBSITE_URL}/mobile-login`;

const AUTH_CALLBACK_URL = Linking.createURL("auth/callback");

const PRIMARY_COLOR = "#6C3CE9";
const SPLASH_BACKGROUND = "#080824";

const processedCodes = new Set();
const LOCATION_TIMEOUT = 25000;

const isZeriyUrl = (url = "") => {
  try {
    const hostname = new URL(url).hostname.toLowerCase();

    return [
      "zeriy.com",
      "www.zeriy.com",
      "owner.zeriy.com",
    ].includes(hostname);
  } catch {
    return false;
  }
};

const isMapsUrl = (url = "") =>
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

  const splashTimer = useRef(null);

  const [showSplash, setShowSplash] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);

  const [authLoading, setAuthLoading] = useState(false);
  const [webViewFailed, setWebViewFailed] = useState(false);

  const [isOffline, setIsOffline] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);

  const [source, setSource] = useState({
    uri: WEBSITE_URL,
  });

  // Hide custom splash screen.
  const hideSplash = useCallback(() => {
    if (splashHidden.current) return;

    splashHidden.current = true;

    if (splashTimer.current) {
      clearTimeout(splashTimer.current);
      splashTimer.current = null;
    }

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

  // Hide native splash screen.
  useEffect(() => {
    SplashScreen.hideAsync().catch((error) => {
      console.log("Native splash hide error:", error);
    });

    // Prevent an endless custom splash if the WebView never responds.
    splashTimer.current = setTimeout(() => {
      hideSplash();
    }, 20000);

    return () => {
      if (splashTimer.current) {
        clearTimeout(splashTimer.current);
      }
    };
  }, [hideSplash]);

  const clearExchangeState = useCallback(() => {
    exchangeInProgress.current = false;
    exchangeNavigationSeen.current = false;

    if (exchangeTimer.current) {
      clearTimeout(exchangeTimer.current);
      exchangeTimer.current = null;
    }

    setAuthLoading(false);
  }, []);

  // Exchange authentication code for a website session.
  const performSessionExchange = useCallback(
    (code) => {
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
          clearExchangeState();

          Alert.alert(
            "Login failed",
            "Session exchange timed out. Please try again."
          );
        }
      }, 30000);

      setSource({
        uri: exchangeUrl,
      });
    },
    [clearExchangeState]
  );

  // Internet connection listener.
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
    } catch {
      setIsOffline(true);
    } finally {
      setCheckingConnection(false);
    }
  };

  // Handle authentication code from Expo Router.
  useEffect(() => {
    const code = routeParams?.code || routeParams?.auth_code;

    if (code) {
      performSessionExchange(String(code));
    }
  }, [
    routeParams?.code,
    routeParams?.auth_code,
    performSessionExchange,
  ]);

  // Handle authentication deep links.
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
          performSessionExchange(
            decodeURIComponent(match[1])
          );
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

  // Google login.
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

  // Native GPS.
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

      let servicesEnabled =
        await Location.hasServicesEnabledAsync();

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

      let timeoutId;

      try {
        const position = await Promise.race([
          Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          }),

          new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              reject(
                new Error(
                  "Location request timed out. Please try again."
                )
              );
            }, LOCATION_TIMEOUT);
          }),
        ]);

        sendLocationResult({
          success: true,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        });
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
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

  // Website-to-native communication.
  const handleWebViewMessage = useCallback(
    async (event) => {
      const message = event.nativeEvent.data;

      if (message === "ZERIY_GOOGLE_LOGIN") {
        handleGoogleLogin();
        return;
      }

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

  // Control navigation inside the WebView.
  const handleShouldStartLoadWithRequest = useCallback(
    (request) => {
      const { url } = request;

      if (request.isTopFrame === false) {
        return true;
      }

      if (url.includes("mobile-auth/exchange")) {
        return true;
      }

      if (!/^https?:\/\//i.test(url)) {
        if (/^(about:|data:|blob:|javascript:)/i.test(url)) {
          return true;
        }

        openExternal(url);
        return false;
      }

      if (isMapsUrl(url)) {
        openExternal(url);
        return false;
      }

      if (
        url.includes("accounts.google.com") ||
        (isZeriyUrl(url) && url.includes("/mobile-login"))
      ) {
        handleGoogleLogin();
        return false;
      }

      return true;
    },
    [handleGoogleLogin]
  );

  // Track navigation and authentication exchange.
  const handleNavigationChange = useCallback(
    (navState) => {
      setCanGoBack(navState.canGoBack);

      const url = navState.url || "";
      const isExchangeUrl = url.includes("mobile-auth/exchange");

      if (exchangeInProgress.current && isExchangeUrl) {
        exchangeNavigationSeen.current = true;
      }

      if (
        exchangeInProgress.current &&
        exchangeNavigationSeen.current &&
        isZeriyUrl(url) &&
        !isExchangeUrl
      ) {
        clearExchangeState();
      }
    },
    [clearExchangeState]
  );

  // Successful page load.
  const handleLoadEnd = useCallback(
    (event) => {
      hideSplash();
      setWebViewFailed(false);

      const url = event?.nativeEvent?.url || "";

      if (
        exchangeInProgress.current &&
        isZeriyUrl(url) &&
        !url.includes("mobile-auth/exchange")
      ) {
        clearExchangeState();
      }
    },
    [hideSplash, clearExchangeState]
  );

  const handleLoadStart = useCallback(() => {
    setWebViewFailed(false);
  }, []);

  // WebView network or loading error.
  const handleWebViewError = useCallback(
    (event) => {
      console.log("WebView error:", event.nativeEvent);

      hideSplash();
      setWebViewFailed(true);

      if (exchangeInProgress.current) {
        clearExchangeState();

        Alert.alert(
          "Login failed",
          "Unable to establish your session."
        );
      }
    },
    [hideSplash, clearExchangeState]
  );

  // HTTP error.
  const handleHttpError = useCallback(
    (event) => {
      const { url, statusCode } = event.nativeEvent;

      console.log("HTTP error:", statusCode, url);

      if (
        exchangeInProgress.current &&
        url.includes("/api/mobile-auth/exchange")
      ) {
        clearExchangeState();

        Alert.alert(
          "Authentication error",
          `Server error: ${statusCode}`
        );
      }
    },
    [clearExchangeState]
  );

  // Android hardware back button.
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

  // Notification tap navigation.
  useEffect(() => {
    const handleNotificationTap = (response) => {
      const data = response.notification.request.content.data;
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
        console.log("Notification response error:", error);
      });

    return () => subscription.remove();
  }, []);

  // Clear timers on unmount.
  useEffect(() => {
    return () => {
      if (exchangeTimer.current) {
        clearTimeout(exchangeTimer.current);
      }

      if (splashTimer.current) {
        clearTimeout(splashTimer.current);
      }
    };
  }, []);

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
        <WebView
          ref={webViewRef}

          // IMPORTANT: use state, not INITIAL_SOURCE.
          source={source}

          style={styles.webview}

          originWhitelist={["http://*", "https://*"]}

          javaScriptEnabled={true}
          domStorageEnabled={true}

          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}

          cacheEnabled={true}
          cacheMode="LOAD_DEFAULT"

          androidLayerType="hardware"
          mixedContentMode="never"

          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={true}

          allowsBackForwardNavigationGestures={true}

          onMessage={handleWebViewMessage}
          onShouldStartLoadWithRequest={
            handleShouldStartLoadWithRequest
          }
          onNavigationStateChange={handleNavigationChange}

          onLoadStart={handleLoadStart}
          onLoadEnd={handleLoadEnd}
          onError={handleWebViewError}
          onHttpError={handleHttpError}

          onRenderProcessGone={() => {
            setWebViewFailed(true);
            hideSplash();
            webViewRef.current?.reload();
          }}

          onContentProcessDidTerminate={() => {
            setWebViewFailed(true);
            hideSplash();
            webViewRef.current?.reload();
          }}
        />

        {/* Offline screen */}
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

        {/* WebView error screen */}
        {webViewFailed && !isOffline && !showSplash && (
          <View style={styles.errorScreen}>
            <Text style={styles.errorTitle}>
              Unable to load Zeriy
            </Text>

            <Text style={styles.errorDescription}>
              Something went wrong while loading the page.
              Please check your connection and try again.
            </Text>

            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => {
                setWebViewFailed(false);
                webViewRef.current?.reload();
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.retryButtonText}>
                Reload Page
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Authentication loading */}
        {authLoading && (
          <View style={styles.authLoading}>
            <ActivityIndicator
              size="large"
              color={PRIMARY_COLOR}
            />
          </View>
        )}
      </SafeAreaView>

      {/* Custom splash screen */}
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SPLASH_BACKGROUND,
  },

  safeArea: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },

  webview: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },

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

  errorScreen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SPLASH_BACKGROUND,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 30,
    zIndex: 150,
    elevation: 150,
  },

  errorTitle: {
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "800",
    marginBottom: 14,
    textAlign: "center",
  },

  errorDescription: {
    color: "#A5A3C7",
    fontSize: 15,
    lineHeight: 24,
    textAlign: "center",
    marginBottom: 30,
  },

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
