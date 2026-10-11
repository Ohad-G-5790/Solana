import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_VENUES_PATH, distanceKm, generateWorld, Rng } from "./index.ts";

test("rng is deterministic", () => {
  const a = new Rng("x");
  const b = new Rng("x");
  assert.equal(a.next(), b.next());
  assert.equal(a.int(1, 10), b.int(1, 10));
  assert.equal(a.seedHex("l"), b.seedHex("l"));
});

test("distance Berlin to Prague is roughly 280 km", () => {
  const d = distanceKm({ lat: 52.52, lng: 13.405 }, { lat: 50.0755, lng: 14.4378 });
  assert.ok(d > 250 && d < 300, `got ${d}`);
});

test("world generates the requested scale with unique bands", { skip: !existsSync(DEFAULT_VENUES_PATH) }, () => {
  const w = generateWorld({ bands: 100, crewPerCity: 100, fansPerCity: 50 });
  assert.equal(w.bands.length, 100);
  assert.equal(new Set(w.bands.map((b) => b.name)).size, 100);
  assert.ok(w.bands.every((b) => b.name.length <= 32));
  assert.equal(w.crew.length, w.cities.length * 100);
  assert.ok(w.fans.length >= w.cities.length * 8, "fans scale with city population");
  const berlin = w.fans.filter((f) => f.city === "Berlin").length;
  const salzburg = w.fans.filter((f) => f.city === "Salzburg").length;
  assert.ok(berlin > salzburg, `big cities have more fans (${berlin} vs ${salzburg})`);
  assert.ok(w.venues.length >= w.cities.length * 2, "at least two venues per city");
  for (const v of w.venues) {
    assert.ok(v.capacity > 50 && v.capacity < 20000, `${v.name} capacity ${v.capacity}`);
    // from southern Spain to northern Denmark, from Bilbao to Košice
    assert.ok(v.lat > 36 && v.lat < 58 && v.lng > -10 && v.lng < 25, `${v.name} coordinates`);
    assert.ok(w.cities.some((c) => c.name === v.city), `${v.name} city ${v.city} is in cities`);
  }
  const again = generateWorld({ bands: 100, crewPerCity: 100, fansPerCity: 50 });
  assert.deepEqual(again.bands[0], w.bands[0]);
});

test("keys already on chain never move: adding countries leaves the first wave's seeds as they were", { skip: !existsSync(DEFAULT_VENUES_PATH) }, () => {
  const w = generateWorld({ seed: "greenroom-2026", bands: 100, crewPerCity: 1, fansPerCity: 10 });
  // the first venue, the last first-wave venue, the demo band (Cinema of Royal Street) and a fan, as registered on devnet
  assert.equal(w.venues[0].seed, "82fb92b776716d774e8a82ee9ac7aa0ed4a8b748aa28415ae5d6ed9ae9e9fef9");
  assert.equal(w.venues[135].seed, "f4435161ac3d67a856c0ffafb3bd4fddb8aaa8d817502ceda0d647da1661bb37");
  assert.equal(w.bands[0].name, "Cinema of Royal Street");
  assert.equal(w.bands[0].seed, "05eb31216a1dd0a28de317c8b08dcfcb97ee47bf2a5e535228e327b07ee6f28e");
  assert.equal(w.fans[5].seed, "e067fb05889205821c8f66d0c9fdec0a3d6472b19a2bae4b494fe5b7d0fc5c23");
});

test("every city has at least two venues, in its own country and wave", { skip: !existsSync(DEFAULT_VENUES_PATH) }, () => {
  const w = generateWorld({ bands: 1, crewPerCity: 1, fansPerCity: 8 });
  for (const c of w.cities) {
    const here = w.venues.filter((v) => v.city === c.name);
    assert.ok(here.length >= 2, `${c.name} has ${here.length} venue(s)`);
    for (const v of here) {
      assert.equal(v.country, c.country, `${v.name} is in ${c.country}`);
      assert.equal(v.wave ?? 1, c.wave ?? 1, `${v.name} is in the same wave as ${c.name}`);
    }
  }
  assert.ok(!w.bands.some((b) => /^(the )?broken mirrors$/i.test(b.name)), "no real band names");
});
