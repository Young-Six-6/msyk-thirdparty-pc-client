window.Theme?.initTheme();

const $ = (s) => document.querySelector(s);

(async () => {
  const resp = await window.msykAPI.apiGetSession();
  const s = resp?.data || resp;

  $('#realName').textContent = s?.realName || '--';
  $('#userName').textContent = s?.userName || '--';
  $('#studentId').textContent = s?.studentId || '--';

  const optionalNames = [
    ['#schoolRow', '#schoolName', s?.schoolName],
    ['#classRow', '#className', s?.className || s?.groupName],
  ];
  optionalNames.forEach(([rowSelector, valueSelector, rawValue]) => {
    const value = String(rawValue || '').trim();
    const row = $(rowSelector);
    if (row) row.hidden = !value;
    if (value) $(valueSelector).textContent = value;
  });

  const pre = $('#session');
  const debugPanel = document.querySelector('.debug');

  let debugEnabled = false;
  try {
    debugEnabled = typeof window.msykAPI?.debugGet === 'function'
      ? !!(await window.msykAPI.debugGet())
      : !!window.MSYK_DEBUG?.get?.();
  } catch {}

  if (debugPanel) {
    debugPanel.classList.toggle('debug-hidden', !debugEnabled);
  }
  for (const selector of ['#ossToolkitEntry', '#homeworkJumpEntry']) {
    const entry = $(selector);
    if (entry) entry.hidden = !debugEnabled;
  }

  if (pre && debugEnabled) {
    pre.textContent = JSON.stringify(s, null, 2);
  } else if (pre) {
    pre.textContent = '';
  }
})();

$('#logout')?.addEventListener('click', async () => {
  await window.msykAPI.apiLogout();
  window.PrimaryPageTransition.open('../login/index.html');
});

$('#settingEntry')?.addEventListener('click', () => {
  window.PrimaryPageTransition.open('../settings/index.html?from=me');
});
$('#aboutEntry')?.addEventListener('click', () => {
  window.PrimaryPageTransition.open('../about/index.html?from=me');
});
$('#ossToolkitEntry')?.addEventListener('click', () => {
  window.PrimaryPageTransition.open('../ossToolkit/index.html?from=me');
});
$('#homeworkJumpEntry')?.addEventListener('click', () => {
  window.PrimaryPageTransition.open('../homeworkJump/index.html');
});
