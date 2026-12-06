import { useState, useRef, useCallback, useEffect } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import * as ScreenCapture from "expo-screen-capture";
import { canUserAccessChapter, getEntitlementState } from "../../lib/entitlements";

const formatPopupExpiryDate = (dateInput?: string | Date | number | null): string => {
  const d = dateInput ? new Date(dateInput) : new Date();
  const validDate = isNaN(d.getTime()) ? new Date() : d;
  const datePart = validDate.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timePart = validDate.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
};

// Track active protected reader instances so `navigation.replace` unmount doesn't race and disable protection
let activeProtectedReaders = 0;

interface UseReaderEntitlementsParams {
  user: any;
  book: any;
  initialBookParam: any;
  navigation: any;
  showToast: (opts: { title: string }) => void;
  onBeforeBlockEject: () => void;
}

export const useReaderEntitlements = ({
  user,
  book,
  initialBookParam,
  navigation,
  showToast,
  onBeforeBlockEject,
}: UseReaderEntitlementsParams) => {
  const initialAllowed = (() => {
    const targetBook = book || initialBookParam;
    if (!targetBook) return true;
    return canUserAccessChapter(user, targetBook.for, Date.now()).allowed;
  })();

  const [isAccessBlocked, setIsAccessBlocked] = useState<boolean>(!initialAllowed);
  const [showBlockPopup, setShowBlockPopup] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<number>(5);
  const [expiredPlanLabel, setExpiredPlanLabel] = useState<string>("Standard");
  const [expiredDateTimeStr, setExpiredDateTimeStr] = useState<string>("");

  const blockTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const preciseExpiryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasAuthorizedInSessionRef = useRef<boolean>(initialAllowed);
  const hasEjectedRef = useRef<boolean>(false);

  const clearAllSecurityTimers = useCallback(() => {
    if (blockTimerRef.current) {
      clearInterval(blockTimerRef.current);
      blockTimerRef.current = null;
    }
    if (preciseExpiryTimeoutRef.current) {
      clearTimeout(preciseExpiryTimeoutRef.current);
      preciseExpiryTimeoutRef.current = null;
    }
  }, []);

  const handleSecureEject = useCallback(() => {
    if (hasEjectedRef.current) return;
    hasEjectedRef.current = true;
    clearAllSecurityTimers();
    setShowBlockPopup(false);
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.reset({ index: 0, routes: [{ name: "Tabs" }] });
    }
  }, [navigation, clearAllSecurityTimers]);

  const handleUpgradeFromPopup = useCallback(() => {
    if (hasEjectedRef.current) return;
    hasEjectedRef.current = true;
    clearAllSecurityTimers();
    setShowBlockPopup(false);
    if (typeof navigation.replace === "function") {
      navigation.replace("Subscription");
    } else {
      navigation.navigate("Subscription" as any);
    }
  }, [navigation, clearAllSecurityTimers]);

  const triggerMidSessionExpiryPopup = useCallback(
    (planName: string, expiryTimestamp?: number | string | null) => {
      if (showBlockPopup || hasEjectedRef.current) return;
      onBeforeBlockEject();
      setIsAccessBlocked(true);
      setExpiredPlanLabel(planName || "Standard");
      setExpiredDateTimeStr(formatPopupExpiryDate(expiryTimestamp || Date.now()));
      setShowBlockPopup(true);
      setCountdown(5);

      if (blockTimerRef.current) clearInterval(blockTimerRef.current);
      blockTimerRef.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev <= 1) {
            if (blockTimerRef.current) {
              clearInterval(blockTimerRef.current);
              blockTimerRef.current = null;
            }
            handleSecureEject();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    },
    [showBlockPopup, handleSecureEject, onBeforeBlockEject]
  );

  // Screen Capture Protection with ref-counted lifecycle (prevents replace-transition race)
  useEffect(() => {
    const activeBook = book || initialBookParam;
    const shouldProtect = !activeBook || activeBook.isProtected !== false;
    let incremented = false;

    if (shouldProtect) {
      activeProtectedReaders += 1;
      incremented = true;
      ScreenCapture.preventScreenCaptureAsync().catch((e) => {
        console.warn("Screen capture prevention failed", e);
      });
    } else if (activeProtectedReaders === 0) {
      ScreenCapture.allowScreenCaptureAsync().catch(() => {});
    }

    return () => {
      if (incremented) {
        activeProtectedReaders = Math.max(0, activeProtectedReaders - 1);
        if (activeProtectedReaders === 0) {
          ScreenCapture.allowScreenCaptureAsync().catch(() => {});
        }
      }
    };
  }, [book, initialBookParam]);

  const evaluateEntitlement = useCallback(() => {
    const activeBook = book || initialBookParam;
    if (!activeBook) return;

    const check = canUserAccessChapter(user, activeBook.for, Date.now());
    if (!check.allowed) {
      setIsAccessBlocked(true);
      if (wasAuthorizedInSessionRef.current) {
        const resolvedPlanLabel =
          check.entitlement.rawPlanName !== "Free"
            ? check.entitlement.rawPlanName
            : check.requiredTierName;
        triggerMidSessionExpiryPopup(
          resolvedPlanLabel,
          check.entitlement.expiresAtMs ||
            (user?.subscription?.expiresOn ? String(user.subscription.expiresOn) : null)
        );
      } else {
        showToast({
          title: check.reason || "Upgrade your subscription to access this content.",
        });
        handleSecureEject();
      }
      return;
    }

    setIsAccessBlocked(false);
    wasAuthorizedInSessionRef.current = true;
    if (showBlockPopup) {
      setShowBlockPopup(false);
      if (blockTimerRef.current) {
        clearInterval(blockTimerRef.current);
        blockTimerRef.current = null;
      }
    }

    const expiresAt =
      check.entitlement.expiresAtMs ||
      (user?.subscription?.expiresOn
        ? new Date(user.subscription.expiresOn).getTime()
        : 0);

    if (expiresAt > 0) {
      const msUntilExpiry = expiresAt - Date.now();
      if (msUntilExpiry > 0 && msUntilExpiry < 86400000) {
        if (preciseExpiryTimeoutRef.current) {
          clearTimeout(preciseExpiryTimeoutRef.current);
        }
        preciseExpiryTimeoutRef.current = setTimeout(() => {
          const recheck = canUserAccessChapter(user, activeBook.for, Date.now());
          if (!recheck.allowed) {
            triggerMidSessionExpiryPopup(
              recheck.entitlement.rawPlanName || "Standard",
              expiresAt
            );
          }
        }, msUntilExpiry);
      }
    }
  }, [
    book,
    initialBookParam,
    user,
    showBlockPopup,
    triggerMidSessionExpiryPopup,
    handleSecureEject,
    showToast,
  ]);

  useFocusEffect(
    useCallback(() => {
      evaluateEntitlement();
      return () => {
        if (preciseExpiryTimeoutRef.current) {
          clearTimeout(preciseExpiryTimeoutRef.current);
          preciseExpiryTimeoutRef.current = null;
        }
      };
    }, [evaluateEntitlement])
  );

  // Re-check entitlement immediately when returning from background (handles OS timer suspension)
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        evaluateEntitlement();
      }
    });
    return () => sub.remove();
  }, [evaluateEntitlement]);

  const resetAccessSession = useCallback(
    (targetBook: any) => {
      hasEjectedRef.current = false;
      const check = targetBook
        ? canUserAccessChapter(user, targetBook.for, Date.now())
        : { allowed: true, reason: "" };
      if (!check.allowed) {
        setIsAccessBlocked(true);
        showToast({
          title:
            (check as any).reason ||
            "Upgrade your subscription to access this content.",
        });
        handleSecureEject();
        return false;
      }
      setIsAccessBlocked(false);
      wasAuthorizedInSessionRef.current = true;
      return true;
    },
    [user, showToast, handleSecureEject]
  );

  return {
    isAccessBlocked,
    showBlockPopup,
    countdown,
    expiredPlanLabel,
    expiredDateTimeStr,
    currentEntitlement: getEntitlementState(user, Date.now()),
    handleSecureEject,
    handleUpgradeFromPopup,
    resetAccessSession,
  };
};
