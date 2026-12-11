window.Theme?.initTheme();

const pageParams = new URLSearchParams(location.search);
const listFrom = pageParams.get('from') === 'me' ? 'me' : 'home';

const $ = (s) => document.querySelector(s);

const TYPE_FILTER_FETCH_SIZE = 100;
const TYPE_FILTER_MAX_PAGES = 1000;
let loadRequestId = 0;

const state = {
  statu: 1,
  subjectCode: '',
  homeworkType: -1,
  homeworkName: '',
  pageIndex: 1,
  pageSize: 12,
  pages: 1,
  subjects: new Map(),
};

function setLoading(on) {
  const list = $('#list');
  if (on) list.innerHTML = `<div class="card"><div class="l">加载中...</div></div>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function formatTime(ts) {
  if (!ts) return '';
  const n = Number(ts);
  if (!n || n < 1000000000000) return String(ts); // 非毫秒时间戳原样返回
  const d = new Date(n);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function homeworkTypeName(value) {
  const names = {
    0: '预习作业',
    1: '复习作业',
    3: '课后作业',
    5: '阅读材料',
    6: '小测',
    7: '答题卡',
  };
  return names[Number(value)] || '推送';
}

function subjectLabel(name) {
  const value = String(name || '').trim();
  const known = {
    '语文': '语',
    '数学': '数',
    '英语': '英',
    '物理': '物',
    '化学': '化',
    '生物': '生',
    '历史': '史',
    '地理': '地',
    '政治': '政',
    '道德与法治': '政',
  };
  return known[value] || value.slice(0, 2) || '科目';
}

function renderSubjectFilters() {
  const container = $('#subjects');
  if (!container) return;

  const subjectButtons = Array.from(state.subjects.values()).map((subject) => {
    const hint = subject.teacherName ? `${subject.name} - ${subject.teacherName}` : subject.name;
    const active = state.subjectCode === subject.code ? ' active' : '';
    return `<button class="pill${active}" data-subject="${escapeHtml(subject.code)}" title="${escapeHtml(hint)}">${escapeHtml(subjectLabel(subject.name || subject.code))}</button>`;
  });
  const allActive = state.subjectCode ? '' : ' active';
  container.innerHTML = [
    `<button class="pill${allActive}" data-subject="">全</button>`,
    ...subjectButtons,
  ].join('');
}

function mergeSubjects(subjects) {
  (subjects || []).forEach((subject) => {
    const code = String(subject?.code || subject?.subjectCode || '').trim();
    if (!code) return;

    const previous = state.subjects.get(code) || {};
    const name = String(subject?.name || subject?.subjectName || subject?.subject || previous.name || code).trim();
    const teacherName = String(subject?.teacherName || previous.teacherName || '').trim();
    state.subjects.set(code, { code, name, teacherName });
  });
  renderSubjectFilters();
}

async function loadSubjects() {
  const container = $('#subjects');
  if (!container || typeof window.msykAPI?.hwSubjects !== 'function') return;

  try {
    const response = await window.msykAPI.hwSubjects();
    const businessCode = String(response?.data?.code ?? '');
    const subjects = response?.data?.studentSubjectList;

    if (!response || response.code !== 200 || (businessCode && businessCode !== '10000')) {
      throw new Error(response?.data?.message || response?.msg || '获取科目失败');
    }
    if (!Array.isArray(subjects)) return;

    const items = subjects
      .map((subject) => ({
        code: String(subject?.code || '').trim(),
        name: String(subject?.name || '').trim(),
        teacherName: String(subject?.teacherName || '').trim(),
      }))
      .filter((subject) => subject.code && subject.name);

    mergeSubjects(items);
  } catch (error) {
    console.warn('[homework] 科目列表加载失败，继续使用全部科目:', error);
  }
}

function renderList(data) {
  const list = $('#list');
  const items = data?.sqHomeworkDtoList || [];

  mergeSubjects(items);

  if (!items.length) {
    list.innerHTML = `<div class="card"><div class="l">暂无作业</div></div>`;
    return;
  }

  list.innerHTML = items.map((it) => {
    const title = it.homeworkName || it.name || '未命名作业';
    const subject = it.subjectName || it.subject || '';
    const teacher = it.teacherName || '';
    const count = it.totalCount ?? it.questionNum ?? '';
    const endTime = it.endTimeStr || formatTime(it.endTime) || '';
    const hwId = it.homeworkId || it.id || '';
    const studentHomeworkId = it.studentHomeworkId || it.id || it.homeworkId || '';
    const modifyNum = it.modifyNum ?? it.modifyTimes ?? 0;

    const hwType = Number(it.homeworkType ?? it.type ?? -1); //homeworkType 起作用
    const btnText = state.statu === 1 ? '去做作业' : '查看';

    return `
      <div class="card" data-id="${escapeHtml(String(hwId))}" data-student-homework-id="${escapeHtml(String(studentHomeworkId))}" data-mod="${modifyNum}" data-type="${hwType}">
        <div class="l">
          <div class="name">${escapeHtml(title)}</div>
          <div class="meta">
            ${subject ? `<span>${escapeHtml(subject)}</span>` : ''}
            ${teacher ? `<span>${escapeHtml(teacher)}</span>` : ''}
            ${count !== '' ? `<span>题数：${escapeHtml(String(count))}</span>` : ''}
            ${endTime ? `<span>截止：${escapeHtml(String(endTime))}</span>` : ''}
            <span>类型：${escapeHtml(homeworkTypeName(hwType))}</span>
          </div>
        </div>
        <div class="r">
          <div class="badge">statu=${state.statu} id:${escapeHtml(String(hwId || '--'))}</div>
          <button class="primary doBtn">${btnText}</button>
          ${state.statu === 2 ? '<button class="danger withdrawBtn" type="button">撤回提交</button>' : ''}
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.doBtn').forEach((btn) => {
    btn.addEventListener('click', async (event) => {
      const card = event.target.closest('.card');
      if (!card?.dataset?.id || btn.disabled) return;
      btn.disabled = true;
      try {
        await window.HomeworkNavigation.open({
          homeworkId: card.dataset.id,
          modifyNum: card.dataset.mod || 0,
          homeworkType: Number(card.dataset.type ?? -1),
          statu: state.statu,
          from: listFrom,
        });
      } catch (error) {
        alert(error?.message || '打开作业失败');
      } finally {
        btn.disabled = false;
      }
    });
  });

  list.querySelectorAll('.withdrawBtn').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      const card = event.target.closest('.card');
      const homeworkId = card?.dataset?.studentHomeworkId;
      if (!homeworkId || button.disabled) return;
      if (!confirm('撤回后作业将回到“新作业”，确认撤回提交？')) return;

      button.disabled = true;
      try {
        const response = await window.msykAPI.withdrawHomework({ homeworkId });
        if (!response || response.code !== 200) {
          throw new Error(response?.msg || response?.raw || '撤回失败');
        }

        const data = response.data;
        if (data && typeof data === 'object') {
          const code = String(data.code ?? '10000');
          if (code && code !== '10000') {
            throw new Error(data.message || data.msg || `撤回失败 (${code})`);
          }
        }

        alert('作业已撤回至新作业');
        await load();
      } catch (error) {
        alert(error?.message || '撤回失败');
      } finally {
        button.disabled = false;
      }
    });
  });
}

function renderPager(data) {
  state.pages = Number(data?.pages || 1);
  state.pageIndex = Number(data?.pageIndex || state.pageIndex);

  const pager = $('#pager');
  if (state.pages <= 1) {
    pager.style.display = 'none';
    return;
  }
  pager.style.display = 'flex';
  $('#pageInfo').textContent = `${state.pageIndex} / ${state.pages}`;

  $('#prev').disabled = state.pageIndex <= 1;
  $('#next').disabled = state.pageIndex >= state.pages;
}

async function requestHomeworkList(request) {
  if (Number(request.homeworkType) === -1) {
    return window.msykAPI.hwList(request);
  }

  const targetType = Number(request.homeworkType);
  const fetchSize = Math.max(TYPE_FILTER_FETCH_SIZE, Number(request.pageSize) || 12);
  const allItems = [];
  let firstResponse = null;
  let serverPage = 1;
  let serverPages = 1;

  do {
    const response = await window.msykAPI.hwList({
      ...request,
      homeworkType: -1,
      pageIndex: serverPage,
      pageSize: fetchSize,
    });

    if (!response || response.code !== 200) return response;
    if (!firstResponse) firstResponse = response;

    const data = response.data || {};
    if (data.code !== undefined && String(data.code) !== '10000') return response;

    const items = Array.isArray(data.sqHomeworkDtoList) ? data.sqHomeworkDtoList : [];
    allItems.push(...items);
    serverPages = Math.min(
      TYPE_FILTER_MAX_PAGES,
      Math.max(1, Number(data.pages) || 1)
    );
    serverPage += 1;
  } while (serverPage <= serverPages);

  const filteredItems = allItems.filter(
    (item) => Number(item?.homeworkType) === targetType
  );
  const pageSize = Math.max(1, Number(request.pageSize) || 12);
  const pages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const pageIndex = Math.min(Math.max(1, Number(request.pageIndex) || 1), pages);
  const start = (pageIndex - 1) * pageSize;

  return {
    ...firstResponse,
    data: {
      ...(firstResponse?.data || {}),
      sqHomeworkDtoList: filteredItems.slice(start, start + pageSize),
      homeworkNum: filteredItems.length,
      pages,
      pageIndex,
    },
  };
}

async function load() {
  const requestId = ++loadRequestId;
  setLoading(true);

  const resp = await requestHomeworkList({
    statu: state.statu,
    pageIndex: state.pageIndex,
    pageSize: state.pageSize,
    subjectCode: state.subjectCode,
    homeworkType: state.homeworkType,
    homeworkName: state.homeworkName,
  });

  if (requestId !== loadRequestId) return;

  if (!resp || resp.code !== 200) {
    $('#list').innerHTML = `<div class="card"><div class="l">加载失败：${escapeHtml(
      resp?.msg || 'unknown'
    )}</div></div>`;
    return;
  }

  const data = resp.data;
  renderList(data);
  renderPager(data);
}

// --- events ---
$('#tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
  btn.classList.add('active');

  state.statu = Number(btn.dataset.statu);
  state.pageIndex = 1;
  load();
});

$('#subjects').addEventListener('click', (e) => {
  const btn = e.target.closest('.pill');
  if (!btn) return;
  document.querySelectorAll('.pill').forEach((x) => x.classList.remove('active'));
  btn.classList.add('active');

  state.subjectCode = btn.dataset.subject || '';
  state.pageIndex = 1;
  load();
});

$('#typeSel').addEventListener('change', (e) => {
  state.homeworkType = Number(e.target.value);
  state.pageIndex = 1;
  load();
});

$('#sizeSel').addEventListener('change', (e) => {
  state.pageSize = Number(e.target.value);
  state.pageIndex = 1;
  load();
});

$('#searchBtn').addEventListener('click', () => {
  state.homeworkName = $('#kw').value.trim();
  state.pageIndex = 1;
  load();
});

$('#kw').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#searchBtn').click();
});

$('#prev').addEventListener('click', () => {
  if (state.pageIndex > 1) state.pageIndex -= 1;
  load();
});
$('#next').addEventListener('click', () => {
  if (state.pageIndex < state.pages) state.pageIndex += 1;
  load();
});

loadSubjects();
load();
