import { createNavigationContainerRef, NavigationContainer, DarkTheme } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useState, useEffect, useRef, useCallback } from "react";
import { AppState } from "react-native";
import useAuth from "../../hooks/useAuth";
import BotttomNav from "./BotttomNav";
import Login from "../../app/screens/Login";
import SeriesOverview from "../../app/screens/SeriesOverview";
import ReadBook from "../../app/screens/ReadBook";
import AudioRdr from "../../app/screens/AudioRdr";
import Subscription from "../../app/screens/Subscription";
import BackNav from "./BackNav";
import RecentReads from "../../app/screens/history/RecentReads";
import LikedContent from "../../app/screens/history/LikedContent";
import TrendingBooks from "../../app/screens/TrendingBooks"; 
import AllSeries from "../../app/screens/AllSeries";
import About from "../../app/screens/About";
import SplashScreen from "../../app/screens/Splash";
import DailyRewards from "../../app/screens/DailyRewards";
import SubCategoryOverview from "../../app/screens/SubCategoryOverview";
import ProfileCreation from "../../app/screens/ProfileCreation"; 
import SearchScreen from "../../app/screens/SearchScreen"; 
import SettingsScreen from "../../app/screens/SettingsScreen"; 
import AccountInfoScreen from "../../app/screens/AccountInfoScreen";
import PreferencesScreen from "../../app/screens/PreferencesScreen";
import ReferralCodeScreen from "../../app/screens/ReferralCodeScreen";
import ReferAndEarnScreen from "../../app/screens/ReferAndEarnScreen"; 
import { useUser } from "../../hooks/useUser";
import { useToast } from "../../hooks/useToast";
import { useNetworkStatus } from "../../hooks/useNetwork";
import { configureApiInterceptor } from "../../lib/api";
import { ISubCategory } from "../../types/Category";
import {
  checkAppVersion,
  snoozeOptionalUpdate,
  VersionInfo,
} from "../../lib/versionCheck";
import { checkAndFetchOtaUpdate } from "../../lib/otaUpdates";
import ForceUpdateModal from "../props/ForceUpdateModal";
import SeriesGateSheet from "../props/SeriesGateSheet";
import {
  flushPendingNotificationNavigation,
  registerForPushNotificationsAsync,
  setupNotificationListeners,
} from "../../lib/notifications";
import { initPreferences } from "../../lib/preferences";
import { ErrorBoundary } from "../props/ErrorBoundary";
import { setAnalyticsUser, trackEvent, trackScreenView } from "../../lib/analytics";
import { userHasCoreProfile } from "../../lib/onboarding";

export type RootStackParamList = {
  Tabs: undefined;
  SeriesOverview: {
    seriesId: string;
    cover?: string;
    title?: string;
    author?: string;
    type?: string;
  };
  Login: undefined;
  ReadBook: { bookId: string; initialBookData?: any; showQnaRequirementToast?: boolean };
  AudioRdr: { bookId: string; initialBookData?: any; showQnaRequirementToast?: boolean };
  Subscription: undefined;
  About: undefined;
  RecentReads: undefined;
  Splash: undefined;
  TrendingBooks: undefined;
  AllSeries: undefined;
  LikedContent: undefined;
  DailyRewards: undefined;
  ProfileCreation: { initialStep?: number; resumeTier2?: boolean } | undefined; 
  Settings: undefined; 
  AccountInfo: undefined;
  Preferences: undefined;
  ReferralCodeScreen?: { isTestMode?: boolean; isModal?: boolean };
  ReferAndEarn: undefined;
  SubCategoryOverview: {
    subCategoryId: string;
    categoryId?: string;
    categoryName?: string;
    subCategory?: ISubCategory;
  };
  SearchScreen?: { initialQuery?: string };
};

export const navigationRef = createNavigationContainerRef();

const Stack = createNativeStackNavigator<RootStackParamList>();

const navTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: "#090314",
    card: "rgb(12, 7, 26)",
  },
};

const withErrorBoundary = <P extends object>(Component: React.ComponentType<P>) =>
  function WrappedWithErrorBoundary(props: P) {
    return (
      <ErrorBoundary>
        <Component {...props} />
      </ErrorBoundary>
    );
  };

const SafeSeriesOverview = withErrorBoundary(SeriesOverview);
const SafeReadBook = withErrorBoundary(ReadBook);
const SafeAudioRdr = withErrorBoundary(AudioRdr);
const SafeRecentReads = withErrorBoundary(RecentReads);
const SafeLikedContent = withErrorBoundary(LikedContent);
const SafeTrendingBooks = withErrorBoundary(TrendingBooks);

export default function MainNavigation() {
  const { isLoggedIn, isLoading } = useAuth();
  const { user, loadingUser } = useUser();
  const routeNameRef = useRef<string | undefined>(undefined);
  const [initialPage, setInitialPage] =
    useState<keyof RootStackParamList>("Splash");

  useEffect(() => {
    setAnalyticsUser(user || null);
  }, [user?._id, user?.subscription?.plan, user?.profileLevel]);

  useEffect(() => {
    if (!isLoading) {
      if (!isLoggedIn) {
        setInitialPage("Login");
      } else if (!loadingUser) {
        if (userHasCoreProfile(user)) {
          setInitialPage("Tabs");
        } else {
          setInitialPage("ProfileCreation");
        }
      }
      const timer = setTimeout(() => {
        flushPendingNotificationNavigation();
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [isLoggedIn, isLoading, loadingUser, user]);

  const { showToast } = useToast();
  const { isConnected } = useNetworkStatus();
  const [forceUpdateActive, setForceUpdateActive] = useState(false);
  const [optionalUpdateActive, setOptionalUpdateActive] = useState(false);
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);

  const runVersionCheck = useCallback(async () => {
    const result = await checkAppVersion();
    if (result.shouldForceUpdate) {
      setVersionInfo(result.versionInfo);
      setOptionalUpdateActive(false);
      setForceUpdateActive(true);
    } else if (result.shouldShowOptionalUpdate) {
      setVersionInfo(result.versionInfo);
      setOptionalUpdateActive(true);
    }

    // Background OTA check (prod-only, 30-min cooldown, never interrupts active reading)
    void checkAndFetchOtaUpdate().then(({ downloaded }) => {
      if (downloaded) {
        showToast({
          title: "Update ready — restart app anytime to apply",
        });
      }
    });
  }, [showToast]);

  useEffect(() => {
    void trackEvent("app_open");
    registerForPushNotificationsAsync();
    const cleanup = setupNotificationListeners();
    return () => cleanup();
  }, []);

  useEffect(() => {
    void runVersionCheck();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void runVersionCheck();
      }
    });
    return () => sub.remove();
  }, [runVersionCheck]);

  useEffect(() => {
    configureApiInterceptor(Boolean(isConnected), () => {
      showToast({ title: "This function is not available offline" });
    });
  }, [isConnected, showToast]);

  return (
    <ErrorBoundary>
      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        onReady={() => {
          const currentRoute = (navigationRef.getCurrentRoute() as any)?.name;
          routeNameRef.current = currentRoute;
          if (currentRoute) {
            trackScreenView(currentRoute);
          }
          flushPendingNotificationNavigation();
        }}
        onStateChange={() => {
          const currentRoute = (navigationRef.getCurrentRoute() as any)?.name;
          if (currentRoute && routeNameRef.current !== currentRoute) {
            routeNameRef.current = currentRoute;
            trackScreenView(currentRoute);
          }
        }}
      >
        <Stack.Navigator
          initialRouteName={initialPage}
          screenOptions={({ navigation }: any) => ({
            contentStyle: {
              backgroundColor: "#090314",
            },
            animation: "slide_from_right",
            headerShown: true,
            header: () => (
              <BackNav
                onBackPress={() => navigation?.goBack()}
                onSubscriptionPress={() => navigation?.navigate("Subscription")}
              />
            ),
          })}>
          <Stack.Screen
            name="Tabs"
            component={BotttomNav}
            options={{ headerShown: false }}
          />

          <Stack.Screen
            name="Login"
            component={Login}
            options={{ headerShown: false }}
          />

          <Stack.Screen 
            name="SeriesOverview" 
            component={SafeSeriesOverview} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen
            name="ReadBook"
            component={SafeReadBook}
            options={{ headerShown: false }}
          />
          
          <Stack.Screen
            name="AudioRdr"
            component={SafeAudioRdr}
            options={{
              animation: "slide_from_bottom",
            }}
          />

          <Stack.Screen
            name="RecentReads"
            component={SafeRecentReads}
          />

          <Stack.Screen
            name="LikedContent"
            component={SafeLikedContent}
          />

          <Stack.Screen
            name="About"
            component={About}
          />

          <Stack.Screen 
            name="TrendingBooks" 
            component={SafeTrendingBooks} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen 
            name="AllSeries" 
            component={AllSeries} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen
            name="Splash"
            component={SplashScreen}
          />

          <Stack.Screen 
            name="Subscription" 
            component={Subscription} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen 
            name="DailyRewards" 
            component={DailyRewards} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen 
            name="ProfileCreation" 
            component={ProfileCreation} 
            options={{ headerShown: false }} 
          />

          <Stack.Screen 
            name="SubCategoryOverview"
            component={SubCategoryOverview}
          />

          <Stack.Screen 
            name="SearchScreen"
            component={SearchScreen}
            options={{
              headerShown: false,
            }}
          />

          <Stack.Screen 
            name="Settings"
            component={SettingsScreen}
            options={{
              headerShown: false,
            }}
          />

          <Stack.Screen 
            name="AccountInfo"
            component={AccountInfoScreen}
            options={{
              headerShown: false,
            }}
          />

          <Stack.Screen 
            name="Preferences"
            component={PreferencesScreen}
            options={{
              headerShown: false,
            }}
          />

          <Stack.Screen 
            name="ReferralCodeScreen"
            component={ReferralCodeScreen}
            options={{
              headerShown: false,
              presentation: "fullScreenModal",
              animation: "slide_from_bottom",
              animationDuration: 240,
            }}
          />

          <Stack.Screen 
            name="ReferAndEarn"
            component={ReferAndEarnScreen}
            options={{
              headerShown: false,
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>

      {/* Force / Optional Update Gate Modal */}
      <ForceUpdateModal
        visible={forceUpdateActive || optionalUpdateActive}
        versionInfo={versionInfo}
        isOptional={!forceUpdateActive && optionalUpdateActive}
        onClose={() => {
          if (!forceUpdateActive && optionalUpdateActive) {
            setOptionalUpdateActive(false);
            if (versionInfo?.latestVersion) {
              void snoozeOptionalUpdate(versionInfo.latestVersion);
            }
          }
        }}
      />

      {/* Series Membership Access Gate Sheet */}
      <SeriesGateSheet />
    </ErrorBoundary>
  );
}
