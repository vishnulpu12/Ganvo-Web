import { randomUUID } from "node:crypto";

// Preserve the IST clock time and clamp month-end dates to the last day of the target month.
export function expiresAt(start, months) {
  if (!months) return start + 86400000;
  const offset = 330 * 60000;
  const end = new Date(start + offset);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months + 1, 0);
  end.setUTCDate(Math.min(day, end.getUTCDate()));
  return end.getTime() - offset;
}

function active(account, now) {
  return Object.entries(account?.passes ?? {})
    .filter(([, p]) => p.startsAt <= now && p.expiresAt > now)
    .sort((a, b) => a[1].expiresAt - b[1].expiresAt);
}
function holds(account, now) {
  // Netlify may terminate a request before cleanup. Release orphaned holds after two minutes.
  return Object.fromEntries(Object.entries(account?.holds ?? {}).filter(([, h]) => h.at > now - 120000));
}
function available(pass, id, pending) {
  const held = Object.values(pending).filter((h) => h.orderId === id).length;
  return Number.isSafeInteger(pass.remaining) ? Math.max(0, pass.remaining - held) : 0;
}
export function summary(account, now, enabled) {
  const pending = holds(account, now);
  const current = enabled
    ? active(account, now).map(([id, pass]) => ({
        id: pass.pack,
        expiresAt: pass.expiresAt,
        credits: available(pass, id, pending),
      }))
    : [];
  return {
    paid: current.length > 0,
    credits: current.reduce((sum, p) => sum + p.credits, 0),
    current,
    trialUsed: !!account?.trialUsed,
  };
}

export async function holdCredit(ref, now) {
  const id = randomUUID();
  const result = await ref.transaction((account) => {
    // RTDB calls the transaction with null on a cold cache. A null compare-and-set
    // retries with the server value when a wallet already exists.
    if (account === null) return null;
    const pending = holds(account, now);
    const pass = active(account, now).find(([key, p]) => available(p, key, pending) > 0);
    if (!pass) return;
    pending[id] = { orderId: pass[0], at: now };
    return { ...account, holds: pending };
  });
  return result.committed && result.snapshot.val()?.holds?.[id] ? id : null;
}

export async function settleCredit(ref, id, charge) {
  const result = await ref.transaction((account) => {
    if (account === null) return null;
    const hold = account.holds?.[id];
    if (!hold) return;
    const pass = account.passes[hold.orderId];
    if (charge) {
      if (!(pass.remaining > 0)) return;
      pass.remaining--;
    }
    delete account.holds[id];
    return account;
  });
  if (!result.committed || !result.snapshot.val()) throw new Error("Credit settlement unavailable");
  return result.snapshot.val();
}
