// 화면 부품 — kochat-web "배차 전표" 부품과 같은 모양·같은 이름 (docs/STUDIO.md 7장, docs/WORK-BREAKDOWN.md WP-10).
// 모양은 base.css 의 dj-* 규칙이 정한다. 화면(apps/desktop/src/renderer)은 색·글꼴·모서리를 직접 적지 않고 이것을 쓴다.
export { TabHeader, TabHeaderRefreshButton } from './TabHeader.tsx';
export type {
  TabHeaderProps,
  TabHeaderRefreshButtonProps,
} from './TabHeader.tsx';
export { SegmentedTabs } from './SegmentedTabs.tsx';
export type { SegmentedTabItem, SegmentedTabsProps } from './SegmentedTabs.tsx';
export {
  SettingChoiceList,
  SettingEmpty,
  SettingHelp,
  SettingRow,
  SettingSearchInput,
  SettingSection,
  SettingSegment,
  SettingSubhead,
} from './settings.tsx';
export type {
  ChoiceListOption,
  ChoiceOption,
  SettingRowProps,
  SettingSectionProps,
} from './settings.tsx';
export {
  Checkbox,
  FIELD_INPUT,
  FIELD_SELECT,
  SelectField,
  TextAreaField,
  TextField,
  ToggleSwitch,
} from './controls.tsx';
export type {
  CheckboxProps,
  SelectFieldProps,
  SelectOption,
  TextAreaFieldProps,
  TextFieldProps,
  ToggleSwitchProps,
} from './controls.tsx';
export { Table } from './Table.tsx';
export type { TableColumn, TableProps } from './Table.tsx';
export {
  Drawer,
  Modal,
  ModalSaveFooter,
  useUnsavedCloseGuard,
} from './Modal.tsx';
export type {
  ModalProps,
  ModalSaveFooterProps,
  ModalSize,
  UnsavedGuardText,
} from './Modal.tsx';
export { LiveDot, SaveStateTag } from './status.tsx';
export type { LiveDotProps, SaveState } from './status.tsx';
export { ToastRegion, useToasts } from './Toast.tsx';
export type { ToastInput, ToastItem } from './Toast.tsx';
export {
  Skel,
  SkelCard,
  SkelGroup,
  SkelKpiStrip,
  SkelTable,
} from './Skeleton.tsx';
export { Kpi, KpiGrid, LongJobProgress, Meter } from './data.tsx';
export type { MeterLevel } from './data.tsx';
export { BlockRow, DiffView, HandEditedCard, VariableChip } from './studio.tsx';
export type { DiffLine } from './studio.tsx';
export {
  THEMES,
  THEME_LABEL,
  THEME_STORAGE_KEY,
  ThemeToggle,
  applyTheme,
  isTheme,
  nextTheme,
  useTheme,
} from './theme.tsx';
export type { Theme, ThemeStore } from './theme.tsx';
