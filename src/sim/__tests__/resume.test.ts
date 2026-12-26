import { describe, expect, it } from 'vitest';
import { RunController, hasSavedRun, loadSavedRun, saveRunSummary } from '../run';
import { snapshotEncounter } from '../save';

const SAVE_KEY = 'bezel_bone_3d_save_v1';

function withStorage(fn: (store: Map<string, string>) => void): void {
  const store = new Map<string, string>();
  const prevLS = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  try {
    fn(store);
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prevLS;
  }
}

function playTurns(run: RunController, n: number): number {
  let played = 0;
  for (let i = 0; i < n && !run.encounter.finished; i++) {
    const swaps = run.encounter.board.legalSwaps();
    if (swaps.length === 0) break;
    const out = run.encounter.resolveTurn(swaps[i % swaps.length]!);
    if (out.legal) played++;
  }
  return played;
}

function winFight(run: RunController): void {
  run.encounter.enemy.hp = 0;
  run.encounter.won = true;
  run.encounter.finished = true;
}

describe('BB-G28: exact Continue Saved Run resume (Tithe Shop + mid-battle)', () => {
  it('saving in the Tithe Shop after buying/rerolling resumes directly in the shop with identical offers, Tithe and no duplicate payout', () => {
    withStorage((store) => {
      const run = new RunController({ mode: 'standard', seed: 20261225, kitId: 'acolyte' });
      playTurns(run, 2);
      winFight(run);
      run.completeCheckpoint(); // enters shop, pays checkpoint Tithe once
      expect(run.shop).not.toBeNull();
      const paidOnce = run.tithe;
      expect(paidOnce).toBeGreaterThan(0);

      // Buy a relic (if affordable) and reroll once.
      run.tithe += 60;
      expect(run.rerollShop()).toBe(true);
      const slot = run.shop!.relicOffers.findIndex((o) => !o.sold);
      let bought = false;
      if (slot >= 0) bought = run.buyRelicOffer(slot);
      expect(bought).toBe(true);
      run.resumeScreen = 'shop';
      saveRunSummary(run, 'shop');

      const saved = JSON.parse(store.get(SAVE_KEY)!) as { version: number; screen: string };
      expect(saved.version).toBe(2);
      expect(saved.screen).toBe('shop');

      const shopBefore = JSON.stringify(run.shop);
      const titheBefore = run.tithe;
      const relicsBefore = run.shelf.relics.map((r) => r.def.id + '@' + r.origin.x + ',' + r.origin.y + ':' + r.rotation);
      const rowsBefore = run.shelf.rows;

      const loaded = loadSavedRun()!;
      expect(loaded).not.toBeNull();
      expect(loaded.resumeScreen).toBe('shop');
      expect(loaded.shop).not.toBeNull();
      expect(JSON.stringify(loaded.shop)).toBe(shopBefore);
      expect(loaded.tithe).toBe(titheBefore);
      expect(loaded.shelf.rows).toBe(rowsBefore);
      expect(loaded.shelf.relics.map((r) => r.def.id + '@' + r.origin.x + ',' + r.origin.y + ':' + r.rotation)).toEqual(relicsBefore);
      expect(loaded.checkpointIndex).toBe(run.checkpointIndex);
      if (bought) expect(loaded.shop!.relicOffers[slot]!.sold).toBe(true);
      expect(loaded.shop!.rerollsDone).toBe(1);

      // Re-entering the shop for the same cleared checkpoint must never pay again.
      loaded.completeCheckpoint();
      expect(loaded.tithe).toBe(titheBefore);
      expect(JSON.stringify(loaded.shop)).toBe(shopBefore);

      // Save/continue again from the resumed shop: still identical, still no payout.
      saveRunSummary(loaded, 'shop');
      const again = loadSavedRun()!;
      expect(again.resumeScreen).toBe('shop');
      expect(again.tithe).toBe(titheBefore);
      expect(JSON.stringify(again.shop)).toBe(shopBefore);

      // Tampered save: shop screen stripped but checkpoint marked paid -> payout still guarded.
      const tampered = JSON.parse(store.get(SAVE_KEY)!) as Record<string, unknown>;
      tampered.screen = 'battle';
      tampered.shop = null;
      store.set(SAVE_KEY, JSON.stringify(tampered));
      const t = loadSavedRun()!;
      t.encounter.won = true;
      t.completeCheckpoint();
      expect(t.tithe).toBe(titheBefore);

      // Next checkpoint can still be paid normally.
      again.proceedToNextCheckpoint();
      expect(again.shop).toBeNull();
      winFight(again);
      const beforeNext = again.tithe;
      again.completeCheckpoint();
      expect(again.tithe).toBeGreaterThan(beforeNext);
    });
  });

  it('saving mid-battle resumes the exact turn, enemy HP/Ward, Candle, Fervour, board and relic charges deterministically', () => {
    withStorage(() => {
      const run = new RunController({ mode: 'standard', seed: 777001, kitId: 'acolyte' });
      // Advance to checkpoint 2 so Ward/Fervour systems are active.
      for (let cp = 0; cp < 2; cp++) {
        winFight(run);
        run.completeCheckpoint();
        run.proceedToNextCheckpoint();
      }
      const played = playTurns(run, 3);
      expect(played).toBeGreaterThan(0);
      expect(run.encounter.finished).toBe(false);
      // Make sure state is clearly mid-fight.
      run.encounter.enemy.hp = Math.max(1, run.encounter.enemy.hp - 3);
      run.shelf.relics[0]!.charge = Math.max(run.shelf.relics[0]!.charge, 1);
      run.resumeScreen = 'battle';
      saveRunSummary(run, 'battle');

      const before = snapshotEncounter(run.encounter);
      const loaded = loadSavedRun()!;
      expect(loaded.resumeScreen).toBe('battle');
      expect(loaded.shop).toBeNull();
      const after = snapshotEncounter(loaded.encounter);
      expect(after.turn).toBe(before.turn);
      expect(after.enemy.hp).toBe(before.enemy.hp);
      expect(after.enemy.ward).toEqual(before.enemy.ward);
      expect(after.enemy.wardNext).toEqual(before.enemy.wardNext);
      expect(after.wicks).toBe(before.wicks);
      expect(after.fervour).toBe(before.fervour);
      expect(after.board).toEqual(before.board);
      expect(after.shelf.relics.map((r) => [r.uid, r.charge, r.temper, r.kindle])).toEqual(before.shelf.relics.map((r) => [r.uid, r.charge, r.temper, r.kindle]));
      expect(after.log).toEqual(before.log);
      expect(after.rng).toEqual(before.rng);
      expect(loaded.encounter.shelf).toBe(loaded.shelf);
      expect(loaded.encounter.stateHash()).toBe(run.encounter.stateHash());
      expect(loaded.tithe).toBe(run.tithe);
      expect(loaded.checkpointIndex).toBe(run.checkpointIndex);

      // Determinism: the same next swap produces the same outcome and state on both.
      const swap = run.encounter.board.legalSwaps()[0]!;
      const a = run.encounter.resolveTurn(swap);
      const b = loaded.encounter.resolveTurn(swap);
      expect(b.damageDealt).toBe(a.damageDealt);
      expect(loaded.encounter.stateHash()).toBe(run.encounter.stateHash());
      expect(snapshotEncounter(loaded.encounter).board).toEqual(snapshotEncounter(run.encounter).board);
    });
  });

  it('legacy v1 saves still load safely (fresh encounter at the saved checkpoint, battle screen)', () => {
    withStorage((store) => {
      store.set(SAVE_KEY, JSON.stringify({
        mode: 'standard', seed: 4242, vigil: 1, kitId: 'acolyte', expandedRules: false,
        checkpointIndex: 3, tithe: 25, shelfRows: 3,
        relics: [{ id: 'knuckle_nail', x: 0, y: 0, rot: 0 }],
      }));
      const loaded = loadSavedRun()!;
      expect(loaded).not.toBeNull();
      expect(loaded.checkpointIndex).toBe(3);
      expect(loaded.tithe).toBe(25);
      expect(loaded.resumeScreen).toBe('battle');
      expect(loaded.encounter.turn).toBe(0);
      store.set(SAVE_KEY, '{not json');
      expect(loadSavedRun()).toBeNull();
    });
  });
});

describe('BB-G29: Victory Summary resume + defeat clears save', () => {
  it('victory summary save reloads onto the summary with exact victory state; Enter Tithe Shop pays once', () => {
    withStorage((store) => {
      const run = new RunController({ mode: 'standard', seed: 31337, kitId: 'acolyte' });
      playTurns(run, 3);
      winFight(run);
      run.encounter.wicks = 5;
      saveRunSummary(run, 'summary');
      const saved = JSON.parse(store.get(SAVE_KEY)!) as { screen: string; encounter: { finished: boolean; won: boolean } };
      expect(saved.screen).toBe('summary');
      expect(saved.encounter.finished).toBe(true);
      expect(saved.encounter.won).toBe(true);

      const loaded = loadSavedRun()!;
      expect(loaded).not.toBeNull();
      expect(loaded.resumeScreen).toBe('summary');
      expect(loaded.shop).toBeNull();
      expect(loaded.encounter.finished).toBe(true);
      expect(loaded.encounter.won).toBe(true);
      expect(loaded.encounter.turn).toBe(run.encounter.turn);
      expect(loaded.encounter.wicks).toBe(5);
      expect(loaded.encounter.enemy.hp).toBe(run.encounter.enemy.hp);
      expect(loaded.encounter.damageTotal).toBe(run.encounter.damageTotal);
      expect(loaded.checkpointIndex).toBe(0);
      expect(loaded.tithe).toBe(run.tithe);
      expect(loaded.runOver).toBe(false);

      // Summary -> Return to Title -> Continue again still lands on the summary.
      saveRunSummary(loaded);
      const again = loadSavedRun()!;
      expect(again.resumeScreen).toBe('summary');

      // Proceed to Tithe Shop pays the checkpoint Tithe exactly once.
      again.completeCheckpoint();
      expect(again.shop).not.toBeNull();
      const paid = again.tithe;
      expect(paid).toBeGreaterThan(0);
      expect(again.paidCheckpoints).toContain(0);
      saveRunSummary(again, 'shop');
      const shopLoaded = loadSavedRun()!;
      expect(shopLoaded.resumeScreen).toBe('shop');
      shopLoaded.completeCheckpoint();
      expect(shopLoaded.tithe).toBe(paid);
    });
  });

  it('a fb1c8de-era save of a won fight (screen battle, finished + won) reopens the Victory Summary', () => {
    withStorage((store) => {
      const run = new RunController({ mode: 'standard', seed: 4242, kitId: 'acolyte' });
      playTurns(run, 2);
      winFight(run);
      saveRunSummary(run, 'summary');
      const pre = JSON.parse(store.get(SAVE_KEY)!) as Record<string, unknown>;
      pre.screen = 'battle';
      store.set(SAVE_KEY, JSON.stringify(pre));
      const loaded = loadSavedRun()!;
      expect(loaded.resumeScreen).toBe('summary');
      expect(loaded.encounter.won).toBe(true);
      expect(loaded.encounter.turn).toBe(run.encounter.turn);
    });
  });

  it('final-checkpoint victory keeps runOver so the summary does not offer the shop again', () => {
    withStorage(() => {
      const run = new RunController({ mode: 'standard', seed: 99, kitId: 'acolyte' });
      run.checkpointIndex = 8;
      run.proceedToNextCheckpoint();
      expect(run.checkpointIndex).toBe(9);
      winFight(run);
      run.completeCheckpoint();
      expect(run.runOver).toBe(true);
      saveRunSummary(run, 'summary');
      const loaded = loadSavedRun()!;
      expect(loaded.resumeScreen).toBe('summary');
      expect(loaded.runOver).toBe(true);
      expect(loaded.runWon).toBe(true);
    });
  });

  it('defeat clears the active run save so no free retry is possible', () => {
    withStorage((store) => {
      const run = new RunController({ mode: 'standard', seed: 5150, kitId: 'acolyte' });
      playTurns(run, 2);
      saveRunSummary(run, 'battle');
      expect(hasSavedRun()).toBe(true);
      run.encounter.finished = true;
      run.encounter.won = false;
      run.encounter.wicks = 0;
      saveRunSummary(run, 'summary');
      expect(store.has(SAVE_KEY)).toBe(false);
      expect(hasSavedRun()).toBe(false);
      expect(loadSavedRun()).toBeNull();

      // Older save written while lost (finished, not won) is discarded on load and removed.
      store.set(SAVE_KEY, JSON.stringify({
        version: 2, screen: 'battle', mode: 'standard', seed: 5150, vigil: 1, kitId: 'acolyte', expandedRules: false,
        checkpointIndex: 0, tithe: 0, shelfRows: 3,
        relics: run.shelf.relics.map((r) => ({ id: r.def.id, x: r.origin.x, y: r.origin.y, rot: r.rotation })),
        encounter: { ...snapshotEncounter(run.encounter), finished: true, won: false },
      }));
      expect(loadSavedRun()).toBeNull();
      expect(store.has(SAVE_KEY)).toBe(false);
    });
  });
});

describe('BB-G30: locked shop offers persist across save/load', () => {
  it('locking and unlocking an offer survives save/load', () => {
    withStorage(() => {
      const run = new RunController({ mode: 'standard', seed: 8080, kitId: 'acolyte' });
      winFight(run);
      run.completeCheckpoint();
      expect(run.shop).not.toBeNull();
      expect(run.toggleOfferLock('relic', 1)).toBe(true);
      saveRunSummary(run); // what main.ts toggleOfferLock now does
      let loaded = loadSavedRun()!;
      expect(loaded.resumeScreen).toBe('shop');
      expect(loaded.shop!.relicOffers[1]!.locked).toBe(true);
      expect(JSON.stringify(loaded.shop)).toBe(JSON.stringify(run.shop));

      expect(loaded.toggleOfferLock('relic', 1)).toBe(true);
      saveRunSummary(loaded);
      loaded = loadSavedRun()!;
      expect(loaded.shop!.relicOffers[1]!.locked).toBe(false);

      // Locked offer survives a reroll after reload.
      loaded.toggleOfferLock('reagent', 0);
      loaded.tithe += 10;
      saveRunSummary(loaded);
      const lockedId = loaded.shop!.reagentOffers[0]!.id;
      const re = loadSavedRun()!;
      expect(re.shop!.reagentOffers[0]!.locked).toBe(true);
      re.rerollShop();
      saveRunSummary(re);
      const after = loadSavedRun()!;
      expect(after.shop!.reagentOffers[0]!.locked).toBe(true);
      expect(after.shop!.reagentOffers[0]!.id).toBe(lockedId);
    });
  });
});
