(function () {
  'use strict';

  window.FileManager = {
    renderAdminManager: renderAdminManager,
    renderPublicBrowser: renderPublicBrowser,
    viewFile: viewFile,
    getSignedUrl: getSignedUrl,
    listFiles: listFiles,
    listFolders: listFolders,
  };

  var BUCKET = 'course-files';
  var DEFAULT_FOLDERS = ['Syllabus', 'Lectures', 'Assignments', 'Resources'];

  function sb() {
    if (!window.supabaseReady) throw new Error('Supabase not configured');
    return window.supabase;
  }

  async function ensureDefaultFolders() {
    // Create all default folders if they don't exist
    for (var i = 0; i < DEFAULT_FOLDERS.length; i++) {
      var name = DEFAULT_FOLDERS[i];
      var placeholderPath = name + '/.folder';
      try {
        // Check if folder placeholder exists and is not soft-deleted
        var _a = await sb().from('files').select('id').eq('storage_path', placeholderPath).eq('is_deleted', false).maybeSingle();
        if (_a.data) continue; // already exists
        // Create folder placeholder
        await sb().storage.from(BUCKET).upload(placeholderPath, new Blob(['']), { upsert: true });
        await sb().from('files').upsert({
          name: name,
          storage_path: placeholderPath,
          file_type: 'folder',
          size_bytes: 0,
          parent_folder: '',
          uploaded_by: null,
        }, { onConflict: 'storage_path' });
        console.log('Auto-created folder: ' + name);
      } catch (e) {
        console.warn('Could not ensure folder ' + name + ': ' + e.message);
      }
    }
  }

  // listFolders(parent): returns subfolders directly under `parent`
  async function listFolders(parent) {
    if (parent === undefined) parent = '';
    // Get all folder markers and file parent_folders
    var _a = await sb().from('files')
      .select('parent_folder, storage_path, file_type').eq('is_deleted', false)
      .order('parent_folder');
    if (_a.error) throw _a.error;
    var folders = [];
    var seen = {};

    for (var i = 0; i < _a.data.length; i++) {
      var row = _a.data[i];
      var pf = row.parent_folder || '';

      // Case 1: .folder markers whose parent_folder matches → subfolder name from storage_path
      if (row.file_type === 'folder' && pf === parent) {
        // storage_path is like "Lectures/Week1/.folder" → extract subfolder name
        var parts = row.storage_path.split('/');
        if (parts.length >= 2) {
          var name = parts[parts.length - 2]; // the segment before /.folder
          var fullPath = parent ? parent + '/' + name : name;
          if (!seen[fullPath]) { seen[fullPath] = true; folders.push(fullPath); }
        }
        continue;
      }

      // Case 2: Regular files — their parent_folder indicates the folder they're in.
      // If parent is '', any top-level pf (no '/') is a root folder.
      // If parent is set, any pf that starts with 'parent/' has subfolders.
      if (!pf || pf === 'root') continue;
      if (parent) {
        if (pf.indexOf(parent + '/') !== 0) continue;
        var remainder = pf.substring(parent.length + 1);
        var subName = remainder.split('/')[0];
        var fp = parent + '/' + subName;
        if (!seen[fp]) { seen[fp] = true; folders.push(fp); }
      } else {
        var top = pf.split('/')[0];
        if (!seen[top]) { seen[top] = true; folders.push(top); }
      }
    }
    folders.sort();
    return folders;
  }

  async function listFiles(folder) {
    folder = folder || '';
    var _a = await sb().from('files')
      .select('*').eq('is_deleted', false).eq('parent_folder', folder).order('name');
    if (_a.error) throw _a.error;
    return _a.data;
  }

  async function getSignedUrl(storagePath) {
    var _a = await sb().storage.from(BUCKET).createSignedUrl(storagePath, 3600);
    if (_a.error) throw _a.error;
    return _a.data.signedUrl;
  }

  async function viewFile(file) {
    if (file.file_type === 'pdf') {
      window.location.href = '/viewer/pdf/?file=' + encodeURIComponent(file.storage_path)
        + '&name=' + encodeURIComponent(file.name);
    } else if (file.file_type === 'docx' || file.file_type === 'doc') {
      window.location.href = '/viewer/docx/?file=' + encodeURIComponent(file.storage_path)
        + '&name=' + encodeURIComponent(file.name);
    } else {
      var url = await getSignedUrl(file.storage_path);
      window.open(url, '_blank');
    }
  }

  // ═══════════════════════════════════════════
  // ADMIN FILE MANAGER
  // ═══════════════════════════════════════════
  async function renderAdminManager(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;
    if (!(await Auth.requireAdmin())) return;

    // Ensure default folders exist
    await ensureDefaultFolders();

    var urlParams = new URLSearchParams(window.location.search);
    var currentFolder = urlParams.get('folder') || '';

    // Build UI once
    container.innerHTML = buildAdminHTML(currentFolder);
    await refreshAdminUI(currentFolder);

    // ── Sidebar clicks (folders + up-navigation) ──
    document.getElementById('fm-sidebar').addEventListener('click', function (e) {
      var li = e.target.closest('li');
      if (!li || li.dataset.folder === undefined) return;
      var f = li.dataset.folder;
      if (f === '__up__') {
        // Go up one level
        var parts = getCurrent().split('/');
        parts.pop();
        f = parts.join('/');
      }
      var url = new URL(window.location);
      if (f) url.searchParams.set('folder', f);
      else url.searchParams.delete('folder');
      window.history.pushState({}, '', url);
      refreshAdminUI(f);
    });

    // ── Breadcrumb clicks ──
    document.getElementById('fm-breadcrumb').addEventListener('click', function (e) {
      if (e.target.dataset.folder === undefined) return;
      var f = e.target.dataset.folder;
      var url = new URL(window.location);
      if (f) url.searchParams.set('folder', f);
      else url.searchParams.delete('folder');
      window.history.pushState({}, '', url);
      refreshAdminUI(f);
    });

    // ── New folder button (always use fresh URL read) ──
    document.getElementById('fm-folder-btn').addEventListener('click', function () {
      adminCreateFolder(getCurrent());
    });
    document.getElementById('fm-folder-name').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') adminCreateFolder(getCurrent());
    });

    // ── Current folder tracker for callbacks ──
    function getCurrent() {
      return (new URLSearchParams(window.location.search)).get('folder') || '';
    }

    async function adminCreateFolder(parentFolder) {
      var input = document.getElementById('fm-folder-name');
      var name = input.value.trim();
      if (!name) { Auth.toast('Enter a folder name first.', 'error'); return; }
      var folderPath = parentFolder ? parentFolder + '/' + name : name;
      var placeholderPath = folderPath + '/.folder';
      try {
        await sb().storage.from(BUCKET).upload(placeholderPath, new Blob(['']), { upsert: true });
        await sb().from('files').upsert({
          name: name, storage_path: placeholderPath, file_type: 'folder',
          size_bytes: 0, parent_folder: parentFolder, uploaded_by: (await Auth.getUser()).id,
        }, { onConflict: 'storage_path' });
        input.value = '';
        await refreshAdminUI(parentFolder);
        Auth.toast('Folder created: ' + name, 'success');
      } catch (err) {
        Auth.toast('Create failed: ' + err.message, 'error');
      }
    }

    // ── Upload ──
    var zone = document.getElementById('fm-upload-zone');
    var fileInput = document.getElementById('fm-file-input');
    zone.addEventListener('click', function () { fileInput.click(); });
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('dragover'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('dragover'); });
    zone.addEventListener('drop', function (e) {
      e.preventDefault();
      zone.classList.remove('dragover');
      doUpload(Array.from(e.dataTransfer.files));
    });
    fileInput.addEventListener('change', function () {
      doUpload(Array.from(fileInput.files));
      fileInput.value = '';
    });

    async function doUpload(files) {
      var f = getCurrent();
      for (var i = 0; i < files.length; i++) {
        try {
          await uploadFile(files[i], f);
          Auth.toast('Uploaded: ' + files[i].name, 'success');
        } catch (err) {
          Auth.toast('Upload failed: ' + err.message, 'error');
        }
      }
      refreshAdminUI(f);
    }

    // ── File list actions (delete / move) ──
    document.getElementById('fm-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      var card = e.target.closest('.file-card');
      if (!card) return;

      if (btn && btn.dataset.action === 'delete') {
        e.stopPropagation();
        var file = findCurrentFile(card.dataset.id);
        if (file && confirm('Delete "' + file.name + '"?')) {
          deleteFile(file.id, file.storage_path).then(function () { refreshAdminUI(getCurrent()); })
            .catch(function (err) { Auth.toast('Delete failed: ' + err.message, 'error'); });
        }
        return;
      }
      if (btn && btn.dataset.action === 'move') {
        e.stopPropagation();
        var f2 = findCurrentFile(card.dataset.id);
        if (f2) promptMove(f2, getCurrent());
        return;
      }
      // View file
      var f3 = findCurrentFile(card.dataset.id);
      if (f3) viewFile(f3);
    });

    function findCurrentFile(id) {
      return (window._adminFiles || []).find(function (x) { return x.id === id; });
    }

    async function promptMove(file, cur) {
      var folders = await listFolders('');
      var list = folders.filter(function (x) { return x !== 'root' && x !== cur; }).join(', ');
      var target = prompt('Move "' + file.name + '" to folder:\n(empty = Root)\n' + (list ? 'Existing: ' + list : ''));
      if (target === null) return;
      target = target.trim();
      var newPath = target ? target + '/' + file.name : file.name;
      try {
        await moveFile(file.id, target, newPath);
        await refreshAdminUI(cur);
        Auth.toast('Moved to ' + (target || 'Root'), 'success');
      } catch (err) {
        Auth.toast('Move failed: ' + err.message, 'error');
      }
    }

    // ── Refresh UI helper (does NOT rebuild HTML, just updates lists) ──
    async function refreshAdminUI(folder) {
      folder = folder || '';
      try {
        var _a = await Promise.all([listFiles(folder), listFolders(folder)]);
        var files = _a[0], folders = _a[1];
        window._adminFiles = files;
        renderSidebar(folders, folder);
        renderBreadcrumb(folder);
        renderAdminFileList(files);
        updateUploadLabel(folder);
      } catch (err) {
        container.innerHTML = '<p style="color:red">Failed to load files: ' + err.message + '</p>';
      }
    }
  }

  function buildAdminHTML(currentFolder) {
    return ''
      + '<div class="file-manager">'
      + '  <div class="file-sidebar">'
      + '    <h4>Folders</h4>'
      + '    <ul class="folder-list" id="fm-sidebar"></ul>'
      + '    <div id="fm-new-folder">'
      + '      <input type="text" id="fm-folder-name" placeholder="New folder...">'
      + '      <button id="fm-folder-btn" class="md-button" title="Create">+</button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="file-main">'
      + '    <div class="breadcrumb" id="fm-breadcrumb"></div>'
      + '    <div class="upload-zone" id="fm-upload-zone">'
      + '      <p>Upload to <strong id="fm-upload-label">' + (currentFolder || 'Root') + '</strong></p>'
      + '      <p>Drop files here or click to browse</p>'
      + '      <input type="file" id="fm-file-input" multiple>'
      + '    </div>'
      + '    <div class="file-list" id="fm-list"></div>'
      + '  </div>'
      + '</div>';
  }

  function updateUploadLabel(folder) {
    var el = document.getElementById('fm-upload-label');
    if (el) el.textContent = folder || 'Root';
  }

  function renderSidebar(folders, current) {
    var el = document.getElementById('fm-sidebar');
    if (!el) return;
    var items = [];
    if (current) {
      items.push({ path: '__up__', label: '⬆ Parent Folder', cls: 'fm-up', isNav: true });
    } else {
      items.push({ path: '', label: '🏠 Root', cls: '', isNav: true });
    }
    // Only show folders that actually exist in DB
    for (var i = 0; i < folders.length; i++) {
      var label = current ? folders[i].split('/').pop() : folders[i];
      items.push({ path: folders[i], label: '📁 ' + label, cls: '', isNav: true });
    }
    el.innerHTML = items.map(function (x) {
      return '<li data-folder="' + x.path + '" class="' + (x.path === current ? 'active' : '') + ' ' + (x.cls || '') + '">'
        + '<span class="fm-folder-label">' + x.label + '</span>'
        + (x.isNav && x.path ? '<button class="fm-folder-del" data-del-folder="' + x.path + '" title="Delete folder">✕</button>' : '')
        + '</li>';
    }).join('');

    // Bind folder delete buttons
    el.querySelectorAll('.fm-folder-del').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var folder = btn.dataset.delFolder;
        if (confirm('Delete folder "' + folder + '" and ALL files inside?')) {
          deleteFolder(folder).then(function () {
            Auth.toast('Folder deleted: ' + folder, 'success');
            // Go back to parent or root
            var parts = folder.split('/');
            parts.pop();
            var parent = parts.join('/');
            var url = new URL(window.location);
            if (parent) url.searchParams.set('folder', parent);
            else url.searchParams.delete('folder');
            window.location.href = url.toString();
          }).catch(function (err) {
            Auth.toast('Delete failed: ' + err.message, 'error');
          });
        }
      });
    });
  }

  function renderBreadcrumb(folder) {
    var el = document.getElementById('fm-breadcrumb');
    if (!el) return;
    var parts = folder ? folder.split('/') : [];
    var html = '<a data-folder="">Root</a>';
    var path = '';
    for (var i = 0; i < parts.length; i++) {
      path += (path ? '/' : '') + parts[i];
      html += ' / <a data-folder="' + path + '">' + parts[i] + '</a>';
    }
    el.innerHTML = html;
  }

  function renderAdminFileList(files) {
    var el = document.getElementById('fm-list');
    if (!el) return;
    var display = files.filter(function (f) { return f.file_type !== 'folder'; });
    if (!display.length) {
      el.innerHTML = '<p style="grid-column:1/-1;color:var(--md-default-fg-color--light);text-align:center;padding:2rem">No files in this folder.</p>';
      return;
    }
    el.innerHTML = display.map(function (f) {
      return ''
        + '<div class="file-card" data-id="' + f.id + '">'
        + '  <div class="icon">' + iconFor(f.file_type) + '</div>'
        + '  <div class="name">' + escapeHtml(f.name) + '</div>'
        + '  <div class="meta">' + formatSize(f.size_bytes) + '</div>'
        + '  <div class="file-actions">'
        + '    <button data-action="move" title="Move">📁</button>'
        + '    <button data-action="delete" title="Delete" class="danger">✕</button>'
        + '  </div>'
        + '</div>';
    }).join('');
  }

  // ── Internal helpers ──
  async function uploadFile(file, folder) {
    folder = folder || '';
    var path = folder ? folder + '/' + file.name : file.name;
    await sb().storage.from(BUCKET).upload(path, file, { upsert: true });
    await sb().from('files').upsert({
      name: file.name, storage_path: path, file_type: getFileType(file.name),
      size_bytes: file.size, parent_folder: folder, uploaded_by: (await Auth.getUser()).id,
    }, { onConflict: 'storage_path' });
  }

  async function deleteFile(fileId, storagePath) {
    await sb().storage.from(BUCKET).remove([storagePath]);
    await sb().from('files').update({ is_deleted: true }).eq('id', fileId);
  }

  async function deleteFolder(folder) {
    // Soft-delete all files in this folder and its subfolders
    var _a = await sb().from('files').select('*').eq('is_deleted', false);
    if (_a.error) throw _a.error;
    var targets = [];
    for (var i = 0; i < _a.data.length; i++) {
      var f = _a.data[i];
      var pf = f.parent_folder || '';
      if (pf === folder || pf.indexOf(folder + '/') === 0) {
        targets.push(f.id);
      }
    }
    // Also include the folder's own .folder placeholder
    var placeholderPath = folder + '/.folder';
    var _b = await sb().from('files').select('id').eq('storage_path', placeholderPath).maybeSingle();
    if (_b.data) targets.push(_b.data.id);

    if (targets.length) {
      await sb().from('files').update({ is_deleted: true }).in('id', targets);
    }
    // Delete from storage (folder marker)
    try { await sb().storage.from(BUCKET).remove([placeholderPath]); } catch (e) { /* ignore */ }
    // Also delete files in storage
    for (var j = 0; j < _a.data.length; j++) {
      var f2 = _a.data[j];
      var pf2 = f2.parent_folder || '';
      if (pf2 === folder || pf2.indexOf(folder + '/') === 0) {
        try { await sb().storage.from(BUCKET).remove([f2.storage_path]); } catch (e2) { /* ignore */ }
      }
    }
  }

  async function moveFile(fileId, newFolder, newStoragePath) {
    var _a = await sb().from('files').select('storage_path').eq('id', fileId).single();
    var oldPath = _a.data.storage_path;
    await sb().storage.from(BUCKET).copy(oldPath, newStoragePath);
    await sb().storage.from(BUCKET).remove([oldPath]);
    await sb().from('files').update({ storage_path: newStoragePath, parent_folder: newFolder }).eq('id', fileId);
  }

  // ═══════════════════════════════════════════
  // PUBLIC FILE BROWSER (students)
  // ═══════════════════════════════════════════
  async function renderPublicBrowser(containerId, opts) {
    opts = opts || {};
    var container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';

    try {
      var defaultFolder = opts.defaultFolder || '';
      var urlParams = new URLSearchParams(window.location.search);
      var currentFolder = urlParams.get('folder') || defaultFolder;
      var [rootFiles, folders] = await Promise.all([listFiles(''), listFolders('')]);
      var folderList = folders.filter(function (f) { return f !== '' && f !== 'root'; });

      container.innerHTML = '';

      if (currentFolder) {
        // Folder detail — show subfolders too
        var subFolders = await listFolders(currentFolder);
        var folderFiles = await listFiles(currentFolder);
        var display = folderFiles.filter(function (f) { return f.file_type !== 'folder'; });

        container.innerHTML = ''
          + '<div class="pub-folder-header">'
          + '  <a href="?" class="pub-back-link">⬅ All Files</a>'
          + '  <h2>' + escapeHtml(currentFolder) + '</h2>'
          + '</div>';

        // Subfolders
        if (subFolders.length) {
          container.innerHTML += '<h4 style="margin-top:1rem">Subfolders</h4>'
            + '<div class="pub-folder-grid">'
            + subFolders.map(function (sf) {
              var label = sf.split('/').pop();
              return '<a href="?folder=' + encodeURIComponent(sf) + '" class="pub-folder-card">'
                + '<span class="pub-folder-icon">📁</span>'
                + '<span class="pub-folder-name">' + escapeHtml(label) + '</span></a>';
            }).join('')
            + '</div>';
        }

        // Files
        if (display.length) {
          container.innerHTML += '<h4 style="margin-top:1rem">Files</h4>'
            + '<div class="pub-file-list">'
            + display.map(fileRow).join('') + '</div>';
        } else if (!subFolders.length) {
          container.innerHTML += '<p style="text-align:center;color:var(--md-default-fg-color--light);padding:2rem">This folder is empty.</p>';
        }
      } else {
        // Overview
        if (folderList.length) {
          container.innerHTML += '<div class="pub-folder-grid">'
            + folderList.map(function (f) {
              return '<a href="?folder=' + encodeURIComponent(f) + '" class="pub-folder-card">'
                + '<span class="pub-folder-icon">📁</span>'
                + '<span class="pub-folder-name">' + escapeHtml(f) + '</span></a>';
            }).join('')
            + '</div>';
        }
        var rootOnly = rootFiles.filter(function (f) { return f.file_type !== 'folder'; });
        if (rootOnly.length) {
          container.innerHTML += '<h3 style="margin-top:1.5rem">Root Files</h3>'
            + '<div class="pub-file-list">' + rootOnly.map(fileRow).join('') + '</div>';
        }
        if (!folderList.length && !rootOnly.length) {
          container.innerHTML = '<p style="text-align:center;color:var(--md-default-fg-color--light);padding:2rem">No files yet.</p>';
        }
      }

      // Click handler
      container.addEventListener('click', function (e) {
        var row = e.target.closest('.pub-file-row');
        if (!row) return;
        var path = row.dataset.path, name = row.dataset.name;
        var ext = (name || '').split('.').pop().toLowerCase();
        if (ext === 'pdf') {
          window.location.href = '/viewer/pdf/?file=' + encodeURIComponent(path) + '&name=' + encodeURIComponent(name);
        } else if (ext === 'docx' || ext === 'doc') {
          window.location.href = '/viewer/docx/?file=' + encodeURIComponent(path) + '&name=' + encodeURIComponent(name);
        } else {
          getSignedUrl(path).then(function (url) { window.open(url, '_blank'); });
        }
      });
    } catch (err) {
      container.innerHTML = '<p style="color:var(--md-default-fg-color--light);text-align:center;padding:2rem">Could not load files.</p>';
    }
  }

  function fileRow(f) {
    return '<div class="pub-file-row" data-path="' + escapeHtml(f.storage_path) + '" data-name="' + escapeHtml(f.name) + '">'
      + '<span class="pub-file-icon">' + iconFor(f.file_type) + '</span>'
      + '<span class="pub-file-name">' + escapeHtml(f.name) + '</span>'
      + '<span class="pub-file-size">' + formatSize(f.size_bytes) + '</span>'
      + '</div>';
  }

  // ── Utilities ──
  function getFileType(name) {
    var ext = name.split('.').pop().toLowerCase();
    var map = { pdf: 'pdf', doc: 'doc', docx: 'docx', ppt: 'ppt', pptx: 'ppt', xls: 'xls', xlsx: 'xls', csv: 'csv', txt: 'txt', md: 'md', r: 'other', py: 'other', ipynb: 'other' };
    return map[ext] || 'other';
  }

  function iconFor(type) {
    var icons = { pdf: '📄', doc: '📝', docx: '📝', ppt: '📊', xls: '📈', csv: '📈', txt: '📃', md: '📃', other: '📁' };
    return icons[type] || '📁';
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  function escapeHtml(str) {
    var d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }
})();
