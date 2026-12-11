# Deploy the Greenroom capstone to Solana Devnet

This workspace is the USDC escrow used by the Capstone web experience. Deploy it at a fresh Solana program address. The original SOL program address belongs to the existing Greenroom demo.

## Build and test

Use Ubuntu or WSL with the course versions from [README.md](README.md). Run from the repository root:

```sh
cd "Greenroom Tours"
npm ci --ignore-scripts
npm run build:program
npm test
npm run test:validator
```

The build produces `target/deploy/greenroom.so`, `target/deploy/greenroom-keypair.json`, and `target/idl/greenroom.json`. Store the generated program keypair in your deployment secret store if you intend to deploy at that same address. Keep the upgrade authority and processor keypairs in secret storage as well.

## Deploy and initialize

Use a funded Devnet SOL signer as payer and upgrade authority. Set these variables to the file path or public addresses for the new deployment. Choose the supported six-decimal SPL Token mint for your Devnet environment. The configured mint is immutable.

```sh
export CAPSTONE_NETWORK=devnet
export CAPSTONE_AUTHORITY_KEYPAIR="/absolute/path/to/devnet-authority.json"
export CAPSTONE_MINT="<devnet-usdc-mint>"
export CAPSTONE_GREENROOM="<fee-recipient-wallet>"
export CAPSTONE_PROCESSOR="<processing-wallet>"

PROGRAM_ID="$(solana-keygen pubkey target/deploy/greenroom-keypair.json)"
solana program deploy --url devnet \
  --keypair "$CAPSTONE_AUTHORITY_KEYPAIR" \
  --upgrade-authority "$CAPSTONE_AUTHORITY_KEYPAIR" \
  --program-id target/deploy/greenroom-keypair.json \
  target/deploy/greenroom.so
solana program show --url devnet "$PROGRAM_ID"

node scripts/initialize-escrow.mjs
node scripts/initialize-escrow.mjs --send
```

Devnet (Agave 4.x) accepts only SBPF v3 executables; the loader rejects v0 and v2 with "Detected sbpf_version required by the executable which are not enabled". `npm run build:program` builds v3 (`--arch v3`; override with `GREENROOM_SBPF_ARCH`). Solana CLI 3.1.x cannot parse a v3 ELF, so deploy and upgrade with an Agave 4.x CLI.

The initializer first prints the derived configuration address, mint, fee destination, and processing wallet. Only `--send` signs and submits the instruction. A repeated run checks the existing configuration. Prepare the fee recipient’s canonical USDC token account and fund the processor with Devnet SOL. Any role paying an action fee needs the configured SPL token. These are test funds.

## Connect the web deployment

Set `NEXT_PUBLIC_CAPSTONE_PROGRAM_ID` in the Capstone web build to the new public program address, and select Devnet RPC for the web connection. Open `/capstone` after deploying the web build. If using the Node sponsorship service, set `NEXT_PUBLIC_CAPSTONE_SPONSOR_URL` to its endpoint and configure its secret key outside the web bundle. That key must correspond to the same processor public address used above. A static web deployment can omit the sponsor URL. Keep private keypairs out of public web configuration.

Validate the deployed Capstone page with test wallets. Use separate band and venue signers, and exercise ticket purchase, scan-budget funding, check-in, and program-state refresh. Re-run the local acceptance suite for exact clock boundaries and refund and settlement paths. Live professional payments require a separately qualified provider before activation.
