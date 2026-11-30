// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-accepted-contract-core" (layer 1), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).
// C72 W6-DC2: the accepted-delivery-contract read and its helpers (and the authority divergence check it uses) now live in the write-free
// pipeline-state-accepted-contract-read.mjs; every name this module exported stays exported from here.

export { acceptedCandidateAt, acceptedCandidateFile, acceptedContractBlob, acceptedContractFile, checkPoGateAuthority, physicalRebindFile, readAcceptedDeliveryContract, sha256Bytes } from "./pipeline-state-accepted-contract-read.mjs";
