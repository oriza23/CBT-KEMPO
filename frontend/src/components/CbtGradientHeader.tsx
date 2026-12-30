import type { ReactNode } from "react";

type CbtHeaderPadding = "hero" | "app" | "toolbar" | "compact";

const paddingClass: Record<CbtHeaderPadding, string> = {
  hero: "px-4 pb-16 pt-6 sm:pb-20 sm:pt-10",
  app: "px-4 pb-16 pt-4 sm:pb-20 sm:pt-6",
  toolbar: "px-4 py-2.5 sm:py-3",
  compact: "px-4 py-4",
};

type CbtGradientHeaderProps = {
  children: ReactNode;
  padding?: CbtHeaderPadding;
  className?: string;
  printHidden?: boolean;
};

export default function CbtGradientHeader({
  children,
  padding = "compact",
  className = "",
  printHidden = false,
}: CbtGradientHeaderProps) {
  return (
    <header
      className={`anbk-header-bg text-white shadow-sm ${paddingClass[padding]} ${printHidden ? "print:hidden" : ""} ${className}`}
    >
      <div className="relative z-10">{children}</div>
    </header>
  );
}