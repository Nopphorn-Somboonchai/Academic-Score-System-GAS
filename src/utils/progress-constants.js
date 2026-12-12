export const LOADING_STATUS = Object.freeze({
  IDLE: 'IDLE',
  PENDING: 'PENDING',
  LOADING: 'LOADING',
  SUCCESS: 'SUCCESS',
  ERROR: 'ERROR',
  CANCELLED: 'CANCELLED',
  CLEANUP: 'CLEANUP',
});

export const PROGRESS_MODE = Object.freeze({
  INDETERMINATE: 'indeterminate',
  TASK_BASED: 'task-based',
  COMMITTED_BATCH: 'committed-batch',
});

export const OVERLAY_VARIANT = Object.freeze({
  FULLSCREEN: 'fullscreen',
  CONTENT: 'content',
  WORKBENCH: 'workbench',
  TOP_BAR: 'topbar',
});
