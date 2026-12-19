import { useState, useEffect } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";

const resolveConnected = (state: Network.NetworkState): boolean =>
  state.isConnected !== false && state.isInternetReachable !== false;

export const useNetworkStatus = () => {
  const [isConnected, setIsConnected] = useState<boolean>(true);

  useEffect(() => {
    let isMounted = true;
    let subscription: { remove: () => void } | null = null;

    const syncState = () => {
      Network.getNetworkStateAsync()
        .then((state) => {
          if (isMounted) {
            const next = resolveConnected(state);
            setIsConnected((prev) => (prev === next ? prev : next));
          }
        })
        .catch(() => {});
    };

    syncState();

    subscription = Network.addNetworkStateListener((state) => {
      if (isMounted) {
        const next = resolveConnected(state);
        setIsConnected((prev) => (prev === next ? prev : next));
      }
    });

    const appStateSub = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "active") {
        syncState();
      }
    });

    return () => {
      isMounted = false;
      if (subscription) subscription.remove();
      appStateSub.remove();
    };
  }, []);

  return { isConnected };
};