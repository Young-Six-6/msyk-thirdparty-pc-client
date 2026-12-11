(function initHomeworkNavigation(root) {
  'use strict';

  // Original app listType: new=0, ended=1, correcting=2, pending marking=3.
  // The list API instead uses statu=1/4/3/2. Do not interchange these values.
  const entryStates = Object.freeze({
    1: Object.freeze({ label: '未提交（新作业）', listType: 0, endHomeworkModel: 0 }),
    4: Object.freeze({ label: '已结束', listType: 1, endHomeworkModel: 1 }),
    3: Object.freeze({ label: '待订正', listType: 2, endHomeworkModel: null }),
    2: Object.freeze({ label: '待批改（已提交）', listType: 3, endHomeworkModel: 0 }),
  });

  function integer(value, label, minimum = 0) {
    const text = String(value ?? '').trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) < minimum) {
      throw new Error(`${label}必须是${minimum ? '正' : '非负'}整数`);
    }
    return text;
  }

  function responseData(response, action) {
    if (!response || response.code !== 200) throw new Error(response?.msg || `${action}失败`);
    const data = response.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${action}响应异常`);
    const code = String(data.code ?? '');
    if (code && code !== '10000' && code !== '200') {
      throw new Error(data.message || data.msg || `${action}失败（${code}）`);
    }
    if (Object.prototype.hasOwnProperty.call(data, 'isWithdrawal')) throw new Error('作业已被老师撤回');
    return data;
  }

  function toWpStatic(value) {
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    return `https://msyk.wpstatic.cn/${String(value).replace(/^\/+/, '')}`;
  }

  async function resolveMaterials(resources) {
    const urls = [];
    const resIds = [];
    const errors = [];
    for (const resource of resources || []) {
      const id = String(resource?.id || resource?.resourceId || '');
      const title = String(resource?.resTitle || resource?.title || resource?.fileName || '');
      if (Number(resource?.resourceType) !== 5 && !/\.pptx?$/i.test(title)) {
        const url = toWpStatic(resource?.resourceUrl);
        if (url) { urls.push(url); resIds.push(id); }
        continue;
      }
      const pptResourceId = resource?.resourceUrl || resource?.resId;
      if (!pptResourceId) { errors.push(`${title || 'PPT'} 缺少资源 ID`); continue; }
      try {
        const data = responseData(await root.msykAPI.hwPptInfo({
          pptResourceId, resSource: resource?.resSource ?? 1,
        }), '读取 PPT');
        if (!Array.isArray(data.sqPptConvertList) || !data.sqPptConvertList.length) {
          throw new Error(`${title || 'PPT'} 转换图片为空`);
        }
        data.sqPptConvertList.slice()
          .sort((a, b) => Number(a?.displayNum || 0) - Number(b?.displayNum || 0))
          .forEach((page) => {
            const url = toWpStatic(page?.path);
            if (!url) return;
            urls.push(`${url}${url.includes('?') ? '&' : '?'}x-oss-process=image/rotate,0`);
            resIds.push(id);
          });
      } catch (error) {
        errors.push(error?.message || String(error));
      }
    }
    return { urls, resIds, errors };
  }

  function materialGroups(info) {
    const collect = (keys) => keys.flatMap((key) => Array.isArray(info?.[key]) ? info[key] : []);
    return {
      questions: collect(['materialRelas', 'dtkMaterialInfoList', 'dtkMaterialList', 'materials']),
      answers: collect(['analysistList', 'analysisList', 'dtkAnswerMaterialList', 'answerMaterialRelas', 'answerMaterials']),
    };
  }

  async function debugEnabled() {
    try {
      if (typeof root.msykAPI?.debugGet === 'function') return !!(await root.msykAPI.debugGet());
      return !!root.MSYK_DEBUG?.get?.();
    } catch { return false; }
  }

  function unique(urls) { return [...new Set(urls.filter(Boolean))]; }

  async function buildTarget(options = {}) {
    const homeworkId = integer(options.homeworkId, '作业 ID', 1);
    const modifyNum = integer(options.modifyNum ?? 0, '订正次数');
    const statu = Number(options.statu ?? 4);
    const entry = entryStates[statu];
    if (!entry) throw new Error('请选择有效的进入状态');
    const typeText = String(options.homeworkType ?? 7);
    if (!/^-?\d+$/.test(typeText) || !Number.isSafeInteger(Number(typeText))) {
      throw new Error('请选择有效的作业类型');
    }
    const homeworkType = Number(typeText);
    if (homeworkType === 8303) throw new Error('暂不支持作文作业');
    const manualAnswer = options.isShowAnswer !== undefined;
    if (manualAnswer && ![0, 1].includes(options.isShowAnswer)) throw new Error('请选择是否显示答案');
    const endHomeworkModel = options.endHomeworkModel === undefined
      ? entry.endHomeworkModel : options.endHomeworkModel;
    if (![null, 0, 1].includes(endHomeworkModel)) throw new Error('请选择有效的预览模式');
    const from = ['home', 'me', 'homeworkJump'].includes(options.from) ? options.from : 'home';
    const params = new URLSearchParams({ homeworkId, modifyNum, from });
    if (from === 'homeworkJump') {
      // Keep only manual routing inputs for the explicit return path; no tokens or sessions.
      params.set('entryStatu', String(statu));
      params.set('homeworkType', String(homeworkType));
      params.set('showAnswer', String(options.isShowAnswer ?? 0));
      params.set('previewMode', options.endHomeworkModel === undefined ? 'state'
        : (endHomeworkModel === null ? 'omit' : String(endHomeworkModel)));
    }
    const payload = { homeworkId, modifyNum: Number(modifyNum) };

    if (homeworkType === 7) {
      if (statu === 1) return `../doHomework/index.html?${params}`;

      let info = null;
      try {
        info = responseData(await root.msykAPI.getHomeworkCardInfo(payload), '读取答题卡材料');
      } catch (error) {
        // Preview still works without local material tabs, as in the existing homework list.
        console.warn('[homework-navigation] 答题卡材料不可用:', error?.message || error);
      }
      const groups = materialGroups(info);
      const serverShowsAnswer = info?.isShowAnswer !== undefined && info?.isShowAnswer !== null
        && info.isShowAnswer !== '' ? Number(info.isShowAnswer) === 1 : groups.answers.length > 0;
      const showAnswer = manualAnswer ? options.isShowAnswer === 1 : serverShowsAnswer;
      let debugAnswers = [];
      let allowDebugAnswers = false;
      if (info && !showAnswer && !manualAnswer && await debugEnabled()) {
        allowDebugAnswers = true;
        debugAnswers = groups.answers;
        if (!debugAnswers.length && typeof root.msykAPI?.getCorrectAnswers === 'function') {
          try {
            debugAnswers = materialGroups(responseData(
              await root.msykAPI.getCorrectAnswers(payload), '读取调试答案材料'
            )).answers;
          } catch (error) {
            console.warn('[homework-navigation] 调试答案材料不可用:', error?.message || error);
          }
        }
      }
      const preview = responseData(await root.msykAPI.hwCardPreviewUrl({
        ...payload, isShowAnswer: showAnswer ? 1 : 0, endHomeworkModel,
      }), '生成作业预览链接');
      if (!preview.url) throw new Error('生成作业预览链接失败');
      params.set('url', preview.url);
      if (info) {
        const [questions, answers, extraAnswers] = await Promise.all([
          resolveMaterials(groups.questions),
          resolveMaterials(showAnswer ? groups.answers : []),
          resolveMaterials(allowDebugAnswers ? debugAnswers : []),
        ]);
        const answerUrls = unique(answers.urls);
        params.set('detailModes', '1');
        params.set('questionUrls', JSON.stringify(unique(questions.urls)));
        params.set('answerUrls', JSON.stringify(answerUrls));
        params.set('answerState', showAnswer ? (answerUrls.length ? 'available' : 'empty') : 'hidden');
        if (allowDebugAnswers && extraAnswers.urls.length) {
          params.set('debugForceAllowed', '1');
          params.set('debugAnswerUrls', JSON.stringify(unique(extraAnswers.urls)));
        }
        [...questions.errors, ...answers.errors, ...extraAnswers.errors]
          .forEach((error) => console.warn('[homework-navigation] 材料解析失败:', error));
      }
      return `../homeworkDetail/index.html?${params}`;
    }

    // Read the selected assignment's contents, never infer/overwrite manual routing inputs.
    let status = null;
    try {
      status = responseData(await root.msykAPI.hwStatus(payload), '读取作业材料');
    } catch (error) {
      if (homeworkType === 5) throw error;
      console.warn('[homework-navigation] 作业材料不可用，尝试预览:', error?.message || error);
    }
    if (homeworkType === 5) {
      const materials = await resolveMaterials(status.resourceList || []);
      if (!materials.urls.length) throw new Error(materials.errors[0] || '未找到可阅读的作业材料');
      // Preserve the list's existing debug reading behavior; manual jumps honor selected state.
      const debugRead = from !== 'homeworkJump' && statu !== 1 && await debugEnabled();
      params.set('isRead', '1');
      params.set('readOnly', statu === 1 || debugRead ? '0' : '1');
      params.set('urls', JSON.stringify(materials.urls));
      params.set('resIds', JSON.stringify(materials.resIds));
    } else {
      const urls = (status?.resourceList || []).map((resource) => toWpStatic(resource?.resourceUrl)).filter(Boolean);
      if (urls.length) {
        params.set('urls', JSON.stringify(urls));
      } else {
        const preview = responseData(await root.msykAPI.hwCardPreviewUrl({
          ...payload, isShowAnswer: manualAnswer ? options.isShowAnswer : (statu === 1 ? 0 : 1),
          endHomeworkModel,
        }), '生成作业预览链接');
        if (!preview.url) throw new Error('生成作业预览链接失败');
        params.set('url', preview.url);
      }
    }
    return `../homeworkDetail/index.html?${params}`;
  }

  async function open(options) {
    const target = await buildTarget(options);
    if (root.PrimaryPageTransition?.open) root.PrimaryPageTransition.open(target);
    else root.location.replace(target);
  }

  function returnUrl(search) {
    const params = new URLSearchParams(search);
    if (params.get('from') !== 'homeworkJump') return '../main/index.html?page=homework';
    const saved = new URLSearchParams();
    for (const key of ['homeworkId', 'modifyNum', 'homeworkType', 'entryStatu', 'showAnswer', 'previewMode']) {
      if (params.has(key)) saved.set(key, params.get(key));
    }
    return `../homeworkJump/index.html?${saved}`;
  }

  root.HomeworkNavigation = Object.freeze({ entryStates, buildTarget, open, returnUrl });
})(window);
