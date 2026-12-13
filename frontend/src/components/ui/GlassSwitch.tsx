import type { CSSProperties } from "react";
import { Switch as GlisseSwitch } from "glisse";

/**
 * Apple-style glass switch — Glisse Liquid Glass Switch, exactly as in
 * Sparks (components/settings/settings-ui.tsx): bare GlisseSwitch, default
 * geometry (60x25px, lens math untouched), default white glass thumb and
 * track. The only Submitiv change is --lg-on: Submitiv Red #DC2626
 * instead of Glisse's green. No custom track/fill/size overrides.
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
      aria-label={label}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      style={{ "--lg-on": "#DC2626" } as CSSProperties}
    />
  );
}
