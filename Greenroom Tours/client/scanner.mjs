/**
 * The callback must submit and confirm this scanner's own transaction signature
 * with the configured Greenroom processing wallet as the Solana fee payer.
 */
export async function scanTicket({ online, submitAndConfirm, updateStatus = () => {} }) {
  if (!online) {
    updateStatus("Offline");
    return "Offline";
  }

  updateStatus("Pending");
  let result;
  try {
    result = await submitAndConfirm();
  } catch {
    // An RPC timeout does not establish whether the scanner's signature landed.
    // The calling app should reconcile that signature before offering a retry.
    return "Pending";
  }

  const status = result?.confirmed === true && result.error === null
    ? "Admit"
    : result?.confirmed === true && result.error === "DuplicateScan"
      ? "Already checked in"
      : result?.confirmed === true
        ? "Refused"
        : "Pending";
  if (status !== "Pending") updateStatus(status);
  return status;
}
