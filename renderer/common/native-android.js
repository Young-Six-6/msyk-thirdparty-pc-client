(function initAndroidNativeApi(root) {
  'use strict';

  // Embedded primary pages use the main frame's allowlisted API proxy.
  if (root.parent !== root) return;

  const bridge = root.MSYK_ANDROID;
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  const viewerBridge = root.MSYK_VIEWER;
  const inlineViewerBridge = root.MSYK_INLINE_VIEWER;

  const pending = new Map();
  const pendingInlineActions = new Map();
  const UPLOAD_CHUNK_SIZE = 192 * 1024;
  let sequence = 0;
  let debugEnabled = false;

  root.addEventListener('msyk-inline-action-result', (event) => {
    const id = String(event.detail?.id || '');
    const entry = pendingInlineActions.get(id);
    if (!entry) return;
    clearTimeout(entry.timeout);
    pendingInlineActions.delete(id);
    let result = event.detail?.result;
    try { result = typeof result === 'string' ? JSON.parse(result) : result; } catch {}
    entry.resolve(result || { supported: false, filled: 0 });
  });

  function invoke(method, payload = {}, timeoutMs = 90000) {
    const id = `${Date.now()}-${++sequence}`;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        resolve({ code: 500, msg: `Android API 超时: ${method}` });
      }, timeoutMs);
      pending.set(id, { resolve, timeout });
      try {
        bridge.postMessage(JSON.stringify({ id, method, payload: payload || {} }));
      } catch (error) {
        clearTimeout(timeout);
        pending.delete(id);
        resolve({ code: 500, msg: error?.message || `Android API 调用失败: ${method}` });
      }
    });
  }

  function reportUploadProgress(message, progress) {
    root.dispatchEvent(new CustomEvent('msyk-upload-progress', {
      detail: { message, progress },
    }));
  }

  async function uploadHomeworkMedia(payload = {}) {
    const base64 = String(payload.base64 || '');
    if (!base64) return { code: 500, msg: '上传文件为空' };

    const uploadId = `${Date.now()}-${++sequence}`;
    const metadata = { ...payload, uploadId, expectedLength: base64.length };
    delete metadata.base64;

    reportUploadProgress('正在准备上传...', 0);
    let result = await invoke('uploadHomeworkMediaStart', metadata);
    if (!result || result.code !== 200) return result;

    const chunkCount = Math.ceil(base64.length / UPLOAD_CHUNK_SIZE);
    for (let index = 0; index < chunkCount; index++) {
      const start = index * UPLOAD_CHUNK_SIZE;
      result = await invoke('uploadHomeworkMediaChunk', {
        uploadId,
        chunk: base64.slice(start, start + UPLOAD_CHUNK_SIZE),
      });
      if (!result || result.code !== 200) return result;

      const progress = Math.round(((index + 1) / chunkCount) * 100);
      reportUploadProgress(`正在准备上传 ${progress}%`, progress);
    }

    reportUploadProgress('正在上传到服务器...', 100);
    return invoke('uploadHomeworkMediaFinish', { uploadId }, 180000);
  }

  async function uploadStudyCircleMedia(payload = {}) {
    const base64 = String(payload.base64 || '');
    if (!base64) return { code: 500, msg: '上传文件为空' };

    const uploadId = `${Date.now()}-${++sequence}`;
    const metadata = { ...payload, uploadId, expectedLength: base64.length };
    delete metadata.base64;
    let result = await invoke('uploadStudyCircleMediaStart', metadata);
    if (!result || result.code !== 200) return result;

    const chunkCount = Math.ceil(base64.length / UPLOAD_CHUNK_SIZE);
    for (let index = 0; index < chunkCount; index++) {
      const start = index * UPLOAD_CHUNK_SIZE;
      result = await invoke('uploadStudyCircleMediaChunk', {
        uploadId,
        chunk: base64.slice(start, start + UPLOAD_CHUNK_SIZE),
      });
      if (!result || result.code !== 200) return result;
    }
    return invoke('uploadStudyCircleMediaFinish', { uploadId }, 180000);
  }

  async function replaceOssToolkitImage(payload = {}) {
    const base64 = String(payload.base64 || '');
    if (!base64) return { code: 500, msg: '替换文件为空' };

    const uploadId = `${Date.now()}-${++sequence}`;
    const metadata = { ...payload, uploadId, expectedLength: base64.length };
    delete metadata.base64;
    reportUploadProgress('正在准备替换...', 0);

    let result = await invoke('ossToolkitReplaceStart', metadata);
    if (!result || result.code !== 200) return result;
    const chunkCount = Math.ceil(base64.length / UPLOAD_CHUNK_SIZE);
    for (let index = 0; index < chunkCount; index++) {
      const start = index * UPLOAD_CHUNK_SIZE;
      result = await invoke('ossToolkitReplaceChunk', {
        uploadId,
        chunk: base64.slice(start, start + UPLOAD_CHUNK_SIZE),
      });
      if (!result || result.code !== 200) return result;
      reportUploadProgress(
        `正在准备替换 ${Math.round(((index + 1) / chunkCount) * 100)}%`,
        Math.round(((index + 1) / chunkCount) * 100)
      );
    }
    reportUploadProgress('正在替换并校验...', 100);
    return invoke('ossToolkitReplaceFinish', { uploadId }, 240000);
  }

  bridge.onmessage = (event) => {
    let response = null;
    try {
      response = JSON.parse(String(event.data || ''));
    } catch {
      return;
    }
    const entry = pending.get(response?.id);
    if (!entry) return;
    clearTimeout(entry.timeout);
    pending.delete(response.id);
    entry.resolve(response.result);
  };

  function inferViewerType(url, hint = '') {
    const explicitType = String(hint || '').trim().toLowerCase();
    if (['pdf', 'image', 'web'].includes(explicitType)) return explicitType;
    const probe = `${hint} ${url}`.toLowerCase().split('#', 1)[0];
    const path = String(url || '').toLowerCase().split(/[?#]/, 1)[0];
    if (/\.pdf(?:\s|$)/.test(probe) || path.endsWith('.pdf')) return 'pdf';
    if (/\.(png|jpe?g|gif|webp|bmp)(?:\s|$)/.test(probe)
      || /x-oss-process=image/.test(probe)) return 'image';
    return 'web';
  }

  function openNativeViewer(url, title = '材料查看', type = '') {
    const value = String(url || '').trim();
    if (!/^https:\/\//i.test(value)
      || !viewerBridge
      || typeof viewerBridge.postMessage !== 'function') return false;
    try {
      viewerBridge.postMessage(JSON.stringify({
        url: value,
        title: String(title || '材料查看'),
        type: inferViewerType(value, type),
        theme: root.Theme?.getTheme?.() || 'dark',
      }));
      return true;
    } catch (error) {
      console.warn('[android-viewer] open failed', error);
      return false;
    }
  }

  function enableImageGestures(stage, image) {
    let scale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let lastX = 0;
    let lastY = 0;
    let lastDistance = 0;
    let lastTap = 0;

    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const apply = () => {
      const maxX = Math.max(0, stage.clientWidth * (scale - 1) / 2);
      const maxY = Math.max(0, stage.clientHeight * (scale - 1) / 2);
      offsetX = clamp(offsetX, -maxX, maxX);
      offsetY = clamp(offsetY, -maxY, maxY);
      image.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
    };
    const distance = (touches) => Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY,
    );

    stage.style.touchAction = 'none';
    stage.addEventListener('touchstart', (event) => {
      if (event.target.closest('button')) return;
      event.preventDefault();
      if (event.touches.length >= 2) {
        lastDistance = distance(event.touches);
      } else if (event.touches.length === 1) {
        lastX = event.touches[0].clientX;
        lastY = event.touches[0].clientY;
      }
    }, { passive: false });
    stage.addEventListener('touchmove', (event) => {
      if (event.target.closest('button')) return;
      event.preventDefault();
      if (event.touches.length >= 2) {
        const nextDistance = distance(event.touches);
        if (lastDistance > 0) scale = clamp(scale * nextDistance / lastDistance, 1, 5);
        lastDistance = nextDistance;
        if (scale === 1) offsetX = offsetY = 0;
      } else if (event.touches.length === 1 && scale > 1) {
        const touch = event.touches[0];
        offsetX += touch.clientX - lastX;
        offsetY += touch.clientY - lastY;
        lastX = touch.clientX;
        lastY = touch.clientY;
      }
      apply();
    }, { passive: false });
    stage.addEventListener('touchend', (event) => {
      if (event.target.closest('button')) return;
      lastDistance = 0;
      if (event.touches.length) {
        lastX = event.touches[0].clientX;
        lastY = event.touches[0].clientY;
        return;
      }
      const now = Date.now();
      if (now - lastTap < 280) {
        scale = scale > 1 ? 1 : 2.5;
        if (scale === 1) offsetX = offsetY = 0;
        apply();
        lastTap = 0;
      } else {
        lastTap = now;
      }
    }, { passive: true });
  }

  function makeOpenButton(surface, label, url, type) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'msyk-native-viewer-open';
    button.textContent = label;
    Object.assign(button.style, {
      minHeight: '40px',
      padding: '0 14px',
      border: '1px solid var(--primary, #3b82f6)',
      borderRadius: '8px',
      background: 'var(--primary, #3b82f6)',
      color: '#fff',
      fontSize: '14px',
      cursor: 'pointer',
    });
    button.addEventListener('click', () => openNativeViewer(
      url,
      surface.dataset.viewerTitle || '材料查看',
      type,
    ));
    return button;
  }

  function renderNativeViewer(surface, url) {
    surface.__nativeViewerCleanup?.();
    surface.__nativeViewerCleanup = null;
    surface.replaceChildren();
    if (!url || url === 'about:blank') return;

    const type = inferViewerType(url, surface.dataset.viewerType || surface.dataset.viewerTitle || '');
    const stage = document.createElement('div');
    Object.assign(stage.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '12px',
      overflow: 'hidden',
      background: 'var(--panel2, #10131a)',
      color: 'var(--text, #e7e7e7)',
    });
    surface.appendChild(stage);

    if (type === 'image') {
      const image = document.createElement('img');
      image.alt = surface.dataset.viewerTitle || '作业材料';
      Object.assign(image.style, {
        display: 'block',
        maxWidth: '100%',
        maxHeight: '100%',
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        transformOrigin: 'center center',
        userSelect: 'none',
        webkitUserDrag: 'none',
      });
      image.addEventListener('error', () => {
        stage.replaceChildren(
          Object.assign(document.createElement('span'), { textContent: '图片加载失败' }),
          makeOpenButton(surface, '重新打开', url, type),
        );
      }, { once: true });
      stage.appendChild(image);
      stage.appendChild(makeOpenButton(surface, '全屏查看', url, type));
      const openButton = stage.lastElementChild;
      Object.assign(openButton.style, {
        position: 'absolute',
        right: '10px',
        bottom: '10px',
        zIndex: '2',
      });
      enableImageGestures(stage, image);
      image.src = url;
      return;
    }

    if (type === 'web') {
      if (inlineViewerBridge && typeof inlineViewerBridge.postMessage === 'function') {
        const label = document.createElement('span');
        label.textContent = '正在加载答题卡...';
        label.style.fontSize = '14px';
        stage.appendChild(label);

        let frameRequest = 0;
        const send = (payload) => {
          try { inlineViewerBridge.postMessage(JSON.stringify(payload)); } catch {}
        };
        const sync = () => {
          frameRequest = 0;
          const rect = surface.getBoundingClientRect();
          if (!surface.isConnected || rect.width < 1 || rect.height < 1) {
            send({ action: 'hide' });
            return;
          }
          const ratio = root.devicePixelRatio || 1;
          send({
            action: 'show',
            url,
            theme: root.Theme?.getTheme?.() || 'dark',
            left: Math.round(rect.left * ratio),
            top: Math.round(rect.top * ratio),
            width: Math.round(rect.width * ratio),
            height: Math.round(rect.height * ratio),
          });
        };
        const scheduleSync = () => {
          if (!frameRequest) frameRequest = requestAnimationFrame(sync);
        };
        const resizeObserver = root.ResizeObserver ? new ResizeObserver(scheduleSync) : null;
        resizeObserver?.observe(surface);
        root.addEventListener('resize', scheduleSync);
        surface.__nativeViewerCleanup = () => {
          if (frameRequest) cancelAnimationFrame(frameRequest);
          resizeObserver?.disconnect();
          root.removeEventListener('resize', scheduleSync);
          send({ action: 'hide' });
        };
        scheduleSync();
        return;
      }

      const frame = document.createElement('iframe');
      const theme = root.Theme?.getTheme?.() || 'dark';
      frame.src = url;
      frame.title = surface.dataset.viewerTitle || '网页材料';
      frame.setAttribute('allow', 'autoplay; fullscreen');
      frame.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
      Object.assign(frame.style, {
        width: '100%',
        height: '100%',
        border: '0',
        background: theme === 'dark' ? '#0f1115' : '#fff',
        colorScheme: theme,
        filter: theme === 'dark' ? 'invert(.9) hue-rotate(180deg)' : 'none',
      });
      stage.style.gap = '0';
      stage.appendChild(frame);
      const openButton = makeOpenButton(surface, '全屏查看', url, type);
      Object.assign(openButton.style, {
        position: 'absolute',
        right: '10px',
        bottom: '10px',
        zIndex: '2',
      });
      stage.appendChild(openButton);
      return;
    }

    const label = document.createElement('span');
    label.textContent = 'PDF 材料';
    label.style.fontSize = '14px';
    stage.appendChild(label);
    stage.appendChild(makeOpenButton(surface, '打开 PDF', url, type));
  }

  function replaceNativeViewers() {
    document.querySelectorAll('webview').forEach((viewer) => {
      const surface = document.createElement('div');
      const initialUrl = viewer.getAttribute('src') || '';
      for (const attribute of viewer.attributes) {
        if (['src', 'partition', 'useragent', 'allowpopups'].includes(attribute.name)) continue;
        surface.setAttribute(attribute.name, attribute.value);
      }
      surface.classList.add('msyk-native-viewer');
      Object.assign(surface.style, {
        position: 'relative',
        minWidth: '0',
        minHeight: '0',
        overflow: 'hidden',
        border: '0',
      });

      let currentUrl = '';
      Object.defineProperty(surface, 'src', {
        configurable: true,
        get: () => currentUrl,
        set: (value) => {
          currentUrl = String(value || '');
          surface.dataset.src = currentUrl;
          renderNativeViewer(surface, currentUrl);
        },
      });
      surface.getURL = () => currentUrl;
      surface.insertCSS = () => Promise.resolve();
      surface.postSystemExerciseAnswer = (studentId, questionId) => {
        if (!inlineViewerBridge || typeof inlineViewerBridge.postMessage !== 'function') {
          return Promise.resolve({ saved: false, message: 'Android 题目视图未就绪' });
        }
        const id = `answer-${Date.now()}-${++sequence}`;
        return new Promise((resolve) => {
          const timeout = setTimeout(() => {
            pendingInlineActions.delete(id);
            resolve({ saved: false, message: '答案保存超时，请检查网络后重试' });
          }, 15000);
          pendingInlineActions.set(id, { resolve, timeout });
          try {
            inlineViewerBridge.postMessage(JSON.stringify({
              action: 'postSystemExerciseAnswer',
              id,
              studentId: String(studentId || ''),
              questionId: String(questionId || ''),
            }));
          } catch {
            clearTimeout(timeout);
            pendingInlineActions.delete(id);
            resolve({ saved: false, message: '答案保存请求发送失败' });
          }
        });
      };
      surface.fillSystemExerciseCorrect = (studentId, questionId, script) => {
        if (!inlineViewerBridge || typeof inlineViewerBridge.postMessage !== 'function') {
          return Promise.resolve({ supported: false, filled: 0 });
        }
        const id = `fill-${Date.now()}-${++sequence}`;
        return new Promise((resolve) => {
          const timeout = setTimeout(() => {
            pendingInlineActions.delete(id);
            resolve({ supported: false, filled: 0, message: '答案保存超时' });
          }, 15000);
          pendingInlineActions.set(id, { resolve, timeout });
          try {
            inlineViewerBridge.postMessage(JSON.stringify({
              action: 'fillSystemExerciseCorrect',
              id,
              studentId: String(studentId || ''),
              questionId: String(questionId || ''),
              script: String(script || ''),
            }));
          } catch {
            clearTimeout(timeout);
            pendingInlineActions.delete(id);
            resolve({ supported: false, filled: 0 });
          }
        });
      };
      surface.openNativeViewer = () => openNativeViewer(
        currentUrl,
        surface.dataset.viewerTitle || '材料查看',
        surface.dataset.viewerType || '',
      );
      viewer.replaceWith(surface);
      if (initialUrl) surface.src = initialUrl;
    });
  }

  const observer = new MutationObserver(replaceNativeViewers);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  root.msykPrepareNativeViewers = replaceNativeViewers;
  root.msykOpenNativeViewer = openNativeViewer;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', replaceNativeViewers, { once: true });
  } else {
    replaceNativeViewers();
  }

  const api = {
    openExternal: (url) => invoke('openExternal', { url }),
    apiLogin: (payload) => invoke('apiLogin', payload),
    apiGetSession: () => invoke('apiGetSession'),
    apiLogout: () => invoke('apiLogout'),
    getSavedLogin: () => invoke('getSavedLogin'),
    setSavedLogin: (payload) => invoke('setSavedLogin', payload),
    changePassword: (payload) => invoke('changePassword', payload),
    trustServerGet: () => invoke('trustServerGet'),
    trustServerSet: (enabled) => invoke('trustServerSet', { enabled: !!enabled }),
    alwaysEmptySignGet: () => invoke('alwaysEmptySignGet'),
    alwaysEmptySignSet: (enabled) => invoke('alwaysEmptySignSet', { enabled: !!enabled }),
    homeStats: () => invoke('homeStats'),
    hwSubjects: () => invoke('hwSubjects'),
    hwList: (payload) => invoke('hwList', payload),
    withdrawHomework: (payload) => invoke('withdrawHomework', payload),
    hwCardPreviewUrl: (payload) => invoke('hwCardPreviewUrl', payload),
    hwStatus: (payload) => invoke('hwStatus', payload),
    hwPptInfo: (payload) => invoke('hwPptInfo', payload),
    scoreHomeworkTrend: (payload) => invoke('scoreHomeworkTrend', payload),
    scoreHomeworkList: (payload) => invoke('scoreHomeworkList', payload),
    scoreTestList: (payload) => invoke('scoreTestList', payload),
    studyCircleList: (payload) => invoke('studyCircleList', payload),
    studyCircleAuthority: (payload) => invoke('studyCircleAuthority', payload),
    studyCircleProjects: (payload) => invoke('studyCircleProjects', payload),
    studyCircleCases: (payload) => invoke('studyCircleCases', payload),
    studyCircleCaseDetail: (payload) => invoke('studyCircleCaseDetail', payload),
    studyCircleCasePraise: (payload) => invoke('studyCircleCasePraise', payload),
    studyCircleProjectDetail: (payload) => invoke('studyCircleProjectDetail', payload),
    studyCircleProjectChat: (payload) => invoke('studyCircleProjectChat', payload),
    studyCircleProjectSend: (payload) => invoke('studyCircleProjectSend', payload),
    studyCircleProjectSummary: (payload) => invoke('studyCircleProjectSummary', payload),
    studyCircleProjectState: (payload) => invoke('studyCircleProjectState', payload),
    studyCircleProjectResultSave: (payload) => invoke('studyCircleProjectResultSave', payload),
    studyCircleDetail: (payload) => invoke('studyCircleDetail', payload),
    studyCircleChat: (payload) => invoke('studyCircleChat', payload),
    studyCircleAddQuestion: (payload) => invoke('studyCircleAddQuestion', payload),
    studyCircleAddReply: (payload) => invoke('studyCircleAddReply', payload),
    studyCirclePraise: (payload) => invoke('studyCirclePraise', payload),
    studyCircleSetPublic: (payload) => invoke('studyCircleSetPublic', payload),
    studyCircleEnd: (payload) => invoke('studyCircleEnd', payload),
    studyCircleDelete: (payload) => invoke('studyCircleDelete', payload),
    uploadStudyCircleMedia,
    systemExerciseHistory: (payload) => invoke('systemExerciseHistory', payload),
    systemExerciseMonthStats: (payload) => invoke('systemExerciseMonthStats', payload),
    systemExerciseHistoryStats: (payload) => invoke('systemExerciseHistoryStats', payload),
    systemExerciseSubjects: (payload) => invoke('systemExerciseSubjects', payload),
    systemExerciseEditions: (payload) => invoke('systemExerciseEditions', payload),
    systemExerciseBooks: (payload) => invoke('systemExerciseBooks', payload),
    systemExerciseDefaultBook: (payload) => invoke('systemExerciseDefaultBook', payload),
    systemExerciseNodes: (payload) => invoke('systemExerciseNodes', payload),
    systemExerciseSaveHistory: (payload) => invoke('systemExerciseSaveHistory', payload),
    systemExerciseStart: (payload) => invoke('systemExerciseStart', payload),
    systemExerciseSubmit: (payload) => invoke('systemExerciseSubmit', payload),
    systemExerciseDetail: (payload) => invoke('systemExerciseDetail', payload),
    systemExerciseQuestionUrl: (payload) => invoke('systemExerciseQuestionUrl', payload),
    schoolExerciseAccess: (payload) => invoke('schoolExerciseAccess', payload),
    schoolExerciseBooks: (payload) => invoke('schoolExerciseBooks', payload),
    schoolExerciseChapters: (payload) => invoke('schoolExerciseChapters', payload),
    schoolExerciseQuestions: (payload) => invoke('schoolExerciseQuestions', payload),
    schoolExerciseSaveResult: (payload) => invoke('schoolExerciseSaveResult', payload),
    schoolExerciseQuestionUrl: (payload) => invoke('schoolExerciseQuestionUrl', payload),
    checkHomeworkEndTime: (payload) => invoke('checkHomeworkEndTime', payload),
    getHomeworkCardInfo: (payload) => invoke('getHomeworkCardInfo', payload),
    getCorrectAnswers: (payload) => invoke('getCorrectAnswers', payload),
    ossToolkitLoad: (payload) => invoke('ossToolkitLoad', payload, 180000),
    ossToolkitReplace: replaceOssToolkitImage,
    ossToolkitCheck: (payload) => invoke('ossToolkitCheck', payload, 90000),
    ossToolkitDownload: (payload) => invoke('ossToolkitDownload', payload),
    getHomeworkTime: (payload) => invoke('getHomeworkTime', payload),
    saveCardAnswer: (payload) => invoke('saveCardAnswer', payload),
    saveCardAnswerObjectives: (payload) => invoke('saveCardAnswerObjectives', payload),
    addStudentExplainSign: (payload) => invoke('addStudentExplainSign', payload),
    uploadHomeworkMedia,
    removeCardAnswer: (payload) => invoke('removeCardAnswer', payload),
    submitReadTime: (payload) => invoke('submitReadTime', payload),
    submitReadCountTime: (payload) => invoke('submitReadCountTime', payload),
    debugGet: async () => {
      debugEnabled = (await invoke('debugGet')) === true;
      try { localStorage.setItem('msyk_debug_mode', debugEnabled ? '1' : '0'); } catch {}
      return debugEnabled;
    },
    debugSet: async (enabled) => {
      debugEnabled = (await invoke('debugSet', { enabled: !!enabled })) === true;
      try { localStorage.setItem('msyk_debug_mode', debugEnabled ? '1' : '0'); } catch {}
      return debugEnabled;
    },
  };

  root.MSYK_NATIVE_API = Object.freeze(api);
  root.MSYK_DEBUG = {
    get: () => debugEnabled,
    set: (enabled) => {
      debugEnabled = !!enabled;
      return debugEnabled;
    },
    log: (...args) => { if (debugEnabled) console.debug('[MSYK_DEBUG]', ...args); },
    warn: (...args) => { if (debugEnabled) console.warn('[MSYK_DEBUG]', ...args); },
    error: (...args) => { if (debugEnabled) console.error('[MSYK_DEBUG]', ...args); },
  };
  api.debugGet().catch(() => {});
})(window);
