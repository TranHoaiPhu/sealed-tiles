# Submission checklist: Zama Developer Program Mainnet Season 5 (Confidential Gaming)

- Contest page: https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming
- Submission form: https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming
- **Hard deadline: Dec 14, 2026 23:59 AoE = Tue Dec 15, 2026 18:59 (Asia/Saigon, UTC+7)**
- Prizes: 2,500 / 1,500 / 1,000 cUSDT (confidential ERC-7984 on Ethereum; unwrapping to USDT needs mainnet ETH gas).
- Required: smart contract + frontend deployed on Sepolia, clear docs, a ≤3-min video pitch by a **real person** (AI
  video or voice is rejected), and an X post introducing the project.

All steps below are done by Phú himself. The agents did not deploy, post, sign up, or submit anything.

## Ordered checklist (target dates in Asia/Saigon)

1. **Create a dev wallet** (by Mon Dec 7). Add a **new** MetaMask account just for this contest, and a second one to act
   as the opponent. Never use a wallet that holds real funds. Keep the seed phrase offline.
2. **Get Sepolia ETH** (by Mon Dec 7). About 0.05 ETH per account is plenty: deploy ≈ 2.3 M gas, join ≈ 1.1 M, each move
   ≤ 0.8 M. Faucets:
   - Google Cloud Web3 faucet: https://cloud.google.com/application/web3/faucet/ethereum/sepolia
   - PoW faucet (no account): https://sepolia-faucet.pk910.de/
   - Alchemy / Infura faucets (may require a mainnet balance or an account).
3. **Deploy to Sepolia** (by Tue Dec 8):
   ```bash
   cd ~/bounties/zama-s5-sealed-tiles
   cp .env.example .env        # paste SEPOLIA_PRIVATE_KEY (dev wallet #1), optionally SEPOLIA_GUEST_PRIVATE_KEY (#2)
   npm run deploy:sepolia      # prints the address and writes it into frontend/src/contracts/SealedTiles.json
   npx hardhat --network sepolia task:smoke   # optional: a full game via CLI using both dev wallets
   git add frontend/src/contracts/SealedTiles.json && git commit -m "Sepolia deployment" && git push
   ```
   Optional: `npm run verify:sepolia -- <address> 3600` with `ETHERSCAN_API_KEY` in `.env`.
4. **Play one full game on Sepolia in the UI** (Tue Dec 8): `npm run frontend:dev`, then open
   `http://localhost:5173/?net=sepolia` in two browser profiles (wallet #1 and #2). Create → join → unseal → 5 rounds →
   Reveal & settle. Save the settle tx link.
5. **Optional hosted demo** (Wed Dec 9): in GitHub, Settings → Pages → Source "GitHub Actions", then Actions → "Deploy
   frontend to GitHub Pages" → Run. The URL will be `https://tranhoaiphu.github.io/sealed-tiles/?net=sepolia`.
6. **Record the video** (by Thu Dec 10). Follow the script in README.md → "Demo video script", ≤ 3:00, your own
   voice/face. Upload to YouTube (unlisted is fine) or Google Drive (anyone with link).
7. **Post on X** (by Fri Dec 11). Use the draft below with the video and repo link, and tag @zama.
8. **Submit the form** (by Sat Dec 12; final cut-off Tue Dec 15 18:59 ICT). The form asks for (from the form page):
   email (with a verification code), GitHub profile, X profile, LinkedIn (optional), teammates (none), **smart contract
   repo link** and **frontend repo link** (both: https://github.com/TranHoaiPhu/sealed-tiles), video link, X post link,
   feedback on building with Zama, and a **wallet connection** step (use an EVM address you control where you want the
   cUSDT rewards).
9. **After submitting**: keep the Sepolia deployment alive and don't redeploy over it before results are out.

## Draft X post

> Sealed Tiles 🀄 a duel of hidden hands on @zama
>
> Each player gets 5 tiles dealt by onchain FHE randomness. Only you can decrypt yours. Commit one per round: the value
> stays encrypted, so moving second gives no edge.
>
> After round 5 the KMS proof is checked onchain and the full deal becomes public and auditable.
>
> 🎥 <video link> 💻 https://github.com/TranHoaiPhu/sealed-tiles
>
> #ZamaDeveloperProgram #FHE

(About 400 characters with links, so it fits a single post.)

## Feedback for the form (draft, edit freely)

The Hardhat template and mock made contract tests fast. Public decryption with `FHE.checkSignatures` was clear once I
read the ordering note. What I missed: a small official browser example of user decryption against `npx hardhat node`
(the React template moved to the forge/anvil cleartext stack, and `@fhevm/mock-utils` usage in the browser isn't
documented), and a note on HCU costs for `randEuint8` in the docs table.
