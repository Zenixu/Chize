// Fake Firestore in-memory untuk test: collection/doc/get/set/delete,
// getAll, runTransaction, batch, orderBy/limit query. Increment sentinel
// berupa {__increment: n} diterapkan saat set merge.

function createFakeFirestore() {
  const docs = new Map(); // path -> data

  function applySet(path, data, merge) {
    const existing = merge ? (docs.get(path) ?? {}) : {};
    const next = { ...existing };
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === 'object' && '__increment' in value) {
        next[key] = (Number(existing[key]) || 0) + value.__increment;
      } else {
        next[key] = value;
      }
    }
    docs.set(path, next);
  }

  function docRef(path) {
    return {
      id: path.split('/').at(-1),
      path,
      async get() {
        return {
          exists: docs.has(path),
          id: path.split('/').at(-1),
          data: () => docs.get(path),
          ref: docRef(path),
        };
      },
      async set(data, options) { applySet(path, data, options?.merge); },
      async delete() { docs.delete(path); },
      collection(name) { return collectionRef(`${path}/${name}`); },
    };
  }

  function collectionRef(path) {
    return {
      doc(id) { return docRef(`${path}/${id}`); },
      orderBy(field, direction = 'asc') {
        return {
          limit(count) {
            return {
              async get() {
                const prefix = `${path}/`;
                const rows = [...docs.entries()]
                  .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
                  .map(([key, data]) => ({ id: key.slice(prefix.length), data: () => data }))
                  .sort((a, b) => {
                    const diff = (a.data()[field] ?? 0) - (b.data()[field] ?? 0);
                    return direction === 'desc' ? -diff : diff;
                  })
                  .slice(0, count);
                return { docs: rows };
              },
            };
          },
        };
      },
      limit(count) {
        return {
          async get() {
            const prefix = `${path}/`;
            const rows = [...docs.entries()]
              .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
              .slice(0, count)
              .map(([key, data]) => ({
                id: key.slice(prefix.length),
                data: () => data,
                ref: docRef(key),
              }));
            return { docs: rows };
          },
        };
      },
    };
  }

  return {
    docs,
    collection(name) { return collectionRef(name); },
    async getAll(...refs) {
      return Promise.all(refs.map((ref) => ref.get()));
    },
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, options) => { applySet(ref.path, data, options?.merge); },
        delete: (ref) => { docs.delete(ref.path); },
      };
      return fn(tx);
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, options) { ops.push(() => applySet(ref.path, data, options?.merge)); },
        async commit() { ops.forEach((op) => op()); },
      };
    },
  };
}

module.exports = { createFakeFirestore };
