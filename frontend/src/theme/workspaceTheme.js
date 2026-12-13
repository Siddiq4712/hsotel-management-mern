import { cornerRadiusTheme } from './cornerRadius';
import { tokens } from './tokens';

const { color, fontFamily, radius, text } = tokens;

// Shared defaults for every signed-in workspace, including portal dialogs.
const workspaceTheme = {
  token: {
    ...cornerRadiusTheme.token,
    colorPrimary: color.primary,
    colorBgLayout: color.canvas,
    colorBgContainer: color.surface,
    colorText: color.text,
    colorTextSecondary: color.subtle,
    colorBorder: color.border,
    fontFamily,
    fontSize: text.base,
    controlHeight: 40,
    controlHeightLG: 44,
    controlHeightSM: 32,
    padding: 16,
    paddingLG: 24,
  },
  components: {
    ...cornerRadiusTheme.components,
    Button: { ...cornerRadiusTheme.components.Button, fontWeight: 600, primaryShadow: 'none' },
    Card: { bodyPadding: 24, headerFontSize: text.lg },
    Table: {
      headerBg: color.panel, headerColor: color.muted, headerSplitColor: 'transparent',
      rowHoverBg: color.surface, bodySortBg: color.surface, borderColor: color.border,
      cellPaddingBlock: 12, cellPaddingInline: 16,
    },
    Tabs: { horizontalItemGutter: 24, titleFontSize: text.base, itemSelectedColor: color.primary },
    Form: { itemMarginBottom: 24, labelColor: color.muted, labelFontSize: text.base },
    Modal: { titleFontSize: text.xl },
    Input: { ...cornerRadiusTheme.components.Input, activeShadow: `0 0 0 3px color-mix(in srgb, ${color.primary} 10%, transparent)` },
    Select: { optionSelectedBg: color.primaryTint },
    Menu: {
      itemBg: color.surface, subMenuItemBg: color.surface,
      itemColor: color.muted, itemHoverColor: color.primaryDeep,
      itemHoverBg: color.panel, itemSelectedBg: color.primaryTint,
      itemSelectedColor: color.primary, groupTitleColor: color.subtle,
      itemHeight: 42, itemBorderRadius: radius.compact,
      iconSize: 18, collapsedWidth: 80,
    },
  },
};

export default workspaceTheme;
