# PII Entity Styling Reference

This README captures the styling for PII entity lists and labels in the mobile UI so it can be ported to web. It documents the current React Native implementation and the exact token values used in light and dark mode.

## Source Files

- `components/pii/PiiApprovalModal.tsx` (entity list inside approval preview)
- `components/chat/PiiSettingsModal.tsx` (entity list inside settings modal)
- `components/chat/PiiRedactionSummary.tsx` (entity summary chips)
- `components/chat/PiiHighlight.tsx` (inline entity highlight)
- `constants/Colors.ts` (theme token values)
- `constants/pii.ts` (entity labels and category grouping)

## Design Tokens (Colors)

These are the theme-aware tokens used by the PII entity UI.

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `text` | `#0F0F0F` | `#FAFAFA` | Primary labels |
| `textSecondary` / `mutedForeground` | `#71717A` | `#A1A1AA` | Category headers, hints |
| `background` | `#FFFFFF` | `#09090B` | Modal surface |
| `inputBackground` | `#F5F5F5` | `#18181B` | Search input background |
| `border` | `#E5E5E5` | `#27272A` | Checkbox outline, dividers |
| `brandBlue` | `#87CEEE` | `#87CEEE` | Selected checkbox fill + border |

Additional hardcoded RGBA colors are used for chips and highlights (see below).

### Code: Color Tokens (constants/Colors.ts)

```ts
export const BrandColors = {
  black: '#000000',
  white: '#F4F7FF',
  blue: {
    100: '#F2F9FF',
    200: '#E0F1FF',
    300: '#D0E7F9',
    400: '#B8E3E8',
    500: '#87CEEE',
    600: '#76CFF8',
  },
};

export const Colors = {
  light: {
    text: '#0F0F0F',
    textSecondary: '#71717A',
    background: '#FFFFFF',
    inputBackground: '#F5F5F5',
    hover: '#F5F5F5',
    mutedForeground: '#71717A',
    border: '#E5E5E5',
    brandBlue: BrandColors.blue[500],
    brandBlueLight: BrandColors.blue[200],
  },
  dark: {
    text: '#FAFAFA',
    textSecondary: '#A1A1AA',
    background: '#09090B',
    inputBackground: '#18181B',
    hover: '#18181B',
    mutedForeground: '#A1A1AA',
    border: '#27272A',
    brandBlue: BrandColors.blue[500],
    brandBlueLight: BrandColors.blue[400],
  },
};
```

## Entity Labels and Categories

These are the entity labels and category ordering used by both the settings and approval flows.

### Code: Entities (constants/pii.ts)

```ts
export type PiiEntity =
  | 'CREDIT_CARD'
  | 'CREDIT_CARD_LAST4'
  | 'CRYPTO'
  | 'EMAIL_ADDRESS'
  | 'IBAN_CODE'
  | 'US_BANK_NUMBER'
  | 'US_EIN'
  | 'PHONE_NUMBER'
  | 'PERSON'
  | 'US_SSN'
  | 'US_ITIN'
  | 'US_PASSPORT'
  | 'US_DRIVER_LICENSE'
  | 'MEDICAL_LICENSE'
  | 'UK_NHS'
  | 'UK_NINO'
  | 'IP_ADDRESS'
  | 'LOCATION'
  | 'ADDRESS'
  | 'DATE_TIME'
  | 'DATE'
  | 'NRP'
  | 'URL'
  | 'RECEIPT_NUMBER';

export const entityLabels: Record<PiiEntity, string> = {
  CREDIT_CARD: 'Credit Cards',
  CREDIT_CARD_LAST4: 'Credit Card Last 4',
  CRYPTO: 'Crypto Wallets',
  EMAIL_ADDRESS: 'Email Addresses',
  IBAN_CODE: 'IBAN Codes',
  US_BANK_NUMBER: 'US Bank Numbers',
  US_EIN: 'Employer ID Numbers',
  PHONE_NUMBER: 'Phone Numbers',
  PERSON: 'Personal Names',
  US_SSN: 'SSN',
  US_ITIN: 'ITIN',
  US_PASSPORT: 'US Passport',
  US_DRIVER_LICENSE: 'Driver License',
  MEDICAL_LICENSE: 'Medical License',
  UK_NHS: 'UK NHS Numbers',
  UK_NINO: 'UK NINO',
  IP_ADDRESS: 'IP Addresses',
  LOCATION: 'Locations',
  ADDRESS: 'Street Addresses',
  DATE_TIME: 'Dates & Times',
  DATE: 'Date Patterns',
  NRP: 'Nationality/Religion/Political',
  URL: 'URLs',
  RECEIPT_NUMBER: 'Receipt/Invoice Numbers',
};

export const entityCategories = {
  financial: [
    'CREDIT_CARD',
    'CREDIT_CARD_LAST4',
    'CRYPTO',
    'EMAIL_ADDRESS',
    'IBAN_CODE',
    'US_BANK_NUMBER',
    'US_EIN',
  ] as PiiEntity[],
  personal: [
    'PHONE_NUMBER',
    'PERSON',
    'US_SSN',
    'US_ITIN',
    'US_PASSPORT',
    'US_DRIVER_LICENSE',
  ] as PiiEntity[],
  medical: ['MEDICAL_LICENSE', 'UK_NHS', 'UK_NINO'] as PiiEntity[],
  locationTime: ['IP_ADDRESS', 'LOCATION', 'ADDRESS', 'DATE_TIME', 'DATE'] as PiiEntity[],
  other: ['NRP', 'URL', 'RECEIPT_NUMBER'] as PiiEntity[],
};
```

## Entity Selection List (Settings Modal)

Defined inline in `components/chat/PiiSettingsModal.tsx`.

- **Category block**: container `marginBottom: 24`.
- **Category header**: `fontSize: 14`, `fontWeight: "600"`, `textTransform: "uppercase"`, `color: muted`, `marginBottom: 12`.
- **Row**: `flexDirection: "row"`, `alignItems: "center"`, `paddingVertical: 10`, `opacity: 0.5` when disabled.
- **Checkbox**:
  - Box: `width: 24`, `height: 24`, `borderRadius: 6`, `borderWidth: 1.5`.
  - Active: `borderColor: brandBlue`, `backgroundColor: brandBlue`.
  - Inactive: `borderColor: border`, `backgroundColor: "transparent"`.
  - Icon: `CheckIcon` size `14`, color `#FFFFFF`.
  - Spacing: `marginRight: 12`.
- **Label**: `fontSize: 15`, `color: text`.
- **Search input**:
  - Wrapper: `backgroundColor: inputBackground`, `borderColor: border`, `borderWidth: 1`, `borderRadius: 12`, `paddingHorizontal: 12`, `paddingVertical: 10`.
  - Input text: `fontSize: 15`, `color: text`; placeholder color uses `muted`.
  - Empty state: `fontSize: 13`, `color: muted`, `marginTop: 10`.

### Code: Settings Entity List

```tsx
const background = useThemeColor({}, 'background');
const border = useThemeColor({}, 'border');
const text = useThemeColor({}, 'text');
const muted = useThemeColor({}, 'mutedForeground');
const inputBackground = useThemeColor({}, 'inputBackground');
const brandBlue = useThemeColor({}, 'brandBlue');

const renderCategory = (title: string, entities: PiiEntity[]) => {
  const visibleEntities = entities.filter(matchesQuery);
  if (visibleEntities.length === 0) return null;
  const enabledCount = visibleEntities.filter((entity) => settings.entities.includes(entity)).length;

  return (
    <View key={title} style={{ marginBottom: 24 }}>
      <Text
        style={{
          fontSize: 14,
          fontWeight: '600',
          color: muted,
          marginBottom: 12,
          textTransform: 'uppercase',
        }}
      >
        {title} ({enabledCount}/{visibleEntities.length})
      </Text>
      {visibleEntities.map((entity) => {
        const active = settings.entities.includes(entity);
        return (
          <TouchableOpacity
            key={entity}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 10,
              opacity: settings.skipAll ? 0.5 : 1,
            }}
            onPress={() => toggleEntity(entity)}
            disabled={settings.skipAll}
          >
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 6,
                borderWidth: 1.5,
                borderColor: active ? brandBlue : border,
                backgroundColor: active ? brandBlue : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: 12,
              }}
            >
              {active && <CheckIcon size={14} color="#FFFFFF" />}
            </View>
            <Text style={{ color: text, fontSize: 15 }}>{entityLabels[entity]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

<View
  style={{
    backgroundColor: inputBackground,
    borderColor: border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  }}
>
  <TextInput
    value={searchQuery}
    onChangeText={setSearchQuery}
    placeholder="Search PII entities..."
    placeholderTextColor={muted}
    style={{ color: text, fontSize: 15 }}
    autoCapitalize="none"
    autoCorrect={false}
    clearButtonMode="while-editing"
    returnKeyType="search"
  />
</View>
```

## Entity Selection List (Approval Modal)

Defined in `components/pii/PiiApprovalModal.tsx`. This list is more compact for a preview workflow.

- **Category block**: `gap: 8` between header and rows.
- **Category header**: `fontSize: 12`, `fontWeight: "600"`, `color: muted`.
- **Row**: `flexDirection: "row"`, `alignItems: "center"`, `gap: 12`, `paddingVertical: 6`, `opacity: 0.5` when disabled.
- **Checkbox**: same geometry as settings modal (`24x24`, `radius: 6`, `borderWidth: 1.5`, active uses `brandBlue`).
- **Label**: `fontSize: 14`, `color: text`.
- **Search input**:
  - Wrapper: `borderWidth: 1`, `borderRadius: 10`, `paddingHorizontal: 12`, `paddingVertical: 8`, `backgroundColor: inputBackground`, `borderColor: border`.
  - Input text: `fontSize: 14`, `color: text`; placeholder color uses `muted`.

### Code: Approval Entity List

```tsx
const border = useThemeColor({}, 'border');
const text = useThemeColor({}, 'text');
const muted = useThemeColor({}, 'mutedForeground');
const inputBackground = useThemeColor({}, 'inputBackground');
const brandBlue = useThemeColor({}, 'brandBlue');

const renderEntityCategory = (title: string, entities: PiiEntity[]) => {
  const visibleEntities = entities.filter(matchesQuery);
  if (visibleEntities.length === 0) return null;
  const enabledCount = visibleEntities.filter((entity) => localEntities.includes(entity)).length;

  return (
    <View key={title} style={styles.entityCategory}>
      <Text style={[styles.entityHeader, { color: muted }]}>
        {title} ({enabledCount}/{visibleEntities.length})
      </Text>
      {visibleEntities.map((entity) => {
        const active = localEntities.includes(entity);
        return (
          <TouchableOpacity
            key={entity}
            style={[styles.entityRow, { opacity: localSkipAll ? 0.5 : 1 }]}
            onPress={() => toggleLocalEntity(entity)}
            disabled={localSkipAll}
          >
            <View
              style={[
                styles.checkbox,
                {
                  borderColor: active ? brandBlue : border,
                  backgroundColor: active ? brandBlue : 'transparent',
                },
              ]}
            >
              {active ? <CheckIcon size={14} color="#FFFFFF" /> : null}
            </View>
            <Text style={[styles.entityLabel, { color: text }]}>{entityLabels[entity]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

<View style={[styles.searchWrap, { backgroundColor: inputBackground, borderColor: border }]}>
  <TextInput
    value={searchQuery}
    onChangeText={setSearchQuery}
    placeholder="Search entities..."
    placeholderTextColor={muted}
    style={{ color: text, fontSize: 14 }}
    autoCapitalize="none"
    autoCorrect={false}
  />
</View>
```

```ts
const styles = StyleSheet.create({
  entityCategory: {
    gap: 8,
  },
  entityHeader: {
    fontSize: 12,
    fontWeight: '600',
  },
  entityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  entityLabel: {
    fontSize: 14,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
```

## Interaction and States

- **Disabled state**: when `skipAll` is true, rows are non-interactive and `opacity` is reduced to `0.5`.
- **Selection**: active rows show a filled `brandBlue` checkbox with a white check mark.
- **Haptics**: every entity toggle triggers `hapticLight()` for feedback.

## Redaction Summary Chips

Defined in `components/chat/PiiRedactionSummary.tsx`.

- **Container**: `borderWidth: 1`, `borderRadius: 8`, `paddingHorizontal: 12`, `paddingVertical: 10`, `gap: 8`.
- **Title**: `fontSize: 12`, `fontWeight: "500"`, `textTransform: "uppercase"`, `color: textSecondary`.
- **Chip**: `borderRadius: 999`, `paddingHorizontal: 12`, `paddingVertical: 4`, `borderWidth: 1`.
- **Chip text**: `fontSize: 12`, `fontWeight: "600"`.
- **Colors**:
  - Border: token `border` (`#E5E5E5` light, `#27272A` dark).
  - Chip background:
    - User variant: `rgba(59,130,246,0.16)` light, `rgba(96,165,250,0.18)` dark.
    - Assistant variant: `rgba(59,130,246,0.1)` light, `rgba(96,165,250,0.2)` dark.
  - Chip text:
    - User variant: `brandBlue` (`#87CEEE`).
    - Assistant variant: `#0F172A` light, `#E2E8F0` dark.
  - Chip border:
    - User variant: `rgba(59,130,246,0.35)`.
    - Assistant variant: `transparent`.

### Code: Redaction Summary

```tsx
export function PiiRedactionSummary({ counts, segments, variant = 'assistant' }: PiiRedactionSummaryProps) {
  const border = useThemeColor({}, 'border');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const chipBg = useThemeColor(
    variant === 'user'
      ? { light: 'rgba(59,130,246,0.16)', dark: 'rgba(96,165,250,0.18)' }
      : { light: 'rgba(59,130,246,0.1)', dark: 'rgba(96,165,250,0.2)' },
    'hover'
  );
  const chipText = useThemeColor(
    variant === 'user' ? { light: brandBlue, dark: brandBlue } : { light: '#0F172A', dark: '#E2E8F0' },
    'text'
  );
  const subtleText = useThemeColor({}, 'textSecondary');

  return (
    <View style={[styles.container, { borderColor: border }]}>
      <Text style={[styles.title, { color: subtleText }]}>PII redacted</Text>
      <View style={styles.chips}>
        {chips.map((chip) => (
          <View
            key={chip.entityType}
            style={[
              styles.chip,
              {
                backgroundColor: chipBg,
                borderColor: variant === 'user' ? 'rgba(59,130,246,0.35)' : 'transparent',
              },
            ]}
          >
            <Text style={[styles.chipText, { color: chipText }]}>
              {chip.label}
              {chip.count > 1 ? ` (${chip.count})` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 8,
    gap: 8,
  },
  title: {
    fontSize: 12,
    fontWeight: '500',
    textTransform: 'uppercase',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
```

## Inline Redaction Highlights

Defined in `components/chat/PiiHighlight.tsx`.

- **Highlight**: `borderRadius: 4`, `paddingHorizontal: 4`, `paddingVertical: 1`, `fontWeight: "600"`.
- **Highlight background**: `rgba(59,130,246,0.12)` light, `rgba(96,165,250,0.25)` dark.
- **Highlight text**: `#0F172A` light, `#E2E8F0` dark.
- **Hint text**: `fontSize: 12`, `fontWeight: "400"`, `color: #0F172A` light, `#F1F5F9` dark.

### Code: Inline Highlight

```tsx
export function PiiHighlight({ value, label, entityType }: PiiHighlightProps) {
  const highlightBg = useThemeColor({ light: 'rgba(59,130,246,0.12)', dark: 'rgba(96,165,250,0.25)' }, 'hover');
  const highlightText = useThemeColor({ light: '#0F172A', dark: '#E2E8F0' }, 'text');
  const hintTextColor = useThemeColor({ light: '#0F172A', dark: '#F1F5F9' }, 'textSecondary');

  return (
    <Text
      accessibilityLabel={`Redacted ${label}`}
      accessibilityHint={`This ${label} value was protected during redaction`}
      style={[
        styles.highlight,
        {
          backgroundColor: highlightBg,
          color: highlightText,
        },
      ]}
    >
      {value}
      {hintVisible && (
        <Text style={[styles.hint, { color: hintTextColor }]}>
          {`  • ${label} redacted (${entityType.replace(/_/g, ' ')})`}
        </Text>
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  highlight: {
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    fontWeight: '600',
    overflow: 'hidden',
  },
  hint: {
    fontSize: 12,
    fontWeight: '400',
  },
});
```

## Web Porting Cheat Sheet

Minimal CSS variables and classes to mirror the mobile UI. Adjust fonts to match your site typography.

```css
:root {
  --pii-text: #0F0F0F;
  --pii-muted: #71717A;
  --pii-border: #E5E5E5;
  --pii-input-bg: #F5F5F5;
  --pii-brand: #87CEEE;
  --pii-chip-bg: rgba(59,130,246,0.1);
  --pii-chip-bg-user: rgba(59,130,246,0.16);
  --pii-highlight-bg: rgba(59,130,246,0.12);
  --pii-highlight-text: #0F172A;
}

@media (prefers-color-scheme: dark) {
  :root {
    --pii-text: #FAFAFA;
    --pii-muted: #A1A1AA;
    --pii-border: #27272A;
    --pii-input-bg: #18181B;
    --pii-chip-bg: rgba(96,165,250,0.2);
    --pii-chip-bg-user: rgba(96,165,250,0.18);
    --pii-highlight-bg: rgba(96,165,250,0.25);
    --pii-highlight-text: #E2E8F0;
  }
}

.pii-entity-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 0;
}

.pii-checkbox {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: 1.5px solid var(--pii-border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pii-checkbox.is-active {
  background: var(--pii-brand);
  border-color: var(--pii-brand);
}

.pii-chip {
  border-radius: 999px;
  border: 1px solid transparent;
  padding: 4px 12px;
  background: var(--pii-chip-bg);
  font-size: 12px;
  font-weight: 600;
}

.pii-highlight {
  border-radius: 4px;
  padding: 1px 4px;
  background: var(--pii-highlight-bg);
  color: var(--pii-highlight-text);
  font-weight: 600;
}
```

## Notes

- Entity labels and category ordering come from `constants/pii.ts`.
- If you mirror the mobile UI, the categories are: Financial, Personal IDs, Medical and Gov, Location and Time, Other.
