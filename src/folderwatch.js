'use strict';
// Watches a folder tree with one watch per folder, for Linux. Node's own recursive watch there follows each
// file by its inode, so after a program replaces a file (writes a new one and renames it over the old one, as
// many editors, sync tools and git do) later edits to it are never reported. A watch on the folder reports
// them by name, whichever inode the name belongs to.
//
// watchFolders(root, { skip(rel), heard(type, rel), failed(error) }) returns:
//   ready       a promise: all folders are watched
//   complete    false when the system refused some watches (the caller must check those files itself)
//   refresh(rel) something appeared, went or was renamed at `rel`: watch what is there now. Resolves when that
//               is done, so reading the folder afterwards misses nothing: earlier files are found by reading
//               it, later ones are reported.
//   close()

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function watchFolders(root, { skip, heard, failed }) {
  const open = new Map();      // folder, relative to the root -> its watch
  let closed = false, queue = Promise.resolve();

  const self = {
    complete: true,
    refresh(rel) { const done = queue.then(() => { dropBelow(rel); return addBelow(rel); }); queue = done.catch(() => {}); return done; },
    close() { closed = true; for (const w of open.values()) w.close(); open.clear(); },
    get size() { return open.size; },
  };

  function drop(rel) { const w = open.get(rel); if (w) { open.delete(rel); w.close(); } }
  // A watch follows its folder when it moves, and would go on reporting the old name.
  function dropBelow(rel) {
    if (!open.has(rel)) return;   // a file, or a folder that is new: nothing below it is watched
    for (const f of [...open.keys()]) if (rel === '' || f === rel || f.startsWith(rel + '/')) drop(f);
  }

  async function addBelow(rel) {
    if (closed || (rel && skip(rel))) return;
    const dir = path.join(root, rel);
    // Links are not followed, like everywhere else. The root itself may be one.
    if (rel) { try { if (!(await fsp.lstat(dir)).isDirectory()) return; } catch { return; } }
    if (closed) return;
    // First the watch, then the list of folders in it: one made in between is in both, never in neither.
    if (!open.has(rel)) {
      try {
        const w = fs.watch(dir, (type, name) => {
          if (!closed && open.get(rel) === w) heard(type, name == null ? null : (rel ? rel + '/' : '') + String(name));
        });
        w.on('error', () => { if (open.get(rel) === w) dropBelow(rel); });
        open.set(rel, w);
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') { if (!rel) throw e; return; }   // gone again; its parent reports it
        if (!rel) throw e;
        if (self.complete) { self.complete = false; failed(e); }   // ENOSPC: the limit on watches (fs.inotify.max_user_watches)
        return;
      }
    }
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) await addBelow(rel ? rel + '/' + e.name : e.name);
  }

  self.ready = queue = addBelow('');
  queue = queue.catch(() => {});
  return self;
}

// File systems whose changes may be made by another computer (or, with Docker on Windows, by Windows), so the
// Linux system that runs Websidian may never hear of them. The numbers are Linux's own (man 2 statfs).
const SHARED = new Map([
  [0x01021997, '9p'], [0x6969, 'NFS'], [0x517b, 'SMB'], [0xff534d42, 'CIFS'], [0xfe534d42, 'SMB2'],
  [0x65735546, 'FUSE'], [0x00c36400, 'Ceph'], [0x786f4256, 'VirtualBox'], [0xbacbacbc, 'VMware'], [0x7c7c6673, 'Parallels'],
]);
// The name of such a file system, or null.
function sharedFolder(root) {
  if (process.platform !== 'linux') return null;
  try { return SHARED.get(fs.statfsSync(root).type >>> 0) || null; } catch { return null; }
}

module.exports = { watchFolders, sharedFolder };
