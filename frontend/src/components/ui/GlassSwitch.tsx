import type { CSSProperties } from "react";
import { Switch as GlisseSwitch } from "glisse";

/**
 * Glisse liquid-glass switch in Submitiv colours: white glass track,
 * Submitiv Red (#DC2626) when on, white lens thumb.
 * Accessible switch role/aria-checked come from Glisse; the label is required.
 * Browsers without backdrop-filter get the solid fallback in globals.css.
 */
export function GlassSwitch({
  checked,
  onCheckedChange,
  label,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <GlisseSwitch
      className="submitiv-glass-switch"
      aria-label={label}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      style={
        {
          "--lg-on": "#DC2626",
          "--lg-track": "rgba(255, 255, 255, 0.72)",
          "--lg-ring": "#DC2626",
        } as CSSProperties
      }
    />
  );
}
