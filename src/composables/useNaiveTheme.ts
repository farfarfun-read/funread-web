/**
 * 统一的 FunRead 钴蓝 Naive UI 主题令牌，随明暗主题响应式切换。
 *
 * 与 funread-app / funread-client / farfarfun-read 组织品牌色对齐（钴蓝 #2435C8），
 * 同时保证深色模式下按钮、Switch 与表格表面色具备高对比度与一致质感。
 */
import type { GlobalThemeOverrides } from "naive-ui";
import { computed, type Ref } from "vue";

const FONT_FAMILY =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";

const LIGHT_OVERRIDES: GlobalThemeOverrides = {
  common: {
    primaryColor: "#2435C8",
    primaryColorHover: "#3548E0",
    primaryColorPressed: "#1A27A3",
    primaryColorSuppl: "#105FFA",
    bodyColor: "#F4F6FB",
    cardColor: "#FFFFFF",
    modalColor: "#FFFFFF",
    popoverColor: "#FFFFFF",
    tableColor: "#FFFFFF",
    tableHeaderColor: "#EEF2FA",
    tableColorHover: "#F5F8FF",
    tableColorStriped: "#F8FAFE",
    inputColor: "#FFFFFF",
    borderColor: "#DCE2F0",
    dividerColor: "#E3E8F4",
    textColorBase: "#131A2E",
    textColor1: "#131A2E",
    textColor2: "#2E3854",
    textColor3: "#5B6580",
    borderRadius: "8px",
    borderRadiusSmall: "6px",
    fontFamily: FONT_FAMILY,
  },
  Card: { borderRadius: "10px" },
  Button: {
    borderRadiusMedium: "8px",
    borderRadiusSmall: "6px",
    borderRadiusTiny: "6px",
    textColorPrimary: "#FFFFFF",
    textColorHoverPrimary: "#FFFFFF",
    textColorPressedPrimary: "#FFFFFF",
    textColorFocusPrimary: "#FFFFFF",
  },
  Input: { borderRadius: "8px" },
  DataTable: {
    borderRadius: "10px",
    thFontWeight: "600",
  },
};

const DARK_OVERRIDES: GlobalThemeOverrides = {
  common: {
    primaryColor: "#6E8BFF",
    primaryColorHover: "#88A1FF",
    primaryColorPressed: "#5473F2",
    primaryColorSuppl: "#6E8BFF",
    bodyColor: "#0D111D",
    cardColor: "#151B2D",
    modalColor: "#151B2D",
    popoverColor: "#1B233A",
    tableColor: "#131929",
    tableHeaderColor: "#192136",
    tableColorHover: "#1D2640",
    tableColorStriped: "#161D30",
    inputColor: "#111626",
    borderColor: "#283352",
    dividerColor: "#222C47",
    textColorBase: "#E8EEFC",
    textColor1: "#E8EEFC",
    textColor2: "#C4CFE8",
    textColor3: "#99A6C4",
    borderRadius: "8px",
    borderRadiusSmall: "6px",
    fontFamily: FONT_FAMILY,
  },
  Card: { borderRadius: "10px" },
  Button: {
    borderRadiusMedium: "8px",
    borderRadiusSmall: "6px",
    borderRadiusTiny: "6px",
    textColorPrimary: "#0B122B",
    textColorHoverPrimary: "#0B122B",
    textColorPressedPrimary: "#0B122B",
    textColorFocusPrimary: "#0B122B",
  },
  Switch: {
    railColorActive: "#5473F2",
    buttonColor: "#F4F7FF",
  },
  Input: { borderRadius: "8px" },
  DataTable: {
    borderRadius: "10px",
    thFontWeight: "600",
  },
};

export function useNaiveThemeOverrides(dark: Ref<boolean>) {
  return computed<GlobalThemeOverrides>(() => (dark.value ? DARK_OVERRIDES : LIGHT_OVERRIDES));
}
