# Sealed Tiles Frontend

Web UI for **Sealed Tiles** — a two-player hidden-hand duel powered by Zama FHEVM.

## Prerequisites

- Node.js 20+ (tested on Node 24)
- Contract deployed via Hardhat (`frontend/src/contracts/SealedTiles.json`) or `VITE_SEALED_TILES_ADDRESS`

Install dependencies:

```bash
cd frontend
npm install
```

## Run Locally (Hardhat FHEVM Mock)

1. From the repository root, start the local Hardhat FHEVM node and deploy the contract:

```bash
npx hardhat node
# in another terminal:
npx hardhat deploy --network localhost
```

2. Start the frontend:

```bash
npm run frontend:dev
# or inside ./frontend:
npm run dev
```

3. Open `http://localhost:5173/?net=local` in two browser tabs. Select **Account #1** in tab 1 and **Account #2** in tab 2 (selection is saved in `sessionStorage` per tab).

## Run on Sepolia

1. Deploy `SealedTiles` to Sepolia from the repository root so `frontend/src/contracts/SealedTiles.json` contains chain `11155111` (or set `VITE_SEALED_TILES_ADDRESS=0x...`):

```bash
npx hardhat deploy --network sepolia
```

2. Build or run dev server and open `?net=sepolia` with MetaMask (or another injected wallet) connected to Sepolia (`11155111`). The Zama Sepolia relayer SDK (`@zama-fhe/relayer-sdk`) is lazy-loaded and requires no API key.

## Build, Typecheck & Headless E2E

```bash
cd frontend
npm run typecheck
npm run build
npm run e2e:local
```

`e2e:local` launches headless Chrome (`/usr/bin/google-chrome`) with two isolated browser contexts (Dev Account #1 host and #2 guest) against a local preview server and plays a full 5-round game through public decryption and onchain settlement. It expects `npx hardhat node` to already be running at `http://127.0.0.1:8545` with `SealedTiles` deployed.
