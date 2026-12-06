import React, { memo } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import Svg, { Path, Circle, Polyline, Rect, G } from "react-native-svg";
import Feather from "react-native-vector-icons/Feather";

interface SubscriptionExpiredModalProps {
  visible: boolean;
  expiredPlanLabel: string;
  expiredDateTimeStr: string;
  countdown: number;
  onUpgrade: () => void;
  onGoHome: () => void;
}

const RING_RADIUS = 22;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const SubscriptionExpiredModal = memo(
  ({
    visible,
    expiredPlanLabel,
    expiredDateTimeStr,
    countdown,
    onUpgrade,
    onGoHome,
  }: SubscriptionExpiredModalProps) => {
    if (!visible) return null;

    return (
      <View style={styles.kickoutOverlay} pointerEvents="auto">
        <View style={styles.kickoutCard}>
          <View style={styles.kickoutTopIconCircle}>
            <Svg width={34} height={34} viewBox="0 0 28 28" fill="none">
              <Path
                d="M19 4V2M9 4V2M3 9H21M5 4H19C20.1046 4 21 4.89543 21 6V13.5M3 10V19C3 20.1046 3.89543 21 5 21H13.5"
                stroke="#00d2a0"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Circle
                cx="20"
                cy="20"
                r="5.5"
                fill="#101b24"
                stroke="#00d2a0"
                strokeWidth="2"
              />
              <Polyline
                points="20 17.5 20 20 21.8 21.2"
                stroke="#00d2a0"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </View>

          <Text style={styles.kickoutMainHeading}>
            Your plan has <Text style={styles.kickoutHeadingAccent}>expired</Text>
          </Text>

          <Text style={styles.kickoutSubText}>
            Your current subscription plan ended, so you no longer have access to
            this content. You can continue reading by upgrading your plan.
          </Text>

          <View style={styles.kickoutPlanInfoBox}>
            <View style={styles.kickoutPlanLeftCol}>
              <View style={styles.kickoutCrownBadge}>
                <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                  <Path
                    d="M3 17L5 7L9.5 11.5L12 5L14.5 11.5L19 7L21 17H3Z"
                    fill="#00d2a0"
                  />
                  <Rect x="3" y="19" width="18" height="2" rx="1" fill="#00d2a0" />
                </Svg>
              </View>
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.kickoutInfoLabel}>Plan</Text>
                <Text style={styles.kickoutInfoValue} numberOfLines={1}>
                  {expiredPlanLabel}
                </Text>
              </View>
            </View>

            <View style={styles.kickoutVerticalDivider} />

            <View style={styles.kickoutPlanRightCol}>
              <Text style={styles.kickoutInfoLabel}>Plan ended on</Text>
              <Text style={styles.kickoutInfoDateValue} numberOfLines={1}>
                {expiredDateTimeStr}
              </Text>
            </View>
          </View>

          <View style={styles.kickoutTimerBox}>
            <View style={styles.kickoutRingContainer}>
              <Svg width={54} height={54} viewBox="0 0 54 54">
                <G rotation="-90" origin="27,27">
                  <Circle
                    cx="27"
                    cy="27"
                    r={RING_RADIUS}
                    stroke="#222d3a"
                    strokeWidth="4.5"
                    fill="none"
                  />
                  <Circle
                    cx="27"
                    cy="27"
                    r={RING_RADIUS}
                    stroke="#00d2a0"
                    strokeWidth="4.5"
                    fill="none"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={RING_CIRCUMFERENCE * (1 - countdown / 5)}
                    strokeLinecap="round"
                  />
                </G>
              </Svg>
              <Text style={styles.kickoutRingNumber}>{countdown}</Text>
            </View>

            <View style={{ flex: 1 }}>
              <Text style={styles.kickoutRedirectLabel}>
                You will be redirected in
              </Text>
              <Text style={styles.kickoutRedirectSeconds}>
                {countdown} {countdown === 1 ? "second" : "seconds"}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.kickoutUpgradeBtn}
            onPress={onUpgrade}
            activeOpacity={0.88}
          >
            <Text style={styles.kickoutUpgradeBtnText}>Upgrade Plan</Text>
            <Feather name="arrow-right" size={18} color="#041511" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.kickoutGoHomeBtn}
            onPress={onGoHome}
            activeOpacity={0.75}
          >
            <Text style={styles.kickoutGoHomeText}>Go Back to Home</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  kickoutOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(4, 7, 11, 0.88)",
    zIndex: 99999,
    elevation: 99999,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  kickoutCard: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: "#0b1118",
    borderRadius: 24,
    paddingHorizontal: 22,
    paddingTop: 32,
    paddingBottom: 22,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.09)",
    alignItems: "center",
  },
  kickoutTopIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "#101c24",
    borderWidth: 1,
    borderColor: "rgba(0, 210, 160, 0.15)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  kickoutMainHeading: {
    fontSize: 25,
    fontWeight: "800",
    color: "#ffffff",
    textAlign: "center",
    letterSpacing: -0.3,
    marginBottom: 10,
  },
  kickoutHeadingAccent: {
    color: "#00d2a0",
  },
  kickoutSubText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: "#8e9bae",
    textAlign: "center",
    paddingHorizontal: 6,
    marginBottom: 22,
  },
  kickoutPlanInfoBox: {
    width: "100%",
    backgroundColor: "#101822",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
    paddingVertical: 14,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  kickoutPlanLeftCol: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 0.95,
  },
  kickoutCrownBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: "rgba(0, 210, 160, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  kickoutVerticalDivider: {
    width: 1,
    height: 34,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    marginHorizontal: 10,
  },
  kickoutPlanRightCol: {
    flex: 1.25,
    justifyContent: "center",
  },
  kickoutInfoLabel: {
    fontSize: 11.5,
    color: "#7c8b9e",
    fontWeight: "500",
    marginBottom: 3,
  },
  kickoutInfoValue: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
  },
  kickoutInfoDateValue: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#ffffff",
  },
  kickoutTimerBox: {
    width: "100%",
    backgroundColor: "#101822",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    marginBottom: 20,
  },
  kickoutRingContainer: {
    width: 54,
    height: 54,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  kickoutRingNumber: {
    position: "absolute",
    fontSize: 18,
    fontWeight: "800",
    color: "#ffffff",
  },
  kickoutRedirectLabel: {
    fontSize: 12.5,
    color: "#8e9bae",
    fontWeight: "500",
    marginBottom: 3,
  },
  kickoutRedirectSeconds: {
    fontSize: 16,
    fontWeight: "800",
    color: "#ffffff",
  },
  kickoutUpgradeBtn: {
    width: "100%",
    backgroundColor: "#00d2a0",
    borderRadius: 12,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginBottom: 14,
  },
  kickoutUpgradeBtnText: {
    color: "#041511",
    fontSize: 15.5,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  kickoutGoHomeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  kickoutGoHomeText: {
    color: "#8e9bae",
    fontSize: 13.5,
    fontWeight: "600",
  },
});
