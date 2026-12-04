import type { ProjectIconOverride } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { createElement } from "react";
import { lucideIconByName } from "~/lib/lucideIconByName";
import { cn } from "~/lib/utils";
import { projectIconColorClassName } from "~/projectIconColors";
import { ProjectMonogram } from "../ProjectMonogram";

export function BotAvatar({
  size = "sm",
  icon,
  name,
}: {
  size?: "sm" | "md";
  icon?: ProjectIconOverride | null | undefined;
  name?: string | undefined;
}) {
  const frame = size === "sm" ? "size-5 rounded-md" : "size-10 rounded-xl";
  const glyph = icon?.kind === "lucide" ? lucideIconByName(icon.name) : null;
  return (
    <span
      aria-hidden={name === undefined || undefined}
      aria-label={name}
      role={name === undefined ? undefined : "img"}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        frame,
        icon?.kind === "emoji" &&
          cn("bg-muted leading-none", size === "sm" ? "text-sm" : "text-2xl"),
        icon?.kind !== "emoji" &&
          icon?.kind !== "monogram" &&
          cn(
            "bg-current/10",
            glyph && icon?.kind === "lucide"
              ? projectIconColorClassName(icon.color)
              : "text-primary",
          ),
      )}
    >
      {icon?.kind === "emoji" ? (
        icon.emoji
      ) : icon?.kind === "monogram" ? (
        <ProjectMonogram text={icon.text} color={icon.color} className={frame} />
      ) : (
        createElement(glyph ?? BotIcon, { className: size === "sm" ? "size-3.5" : "size-5" })
      )}
    </span>
  );
}
