import { useEffect, useState, useCallback } from "react";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { DeviceEventEmitter } from "react-native";
import { clearUsernameAvailabilityCache } from "../lib/onboarding";

export const notifyAuthChange = () => {
  DeviceEventEmitter.emit("AUTH_STATE_CHANGED");
};

type AuthSnapshot = {
  isLoggedIn: boolean;
  accessToken: string;
  isLoading: boolean;
};

let sharedAuthState: AuthSnapshot = {
  isLoggedIn: false,
  accessToken: "",
  isLoading: true,
};

let inFlightAuthCheck: Promise<AuthSnapshot> | null = null;
const authSubscribers = new Set<(state: AuthSnapshot) => void>();
let globalAuthListenerAttached = false;

const publishAuthState = (next: AuthSnapshot) => {
  sharedAuthState = next;
  authSubscribers.forEach((cb) => cb(next));
};

export const resetAuthState = () => {
  inFlightAuthCheck = null;
  clearUsernameAvailabilityCache();
  publishAuthState({
    isLoggedIn: false,
    accessToken: "",
    isLoading: false,
  });
};

export const setAuthSnapshot = (accessToken: string) => {
  const clean = typeof accessToken === "string" ? accessToken.trim() : "";
  if (!clean || clean === "undefined" || clean === "null") return;
  inFlightAuthCheck = null;
  publishAuthState({
    isLoggedIn: true,
    accessToken: clean,
    isLoading: false,
  });
};

const runSharedCheckLogin = async (): Promise<AuthSnapshot> => {
  if (inFlightAuthCheck) return inFlightAuthCheck;

  inFlightAuthCheck = (async () => {
    try {
      let storedToken: string | null = null;
      try {
        storedToken = await SecureStore.getItemAsync("accessToken");
      } catch (e) {
        console.warn("SecureStore read error, falling back to AsyncStorage:", e);
      }

      if (!storedToken) {
        try {
          storedToken = await AsyncStorage.getItem("accessToken");
        } catch {}
      }

      if (!storedToken) {
        const emptyState: AuthSnapshot = { isLoggedIn: false, accessToken: "", isLoading: false };
        publishAuthState(emptyState);
        return emptyState;
      }

      let tokenString = "";
      let expiryTime = 0;

      try {
        const parsed = JSON.parse(storedToken);
        if (parsed && typeof parsed === "object") {
          tokenString = parsed.token || "";
          if (parsed.expiry) {
            expiryTime = parseInt(parsed.expiry, 10);
          }
        } else if (typeof parsed === "string") {
          tokenString = parsed;
        }
      } catch {
        tokenString = storedToken;
      }

      if (!tokenString || typeof tokenString !== "string" || !tokenString.trim()) {
        const emptyState: AuthSnapshot = { isLoggedIn: false, accessToken: "", isLoading: false };
        publishAuthState(emptyState);
        return emptyState;
      }

      const now = Date.now();
      if (expiryTime && !isNaN(expiryTime) && expiryTime > 0 && now > expiryTime) {
        console.log("Token expired, clearing session");
        await SecureStore.deleteItemAsync("accessToken").catch(() => {});
        await AsyncStorage.removeItem("accessToken").catch(() => {});
        const expiredState: AuthSnapshot = { isLoggedIn: false, accessToken: "", isLoading: false };
        publishAuthState(expiredState);
        return expiredState;
      }

      const cleanToken = tokenString.trim();
      const authedState: AuthSnapshot = {
        isLoggedIn: true,
        accessToken: cleanToken,
        isLoading: false,
      };
      publishAuthState(authedState);

      // Keep both storages synchronized
      const tokenPayload = JSON.stringify({
        token: cleanToken,
        expiry: expiryTime || now + 1000 * 60 * 60 * 24 * 30,
      });
      AsyncStorage.setItem("accessToken", tokenPayload).catch(() => {});
      return authedState;
    } catch (err) {
      console.warn("checkLogin error:", err);
      const fallbackState: AuthSnapshot = { isLoggedIn: false, accessToken: "", isLoading: false };
      publishAuthState(fallbackState);
      return fallbackState;
    } finally {
      inFlightAuthCheck = null;
    }
  })();

  return inFlightAuthCheck;
};

const ensureGlobalAuthListener = () => {
  if (globalAuthListenerAttached) return;
  globalAuthListenerAttached = true;
  DeviceEventEmitter.addListener("AUTH_STATE_CHANGED", () => {
    void runSharedCheckLogin();
  });
};

const useAuth = () => {
  const [authState, setAuthState] = useState<AuthSnapshot>(sharedAuthState);

  const checkLogin = useCallback(async () => {
    await runSharedCheckLogin();
  }, []);

  useEffect(() => {
    ensureGlobalAuthListener();
    authSubscribers.add(setAuthState);
    setAuthState(sharedAuthState);

    if (sharedAuthState.isLoading) {
      void runSharedCheckLogin();
    }

    return () => {
      authSubscribers.delete(setAuthState);
    };
  }, []);

  return {
    accessToken: authState.accessToken,
    isLoggedIn: authState.isLoggedIn,
    isLoading: authState.isLoading,
    checkLogin,
  };
};

export default useAuth;
