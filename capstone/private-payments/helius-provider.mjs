/**
 * Helius integration gate. Its documented public deposit/withdrawal paths expose
 * amounts, and its normal send API may withdraw to an unregistered recipient.
 * Those paths have not passed REQ-CREW-005 or atomic recipient-fee tests.
 */
export class HeliusPrivacyProvider {
  async isQualified() { return false; }
  async hasPrivateWallet() { throw new Error('Helius provider qualification pending'); }
  async balance() { throw new Error('Helius provider qualification pending'); }
  async submit() { throw new Error('Helius provider qualification pending'); }
  async lookup() { throw new Error('Helius provider qualification pending'); }
}
