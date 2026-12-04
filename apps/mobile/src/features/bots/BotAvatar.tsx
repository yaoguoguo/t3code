import type { ProjectIconOverride } from "@t3tools/contracts";
import { View } from "react-native";

import { ProjectIconGlyphView } from "../../components/ProjectIconGlyphView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { projectIconColorClassNames, resolveProjectIconSymbol } from "../../lib/projectIcon";

export function BotAvatar({ icon }: { icon?: ProjectIconOverride | null | undefined }) {
  const symbol = resolveProjectIconSymbol(icon);
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="size-8 shrink-0 items-center justify-center rounded-lg bg-subtle"
    >
      {icon?.kind === "emoji" || icon?.kind === "monogram" ? (
        <ProjectIconGlyphView glyph={icon} size={28} />
      ) : (
        <SymbolView
          name={symbol?.name ?? "robot"}
          size={18}
          tintColorClassName={
            symbol === null
              ? "text-foreground-muted"
              : projectIconColorClassNames(symbol.color).tint
          }
          type="monochrome"
        />
      )}
    </View>
  );
}
