// Universal WebOS Host Mock Contract
export function createMockHost(appName, signal) {
  const fileStore = new Map();
  const subscribers = new Set();

  const notifySubscribers = () => {
    for (const sub of subscribers) {
      try { sub(); } catch (e) { console.error('Subscription error', e); }
    }
  };

  const ui = {
    make(tag, className = '', text = '') {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text) el.textContent = text;
      return el;
    },
    textButton(label, action, className = '') {
      const btn = document.createElement('button');
      btn.textContent = label;
      if (className) btn.className = className;
      btn.type = 'button';
      if (action) {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          try {
            action();
          } catch (err) {
            console.error(`[${appName}] Action error:`, err);
          }
        });
      }
      return btn;
    },
    appInput(label, value = '') {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = value;
      input.placeholder = label;
      input.setAttribute('aria-label', label);
      return input;
    },
    async confirm(message, options = {}) {
      console.log(`[Host Confirm] ${message}`, options);
      return true; // Auto-confirm in harness
    },
    feedback(text) {
      console.log(`[Host Feedback] ${text}`);
    }
  };

  const storage = {
    signedInSubject() {
      return 'architect-local';
    },
    async mirrorFileContext() {
      return {
        owner: 'architect-local',
        valid() { return true; },
        path(value) { return value.startsWith('/') ? value : '/' + value; },
        name(value) { return value.split('/').pop() || value; },
        files: {
          async stat(p) {
            const entry = fileStore.get(p);
            if (!entry) throw new Error('File not found: ' + p);
            return { version: entry.version, status: 'synced', bytes: entry.data.byteLength };
          },
          async read(p) {
            const entry = fileStore.get(p);
            if (!entry) throw new Error('File not found: ' + p);
            return { data: entry.data, version: entry.version, status: 'synced' };
          },
          async write(p, data, version) {
            const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
            const newVer = 'v_' + Date.now();
            fileStore.set(p, { data: bytes, version: newVer });
            notifySubscribers();
            return { version: newVer, status: 'synced' };
          },
          async sync() {
            return true;
          },
          subscribe(fn) {
            subscribers.add(fn);
            return () => subscribers.delete(fn);
          }
        }
      };
    },
    async pickFile(options = {}) {
      return null;
    },
    async pickFolder(options = {}) {
      return '/Saves';
    }
  };

  const w = {
    title: appName,
    ownerSub: 'architect-local',
    launchContext: undefined
  };

  return { ui, storage, signal, w };
}
