const { ASK_GLOBAL_QUEUE_LIMIT } = require('../config');

/**
 * Buat gate request LLM bersama untuk c!ask dan voice.
 * @param {number} limit batas request aktif
 * @returns {{tryAcquire: Function, release: Function, active: number, limit: number}} gate
 */
function createLlmGate(limit = ASK_GLOBAL_QUEUE_LIMIT) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Batas gate LLM harus bilangan bulat positif');
  let active = 0;
  return {
    tryAcquire() {
      if (active >= limit) return false;
      active += 1;
      return true;
    },
    release() {
      active = Math.max(0, active - 1);
    },
    get active() {
      return active;
    },
    limit,
  };
}

module.exports = { createLlmGate };
