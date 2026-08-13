'use strict';

window.Theme?.initTheme();

const $ = (selector) => document.querySelector(selector);
const elements = {
  back: $('#backBtn'),
  form: $('#queryForm'),
  homeworkId: $('#homeworkId'),
  load: $('#loadBtn'),
  homeworkName: $('#homeworkName'),
  summary: $('#resultSummary'),
  resultsControls: $('#resultsControls'),
  filter: $('#categoryFilter'),
  hideDirectoryFiles: $('#hideDirectoryFiles'),
  notice: $('#notice'),
  loading: $('#loading'),
  loadingText: $('#loadingText'),
  list: $('#imageList'),
  empty: $('#emptyState'),
  picker: $('#filePicker'),
  previewDialog: $('#previewDialog'),
  previewClose: $('#previewClose'),
  previewTitle: $('#previewTitle'),
  previewCategory: $('#previewCategory'),
  previewImage: $('#previewImage'),
  previewFrame: $('#previewFrame'),
  previewAudio: $('#previewAudio'),
  previewVideo: $('#previewVideo'),
  previewFallback: $('#previewFallback'),
  previewExtension: $('#previewExtension'),
  previewFileName: $('#previewFileName'),
  previewKey: $('#previewKey'),
  openOriginal: $('#openOriginalBtn'),
  replaceFromPreview: $('#replaceFromPreviewBtn'),
  replaceDialog: $('#replaceDialog'),
  replaceClose: $('#replaceClose'),
  replaceCancel: $('#replaceCancel'),
  replaceConfirm: $('#replaceConfirm'),
  replacementPreview: $('#replacementPreview'),
  replacementFileIcon: $('#replacementFileIcon'),
  replacementName: $('#replacementName'),
  replacementSize: $('#replacementSize'),
  replacementTarget: $('#replacementTarget'),
  replacementKey: $('#replacementKey'),
  snackbar: $('#snackbar'),
};

const state = {
  homeworkId: '',
  homeworkName: '',
  items: [],
  filter: 'all',
  hideDirectoryFiles: true,
  previewItem: null,
  replacementItem: null,
  replacementFile: null,
  replacementObjectUrl: '',
  digests: new Map(),
  cacheStates: new Map(),
  busy: false,
  snackbarTimer: 0,
};

const SUPPORTED_EXTENSIONS = new Set((
  'jpg jpeg png gif bmp webp tif tiff pdf doc docx rtf xls xlsx csv ppt pptx '
  + 'mp3 m4a aac wav ogg flac mp4 m4v mov webm mkv txt md json xml html htm zip rar 7z'
).split(' '));
const FILE_FAMILIES = {
  image: new Set('jpg jpeg png gif bmp webp tif tiff'.split(' ')),
  pdf: new Set(['pdf']),
  document: new Set('doc docx rtf'.split(' ')),
  spreadsheet: new Set('xls xlsx csv'.split(' ')),
  presentation: new Set('ppt pptx'.split(' ')),
  audio: new Set('mp3 m4a aac wav ogg flac'.split(' ')),
  video: new Set('mp4 m4v mov webm mkv'.split(' ')),
  text: new Set('txt md json xml html htm'.split(' ')),
  archive: new Set('zip rar 7z'.split(' ')),
};

function responseData(response, action) {
  if (!response || response.code !== 200) {
    throw new Error(response?.msg || `${action}失败`);
  }
  return response.data ?? response;
}

function cacheBustedUrl(item) {
  const separator = item.url.includes('?') ? '&' : '?';
  return `${item.url}${separator}oss_toolkit=${Date.now()}`;
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileExtension(value) {
  const clean = String(value || '').split('?', 1)[0];
  const dot = clean.lastIndexOf('.');
  return dot < 0 ? '' : clean.slice(dot + 1).toLowerCase();
}

function fileFamily(value) {
  const extension = value.includes?.('.') ? fileExtension(value) : String(value || '').toLowerCase();
  for (const [family, extensions] of Object.entries(FILE_FAMILIES)) {
    if (extensions.has(extension)) return family;
  }
  return 'file';
}

function itemPreviewType(item) {
  return item.previewType || fileFamily(item.extension || item.ossKey);
}

function compatibleReplacement(item, file) {
  const targetExtension = item.extension || fileExtension(item.ossKey);
  const uploadExtension = fileExtension(file.name);
  if (!SUPPORTED_EXTENSIONS.has(uploadExtension)) return false;
  if (!targetExtension || targetExtension === uploadExtension) return true;
  if (['htm', 'html'].includes(targetExtension) && ['htm', 'html'].includes(uploadExtension)) return true;
  const targetFamily = fileFamily(targetExtension);
  return targetFamily === fileFamily(uploadExtension) && ['image', 'audio', 'video'].includes(targetFamily);
}

function setBusy(busy, message = '') {
  state.busy = busy;
  elements.load.disabled = busy;
  elements.loading.hidden = !busy;
  if (message) elements.loadingText.textContent = message;
}

function showNotice(message = '') {
  elements.notice.textContent = message;
  elements.notice.hidden = !message;
}

function showSnackbar(message) {
  clearTimeout(state.snackbarTimer);
  elements.snackbar.textContent = message;
  elements.snackbar.hidden = false;
  state.snackbarTimer = setTimeout(() => {
    elements.snackbar.hidden = true;
  }, 4200);
}

function isStudent(item) {
  return item.category === '学生答案';
}

function filteredItems() {
  let items = state.items;
  if (state.hideDirectoryFiles) {
    items = items.filter((item) => item.category !== '目录文件');
  }
  if (state.filter === 'student') return items.filter(isStudent);
  if (state.filter === 'material') return items.filter((item) => !isStudent(item));
  return items;
}

function makeButton(label, className, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (className) button.className = className;
  button.addEventListener('click', handler);
  return button;
}

function updateSummary() {
  if (!state.items.length) {
    elements.summary.textContent = state.homeworkId ? '该作业未找到可用文件。' : '输入作业 ID 后开始。';
    return;
  }
  const studentCount = state.items.filter(isStudent).length;
  const directoryCount = state.items.filter((item) => item.category === '目录文件').length;
  const materialCount = state.items.length - studentCount - directoryCount;
  const totalText = state.hideDirectoryFiles
    ? `显示 ${studentCount + materialCount} 个文件`
    : `共 ${state.items.length} 个文件`;
  const directoryText = directoryCount
    ? `${state.hideDirectoryFiles ? '，已隐藏' : '，目录文件'} ${directoryCount} 个`
    : '';
  elements.summary.textContent = `${totalText}：学生答案 ${studentCount} 个，材料与答案 ${materialCount} 个${directoryText}。`;
}

function renderCacheState(container, item) {
  const status = state.cacheStates.get(item.ossKey);
  if (!status) return;
  const line = document.createElement('span');
  line.className = `cache-state ${status.matches ? 'good' : 'waiting'}`;
  if (status.matches) {
    line.textContent = '公开地址已刷新';
  } else {
    const wait = Number.isFinite(status.remainingSeconds) ? `，预计约 ${status.remainingSeconds} 秒` : '';
    line.textContent = `公开地址仍为缓存文件${wait}`;
  }
  container.appendChild(line);
}

function renderItems() {
  const items = filteredItems();
  elements.list.replaceChildren();
  elements.empty.hidden = items.length > 0 || state.busy;

  for (const item of items) {
    const article = document.createElement('article');
    article.className = 'image-item';

    const thumbButton = document.createElement('button');
    thumbButton.type = 'button';
    thumbButton.className = 'thumb-button';
    thumbButton.title = '预览文件';
    thumbButton.setAttribute('aria-label', `预览 ${item.label}`);
    if (itemPreviewType(item) === 'image') {
      const thumb = document.createElement('img');
      thumb.src = cacheBustedUrl(item);
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumbButton.appendChild(thumb);
    } else {
      const fileThumb = document.createElement('span');
      fileThumb.className = `file-thumb ${itemPreviewType(item)}`;
      const extension = document.createElement('strong');
      extension.textContent = String(item.extension || fileExtension(item.ossKey) || 'FILE').toUpperCase();
      const family = document.createElement('span');
      family.textContent = {
        pdf: 'PDF 文档',
        document: '文档',
        spreadsheet: '表格',
        presentation: '演示文稿',
        audio: '音频',
        video: '视频',
        text: '文本',
        archive: '压缩包',
      }[item.family || itemPreviewType(item)] || '文件';
      fileThumb.append(extension, family);
      thumbButton.appendChild(fileThumb);
    }
    thumbButton.addEventListener('click', () => openPreview(item));

    const content = document.createElement('div');
    content.className = 'item-content';
    const category = document.createElement('span');
    category.className = 'category-tag';
    category.textContent = item.category;
    const label = document.createElement('strong');
    label.className = 'item-label';
    label.textContent = item.label;
    const key = document.createElement('span');
    key.className = 'item-key';
    key.textContent = item.ossKey;
    const actions = document.createElement('div');
    actions.className = 'item-actions';
    actions.append(
      makeButton('预览', '', () => openPreview(item)),
      makeButton('打开原图', '', () => openOriginal(item)),
      makeButton('下载', '', () => downloadImage(item)),
      makeButton('替换', 'replace-action', () => chooseReplacement(item))
    );
    if (state.digests.has(item.ossKey)) {
      actions.append(makeButton('复查缓存', '', () => checkCache(item)));
    }
    renderCacheState(actions, item);
    content.append(category, label, key, actions);
    article.append(thumbButton, content);
    elements.list.appendChild(article);
  }
}

function openDialog(dialog) {
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeDialog(dialog) {
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

function clearPreviewMedia() {
  elements.previewImage.hidden = true;
  elements.previewFrame.hidden = true;
  elements.previewAudio.hidden = true;
  elements.previewVideo.hidden = true;
  elements.previewFallback.hidden = true;
  elements.previewImage.removeAttribute('src');
  elements.previewFrame.removeAttribute('src');
  elements.previewAudio.pause();
  elements.previewVideo.pause();
  elements.previewAudio.removeAttribute('src');
  elements.previewVideo.removeAttribute('src');
  elements.previewAudio.load();
  elements.previewVideo.load();
}

function openPreview(item) {
  state.previewItem = item;
  clearPreviewMedia();
  elements.previewTitle.textContent = item.label;
  elements.previewCategory.textContent = item.category;
  elements.previewKey.textContent = item.ossKey;
  const url = cacheBustedUrl(item);
  const previewType = itemPreviewType(item);
  if (previewType === 'image') {
    elements.previewImage.hidden = false;
    elements.previewImage.src = url;
  } else if (previewType === 'pdf' || previewType === 'text') {
    elements.previewFrame.hidden = false;
    elements.previewFrame.src = url;
  } else if (previewType === 'audio') {
    elements.previewAudio.hidden = false;
    elements.previewAudio.src = url;
  } else if (previewType === 'video') {
    elements.previewVideo.hidden = false;
    elements.previewVideo.src = url;
  } else {
    elements.previewFallback.hidden = false;
    elements.previewExtension.textContent = String(item.extension || fileExtension(item.ossKey) || 'FILE').toUpperCase();
    elements.previewFileName.textContent = item.fileName || item.ossKey.slice(item.ossKey.lastIndexOf('/') + 1);
  }
  openDialog(elements.previewDialog);
}

async function openOriginal(item) {
  try {
    const response = await window.msykAPI.openExternal(cacheBustedUrl(item));
    if (response?.code && response.code !== 200) throw new Error(response.msg || '打开失败');
  } catch (error) {
    showSnackbar(error.message || String(error));
  }
}

async function downloadImage(item) {
  try {
    const response = await window.msykAPI.ossToolkitDownload({ ossKey: item.ossKey });
    if (!response || response.code !== 200) throw new Error(response?.msg || '下载失败');
    showSnackbar('已交给系统下载');
  } catch (error) {
    showSnackbar(error.message || String(error));
  }
}

function chooseReplacement(item) {
  if (state.busy) return;
  if (elements.previewDialog.open) {
    closeDialog(elements.previewDialog);
    clearPreviewMedia();
  }
  state.replacementItem = item;
  elements.picker.value = '';
  elements.picker.click();
}

function clearReplacement() {
  if (state.replacementObjectUrl) URL.revokeObjectURL(state.replacementObjectUrl);
  state.replacementObjectUrl = '';
  state.replacementFile = null;
  state.replacementItem = null;
  elements.replacementPreview.removeAttribute('src');
  elements.replacementPreview.hidden = true;
  elements.replacementFileIcon.hidden = true;
}

function prepareReplacement(file) {
  if (!state.replacementItem) return;
  const extension = fileExtension(file.name);
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    showSnackbar('不支持该文件格式');
    return;
  }
  if (!compatibleReplacement(state.replacementItem, file)) {
    const targetExtension = state.replacementItem.extension || fileExtension(state.replacementItem.ossKey) || '未知';
    showSnackbar(`格式不匹配：目标为 .${targetExtension}`);
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    showSnackbar('替换文件不能超过 50 MB');
    return;
  }
  state.replacementFile = file;
  if (state.replacementObjectUrl) URL.revokeObjectURL(state.replacementObjectUrl);
  state.replacementObjectUrl = URL.createObjectURL(file);
  if (fileFamily(extension) === 'image') {
    elements.replacementPreview.hidden = false;
    elements.replacementFileIcon.hidden = true;
    elements.replacementPreview.src = state.replacementObjectUrl;
  } else {
    elements.replacementPreview.hidden = true;
    elements.replacementFileIcon.hidden = false;
    elements.replacementFileIcon.textContent = extension.toUpperCase();
  }
  elements.replacementName.textContent = file.name;
  elements.replacementSize.textContent = formatBytes(file.size);
  elements.replacementTarget.textContent = state.replacementItem.label;
  elements.replacementKey.textContent = state.replacementItem.ossKey;
  openDialog(elements.replaceDialog);
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

async function confirmReplacement() {
  const item = state.replacementItem;
  const file = state.replacementFile;
  if (!item || !file || state.busy) return;
  closeDialog(elements.replaceDialog);
  closeDialog(elements.previewDialog);
  setBusy(true, '正在替换远程文件并回读校验...');
  showNotice('');
  try {
    const base64 = await readFileAsBase64(file);
    const result = responseData(await window.msykAPI.ossToolkitReplace({
      homeworkId: state.homeworkId,
      ossKey: item.ossKey,
      fileName: file.name,
      contentType: file.type,
      base64,
    }), '替换文件');
    state.digests.set(item.ossKey, result.digest);
    if (result.publicStatus) state.cacheStates.set(item.ossKey, result.publicStatus);
    showSnackbar(`替换成功，源站校验通过（${formatBytes(result.size)}）`);
    renderItems();
  } catch (error) {
    showNotice(error.message || String(error));
  } finally {
    setBusy(false);
    clearReplacement();
  }
}

async function checkCache(item) {
  const expectedDigest = state.digests.get(item.ossKey);
  if (!expectedDigest || state.busy) return;
  setBusy(true, '正在复查公开文件缓存...');
  try {
    const result = responseData(await window.msykAPI.ossToolkitCheck({
      ossKey: item.ossKey,
      expectedDigest,
    }), '复查缓存');
    state.cacheStates.set(item.ossKey, result);
    showSnackbar(result.matches ? '公开文件地址已刷新' : '公开地址暂时仍返回缓存文件');
    renderItems();
  } catch (error) {
    showNotice(error.message || String(error));
  } finally {
    setBusy(false);
  }
}

async function loadHomework() {
  const homeworkId = elements.homeworkId.value.trim();
  if (!/^\d+$/.test(homeworkId)) {
    showNotice('作业 ID 必须是数字');
    elements.homeworkId.focus();
    return;
  }
  state.homeworkId = homeworkId;
  state.items = [];
  state.digests.clear();
  state.cacheStates.clear();
  showNotice('');
  setBusy(true, '正在读取作业文件和相关材料目录...');
  renderItems();
  try {
    const result = responseData(await window.msykAPI.ossToolkitLoad({
      homeworkId,
      includeDirectories: true,
    }), '读取作业文件');
    state.homeworkName = result.homeworkName || `作业 ${homeworkId}`;
    state.items = Array.isArray(result.items) ? result.items : [];
    elements.homeworkName.textContent = state.homeworkName;
    updateSummary();
  } catch (error) {
    state.homeworkName = '';
    elements.homeworkName.textContent = '读取失败';
    showNotice(error.message || String(error));
    updateSummary();
  } finally {
    setBusy(false);
    renderItems();
  }
}

async function ensureDebugAccess() {
  let enabled = false;
  try {
    enabled = !!(await window.msykAPI.debugGet());
  } catch {}
  if (enabled) return true;
  elements.form.hidden = true;
  elements.resultsControls.hidden = true;
  elements.homeworkName.textContent = '仅调试模式可用';
  elements.summary.textContent = '请先在“我的 -> 应用设置”中开启调试模式。';
  showNotice('OSS_ToolKit 未启用。');
  return false;
}

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  loadHomework();
});
elements.filter.addEventListener('click', (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  elements.filter.querySelectorAll('[data-filter]').forEach((candidate) => {
    const active = candidate === button;
    candidate.classList.toggle('active', active);
    candidate.setAttribute('aria-pressed', String(active));
  });
  renderItems();
});
elements.hideDirectoryFiles.addEventListener('change', () => {
  state.hideDirectoryFiles = elements.hideDirectoryFiles.checked;
  updateSummary();
  renderItems();
});
elements.picker.addEventListener('change', () => {
  const file = elements.picker.files?.[0];
  if (file) prepareReplacement(file);
});
elements.previewClose.addEventListener('click', () => {
  closeDialog(elements.previewDialog);
  clearPreviewMedia();
});
elements.openOriginal.addEventListener('click', () => {
  if (state.previewItem) openOriginal(state.previewItem);
});
elements.replaceFromPreview.addEventListener('click', () => {
  if (state.previewItem) chooseReplacement(state.previewItem);
});
elements.replaceClose.addEventListener('click', () => {
  closeDialog(elements.replaceDialog);
  clearReplacement();
});
elements.replaceCancel.addEventListener('click', () => {
  closeDialog(elements.replaceDialog);
  clearReplacement();
});
elements.replaceConfirm.addEventListener('click', confirmReplacement);
elements.previewDialog.addEventListener('click', (event) => {
  if (event.target === elements.previewDialog) {
    closeDialog(elements.previewDialog);
    clearPreviewMedia();
  }
});
elements.previewDialog.addEventListener('close', clearPreviewMedia);
elements.replaceDialog.addEventListener('click', (event) => {
  if (event.target === elements.replaceDialog) {
    closeDialog(elements.replaceDialog);
    clearReplacement();
  }
});
elements.back.addEventListener('click', () => {
  window.location.href = '../me/index.html';
});
window.addEventListener('msyk-upload-progress', (event) => {
  if (state.busy && event.detail?.message) elements.loadingText.textContent = event.detail.message;
});

ensureDebugAccess();
