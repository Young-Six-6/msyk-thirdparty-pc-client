// main/apiIpc.js
const { safeStorage, shell } = require('electron');
const { readStore, writeStore } = require('./store');

function encryptSavedPassword(password) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统加密服务不可用，无法安全记住密码');
  }
  return safeStorage.encryptString(String(password || '')).toString('base64');
}

function decryptSavedPassword(encryptedPassword) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统加密服务不可用，无法读取已保存密码');
  }
  return safeStorage.decryptString(Buffer.from(String(encryptedPassword || ''), 'base64'));
}

function getLoginProfileId(profile = {}) {
  const loginMode = profile.loginMode === 'id' ? 'id' : 'password';
  const identity = loginMode === 'id' ? profile.userId : profile.username;
  return `${loginMode}:${String(identity || '').trim().toLowerCase()}`;
}

function readSavedLoginProfiles(savedLogin) {
  if (!savedLogin) return [];
  if (Array.isArray(savedLogin.profiles)) return savedLogin.profiles.filter(Boolean);

  const profile = {
    loginMode: savedLogin.loginMode === 'id' ? 'id' : 'password',
    username: savedLogin.username || '',
    userId: savedLogin.userId || '',
    password: savedLogin.password || '',
    macAddress: savedLogin.macAddress || '',
  };
  profile.profileId = getLoginProfileId(profile);
  return profile.profileId.endsWith(':') ? [] : [profile];
}

function registerApiIpc(ipcMain, apiClient) {
  // 运行时设置不落盘，应用每次启动都会恢复关闭。
  apiClient.setAlwaysEmptySign(false);

  ipcMain.handle('app:openExternal', async (event, value = '') => {
    try {
      const url = new URL(String(value || '').trim());
      if (url.protocol !== 'https:') throw new Error('仅允许打开 HTTPS 链接');
      await shell.openExternal(url.toString());
      return { code: 200 };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('debug:get', () => !!readStore().debugMode);
  ipcMain.handle('debug:set', (event, enabled) => {
    const debugMode = !!enabled;
    writeStore({ debugMode });
    return debugMode;
  });

  ipcMain.handle('trustServer:get', () => !!readStore().trustServer);
  ipcMain.handle('trustServer:set', (event, enabled) => {
    const trustServer = !!enabled;
    writeStore({ trustServer });
    return trustServer;
  });

  ipcMain.handle('alwaysEmptySign:get', () => apiClient.getAlwaysEmptySign());
  ipcMain.handle('alwaysEmptySign:set', (event, enabled) => (
    apiClient.setAlwaysEmptySign(enabled)
  ));

  ipcMain.handle('api:login', async (event, payload = {}) => {
    try {
      const loginMode = payload.loginMode === 'id' ? 'id' : 'password';
      const macAddress = payload.macAddress || '02:00:00:00:00:00';
      const trustServer = !!readStore().trustServer;
      const session = loginMode === 'id'
        ? await apiClient.anhuiPadLogin({
          userId: payload.userId,
          macAddress,
          versionCode: payload.versionCode || '35',
          trustServer,
        })
        : await apiClient.padLogin({
          userName: payload.userName,
          password: payload.password,
          macAddress,
          trustServer,
        });
      writeStore({ session });
      return { code: 200, data: session };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('api:getSession', async () => {
    return { code: 200, data: apiClient.getSession() };
  });

  ipcMain.handle('api:logout', async () => {
    apiClient.setSession(null);
    writeStore({ session: null });
    return { code: 200 };
  });

  ipcMain.handle('credentials:getSavedLogin', async () => {
    try {
      const savedLogin = readStore()?.savedLogin;
      if (!savedLogin) return { code: 200, data: null };

      const profiles = readSavedLoginProfiles(savedLogin).map((profile) => ({
        profileId: profile.profileId || getLoginProfileId(profile),
        loginMode: profile.loginMode === 'id' ? 'id' : 'password',
        username: profile.username || '',
        userId: profile.userId || '',
        password: profile.password ? decryptSavedPassword(profile.password) : '',
        macAddress: profile.macAddress || '',
      }));

      return {
        code: 200,
        data: {
          profiles,
          selectedProfileId: profiles.some((profile) => profile.profileId === savedLogin.selectedProfileId)
            ? savedLogin.selectedProfileId
            : profiles[0]?.profileId || '',
        },
      };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('credentials:setSavedLogin', async (event, payload = {}) => {
    try {
      const {
        remember,
        loginMode = 'password',
        username = '',
        userId = '',
        password = '',
        macAddress = '',
      } = payload;

      const savedLogin = readStore()?.savedLogin;
      let profiles = readSavedLoginProfiles(savedLogin);
      const profileIdToRemove = String(payload.profileId || '');

      if (payload.action === 'remove' || !remember) {
        if (profileIdToRemove) {
          profiles = profiles.filter((profile) => (
            profile.profileId || getLoginProfileId(profile)
          ) !== profileIdToRemove);
        }
        writeStore({
          savedLogin: profiles.length ? {
            version: 3,
            profiles,
            selectedProfileId: profiles[0].profileId || getLoginProfileId(profiles[0]),
          } : null,
        });
        return { code: 200 };
      }

      const nextProfile = {
        loginMode: loginMode === 'id' ? 'id' : 'password',
        username: loginMode === 'id' ? '' : String(username || ''),
        userId: loginMode === 'id' ? String(userId || '') : '',
        password: loginMode === 'id' ? '' : encryptSavedPassword(password),
        macAddress: String(macAddress || ''),
      };
      nextProfile.profileId = getLoginProfileId(nextProfile);
      if (nextProfile.profileId.endsWith(':')) throw new Error('登录账号不能为空');

      const previousProfileId = String(payload.previousProfileId || '');
      profiles = profiles.filter((profile) => {
        const id = profile.profileId || getLoginProfileId(profile);
        return id !== nextProfile.profileId && (!previousProfileId || id !== previousProfileId);
      });
      profiles.push(nextProfile);

      writeStore({
        savedLogin: {
          version: 3,
          profiles,
          selectedProfileId: nextProfile.profileId,
        },
      });
      return { code: 200 };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('account:changePassword', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.changePassword(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:subjects', async () => {
    try {
      const { status, data } = await apiClient.getHomeworkSubjects();

      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('score:homeworkTrend', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.getStudentScoreGraph(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('score:homeworkList', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.getStudentScoreList(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('score:testList', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.getStudentTestScores(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  const studyCircleHandler = (channel, action) => {
    ipcMain.handle(channel, async (event, payload = {}) => {
      try {
        const { status, data } = await action(payload);
        if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
        return { code: 200, data };
      } catch (e) {
        return { code: 500, msg: e?.message || String(e) };
      }
    });
  };

  studyCircleHandler('studyCircle:list', (payload) => apiClient.getStudyCircleQuestions(payload));
  studyCircleHandler('studyCircle:authority', (payload) => apiClient.getStudyCircleAuthority(payload));
  studyCircleHandler('studyCircle:projects', (payload) => apiClient.getStudyCircleProjects(payload));
  studyCircleHandler('studyCircle:cases', (payload) => apiClient.getStudyCircleCases(payload));
  studyCircleHandler('studyCircle:caseDetail', (payload) => apiClient.getStudyCircleCaseDetail(payload));
  studyCircleHandler('studyCircle:casePraise', (payload) => apiClient.praiseStudyCircleCase(payload));
  studyCircleHandler('studyCircle:projectDetail', (payload) => apiClient.getStudyCircleProjectDetail(payload));
  studyCircleHandler('studyCircle:projectChat', (payload) => apiClient.getStudyCircleProjectChat(payload));
  studyCircleHandler('studyCircle:projectSend', (payload) => apiClient.sendStudyCircleProjectChat(payload));
  studyCircleHandler('studyCircle:projectSummary', (payload) => apiClient.getStudyCircleProjectSummary(payload));
  studyCircleHandler('studyCircle:projectState', (payload) => apiClient.getStudyCircleProjectState(payload));
  studyCircleHandler('studyCircle:projectResultSave', (payload) => apiClient.saveStudyCircleProjectResult(payload));
  studyCircleHandler('studyCircle:detail', (payload) => apiClient.getStudyCircleQuestionDetail(payload));
  studyCircleHandler('studyCircle:chat', (payload) => apiClient.getStudyCircleChat(payload));
  studyCircleHandler('studyCircle:addQuestion', (payload) => apiClient.addStudyCircleQuestion(payload));
  studyCircleHandler('studyCircle:addReply', (payload) => apiClient.addStudyCircleReply(payload));
  studyCircleHandler('studyCircle:praise', (payload) => apiClient.praiseStudyCircleQuestion(payload));
  studyCircleHandler('studyCircle:setPublic', (payload) => apiClient.setStudyCircleQuestionPublic(payload));
  studyCircleHandler('studyCircle:end', (payload) => apiClient.endStudyCircleQuestion(payload));
  studyCircleHandler('studyCircle:delete', (payload) => apiClient.deleteStudyCircleQuestion(payload));

  const systemExerciseHandler = (channel, action, transform = null) => {
    ipcMain.handle(channel, async (event, payload = {}) => {
      try {
        const result = await action(payload);
        if (transform) return { code: 200, data: transform(result) };
        const { status, data } = result;
        if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
        return { code: 200, data };
      } catch (e) {
        return { code: 500, msg: e?.message || String(e) };
      }
    });
  };
  systemExerciseHandler('systemExercise:history', (p) => apiClient.getSystemExerciseHistory(p));
  systemExerciseHandler('systemExercise:monthStats', (p) => apiClient.getSystemExerciseMonthStats(p));
  systemExerciseHandler('systemExercise:historyStats', (p) => apiClient.getSystemExerciseHistoryStats(p));
  systemExerciseHandler('systemExercise:subjects', (p) => apiClient.getSystemExerciseSubjects(p));
  systemExerciseHandler('systemExercise:editions', (p) => apiClient.getSystemExerciseEditions(p));
  systemExerciseHandler('systemExercise:books', (p) => apiClient.getSystemExerciseBooks(p));
  systemExerciseHandler('systemExercise:defaultBook', (p) => apiClient.getSystemExerciseDefaultBook(p));
  systemExerciseHandler('systemExercise:nodes', (p) => apiClient.getSystemExerciseNodes(p));
  systemExerciseHandler('systemExercise:saveHistory', (p) => apiClient.saveSystemExerciseHistory(p));
  systemExerciseHandler('systemExercise:start', (p) => apiClient.startSystemExercise(p));
  systemExerciseHandler('systemExercise:submit', (p) => apiClient.submitSystemExercise(p));
  systemExerciseHandler('systemExercise:detail', (p) => apiClient.getSystemExerciseDetail(p));
  systemExerciseHandler('systemExercise:questionUrl', (p) => apiClient.getSystemExerciseQuestionUrl(p), (url) => ({ url }));
  systemExerciseHandler('schoolExercise:access', (p) => apiClient.getSchoolExerciseAccess(p));
  systemExerciseHandler('schoolExercise:books', (p) => apiClient.getSchoolExerciseBooks(p));
  systemExerciseHandler('schoolExercise:chapters', (p) => apiClient.getSchoolExerciseChapters(p));
  systemExerciseHandler('schoolExercise:questions', (p) => apiClient.getSchoolExerciseQuestions(p));
  systemExerciseHandler('schoolExercise:saveResult', (p) => apiClient.saveSchoolExerciseResult(p));
  systemExerciseHandler('schoolExercise:questionUrl', (p) => apiClient.getSchoolExerciseQuestionUrl(p), (url) => ({ url }));
  ipcMain.handle('studyCircle:uploadMedia', async (event, payload = {}) => {
    try {
      return { code: 200, data: await apiClient.uploadStudyCircleMedia(payload) };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:list', async (event, payload = {}) => {
    try {
      const {
        statu = 1,
        pageIndex = 1,
        pageSize = 12,
        subjectCode = '',
        homeworkType = -1,
        homeworkName = '',
      } = payload;

      const { status, data } = await apiClient.getHomeworkList({
        statu,
        pageIndex,
        pageSize,
        subjectCode,
        homeworkType,
        homeworkName,
        startTime: 0,
        endTime: 0,
      });

      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:withdraw', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.withdrawStudentHomework(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:status', async (event, payload = {}) => {
    try {
      const { homeworkId, modifyNum = 0 } = payload;
      const { status, data } = await apiClient.homeworkStatus({ homeworkId, modifyNum });

      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:pptInfo', async (event, payload = {}) => {
    try {
      const { pptResourceId, resSource = 1 } = payload;
      const { status, data } = await apiClient.homeworkPPTInfo({ pptResourceId, resSource });

      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:cardPreviewUrl', async (event, payload = {}) => {
    try {
      const { homeworkId, modifyNum = 0, isShowAnswer = 1, endHomeworkModel = 1 } = payload;
      const url = apiClient.getStudentHomeworkCardPreviewUrl({
        homeworkId,
        modifyNum,
        isShowAnswer,
        endHomeworkModel,
      });
      return { code: 200, data: { url } };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  // ====== 做作业（statu=1 && homeworkType=7）纯 API 流程 ======
  ipcMain.handle('hw:checkHomeworkEndTime', async (event, payload = {}) => {
    try {
      const { homeworkId, unitId } = payload;
      const { status, data } = await apiClient.checkHomeworkEndTime({ homeworkId, unitId });
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:getHomeworkCardInfo', async (event, payload = {}) => {
    try {
      const { homeworkId, studentId, modifyNum = 0, unitId } = payload;
      const { status, data } = await apiClient.getHomeworkCardInfo({
        homeworkId,
        studentId,
        modifyNum,
        unitId,
      });
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:getCorrectAnswers', async (event, payload = {}) => {
    try {
      if (!readStore().debugMode) return { code: 403, msg: '仅调试模式可用' };

      const { homeworkId, modifyNum = 0, unitId } = payload;
      const { status, data } = await apiClient.getHomeworkCardCorrectAnswers({
        homeworkId,
        modifyNum,
        unitId,
      });
      if (status !== 200) return { code: 500, msg: `HTTP ${status}` };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('ossToolkit:load', async (event, payload = {}) => {
    try {
      if (!readStore().debugMode) return { code: 403, msg: '仅调试模式可用' };
      return { code: 200, data: await apiClient.loadOssToolkit(payload) };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('ossToolkit:replace', async (event, payload = {}) => {
    try {
      if (!readStore().debugMode) return { code: 403, msg: '仅调试模式可用' };
      return { code: 200, data: await apiClient.replaceOssToolkitImage(payload) };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('ossToolkit:check', async (event, payload = {}) => {
    try {
      if (!readStore().debugMode) return { code: 403, msg: '仅调试模式可用' };
      return { code: 200, data: await apiClient.checkOssToolkitImage(payload) };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('ossToolkit:download', async (event, payload = {}) => {
    try {
      if (!readStore().debugMode) return { code: 403, msg: '仅调试模式可用' };
      event.sender.downloadURL(apiClient.getOssToolkitDownloadUrl(payload));
      return { code: 200 };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:getHomeworkTime', async (event, payload = {}) => {
    try {
      const { homeworkId, studentId, unitId } = payload;
      const { status, data } = await apiClient.getHomeworkTime({ homeworkId, studentId, unitId });
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:saveBitmap', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.saveHomeworkBitmap(payload);

      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };

      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:saveStuScoreAndAnswer', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.saveStuScoreAndAnswer(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:doSubmitHomework', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.doSubmitHomework(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  // ====== DTK 答题卡答案提交 ======
  ipcMain.handle('hw:saveCardAnswer', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.saveCardAnswer(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:saveCardAnswerObjectives', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.saveCardAnswerObjectives(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:addStudentExplainSign', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.addStudentExplainSign(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:getOssParams', async () => {
    try {
      const { status, data, raw } = await apiClient.getOssParams();
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:uploadToOss', async (event, payload = {}) => {
    try {
      const { status, data } = await apiClient.uploadToOss(payload);
      if (status !== 200) return { code: 500, msg: `OSS PUT ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:uploadSubjectPic', async (event, payload = {}) => {
    try {
      const result = await apiClient.uploadSubjectPic(payload);
      return { code: 200, data: result, ...result };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:uploadHomeworkMedia', async (event, payload = {}) => {
    try {
      const result = await apiClient.uploadHomeworkMedia(payload);
      return { code: 200, data: result };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:saveSubjectivesCardAnswer', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.saveSubjectivesCardAnswer(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:removeCardAnswer', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.removeCardAnswer(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw };
      const businessCode = String(data?.code ?? '');
      if (businessCode && businessCode !== '10000') {
        return { code: 500, msg: data?.message || data?.msg || `code=${businessCode}`, raw };
      }
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  // ====== 阅读材料 ======
  ipcMain.handle('hw:submitReadTime', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.submitReadHomeworkTime(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  ipcMain.handle('hw:submitReadCountTime', async (event, payload = {}) => {
    try {
      const { status, data, raw } = await apiClient.submitReadHomeworkCountTime(payload);
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data, raw };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });

  // ====== home ======
  ipcMain.handle('home:stats', async () => {
    try {
      const { status, data } = await apiClient.statisticUsedInfo();
      if (status !== 200) return { code: 500, msg: `HTTP ${status}`, raw: data };
      return { code: 200, data };
    } catch (e) {
      return { code: 500, msg: e?.message || String(e) };
    }
  });
}

module.exports = { registerApiIpc };
