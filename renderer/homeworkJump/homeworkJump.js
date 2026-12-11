(function initHomeworkJump(root) {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const fields = $('#jumpFields');
  const form = $('#jumpForm');
  const button = $('#jumpBtn');
  const status = $('#jumpStatus');
  const controls = {
    homeworkId: $('#homeworkId'),
    entryStatu: $('#entryStatu'),
    homeworkType: $('#homeworkType'),
    modifyNum: $('#modifyNum'),
    showAnswer: $('#showAnswer'),
    previewMode: $('#previewMode'),
  };
  let ready = false;
  let busy = false;

  function showStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  function updateStateHint() {
    const entry = root.HomeworkNavigation.entryStates[controls.entryStatu.value];
    const model = entry.endHomeworkModel === null ? '不传 endHomeworkModel' : `endHomeworkModel=${entry.endHomeworkModel}`;
    $('#statePreviewOption').textContent = `按进入状态（${model}）`;
    const hints = {
      1: '未提交：答题卡进入作答页，阅读材料进入阅读页；仍执行原有作业校验。',
      4: '已结束：进入作业详情，默认使用原 App 的结束预览模式。',
      3: '待订正：答题卡使用原 App 的订正入口，默认不传结束模式参数。',
      2: '待批改：查看已提交的作业，默认使用原 App 的非结束预览模式。',
    };
    $('#stateHint').textContent = hints[controls.entryStatu.value];
  }

  function restoreInputs() {
    const params = new URLSearchParams(root.location.search);
    for (const key of ['homeworkId', 'modifyNum']) {
      const value = params.get(key);
      if (value && /^\d+$/.test(value)) controls[key].value = value;
    }
    for (const key of ['entryStatu', 'homeworkType', 'showAnswer', 'previewMode']) {
      const value = params.get(key);
      if (value !== null && [...controls[key].options].some((option) => option.value === value)) {
        controls[key].value = value;
      }
    }
    if (controls.modifyNum.value !== '0' || controls.showAnswer.value !== '0' || controls.previewMode.value !== 'state') {
      $('#advancedOptions').open = true;
    }
  }

  $('#backBtn').addEventListener('click', () => {
    root.location.replace('../main/index.html?page=me');
  });
  controls.entryStatu.addEventListener('change', updateStateHint);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!ready || busy) return;
    // Some parameters live in a collapsed details element; expose any invalid field first.
    for (const control of Object.values(controls)) {
      if (!control.checkValidity()) {
        if (control.closest('details')) $('#advancedOptions').open = true;
        control.reportValidity();
        return;
      }
    }
    const options = {
      homeworkId: controls.homeworkId.value.trim(),
      modifyNum: controls.modifyNum.value.trim(),
      statu: Number(controls.entryStatu.value),
      homeworkType: Number(controls.homeworkType.value),
      isShowAnswer: Number(controls.showAnswer.value),
      from: 'homeworkJump',
    };
    const mode = controls.previewMode.value;
    if (mode !== 'state') options.endHomeworkModel = mode === 'omit' ? null : Number(mode);
    busy = true;
    fields.disabled = true;
    button.textContent = '正在打开...';
    showStatus('正在按所选参数打开作业...');
    try {
      if (!await root.msykAPI.debugGet()) {
        ready = false;
        throw new Error('此功能仅在调试模式下可用，请先在应用设置中开启');
      }
      await root.HomeworkNavigation.open(options);
    } catch (error) {
      showStatus(error?.message || '打开作业失败，请检查作业 ID 和跳转参数', true);
    } finally {
      busy = false;
      fields.disabled = !ready;
      button.textContent = '跳转作业';
    }
  });

  restoreInputs();
  updateStateHint();
  (async () => {
    try {
      if (typeof root.msykAPI?.debugGet !== 'function' || !await root.msykAPI.debugGet()) {
        throw new Error('此功能仅在调试模式下可用，请先在应用设置中开启');
      }
      const response = await root.msykAPI.apiGetSession();
      if (response?.code !== 200 || !response.data?.studentId || !response.data?.unitId) {
        throw new Error('登录状态不可用，请返回后重新登录');
      }
      ready = true;
      fields.disabled = false;
      showStatus('');
    } catch (error) {
      showStatus(error?.message || '无法检查登录状态', true);
    }
  })();
})(window);
