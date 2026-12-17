"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  Plus,
  Minus,
  Check,
  X,
  ChevronDown,
} from "lucide-react";
import { Meal, money } from "@/lib/catalog";
import { formatInTimeZone } from "date-fns-tz";
import { ZONE } from "@/lib/domain";
export default function Storefront({
  menu,
  packs,
  batch,
}: {
  menu: Meal[];
  packs: { size: number; price: number; label: string; note: string }[];
  batch: {
    id: string;
    production: string;
    cutoff: string;
    pickup: string;
    suspended: boolean;
  };
}) {
  const [size, setSize] = useState(3),
    [counts, setCounts] = useState<Record<string, number>>({}),
    [detail, setDetail] = useState<Meal | null>(null),
    [checkout, setCheckout] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!detail && !checkout) return;
    const previous = document.activeElement as HTMLElement | null;
    const modal = document.querySelector<HTMLElement>("[role=dialog]");
    const focusables = () =>
      Array.from(
        modal?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,a[href]",
        ) || [],
      );
    focusables()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDetail(null);
        setCheckout(false);
      }
      if (e.key === "Tab") {
        const f = focusables(),
          first = f[0],
          last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [detail, checkout]);
  const count = Object.values(counts).reduce((a, b) => a + b, 0),
    pack = packs.find((p) => p.size === size)!;
  const date = formatInTimeZone(new Date(batch.pickup), ZONE, "EEE d MMM");
  function adjust(id: string, d: number) {
    setCounts((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) }));
  }
  async function pay(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const fingerprint = JSON.stringify([
      size,
      counts,
      batch.id,
      f.get("name"),
      f.get("email"),
      f.get("phone"),
    ]);
    let key = sessionStorage.getItem("rm-checkout-key");
    if (!key || sessionStorage.getItem("rm-cart") !== fingerprint) {
      key = crypto.randomUUID();
      sessionStorage.setItem("rm-checkout-key", key);
      sessionStorage.setItem("rm-cart", fingerprint);
    }
    try {
      const r = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key,
          pack_size: size,
          batch_id: batch.id,
          items: Object.entries(counts)
            .filter(([, q]) => q > 0)
            .map(([meal_id, quantity]) => ({ meal_id, quantity })),
          name: f.get("name"),
          email: f.get("email"),
          phone: f.get("phone"),
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      location.href = data.url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <main>
      <section className="menu-section" id="menu">
        <div className="section-heading">
          <div>
            <h2>Order ready meals</h2>
          </div>
          <p>
            Pickup {date} at {formatInTimeZone(new Date(batch.pickup), ZONE, "h:mm a")}
            <br />
            CrossFit Ocean Grove
            <br />
            Order by {formatInTimeZone(new Date(batch.cutoff), ZONE, "EEE d MMM, h:mm a")}
          </p>
        </div>
        {batch.suspended && <p className="notice">Orders are paused for this pickup.</p>}
        <p className="notice">Preview · Live payments are disabled.</p>
        <div className="pack-label">
          <span>
            <b>CHOOSE YOUR PACK</b>
          </span>
          <small>Mix & match any meals.</small>
        </div>
        <div className="packs">
          {packs.map((p) => (
            <button
              key={p.size}
              className={"pack " + (size === p.size ? "selected" : "")}
              aria-pressed={size === p.size}
              onClick={() => {
                if (size === p.size) return;
                setSize(p.size);
                setCounts({});
              }}
            >
              <div>
                <strong>{p.size}RM</strong>
                <span>{p.label}</span>
              </div>
              <div>
                <b>{money(p.price)}</b>
                <small>
                  {p.size} {p.size === 1 ? "meal" : "meals"} ·{" "}
                  {money(p.price / p.size)} / meal
                </small>
              </div>
              {p.size === 5 && <i>BEST VALUE</i>}
              <span className="radio">
                {size === p.size && <Check size={12} />}
              </span>
            </button>
          ))}
        </div>
        <div className="meal-label">
          <span>
            <b>CHOOSE YOUR MEALS</b>
          </span>
          <span className="selection-count" aria-live="polite">
            {count} / {size} meals selected
          </span>
        </div>
        <div className="meal-grid">
          {menu.map((m) => (
            <article className="meal-card" key={m.id}>
              <button
                className="meal-photo"
                onClick={() => setDetail(m)}
                aria-label={"View " + m.name}
              >
                <Image
                  src={m.image}
                  alt={m.name}
                  width={700}
                  height={700}
                  sizes="(max-width: 1050px) 45vw, 23vw"
                />
                <span className="photo-arrow">
                  <ArrowUpRight size={21} />
                </span>
              </button>
              <div className="meal-content">
                <h3>{m.name}</h3>
                <p>{m.description}</p>
                <div className="card-bottom">
                  <button className="details" onClick={() => setDetail(m)}>
                    Ingredients & details <ChevronDown size={13} />
                  </button>
                  <div className="stepper">
                    <button
                      aria-label={"Remove " + m.name}
                      disabled={!counts[m.id]}
                      onClick={() => adjust(m.id, -1)}
                    >
                      <Minus size={14} />
                    </button>
                    <b>{counts[m.id] || 0}</b>
                    <button
                      aria-label={"Add " + m.name}
                      disabled={count >= size || batch.suspended}
                      onClick={() => adjust(m.id, 1)}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
        <div className="menu-note">
          Illustrative menu & pricing · Food photography is representative.
          Nutrition is unverified; no confirmed nutrition claims are provided.
          Ingredients and allergens require kitchen approval.
        </div>
        <div className="pack-summary">
          <div>
            <span className="eyebrow">YOUR {size}RM PACK</span>
            <strong>
              {count === size
                ? "Your pack is ready to review."
                : `Choose ${size - count} more ${size - count === 1 ? "meal" : "meals"} to complete your pack.`}
            </strong>
            <small>
              Collection {date} ·{" "}
              {formatInTimeZone(new Date(batch.pickup), ZONE, "h:mm a")} ·
              CrossFit Ocean Grove
            </small>
          </div>
          <b>
            {money(pack.price)} <small>AUD</small>
          </b>
          <button
            className="button lime"
            disabled={count !== size || batch.suspended}
            onClick={() => setCheckout(true)}
          >
            Review your pack <ArrowRight size={18} />
          </button>
        </div>
      </section>
      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={detail.name}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="close"
              aria-label="Close details"
              onClick={() => setDetail(null)}
            >
              <X />
            </button>
            <Image
              className="detail-img"
              src={detail.image}
              alt={detail.name}
              width={700}
              height={700}
              sizes="500px"
            />
            <h2>{detail.name}</h2>
            <p>{detail.description}</p>
            <h4>Illustrative ingredients</h4>
            <p>{detail.ingredients}</p>
            <h4>Allergen information · unverified</h4>
            <p>{detail.allergens}</p>
            <p className="notice">
              Nutrition unverified. Do not use this preview to make dietary or
              allergy decisions. Final recipe and allergen information must be
              approved before orders open.
            </p>
          </section>
        </div>
      )}
      {checkout && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Review your pack"
          >
            <button
              className="close"
              aria-label="Close checkout"
              onClick={() => setCheckout(false)}
            >
              <X />
            </button>
            <h2>Your {size}RM pack.</h2>
            {menu
              .filter((m) => counts[m.id])
              .map((m) => (
                <div className="checkout-line" key={m.id}>
                  <span>
                    {counts[m.id]} × {m.name}
                  </span>
                  <Check size={15} />
                </div>
              ))}
            <p>
              Pickup: {date},{" "}
              {formatInTimeZone(new Date(batch.pickup), ZONE, "h:mm a")}
              <br />
              CrossFit Ocean Grove
            </p>
            <form onSubmit={pay}>
              <label>
                Full name
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={100}
                />
              </label>
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                Phone
                <input
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  required
                  minLength={8}
                />
              </label>
              <div className="checkout-line">
                <strong>Total (AUD)</strong>
                <strong>{money(pack.price)}</strong>
              </div>
              <p className="notice">
                Preview only. Stripe test payments are available after setup.
                Your order is confirmed only after payment verification. No live
                payments.
              </p>
              {error && (
                <div role="alert">
                  <p className="error">{error}</p>
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => {
                      sessionStorage.removeItem("rm-checkout-key");
                      setError(
                        "New checkout attempt ready. Continue when you are ready.",
                      );
                    }}
                  >
                    Start a fresh attempt
                  </button>
                </div>
              )}
              <button className="button lime full" disabled={busy}>
                {busy ? "Preparing checkout…" : "Continue to test checkout"}{" "}
                <ArrowRight size={18} />
              </button>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
