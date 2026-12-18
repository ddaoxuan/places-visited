"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { DottedGlobe, type Insets, type PinRegistry } from "@/components/dotted-globe";
import { groupByCountry, type Country } from "@/lib/geo";
import type { Place } from "@/lib/places";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
const placesLabel = (n: number) => `${n} ${n === 1 ? "place" : "places"}`;

export function PlacesVisited({ places }: { places: Place[] }) {
  const countries = useMemo(() => groupByCountry(places), [places]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const pins = useRef<PinRegistry>(new Map());

  const toggle = useCallback(
    (name: string) => setSelected((current) => (current === name ? null : name)),
    []
  );
  const clear = useCallback(() => setSelected(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sidebar = useRef<HTMLElement>(null);
  const header = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const insets = useFreeArea(sidebar, header, sheet);

  const current = countries.find((c) => c.name === selected) ?? null;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-bg text-fg">
      <div aria-hidden className="backdrop pointer-events-none absolute inset-0" />

      <DottedGlobe
        countries={countries}
        selected={selected}
        hovered={hovered}
        insets={insets}
        pins={pins}
        onBackgroundTap={clear}
      />

      {/* Desktop: a quiet column on the left. */}
      <aside
        ref={sidebar}
        className="absolute inset-y-0 left-0 z-10 hidden w-[min(27rem,38vw)] flex-col px-14 py-12 lg:flex"
      >
        <Intro places={places.length} countries={countries.length} />

        <nav aria-label="Countries" className="rise fade-bottom mt-9 min-h-0 flex-1 overflow-y-auto" style={{ animationDelay: "240ms" }}>
          <ol className="border-t border-line">
            {countries.map((c, i) => (
              <CountryRow
                key={c.name}
                country={c}
                index={i + 1}
                open={c.name === selected}
                onToggle={toggle}
                onHover={setHovered}
              />
            ))}
          </ol>
        </nav>

        <Hint className="rise mt-6" />
      </aside>

      {/* Phone: title on top, countries in a sheet at the bottom. */}
      <header ref={header} className="absolute inset-x-0 top-0 z-10 px-6 pt-[max(1.75rem,env(safe-area-inset-top))] lg:hidden">
        <Intro places={places.length} countries={countries.length} compact />
      </header>

      <section
        ref={sheet}
        aria-label="Countries"
        className="sheet absolute inset-x-0 bottom-0 z-10 pb-[max(1rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="mx-3 rounded-[1.75rem] border border-line bg-surface/80 shadow-[0_-12px_40px_-12px_rgb(0_0_0/0.6)] backdrop-blur-xl">
          <Collapse open={!!current}>
            {current && (
              <div className="px-5 pb-1 pt-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-[1.375rem] font-normal leading-tight tracking-[-0.02em]">{current.name}</h2>
                    <p className="mt-1 font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-accent">
                      {placesLabel(current.places.length)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clear}
                    aria-label="Close"
                    className="-mr-1 -mt-1 grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-white/5 hover:text-fg"
                  >
                    <CloseIcon />
                  </button>
                </div>
                <ul className="mt-3 flex max-h-[22dvh] flex-wrap gap-1.5 overflow-y-auto pb-3">
                  {current.places.map((p) => (
                    <li key={p.label} className="rounded-full border border-line px-2.5 py-1 text-[0.8125rem] text-fg/85">
                      {p.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Collapse>

          <div className={cn("px-5 pt-4", current && "border-t border-line")}>
            <div className="flex items-baseline justify-between">
              <h2 className="font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-faint">Countries</h2>
              <p className="font-mono text-[0.6875rem] text-faint">Drag to turn</p>
            </div>
          </div>
          <ul className="no-scrollbar fade-x flex snap-x scroll-px-5 gap-2 overflow-x-auto px-5 pb-4 pt-3">
            {countries.map((c) => {
              const active = c.name === selected;
              return (
                <li key={c.name} className="snap-start">
                  <button
                    type="button"
                    onClick={() => toggle(c.name)}
                    aria-pressed={active}
                    className={cn(
                      "flex h-10 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm transition-colors duration-300",
                      active
                        ? "border-accent bg-accent text-bg"
                        : "border-line bg-white/[0.02] text-fg/90 active:bg-white/5"
                    )}
                  >
                    {c.name}
                    <span className={cn("font-mono text-xs tabular-nums", active ? "text-bg/70" : "text-accent")}>
                      {c.places.length}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Pins paint over the globe but come after the headings in reading order. */}
      <PinLayer
        countries={countries}
        selected={selected}
        hovered={hovered}
        pins={pins}
        onSelect={toggle}
        onHover={setHovered}
      />
    </main>
  );
}

/* ------------------------------------------------------------------ */

function Intro({ places, countries, compact }: { places: number; countries: number; compact?: boolean }) {
  if (compact) {
    return (
      <div className="rise">
        <h1 className="text-[2.25rem] font-light leading-none tracking-[-0.04em]">Places visited</h1>
        <p className="mt-3 font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-muted">
          <span className="text-fg">{pad(places)}</span> places
          <span className="mx-2 text-faint">/</span>
          <span className="text-fg">{pad(countries)}</span> countries
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="rise flex items-center gap-2 font-mono text-[0.6875rem] uppercase tracking-[0.18em] text-muted">
        <span className="size-1.5 rounded-full bg-accent" />
        Travel log
      </p>
      <h1
        className="rise mt-6 text-[clamp(3rem,4.4vw,4.25rem)] font-light leading-[0.92] tracking-[-0.045em]"
        style={{ animationDelay: "60ms" }}
      >
        Places
        <br />
        visited
      </h1>
      <dl className="rise mt-9 grid grid-cols-2 gap-6" style={{ animationDelay: "140ms" }}>
        <Stat value={pad(countries)} label="Countries" />
        <Stat value={pad(places)} label="Places" />
      </dl>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dd className="font-mono text-[2rem] font-light leading-none tabular-nums tracking-[-0.04em]">{value}</dd>
      <dt className="mt-2 font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-faint">{label}</dt>
    </div>
  );
}

function CountryRow({
  country,
  index,
  open,
  onToggle,
  onHover,
}: {
  country: Country;
  index: number;
  open: boolean;
  onToggle: (name: string) => void;
  onHover: (name: string | null) => void;
}) {
  return (
    <li className="border-b border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onToggle(country.name)}
        onPointerEnter={() => onHover(country.name)}
        onPointerLeave={() => onHover(null)}
        onFocus={() => onHover(country.name)}
        onBlur={() => onHover(null)}
        className="group flex w-full items-center gap-4 py-3 text-left outline-none"
      >
        <span className="w-5 font-mono text-[0.6875rem] tabular-nums text-faint">{pad(index)}</span>
        <span
          className={cn(
            "flex-1 text-[0.9375rem] transition-colors duration-300",
            open ? "text-accent" : "text-fg/80 group-hover:text-fg group-focus-visible:text-fg"
          )}
        >
          {country.name}
        </span>
        <span
          className={cn(
            "size-1.5 rounded-full bg-accent transition-all duration-300",
            open ? "scale-100 opacity-100" : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-60"
          )}
        />
        <span className="w-6 text-right font-mono text-xs tabular-nums text-muted">{country.places.length}</span>
      </button>
      <Collapse open={open}>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 pb-3.5 pl-9 text-[0.8125rem] text-muted">
          {country.places.map((p) => (
            <li key={p.label} className="truncate">
              {p.label}
            </li>
          ))}
        </ul>
      </Collapse>
    </li>
  );
}

function Hint({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-center gap-3 font-mono text-[0.6875rem] uppercase tracking-[0.14em] text-faint", className)} style={{ animationDelay: "320ms" }}>
      <DragIcon />
      Drag to turn
      <span className="text-line-strong">·</span>
      Esc to reset
    </p>
  );
}

/** Height-animating wrapper: grid rows go from 0fr to 1fr. */
function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div
      className="grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pins                                                                */
/* ------------------------------------------------------------------ */

function PinLayer({
  countries,
  selected,
  hovered,
  pins,
  onSelect,
  onHover,
}: {
  countries: Country[];
  selected: string | null;
  hovered: string | null;
  pins: RefObject<PinRegistry>;
  onSelect: (name: string) => void;
  onHover: (name: string | null) => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" role="group" aria-label="Map pins">
      {countries.map((c) => (
        <Pin
          key={c.name}
          country={c}
          active={c.name === selected}
          hot={c.name === hovered}
          pins={pins}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </div>
  );
}

function Pin({
  country,
  active,
  hot,
  pins,
  onSelect,
  onHover,
}: {
  country: Country;
  active: boolean;
  hot: boolean;
  pins: RefObject<PinRegistry>;
  onSelect: (name: string) => void;
  onHover: (name: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    const btn = label.current;
    const registry = pins.current;
    if (!el || !btn || !registry) return;
    const handle = { el, w: btn.offsetWidth, h: btn.offsetHeight, side: "right" as const, hidden: false };
    registry.set(country.name, handle);
    const ro = new ResizeObserver(() => {
      const h = registry.get(country.name);
      if (h) {
        h.w = btn.offsetWidth;
        h.h = btn.offsetHeight;
      }
    });
    ro.observe(btn);
    return () => {
      ro.disconnect();
      registry.delete(country.name);
    };
  }, [country.name, pins]);

  return (
    <div ref={root} className="pin absolute left-0 top-0" data-side="right" data-active={active || undefined} style={{ opacity: 0 }}>
      <span aria-hidden className="pin-dot" />
      <button
        ref={label}
        type="button"
        onClick={() => onSelect(country.name)}
        onPointerEnter={() => onHover(country.name)}
        onPointerLeave={() => onHover(null)}
        aria-pressed={active}
        aria-label={`${country.name}, ${placesLabel(country.places.length)}`}
        className={cn("pin-label", hot && "is-hot")}
      >
        <span>{country.name}</span>
        <span className="pin-count">{country.places.length}</span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Layout measurement                                                  */
/* ------------------------------------------------------------------ */

/** The part of the screen not covered by the panels: the globe centres in it. */
function useFreeArea(
  sidebar: RefObject<HTMLElement | null>,
  header: RefObject<HTMLElement | null>,
  sheet: RefObject<HTMLElement | null>
): Insets {
  const [insets, setInsets] = useState<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const H = window.innerHeight;
      const W = window.innerWidth;
      const side = sidebar.current?.getBoundingClientRect();
      const top = header.current?.getBoundingClientRect();
      const bottom = sheet.current?.getBoundingClientRect();
      const desktop = !!side && side.width > 0;
      const next: Insets = desktop
        ? { left: side.right, top: 32, right: Math.min(64, W * 0.04), bottom: 32 }
        : {
            left: 16,
            right: 16,
            top: (top?.height ? top.bottom : 0) + 12,
            bottom: (bottom?.height ? H - bottom.top : 0) + 12,
          };
      setInsets((prev) =>
        prev.top === next.top && prev.left === next.left && prev.right === next.right && prev.bottom === next.bottom
          ? prev
          : next
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const r of [sidebar, header, sheet]) if (r.current) ro.observe(r.current);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [sidebar, header, sheet]);

  return insets;
}

/* ------------------------------------------------------------------ */

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function DragIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1" />
      <ellipse cx="8" cy="8" rx="2.75" ry="6.25" stroke="currentColor" strokeWidth="1" />
      <path d="M1.75 8h12.5" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}
