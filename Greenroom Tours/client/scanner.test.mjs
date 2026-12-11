import test from "node:test";
import assert from "node:assert/strict";
import { scanTicket } from "./scanner.mjs";

test("successful confirmation of the scanner's signature admits once", async () => {
  const events = [];
  const ownScan = (error) => scanTicket({
    online: true,
    submitAndConfirm: async () => ({ confirmed: true, error }),
    updateStatus: (status) => events.push(status),
  });
  assert.equal(await ownScan(null), "Admit");
  assert.equal(await ownScan("DuplicateScan"), "Already checked in");
  assert.deepEqual(events, ["Pending", "Admit", "Pending", "Already checked in"]);
});

test("offline, unknown and failed submissions never admit", async () => {
  assert.equal(await scanTicket({ online: false, submitAndConfirm: assert.fail }), "Offline");
  assert.equal(await scanTicket({ online: true, submitAndConfirm: async () => { throw Error("timeout"); } }), "Pending");
  assert.equal(await scanTicket({ online: true, submitAndConfirm: async () => ({ confirmed: false, error: null }) }), "Pending");
  assert.equal(await scanTicket({ online: true, submitAndConfirm: async () => ({ confirmed: true, error: "Time" }) }), "Refused");
});
