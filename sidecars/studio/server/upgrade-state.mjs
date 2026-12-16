// Process-level upgrade lifecycle state machine for the Studio Sidecar.
// Ensures a running Sidecar never mixes pre-upgrade backend modules with post-upgrade disk files,
// blocks concurrent config writes/reinjects during and after backend upgrades, and keeps
// restart-required state sticky for the lifetime of the process.

export const UPGRADE_PHASES = Object.freeze({
  READY: 'ready',
  UPDATING: 'updating',
  RESTART_REQUIRED: 'restart_required',
});

export function createUpgradeState({ runningVersion = '' } = {}) {
  const initialVersion = String(runningVersion || '').trim();
  const state = {
    phase: UPGRADE_PHASES.READY,
    runningVersion: initialVersion,
    installedVersion: initialVersion,
    backendChanged: false,
    reinjectOk: null,
    reason: '',
    incompleteRollback: false,
  };

  function getState() {
    return {
      phase: state.phase,
      runningVersion: state.runningVersion,
      installedVersion: state.installedVersion,
      backendChanged: state.backendChanged,
      reinjectOk: state.reinjectOk,
      reason: state.reason,
      incompleteRollback: state.incompleteRollback,
      restartRequired: state.phase === UPGRADE_PHASES.RESTART_REQUIRED,
      updating: state.phase === UPGRADE_PHASES.UPDATING,
    };
  }

  function isReady() {
    return state.phase === UPGRADE_PHASES.READY;
  }

  function isUpdating() {
    return state.phase === UPGRADE_PHASES.UPDATING;
  }

  function isRestartRequired() {
    return state.phase === UPGRADE_PHASES.RESTART_REQUIRED;
  }

  function getGuardError({ allowInRestartRequired = false } = {}) {
    if (state.phase === UPGRADE_PHASES.UPDATING) {
      return {
        ok: false,
        error: 'update_in_progress',
        reason: 'update_in_progress',
        upgradeState: getState(),
      };
    }
    if (state.phase === UPGRADE_PHASES.RESTART_REQUIRED && !allowInRestartRequired) {
      return {
        ok: false,
        error: 'restart_required',
        reason: 'restart_required',
        upgradeState: getState(),
      };
    }
    return null;
  }

  function beginUpdate() {
    if (state.phase === UPGRADE_PHASES.UPDATING) {
      return { ok: false, error: 'update_in_progress', reason: 'update_in_progress', upgradeState: getState() };
    }
    if (state.phase === UPGRADE_PHASES.RESTART_REQUIRED) {
      return { ok: false, error: 'restart_required', reason: 'restart_required', upgradeState: getState() };
    }
    state.phase = UPGRADE_PHASES.UPDATING;
    state.reason = 'update_in_progress';
    return { ok: true, upgradeState: getState() };
  }

  function markRestartRequired({
    installedVersion = undefined,
    backendChanged = undefined,
    reinjectOk = undefined,
    reason = undefined,
    incompleteRollback = undefined,
  } = {}) {
    state.phase = UPGRADE_PHASES.RESTART_REQUIRED;
    if (typeof installedVersion === 'string' && installedVersion.trim()) {
      state.installedVersion = installedVersion.trim();
    }
    if (typeof backendChanged === 'boolean') {
      state.backendChanged = state.backendChanged || backendChanged;
    }
    if (reinjectOk === true || reinjectOk === false || reinjectOk === null) {
      state.reinjectOk = reinjectOk;
    }
    if (incompleteRollback === true) {
      state.incompleteRollback = true;
    }
    if (typeof reason === 'string' && reason.trim()) {
      if (state.incompleteRollback && reason !== 'incomplete_rollback' && state.reason === 'incomplete_rollback') {
        // Preserve the higher-severity incomplete rollback reason.
      } else {
        state.reason = reason.trim();
      }
    } else if (!state.reason || state.reason === 'update_in_progress') {
      state.reason = state.incompleteRollback ? 'incomplete_rollback' : 'restart_required';
    }
    return getState();
  }

  function finishUpdate({
    ok = false,
    filesUpdated = false,
    installedVersion = undefined,
    backendChanged = false,
    reinjectOk = null,
    reason = '',
    incompleteRollback = false,
  } = {}) {
    if (
      state.phase === UPGRADE_PHASES.RESTART_REQUIRED ||
      incompleteRollback === true ||
      backendChanged === true ||
      (filesUpdated === true && reinjectOk === false)
    ) {
      return markRestartRequired({
        installedVersion,
        backendChanged: Boolean(backendChanged || incompleteRollback),
        reinjectOk,
        reason: incompleteRollback
          ? 'incomplete_rollback'
          : reason || (reinjectOk === false ? 'reinject_failed' : 'backend_updated'),
        incompleteRollback: Boolean(incompleteRollback),
      });
    }

    // No disk changes, clean rollback, or compatible non-backend update succeeded cleanly.
    state.phase = UPGRADE_PHASES.READY;
    if (ok && filesUpdated && typeof installedVersion === 'string' && installedVersion.trim()) {
      state.installedVersion = installedVersion.trim();
    }
    state.backendChanged = false;
    state.reinjectOk = filesUpdated ? reinjectOk : null;
    state.reason = '';
    return getState();
  }

  return {
    getState,
    isReady,
    isUpdating,
    isRestartRequired,
    getGuardError,
    beginUpdate,
    markRestartRequired,
    finishUpdate,
  };
}
