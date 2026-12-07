import React from "react";
import { RouteProp, useRoute } from "@react-navigation/native";
import { RootStackParamList } from "../../components/nav/MainNavigation";
import SearchExperience from "../../components/search/SearchExperience";

export default function SearchScreen() {
  const route = useRoute<RouteProp<RootStackParamList, "SearchScreen">>();
  return <SearchExperience mode="screen" initialQuery={route.params?.initialQuery} />;
}
