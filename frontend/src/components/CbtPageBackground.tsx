import type { ElementType, ReactNode } from "react";

import CbtLoginGrid from "@/src/components/CbtLoginGrid";

type CbtPageBackgroundProps = {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  showGrid?: boolean;
};

export default function CbtPageBackground({
  children,
  as: Component = "main",
  className = "",
  showGrid = true,
}: CbtPageBackgroundProps) {
  return (
    <Component
      className={`relative min-h-screen overflow-hidden bg-[#f4f6f9] ${className}`}
    >
      {showGrid ? <CbtLoginGrid /> : null}
      <div className="relative z-0">{children}</div>
    </Component>
  );
}