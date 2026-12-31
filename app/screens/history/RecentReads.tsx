import React, { useEffect, useState, useCallback } from "react";
import { Dimensions, View, DeviceEventEmitter, FlatList, StyleSheet, Text, RefreshControl } from "react-native";
import useAuth from "../../../hooks/useAuth";
import { useToast } from "../../../hooks/useToast";
import { IRecentRead } from "../../../types/Storage";
import { getRecentReads } from "../../../lib/userStorage";
import { useUser } from "../../../hooks/useUser";
import Contentprogress from "../../../components/props/ContentProgress";
import pallete from "../../../lib/Colors";
import { useFocusEffect } from "@react-navigation/native";

type RecentReadRow =
  | { kind: "header"; key: string; date: string }
  | { kind: "item"; key: string; read: IRecentRead };
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { RootStackParamList } from "../../../components/nav/MainNavigation";
import { Circle, G, Mask, Path, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
const { width } = Dimensions.get("window");

type Props = NativeStackScreenProps<RootStackParamList, "RecentReads">;

const formatDateHeader = (isoStringOrDate: string): string => {
  if (!isoStringOrDate) return "RECENT";
  const d = new Date(isoStringOrDate);
  if (isNaN(d.getTime())) return "RECENT";

  const today = new Date();
  const isToday =
    d.getDate() === today.getDate() &&
    d.getMonth() === today.getMonth() &&
    d.getFullYear() === today.getFullYear();

  if (isToday) return "TODAY";

  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();

  if (isYesterday) return "YESTERDAY";

  return d
    .toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    })
    .replace(/,/g, "")
    .toUpperCase();
};

const RecentReads = ({ route, navigation }: Props) => {
  const { accessToken } = useAuth();
  const { showToast } = useToast();
  const { user } = useUser();
  const [recentReads, setRecentReads] = useState<RecentReadRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const insets = useSafeAreaInsets();

  const loadRecentReads = useCallback(async (forceSync = false) => {
    if (forceSync) setRefreshing(true);
    try {
      const reads = await getRecentReads(user?._id || user?.userId, forceSync);
      if (!reads || reads.length === 0) {
        setRecentReads([]);
        return;
      }

      // Deduplicate by chapter ID and sort strictly by timestamp descending (newest first)
      const seenIds = new Set<string>();
      const sorted = [...reads]
        .sort((a, b) => {
          const tA = new Date(a.readAt || 0).getTime();
          const tB = new Date(b.readAt || 0).getTime();
          return tB - tA;
        })
        .filter((r) => {
          const id = String(r?.content?._id || (r?.content as any)?.id || "");
          if (!id || seenIds.has(id)) return false;
          seenIds.add(id);
          return true;
        });

      // Flatten into virtualized FlatList rows (section header + item cards with stable IDs)
      const rows: RecentReadRow[] = [];
      let lastHeader = "";
      for (const item of sorted) {
        const header = formatDateHeader(item.readAt);
        if (header !== lastHeader) {
          rows.push({ kind: "header", key: `hdr_${header}`, date: header });
          lastHeader = header;
        }
        const readId = String(item.content?._id || (item.content as any)?.id);
        rows.push({ kind: "item", key: readId, read: item });
      }

      setRecentReads(rows);
    } catch (error) {
      console.error("Error fetching recent reads:", error);
    } finally {
      setRefreshing(false);
    }
  }, [user?._id, user?.userId]);

  useFocusEffect(
    useCallback(() => {
      void loadRecentReads();
    }, [loadRecentReads, accessToken])
  );

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("RECENT_READS_UPDATED", () => {
      loadRecentReads();
    });
    return () => sub.remove();
  }, [loadRecentReads]);

  const onRefresh = useCallback(() => {
    loadRecentReads(true);
  }, [loadRecentReads]);

  const renderContentCard = useCallback(({ item }: { item: RecentReadRow }) => {
    if (item.kind === "header") {
      return (
        <View style={styles.sectionHeaderWrap}>
          <Text style={styles.date}>{item.date}</Text>
        </View>
      );
    }
    const read: any = item.read;
    return (
      <View style={styles.sectionItem}>
        <Contentprogress
          id={read.content?._id || read.content?.id}
          cover={read.content?.cover}
          title={read.content?.title}
          readtill={read.readtill}
          total={read.total}
          type={read.content?.type}
          media={read.content?.media}
          author={read.content?.author}
          learWidth={(width / 100) * 90}
          series={read.content?.series}
          category={read.content?.category}
        />
      </View>
    );
  }, []);

  const keyExtractor = useCallback((item: RecentReadRow) => item.key, []);

  const navHeaderPadding = Math.max(insets.top + 55, 75);

  return (
    <View style={[styles.container, { paddingTop: navHeaderPadding, paddingBottom: insets.bottom }]}>
      <FlatList
        data={recentReads}
        keyExtractor={keyExtractor}
        renderItem={renderContentCard}
        removeClippedSubviews={false}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={7}
        numColumns={1}
        scrollEnabled={true}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#01796F"
            colors={["#01796F"]}
          />
        }
        ListHeaderComponent={<Text style={styles.title}>Reading History</Text>}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          recentReads !== null ? (
            <View style={styles.emptyReadsPage}>
              <View style={styles.emptyIconCircle}>
                <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
                  <Mask
                    id="mask0"
                    maskUnits="userSpaceOnUse"
                    x={0}
                    y={0}
                    width={24}
                    height={24}
                  >
                    <Rect width={24} height={24} fill="white" />
                    <Circle cx={18} cy={6} r={5} fill="black" />
                  </Mask>
                  <G mask="url(#mask0)">
                    <Path
                      d="M4 19C4 19 5.5 18 9 18C12.5 18 12 21 12 21C12 21 11.5 18 15 18C18.5 18 20 19 20 19V6C20 6 18.5 5 15 5C11.5 5 12 8 12 8C12 8 12.5 5 9 5C5.5 5 4 6 4 6V19Z"
                      stroke="#01796F"
                      strokeWidth={1.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </G>
                  <Circle
                    cx={18}
                    cy={6}
                    r={4}
                    stroke="#01796F"
                    strokeWidth={1.5}
                    fill="none"
                  />
                  <Path
                    d="M18 4.5V6L19 7"
                    stroke="#01796F"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
              </View>
              <Text style={styles.emptyTitleText}>No Recent Reads</Text>
              <Text style={styles.emptySubText}>
                Books and audio chapters you read or listen to will appear here
                automatically.
              </Text>
            </View>
          ) : null
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: pallete.bgmain || "#090314",
  },
  listContent: {
    flexGrow: 1,
    alignItems: "center",
    paddingBottom: 30,
  },
  sectionHeaderWrap: {
    width: "100%",
    alignItems: "center",
  },
  sectionItem: {
    marginBottom: 4,
    width: "100%",
    alignItems: "center",
  },
  date: {
    fontSize: 11,
    fontWeight: "600",
    color: pallete.textgray,
    marginVertical: 14,
    width: (width / 100) * 90,
  },
  title: {
    fontSize: 20,
    fontWeight: "600",
    textAlign: "center",
    letterSpacing: 0.5,
    color: pallete.textwhite,
    marginTop: 12,
    marginBottom: 20,
  },
  emptyReadsPage: {
    flex: 1,
    paddingVertical: 60,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "rgba(1, 121, 111, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(1, 121, 111, 0.2)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  emptyTitleText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
    marginBottom: 6,
    textAlign: "center",
  },
  emptySubText: {
    fontSize: 12,
    color: "#9CA3AF",
    lineHeight: 18,
    maxWidth: 240,
    textAlign: "center",
  },
});

export default RecentReads;
