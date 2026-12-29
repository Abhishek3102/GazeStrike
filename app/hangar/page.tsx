"use client";

import { useHydrated } from "@/lib/store/useHydrated";
import { useStore, isAircraftUnlocked } from "@/lib/store/useStore";
import { AIRCRAFT, RETICLES, getAircraft } from "@/lib/engine/content";

export default function HangarPage() {
  const hydrated = useHydrated();
  const settings = useStore((s) => s.settings);
  const progress = useStore((s) => s.progress);
  const equip = useStore((s) => s.equipAircraft);
  const equipReticle = useStore((s) => s.equipReticle);
  const xp = hydrated ? progress.xp : 0;
  const credits = hydrated ? progress.credits : 0;
  const owned = hydrated ? progress.ownedReticles ?? ["classic"] : ["classic"];
  const equippedReticle = hydrated ? progress.reticle ?? "classic" : "classic";

  const buy = (id: string) => useStore.getState().buyReticle(id);

  return (
    <main className="container" style={{ padding: "40px 24px 80px" }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Hangar</div>
      <h1 style={{ marginBottom: 24 }}>Aircraft</h1>
      <div className="grid grid-2" style={{ gap: 16 }}>
        {AIRCRAFT.map((a) => {
          const unlocked = isAircraftUnlocked(a.id, xp);
          const equipped = settings.aircraftId === a.id;
          return (
            <div className="panel" key={a.id} style={{ opacity: unlocked ? 1 : 0.5, borderColor: equipped ? a.color : undefined }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <div style={{ fontFamily: "var(--font-display)", fontSize: 22, color: a.color }}>{a.name}</div>
                {equipped && <span className="mono" style={{ color: "var(--green)", fontSize: 11 }}>EQUIPPED</span>}
              </div>
              <div className="mono muted" style={{ fontSize: 11, marginBottom: 12 }}>{a.tagline}</div>
              <div className="grid grid-2" style={{ gap: 6, marginBottom: 12 }}>
                <div className="kv"><span>Hull</span><b>{a.hull}</b></div>
                <div className="kv"><span>Shield</span><b>{a.shield}</b></div>
                <div className="kv"><span>Damage</span><b>{a.damage}x</b></div>
                <div className="kv"><span>Cooling</span><b>{a.cooling}</b></div>
                <div className="kv"><span>Retention</span><b>{a.retentionMs} ms</b></div>
                <div className="kv"><span>Unlock XP</span><b>{a.unlockXp}</b></div>
              </div>
              <div className="mono" style={{ fontSize: 12, color: "var(--yellow)", marginBottom: 10 }}>
                SPECIAL [F]: {a.specialName.toUpperCase()} — {a.specialDesc}
              </div>
              {unlocked ? (
                <button
                  className={equipped ? "btn btn-ghost btn-sm" : "btn btn-primary btn-sm"}
                  onClick={() => equip(a.id)}
                  disabled={equipped}
                >
                  {equipped ? "Equipped" : "Equip"}
                </button>
              ) : (
                <div className="mono muted" style={{ fontSize: 11 }}>Locked · need {a.unlockXp} XP</div>
              )}
            </div>
          );
        })}
      </div>

      <div className="row-between" style={{ marginTop: 40, marginBottom: 12, alignItems: "baseline" }}>
        <h2 style={{ margin: 0 }}>Quartermaster · reticle skins</h2>
        <span className="mono" style={{ fontSize: 12, color: "var(--yellow)" }}>{credits} CR available</span>
      </div>
      <div className="grid grid-4" style={{ gap: 12 }}>
        {RETICLES.map((r) => {
          const isOwned = owned.includes(r.id);
          const isEquipped = equippedReticle === r.id;
          return (
            <div className="panel-flat" key={r.id} style={{ borderColor: isEquipped ? "var(--cyan)" : undefined }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: 18 }}>{r.name}</div>
              <div className="mono muted" style={{ fontSize: 11, margin: "4px 0 10px" }}>
                {r.price === 0 ? "FREE" : `${r.price} CR`}
              </div>
              {isEquipped ? (
                <span className="mono" style={{ color: "var(--green)", fontSize: 11 }}>EQUIPPED</span>
              ) : isOwned ? (
                <button className="btn btn-primary btn-sm" onClick={() => equipReticle(r.id)}>Equip</button>
              ) : (
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={credits < r.price}
                  onClick={() => { if (buy(r.id)) equipReticle(r.id); }}
                >
                  {credits < r.price ? `Need ${r.price - credits} CR` : `Buy · ${r.price} CR`}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="mono muted" style={{ fontSize: 11, marginTop: 12 }}>
        Credits come from every sortie. Reticle skins change the yellow aim circle in game.
      </p>

      <p className="mono muted" style={{ fontSize: 11, marginTop: 20 }}>
        Equipped: {getAircraft(settings.aircraftId).name}
      </p>
    </main>
  );
}
