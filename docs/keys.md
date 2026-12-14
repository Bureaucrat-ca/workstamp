# Workstub's signing keys

Two Ed25519 keys, kept apart so that a leak of one doesn't give the other's power.

| Key | Env var (Lambda) | Signs | Checked by |
| --- | --- | --- | --- |
| Proof key, id `p1` | `WORKSTUB_SIGNING_KEY` | documents' proofs (`WORKSTUB-PROOF-2` lines), stamp, record and approval receipts | anyone: its public key is in `site/seal.js` (`PROOF_KEYS`), `site/verify.html` and `lib/tokens.mjs` |
| Auth key, id `a1` | `WORKSTUB_AUTH_KEY` (+ `WORKSTUB_AUTH_KID`, `WORKSTUB_AUTH_KEY_SINCE`) | sign-in tokens: sessions, plan, MCP access, OAuth forms, links | the server only; tokens carry `kid` |

Until `WORKSTUB_AUTH_KEY` is set, sign-in tokens are signed with the proof key and carry no `kid`
(the old behaviour). Once it is set, a token without `kid` counts only if it was made before
`WORKSTUB_AUTH_KEY_SINCE` (ms since 1970) and ends within 400 days of it: so tokens out in the
world keep working until they end, and nobody can mint new ones with the proof key.

## Turning on the auth key (owner)

1. `node -e 'const {generateKeyPairSync}=require("crypto");console.log(generateKeyPairSync("ed25519").privateKey.export({type:"pkcs8",format:"der"}).toString("base64"))'`
   and put the output in `.env` as `WORKSTUB_AUTH_KEY` (don't paste it anywhere else).
2. Add `WORKSTUB_AUTH_KID=a1` and `WORKSTUB_AUTH_KEY_SINCE=<Date.now() at deploy>` to `.env`.
3. Sync `.env` to Secrets Manager, then run `scripts/aws_setup.py` (it passes them to the Lambda).

## Rotating

- **Auth key**: make a new one with the next id (`a2`), set `WORKSTUB_AUTH_KEY`,
  `WORKSTUB_AUTH_KID=a2`. Tokens signed with `a1` stop working: everyone signs in again
  (computers: `workstub login`). If that's not wanted, wait out a quiet period first. A leak of
  the auth key is the case for rotating at once.
- **Proof key**: make a new key, give it the next id (`p2`) in `PROOF_KEYS` in `site/seal.js` and
  in `site/verify.html`'s `KEY`, keep `p1` there (every document made with it must keep checking
  out), deploy the site, then set `WORKSTUB_SIGNING_KEY` to the new key and `PROOF_KID` to `p2`.
  If `p1` leaked, say so on the verify page: documents with `p1` dated after the leak can't be told
  from forgeries.
