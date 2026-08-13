window.Theme?.initTheme();

const $ = (s) => document.querySelector(s);
let loginMode = 'password';
let savedProfiles = [];
let selectedProfileId = '';

function setLoginMode(mode, preserveSelection = false) {
  loginMode = mode === 'id' ? 'id' : 'password';
  $('#passwordFields').hidden = loginMode !== 'password';
  $('#idFields').hidden = loginMode !== 'id';
  $('#rememberText').textContent = loginMode === 'id' ? '记住用户 ID' : '记住密码';
  document.querySelectorAll('[data-login-mode]').forEach((button) => {
    const active = button.dataset.loginMode === loginMode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (!preserveSelection) {
    selectedProfileId = '';
    updateRemoveButton();
  }
}

document.querySelectorAll('[data-login-mode]').forEach((button) => {
  button.addEventListener('click', () => {
    const mode = button.dataset.loginMode;
    setLoginMode(mode);
    applyProfileForIdentity(mode, mode === 'id' ? $('#userId').value : $('#username').value);
  });
});

function renderSavedProfiles() {
  const usernameList = $('#savedUsernameList');
  const userIdList = $('#savedUserIdList');
  usernameList.replaceChildren();
  userIdList.replaceChildren();
  savedProfiles.filter((profile) => profile.loginMode === 'password').forEach((profile) => {
    const option = document.createElement('option');
    option.value = profile.username || '';
    usernameList.appendChild(option);
  });
  savedProfiles.filter((profile) => profile.loginMode === 'id').forEach((profile) => {
    const option = document.createElement('option');
    option.value = profile.userId || '';
    userIdList.appendChild(option);
  });
}

function updateRemoveButton() {
  const profile = savedProfiles.find((item) => item.profileId === selectedProfileId);
  $('#removeSavedLogin').hidden = !profile || profile.loginMode !== loginMode;
}

function applySavedProfile(profile) {
  if (!profile) return;
  selectedProfileId = profile.profileId;
  setLoginMode(profile.loginMode, true);
  if (profile.loginMode === 'id') $('#userId').value = profile.userId || '';
  else {
    $('#username').value = profile.username || '';
    $('#password').value = profile.password || '';
  }
  $('#macAddress').value = profile.macAddress || '';
  $('#remember').checked = true;
  updateRemoveButton();
}

function applyProfileForIdentity(mode, identity) {
  const normalizedIdentity = String(identity || '').trim().toLowerCase();
  const profile = savedProfiles.find((item) => {
    if (item.loginMode !== mode) return false;
    const value = mode === 'id' ? item.userId : item.username;
    return String(value || '').trim().toLowerCase() === normalizedIdentity;
  });
  if (profile) applySavedProfile(profile);
  else {
    const previousProfile = savedProfiles.find((item) => item.profileId === selectedProfileId);
    if (previousProfile?.loginMode === mode) {
      if (mode === 'password') $('#password').value = '';
      $('#macAddress').value = '';
    }
    selectedProfileId = '';
    updateRemoveButton();
  }
}

async function initSavedLogin() {
  let legacySaved = null;
  try {
    legacySaved = JSON.parse(localStorage.getItem('savedLogin') || 'null');
    localStorage.removeItem('savedLogin');
  } catch {
    localStorage.removeItem('savedLogin');
  }

  const resp = await window.msykAPI?.getSavedLogin?.();
  const saved = resp?.code === 200 && resp.data ? resp.data : legacySaved;

  if (saved) {
    savedProfiles = Array.isArray(saved.profiles)
      ? saved.profiles
      : [{
        ...saved,
        loginMode: saved.loginMode === 'id' ? 'id' : 'password',
        profileId: `${saved.loginMode === 'id' ? 'id' : 'password'}:${String(
          saved.loginMode === 'id' ? saved.userId : saved.username
        ).trim().toLowerCase()}`,
      }];
    savedProfiles = savedProfiles.filter((profile) => profile.profileId && !profile.profileId.endsWith(':'));
    selectedProfileId = saved.selectedProfileId || savedProfiles[0]?.profileId || '';
    renderSavedProfiles();
    applySavedProfile(savedProfiles.find((profile) => profile.profileId === selectedProfileId));
  }
}

initSavedLogin().catch(() => {
  $('#tips').textContent = '应用组件加载失败，请重新安装';
});

$('#username').addEventListener('input', (event) => {
  applyProfileForIdentity('password', event.target.value);
});

$('#userId').addEventListener('input', (event) => {
  applyProfileForIdentity('id', event.target.value);
});

$('#removeSavedLogin').addEventListener('click', async () => {
  if (!selectedProfileId) return;
  const button = $('#removeSavedLogin');
  button.disabled = true;
  const removedProfile = savedProfiles.find((profile) => profile.profileId === selectedProfileId);
  const resp = await window.msykAPI?.setSavedLogin?.({
    action: 'remove',
    remember: false,
    profileId: selectedProfileId,
  });
  if (!resp || resp.code !== 200) {
    $('#tips').textContent = resp?.msg || '删除已保存账号失败';
    button.disabled = false;
    return;
  }

  savedProfiles = savedProfiles.filter((profile) => profile.profileId !== selectedProfileId);
  selectedProfileId = '';
  renderSavedProfiles();
  const nextProfile = savedProfiles.find((profile) => profile.loginMode === removedProfile?.loginMode);
  if (nextProfile) applySavedProfile(nextProfile);
  else {
    if (removedProfile?.loginMode === 'id') $('#userId').value = '';
    else {
      $('#username').value = '';
      $('#password').value = '';
    }
    $('#macAddress').value = '';
    $('#remember').checked = false;
    updateRemoveButton();
  }
  button.disabled = false;
});

async function submitLogin() {
  const username = $('#username').value.trim();
  const password = $('#password').value.trim();
  const userId = $('#userId').value.trim();
  const macAddressInput = $('#macAddress')?.value.trim();
  const remember = $('#remember').checked;
  $('#tips').textContent = '';

  if (loginMode === 'password' && (!username || !password)) {
    $('#tips').textContent = '请输入用户名和密码';
    return;
  }
  if (loginMode === 'id' && !userId) {
    $('#tips').textContent = '请输入用户 ID';
    return;
  }

  if (!window.msykAPI?.apiLogin) {
    $('#tips').textContent = '应用组件加载失败，请重新安装';
    return;
  }

  $('#btn').disabled = true;
  $('#btn').textContent = '登录中...';

  const resp = await window.msykAPI.apiLogin({
    loginMode,
    userName: username,
    password,
    userId,
    macAddress: macAddressInput || undefined,
  });

  $('#btn').disabled = false;
  $('#btn').textContent = '登录';

  if (!resp || resp.code !== 200) {
    $('#tips').textContent = resp?.msg || '登录失败';
    return;
  }

  const saveResp = await window.msykAPI?.setSavedLogin?.({
    remember,
    loginMode,
    username,
    userId,
    password,
    macAddress: macAddressInput,
    profileId: selectedProfileId,
    previousProfileId: selectedProfileId,
  });

  if (!saveResp || saveResp.code !== 200) {
    $('#tips').textContent = saveResp?.msg || '登录成功，但保存登录信息失败';
    return;
  }

  const trustWarning = String(resp?.data?.serverTrustWarning || '').trim();
  if (trustWarning) {
    $('#tips').textContent = trustWarning;
    window.alert(trustWarning);
  }

  location.replace('../main/index.html?page=home');
}

(async function initTrustServerWarning() {
  try {
    const enabled = !!(await window.msykAPI?.trustServerGet?.());
    $('#trustServerWarning').hidden = !enabled;
  } catch {
    $('#trustServerWarning').hidden = true;
  }
})();

$('#btn').addEventListener('click', submitLogin);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !$('#btn').disabled) {
    event.preventDefault();
    submitLogin();
  }
});
