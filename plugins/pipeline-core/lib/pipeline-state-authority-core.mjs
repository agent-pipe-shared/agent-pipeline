// SPDX-License-Identifier: SUL-1.0
// ADR-0108 (candidate 33, trust-anchor slice 2): the owner core of the state-authority write seam.
//
// What it holds: the invocation cell (the frame of the State command that is running, or null), the calibration witness map and the
// opened owner port. Each is a private binding of this file, and neither public function below hands one out to a caller without the
// owner key. The cell and the witness map moved here from scripts/pipeline-state.mjs (the facade) together with the one function that
// reads both.
//
// Who writes them: the holder of the owner port. The port opens only for the owner key, which the leaf owner slot hands to the
// facade's one load-time claim. So the facade keeps the two assigners it had (its dispatcher and its push run) and reaches the cell
// through the port instead of by name. The port is created at the first admitted open, never while this file loads, and its method
// list is closed: a method joins in the slice that moves the code behind it.
//
// scripts/architecture-boundary-check.test.mjs pins the method list and the public surface (N1, N3, N5, N6) and reads this file as
// text, comments included: it publishes function declarations only and loads nothing above lib/.
import { isStateAuthorityOwnerKey } from "./pipeline-state-authority-owner-slot.mjs";

const validatedCalibrationSourceWitnesses = new WeakMap();
let stateAuthorityInvocation = null;
export function inspectValidatedCalibrationSourceWitness(witness) {
  const fact = validatedCalibrationSourceWitnesses.get(witness);
  if (!fact || fact.sourceWrite !== stateAuthorityInvocation?.executingWrite
    || fact.sourceWrite.entry !== "state.set-phase-with-calibration"
    || !fact.sourceWrite.frame?.boundary) return null;
  return Object.freeze({rootDir:fact.rootDir,statePreSha256:fact.statePreSha256,
    statePostSha256:fact.statePostSha256,sourceBoundary:fact.sourceWrite.frame.boundary});
}

// The opened port. It leaves this file only as the return value of an admitted open.
let stateAuthorityOwnerPort = null;

/**
 * Opens the owner port for the holder of the owner key and for nobody else; the same key gets the same frozen object again.
 * `current` answers the cell. `install` assigns it: the facade's dispatcher and push run install a frame and put back the one they
 * found. `bindCalibrationWitness` and `dropCalibrationWitness` are the set and the delete around the validation step of a
 * calibration write. `install` and the two witness methods answer nothing.
 */
export function openStateAuthorityOwnerPort(key) {
  if (!isStateAuthorityOwnerKey(key)) {
    throw Object.assign(new Error("state-authority-owner-foreign-caller"),
      { name: "StateAuthorityOwnerError", code: "PS-AUTHORITY-OWNER-FOREIGN", reason: "state-authority-owner-foreign-caller" });
  }
  stateAuthorityOwnerPort ??= Object.freeze({
    current() { return stateAuthorityInvocation; },
    install(frame) { stateAuthorityInvocation = frame; },
    bindCalibrationWitness(witness, fact) { validatedCalibrationSourceWitnesses.set(witness, fact); },
    dropCalibrationWitness(witness) { validatedCalibrationSourceWitnesses.delete(witness); },
  });
  return stateAuthorityOwnerPort;
}
