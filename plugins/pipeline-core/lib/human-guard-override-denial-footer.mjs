// SPDX-License-Identifier: SUL-1.0
// C68-D14 item 2 (AC-239): the contract file through which a hook asks whether a set of denials declares that no override exists (and so offers no ceremony footer).
// The predicate lives in a split chunk of the human-guard-override module; ADR-0107 Decision 2 makes the facade path the contract and a chunk is not one,
// so a hook imports this file and never the chunk. One name, no behaviour of its own.
export { denialsDeclareNoOverride } from "./human-guard-override-c34-2-core.mjs";
