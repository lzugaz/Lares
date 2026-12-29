import { cn } from "@lares/ui-web/lib/utils";
import type * as React from "react";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * A scroll box that shades its far edge while there is more to the side: a hidden scrollbar says
 * nothing. `className` styles the box that scrolls, `frameClassName` the box around it.
 */
function SidewaysScroll({
  className,
  frameClassName,
  scrollerRef,
  as: Scroller = "div",
  children,
  ...props
}: React.ComponentProps<"div"> & {
  frameClassName?: string;
  scrollerRef?: React.RefObject<HTMLElement | null>;
  as?: "div" | "section";
}) {
  const own = useRef<HTMLElement>(null);
  const ref = scrollerRef ?? own;
  const [more, setMore] = useState(false);
  const measure = () => {
    const box = ref.current;
    // Right-to-left boxes count scrollLeft down from zero.
    if (box) setMore(box.scrollWidth - box.clientWidth - Math.abs(box.scrollLeft) > 1);
  };
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={cn("relative flex min-w-0 flex-col", frameClassName)}>
      <Scroller
        ref={ref as React.RefObject<HTMLDivElement>}
        {...props}
        className={cn("min-h-0 overflow-auto", className)}
        onScroll={measure}
      >
        {children}
      </Scroller>
      {more ? (
        <div
          aria-hidden
          data-slot="more-to-side"
          className="pointer-events-none absolute inset-y-0 end-0 z-30 w-6 bg-linear-to-l from-foreground/15 to-transparent rtl:bg-linear-to-r"
        />
      ) : null}
    </div>
  );
}

export { SidewaysScroll };
