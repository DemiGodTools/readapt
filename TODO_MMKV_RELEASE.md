# TODO: Switch Thought Reactions to `react-native-mmkv` on Next Release Build

Currently, `lib/thoughtStorage.ts` uses `AsyncStorage` + an in-memory `Map` cache so the existing dev/release binary works without a native rebuild (avoiding the `Failed to get NitroModules TurboModule` error).

When preparing the **next native / release build**, follow these steps to enable synchronous `react-native-mmkv`:

## 1. Verify Dependencies
`react-native-mmkv` and `react-native-nitro-modules` are already in `package.json`. Before building, ensure they are up to date and compatible with your Expo SDK:
```bash
npx expo install react-native-mmkv react-native-nitro-modules
```

## 2. Rebuild Native Binaries
Since `react-native-mmkv` v4 uses C++ Nitro Modules, generate/compile the native projects before testing or releasing:
```bash
# Local dev client build
npx expo prebuild --clean
npx expo run:android
# or for iOS
npx expo run:ios

# Or via EAS Build for release
eas build --platform android --profile production
```

## 3. Switch `lib/thoughtStorage.ts` to MMKV
Once the new native binary is built:
- [ ] Update `lib/thoughtStorage.ts` to use `createMMKV({ id: "readapt-thought-reactions" })` from `react-native-mmkv` for synchronous `storage.getString(key)` / `storage.set(key, value)` calls.
- [ ] Optional: Add a one-time migration check in `lib/thoughtStorage.ts` (`AsyncStorage.getItem(key)`) if you want existing users' `AsyncStorage` reactions copied into MMKV on first launch.
- [ ] Update `components/props/ThoughtReactionDock.tsx` to read synchronously in `useState(() => getThoughtReaction(thoughtId))` for zero-frame-delay hydration on cold start.

## 4. Verify Before Release
- [ ] Test cold app restart on a physical device to confirm reactions persist and stay locked.
- [ ] Run `npx tsc --noEmit` to verify TypeScript types.
