# Where web3/ comes from

`src/`, `test/`, `script/`, `examples/`, `foundry.toml` and `README.md` are copied unchanged
from Jeremy Hobson's Kiroween work, `/srv/git/kiroween/web3` (the same contracts are in
`3tched.com/web3`). `lib/forge-std` is the vendored forge-std those tests use.

- `EtchedAnchor.sol`: anchors only a 32-byte receipt-chain head.
- `HireContract.sol`: records a hire as hashes only (terms hash, work head, delivery, both confirmations, warranty claims).
- `EtchedRecord.sol`: publishes one salted Merkle root; public fields in the clear, private fields as salted leaf hashes, secret fields and IP only inside the root.

Added here: `demo/build-proof.mjs`, which deploys the three contracts on a local anvil and
writes `dual-chain/proof.json`, the receipt the browser checks in `accountability/`.

```sh
cd web3 && forge test
node web3/demo/build-proof.mjs
node --test accountability/test/*.test.mjs
```
