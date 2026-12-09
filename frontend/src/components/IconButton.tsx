import { ButtonHTMLAttributes, ReactNode } from "react";
import { AnimatedIcon, IconName } from "./AnimatedIcon";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Required: icon-only buttons need an accessible name. */
  label: string;
  icon?: IconName;
  size?: number;
  /** Custom content instead of `icon` (e.g. an avatar). */
  children?: ReactNode;
}

/**
 * Shared icon-only button (toolbars, header actions, row actions).
 * Hover: subtle box that stays + accent outline with glow that bursts out
 * from the center and fades (.fx-og), and the icon's own animation (.ai-hover).
 */
export function IconButton({ label, icon, size = 16, children, className = "", title, ...rest }: Props) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tooltip={title ?? label}
      className={`icon-btn fx-og ai-hover ${className}`}
      {...rest}
    >
      {children ?? (icon && <AnimatedIcon name={icon} size={size} />)}
    </button>
  );
}
