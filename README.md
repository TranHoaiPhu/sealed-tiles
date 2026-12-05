# Sealed Tiles

**A duel of hidden hands, built on the Zama Protocol (FHEVM).**

Two players each get five tiles (values 1–16) dealt by **onchain FHE randomness**. Only you can see your own hand. Over
five rounds you each commit one tile; round _r_ is worth _r_ points and the higher tile wins them. The catch is when to
use your best tiles. Throw a 16 into the 5-point round, or bait your opponent's high tile into a 1-point round with a
low one?

That choice only means something if nobody can see the cards. On a normal transparent chain the second player could read
the first player's tile from the mempool or from storage and always answer it perfectly. With FHE the tile on the table
stays encrypted until the game ends, so moving second gives no edge, and every deal can still be audited afterwards.

Built for the
[Zama Developer Program Mainnet Season 5: Confidential Gaming](https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming).

![Table view](docs/screenshot-table.png)

## How FHE keeps the game honest

| State                               | Who can read it                        | How                                                               |
| ----------------------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| Your 5 tiles (`euint8`)             | Only you                               | `FHE.randEuint8(16) + 1`, ACL `FHE.allow(tile, you)`              |
| The tile you commit each round      | Nobody until the end                   | Points to your encrypted tile; only the **slot index** is public  |
| Round winner                        | Both players                           | `FHE.gt` + `FHE.select` → encrypted outcome allowed to both       |
| Running scores                      | Each player sees only their own        | Encrypted accumulators, `FHE.allow(score, owner)`                 |
| Final scores + both full hands      | Everyone, after round 5                | `FHE.makePubliclyDecryptable` → KMS proof → `FHE.checkSignatures` |
| Winner, clear deal, per-round slots | Everyone, stored onchain on settlement | `settle()` writes `clearScore`, `clearHand`, `winner`             |

**Fairness.** The randomness comes from the FHEVM coprocessor (`FHE.randEuint8`). No player, frontend or contract owner
picks the tiles, and nobody can see them early. When the game ends, `settle()` accepts the 12 clear values (2 scores and
10 tiles) only together with a valid Zama KMS decryption proof. The contract checks that proof with
`FHE.checkSignatures` against the exact ciphertext handles it stored. A forged result reverts. The tests cover this
case. After settlement anyone can replay every round from the onchain record.

**Would the game break if the state were public?** Yes. With public hands, playing second is a guaranteed win: you
always answer with the cheapest tile that beats your opponent's. With public scores, the end of the game turns into pure
arithmetic. The bluffing and timing only exist because the state is encrypted.

**Liveness.** If your opponent stops responding after you committed a tile, `claimTimeout()` gives you the win once the
`moveTimeout` window (default 1 h) has passed.

## Repository layout

```
contracts/SealedTiles.sol     the game (FHEVM Solidity, ZamaEthereumConfig)
test/SealedTiles.ts           17 tests on the FHEVM mock (deal privacy, ACL, scoring, forged-proof rejection, timeouts)
tasks/SealedTiles.ts          CLI: create / join / hand / play / settle / smoke (full game end to end)
deploy/deploy.ts              hardhat-deploy script; also writes frontend/src/contracts/SealedTiles.json
frontend/                     Vite + React + ethers v6 UI (local mock or Sepolia via @zama-fhe/relayer-sdk)
```

Based on the official [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template) (`@fhevm/solidity`
0.11, `@fhevm/hardhat-plugin` 0.4, `@zama-fhe/relayer-sdk` 0.4).

## Run it locally (FHEVM mock, no wallet needed)

Requirements: Node.js 20+.

```bash
npm install && npm --prefix frontend install
npm test                         # 17 contract tests on the FHEVM mock

# terminal 1: local Hardhat node with the FHEVM mock
npx hardhat node

# terminal 2: deploy and start the UI
npx hardhat deploy --network localhost
npm run frontend:dev             # http://localhost:5173/?net=local
```

Open the app in two browser windows. In each one, pick a different **local test account** from the header (Account #1
and Account #2). These are Hardhat's public test keys and only work on the local node. Create a table in one window,
join it in the other, press **Unseal my hand** (one signature per session), and play.

There is also a CLI game and a headless browser end-to-end test:

```bash
npx hardhat --network localhost task:smoke   # plays a whole game with signers 0 and 1, then settles
npm --prefix frontend run e2e:local          # two headless Chrome players, 5 rounds, reveal & settle
```

## Deploy to Sepolia

Use a **throwaway dev wallet** that only holds free Sepolia ETH. Keys are read from the environment only, and `.env` is
gitignored.

```bash
cp .env.example .env              # set SEPOLIA_PRIVATE_KEY (and optionally SEPOLIA_RPC_URL)
npm run deploy:sepolia            # deploys and writes the address into frontend/src/contracts/SealedTiles.json
npx hardhat --network sepolia task:smoke   # optional, needs SEPOLIA_GUEST_PRIVATE_KEY (second funded wallet)
npm run frontend:dev              # open http://localhost:5173/?net=sepolia with MetaMask on Sepolia
```

On Sepolia the UI uses `@zama-fhe/relayer-sdk/web` against the public testnet relayer (no API key). User decryption
needs one EIP-712 signature per session. Settlement fetches the KMS public-decryption proof and submits it onchain.

## Demo video script (≤ 3 min, recorded and narrated by a real person)

Setup before recording: two browser windows side by side (two browser profiles, each with its own MetaMask dev account
on Sepolia), a fresh table not yet created, and the repo open in an editor tab.

| Time      | On screen                                                              | Say (roughly)                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:20 | Your face or the lobby                                                 | "Hi, I'm Phú. This is Sealed Tiles, a two-player duel of hidden hands on the Zama Protocol. On a public chain it can't work, because whoever moves second sees your card."                                                       |
| 0:20–0:45 | Window A: **Create open table**; Window B: **Join**                    | "Joining deals five tiles to each of us with onchain FHE randomness. Nobody, not even the contract, knows the values."                                                                                                           |
| 0:45–1:10 | Both windows: **Unseal my hand** (one signature)                       | "One signature and only I can decrypt my own hand. My opponent's tiles stay locked. Round r is worth r points."                                                                                                                  |
| 1:10–2:00 | Play 2–3 rounds, sometimes B commits first                             | "I commit a tile. Only the slot is public, the value stays encrypted, so going second gives no advantage. The contract compares the tiles under FHE and tells both of us who won the round. Each of us only sees our own score." |
| 2:00–2:30 | Finish the rounds → **Reveal & settle** → Verified panel, Etherscan tx | "After round five everything becomes publicly decryptable. Settle submits the KMS proof, the contract checks it with FHE.checkSignatures, and the whole deal is recorded onchain, so anyone can audit it."                       |
| 2:30–2:50 | Editor: `contracts/SealedTiles.sol` (`joinGame`, `_resolveRound`)      | "About 300 lines of Solidity and 17 tests, including one that rejects a forged result."                                                                                                                                          |
| 2:50–3:00 | Lobby / repo URL                                                       | "Sealed Tiles: hands that stay hidden until they're played. Code is on GitHub. Thanks!"                                                                                                                                          |

## Contract API (summary)

| Function                                         | Notes                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| `createGame(address invited)`                    | `address(0)` = open table                                                |
| `joinGame(id)`                                   | Deals 2×5 encrypted tiles, initializes encrypted scores                  |
| `playTile(id, slot)`                             | Commit slot 0–4; second commit resolves the round under FHE              |
| `getHand / getScore / getRoundOutcome`           | Ciphertext handles (user-decrypt with the relayer SDK)                   |
| `revealHandles(id)` → `settle(id, clear, proof)` | Public decryption + `FHE.checkSignatures`, records winner and clear deal |
| `claimTimeout(id)` / `cancelGame(id)`            | Liveness and lobby hygiene                                               |

![Verified result](docs/screenshot-verified.png)

## License

[BSD-3-Clause-Clear](LICENSE), the same license as the Zama template this project is based on.
