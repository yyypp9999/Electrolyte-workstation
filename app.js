import { appendInputs, blindDocument, setupInputs } from './observations.js';
import { ContinuousPages, preparePageCanvas } from './pdf-pages.js';
import { getDocument, GlobalWorkerOptions } from './vendor/pdfjs/pdf.min.mjs';

GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const resources = new URL('./vendor/pdfjs/', import.meta.url);
const demoUrl = './output/pdf/electrolyte-demo.pdf?v=2';
const $ = (id) => document.getElementById(id);
const statusLabels = { pending: '待核查', verified: '已确认', corrected: '已修正', excluded: '已排除' };
const paths = {
  brand: '<path d="M5 5.5h10l4 4v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z"/><path d="M14 6v4h4M8 11h3m-3 4h7m-3-2 3 2-3 2"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 4v12m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  table: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 10v9m6-9v9"/>',
  filter: '<path d="M4 6h16M7 12h10m-7 6h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 4 4"/>',
  'chevron-right': '<path d="m9 6 6 6-6 6"/>',
  'chevron-left': '<path d="m15 6-6 6 6 6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  edit: '<path d="m14 5 5 5M5 19l4-.8L20 7a1.5 1.5 0 0 0 0-2l-1-1a1.5 1.5 0 0 0-2 0L6 15l-1 4Z"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  file: '<path d="M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5m-9 4h5m-5 4h5"/>',
  external: '<path d="M13 4h7v7m0-7-9 9m7 0v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M6 12h12m-6-6v12"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  link: '<path d="m9 15 6-6m-4-2 2-2a4 4 0 0 1 6 6l-2 2m-4 4-2 2a4 4 0 0 1-6-6l2-2"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('evidence-lab', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'key' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function storedDocuments() {
  const db = await database;
  const request = db.transaction('documents').objectStore('documents').getAll();
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeDocument(record) {
  const db = await database;
  const transaction = db.transaction('documents', 'readwrite');
  transaction.objectStore('documents').put(record);
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

let activeDocument;
let catalog = [];
let formulations = [];
let activeFormulation;
let workspaceMode = 'detail';
let comparisonColumns = [];
let comparisonCells = new Map();
let defaultColumns = new Set();
let shownColumns = new Set();
let comparedGroups = new Set();
let selectedGroupsOnly = false;
let comparisonSort;
let comparisonPage = 1;
const groupsPerPage = 25;
const compareText = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
let selectionByForm = new Map();
let fields = [];
let reviews = {};
let pdf;
let url;
let selected;
let hovered;
let deferEvidenceHover = false;
let pageNumber = 1;
let renderedPage = 0;
let pdfMode = 'single';
let continuousPages;
let pdfScrollFrame;
let continuousJump = 0;
let scrollTarget;
let drawingPage;
let drawingPaper;
try {
  if (localStorage.getItem('evidence-lab:pdf-view') === 'continuous') pdfMode = 'continuous';
} catch {}
$('pdf-view-mode').value = pdfMode;
let renderer;
let renderVersion = 0;
let documentVersion = 0;
let zoom = 1;
let rowButtons = new Map();
let editField;
let draftEvidence;
let drawing = false;
let dragOrigin;
let toastTimer;
let hoverTimer;
let connectorFrame;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const reviewFor = (field) => field && reviews[field.reviewId];
const statusOf = (field) => reviewFor(field)?.status ?? 'pending';
const anchorOf = (field) => reviewFor(field)?.evidence ?? field?.evidence;
const currentField = () => hovered ?? selected;
const acceptedReview = (review) => ['verified', 'corrected'].includes(review?.status);
const included = (field) => acceptedReview(reviewFor(field));
const displayValue = (value, unit) => [value, unit].filter(Boolean).join(' ');
const reviewKey = (entry = activeDocument) => `evidence-lab:reviews:${entry.key}`;

function toast(message, duration = 2800) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  if (duration) toastTimer = setTimeout(() => { $('toast').hidden = true; }, duration);
}

function loadReviews(entry = activeDocument, groups = formulations) {
  try {
    const stored = Object.assign(Object.create(null), JSON.parse(localStorage.getItem(reviewKey(entry)) ?? '{}'));
    if (entry.key === 'demo') {
      for (const field of groups[0].fields) {
        if (field.id === field.reviewId) continue;
        if (stored[field.id] && !stored[field.reviewId]) stored[field.reviewId] = stored[field.id];
        delete stored[field.id];
      }
    }
    return stored;
  }
  catch { return Object.create(null); }
}

function saveReview(field, review) {
  const updated = Object.assign(Object.create(null), loadReviews(), { [field.reviewId]: { ...review, updatedAt: new Date().toISOString() } });
  localStorage.setItem(reviewKey(), JSON.stringify(updated));
  reviews = updated;
  renderFields();
  renderComparison();
  renderGold();
  void showEvidence();
}

function visible(field) {
  const filter = $('status-filter').value;
  return filter === 'all' || filter === statusOf(field);
}

function statusBadge(field) {
  const status = statusOf(field);
  return element('span', statusLabels[status], `status ${status}`);
}

function makeTable(headers, widths = []) {
  const frame = element('div', undefined, 'table-frame');
  const table = element('table');
  const heading = table.createTHead().insertRow();
  headers.forEach((label, index) => {
    const cell = element('th', label, widths[index]);
    cell.scope = 'col';
    heading.append(cell);
  });
  const body = table.createTBody();
  frame.append(table);
  return { frame, body };
}

function sourceButton(anchor, action) {
  const button = element('button', undefined, 'source-button');
  button.type = 'button';
  button.innerHTML = icon('link');
  button.append(`P.${anchor.page}`);
  button.title = '定位原文证据';
  button.onclick = action;
  return button;
}

function bindEvidenceRow(row, field) {
  const preview = (event) => {
    if (event.pointerType === 'touch' || drawing) return;
    deferEvidenceHover = false;
    clearTimeout(hoverTimer);
    hovered = field;
    void showEvidence();
  };
  row.onpointerenter = (event) => {
    if (!deferEvidenceHover) preview(event);
  };
  row.onpointermove = (event) => {
    if (deferEvidenceHover) preview(event);
  };
  row.onpointerleave = () => {
    if (hovered !== field) return;
    hovered = undefined;
    $('connector').setAttribute('hidden', '');
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => void showEvidence(), 90);
  };
  row.onclick = (event) => {
    if (!event.target.closest('button')) selectField(field, true);
  };
}

function renderFields() {
  const container = $('fields');
  clearTimeout(hoverTimer);
  hovered = undefined;
  $('connector').setAttribute('hidden', '');
  container.replaceChildren();
  rowButtons = new Map();
  for (const group of activeFormulation.groups) {
    const groupFields = group.fields.filter(visible);
    if (!groupFields.length) continue;
    const section = element('section', undefined, 'field-group');
    const heading = element('h3');
    heading.append(group.name, element('span', String(groupFields.length), 'group-count'));
    const originalLabel = activeDocument.data.extraction_method === 'manual' ? '录入值' : '原始值';
    const { frame, body } = makeTable(['字段', originalLabel, '核查状态', '证据'], ['col-name', 'col-value', 'col-state', 'col-source']);
    for (const field of groupFields) {
      const row = body.insertRow();
      row.insertCell().textContent = field.name + (field.manual && !activeDocument.data.blind ? ' · 补录' : '');
      const value = element('button', field.value, 'value-button');
      value.type = 'button';
      value.setAttribute('aria-label', `定位 ${field.name} ${displayValue(field.value, field.unit)}`);
      if (field.unit) value.append(element('span', field.unit, 'unit'));
      value.onfocus = () => { if (!drawing && field !== selected && value.matches(':focus-visible')) selectField(field); };
      value.onclick = () => selectField(field, true);
      row.insertCell().append(value);
      row.insertCell().append(statusBadge(field));
      const anchor = anchorOf(field);
      const source = anchor ? sourceButton(anchor, () => selectField(field, true)) : element('span', '未定位', 'source-missing');
      row.insertCell().append(source);
      rowButtons.set(field.reviewId, { row, source });
      bindEvidenceRow(row, field);
    }
    section.append(heading, frame);
    container.append(section);
  }
  if (!rowButtons.size) {
    const message = activeDocument.data.no_ce ? '已登记无合格 CE，导出时保留此文献。'
      : formulations.length ? '当前状态下没有字段。' : '阅读右侧 PDF 后，点「新增实验」逐组录入。';
    container.append(element('p', message, 'empty'));
  }
  if (!selected || !visible(selected)) selected = activeFormulation.fields.find(visible);
  const reviewed = activeFormulation.fields.filter((field) => statusOf(field) !== 'pending').length;
  $('formulation-progress').textContent = `${reviewed} / ${activeFormulation.fields.length} 已核查`;
  $('total').textContent = fields.length;
  $('pending').textContent = fields.filter((field) => statusOf(field) === 'pending').length;
  $('included').textContent = fields.filter(included).length;
  renderSelection();
}

function renderSelection() {
  $('entry-tools').hidden = !activeDocument.blob;
  $('new-observation').disabled = drawing;
  $('add-fields').disabled = drawing || !formulations.length;
  $('no-ce').hidden = !activeDocument.data.blind || formulations.length > 0;
  $('no-ce').textContent = activeDocument.data.no_ce ? '撤销零观测' : '无合格 CE';
  $('no-ce').disabled = drawing;
  const field = currentField();
  const anchor = anchorOf(field);
  for (const [id, item] of rowButtons) item.row.classList.toggle('active', id === field?.reviewId);
  $('current-field').textContent = selected ? selected.name : '未选中';
  $('edit').disabled = !selected || drawing;
  $('confirm').disabled = !selected || included(selected) || drawing;
  $('confirm').lastChild.textContent = included(selected) ? ' 已入标准集' : ' 确认入集';
  $('locate').disabled = !anchorOf(selected) || drawing;
  $('formulation-select').disabled = drawing || !formulations.length;
  $('evidence-page').textContent = anchor ? `P.${anchor.page}` : '';
  $('quote').textContent = anchor?.quote || (anchor ? '该区域暂无文字摘录。' : '该字段暂无证据定位。');
  $('quote').title = anchor?.quote ?? '';
}

function selectField(field, scrollOnMobile = false) {
  if (drawing) return;
  clearTimeout(hoverTimer);
  selected = field;
  selectionByForm.set(activeFormulation.id, field);
  if (hovered !== field) hovered = undefined;
  void showEvidence();
  if (scrollOnMobile) revealStackedViewer();
}

function revealStackedViewer() {
  const viewer = document.querySelector('.viewer');
  const table = document.querySelector('.extract');
  if (viewer.getBoundingClientRect().top >= table.getBoundingClientRect().bottom) {
    viewer.scrollIntoView({ block: 'start' });
  }
}

function activateFormulation(formulation, field) {
  activeFormulation = formulation;
  $('formulation-select').value = formulation.id;
  selected = field ?? selectionByForm.get(formulation.id) ?? formulation.fields[0];
  if (field) selectionByForm.set(formulation.id, field);
  $('fields').scrollTop = 0;
  renderFields();
  void showEvidence();
}

function setWorkspaceMode(mode) {
  workspaceMode = mode;
  clearTimeout(hoverTimer);
  hovered = undefined;
  $('connector').setAttribute('hidden', '');
  const compare = mode === 'compare';
  $('compare-panel').hidden = !compare;
  $('split').hidden = compare;
  $('compare-tab').setAttribute('aria-pressed', String(compare));
  $('detail-tab').setAttribute('aria-pressed', String(!compare));
}

function openFormulationDetail(formulation, field) {
  // A row can appear under a stationary pointer when the view changes.
  deferEvidenceHover = true;
  if (field && !visible(field)) $('status-filter').value = 'all';
  if ($('workspace').hidden) changeView('workspace');
  setWorkspaceMode('detail');
  activateFormulation(formulation, field);
  const selectedRow = rowButtons.get(selected?.reviewId)?.row;
  selectedRow?.scrollIntoView({ block: 'nearest' });
  if (field) {
    selectedRow?.querySelector('.value-button')?.focus({ preventScroll: true });
    revealStackedViewer();
  } else {
    $('formulation-select').focus({ preventScroll: true });
  }
}

function comparisonField(formulation, field) {
  const status = statusOf(field);
  const value = included(field) ? reviewFor(field) : field;
  const summary = displayValue(value.value, value.unit);
  const button = element('button', summary, 'compare-field');
  button.type = 'button';
  const label = `${formulation.name} · ${field.name} · ${summary}`;
  button.setAttribute('aria-label', status === 'pending' ? label : `${label} · ${statusLabels[status]}`);
  button.title = label;
  if (status === 'corrected' || status === 'excluded') {
    button.append(statusBadge(field));
    button.classList.add(status);
  }
  button.onclick = () => openFormulationDetail(formulation, field);
  return button;
}

function prepareComparison() {
  const unique = new Map();
  const fieldName = (field) => JSON.stringify([field.groupName, field.name.trim()]);
  const ambiguous = new Set();
  for (const formulation of formulations) {
    const seen = new Set();
    for (const field of formulation.fields) {
      const name = fieldName(field);
      if (seen.has(name)) ambiguous.add(name);
      seen.add(name);
    }
  }
  comparisonCells = new Map(formulations.map((formulation) => {
    const entries = formulation.fields.map((field) => {
      const name = fieldName(field);
      const repeated = ambiguous.has(name);
      const key = JSON.stringify([name, repeated ? field.id : null]);
      if (!unique.has(key)) unique.set(key, {
        key,
        group: field.groupName,
        label: repeated ? `${field.name} (${field.id})` : field.name,
      });
      return [key, field];
    });
    return [formulation.id, new Map(entries)];
  }));
  comparisonColumns = [...unique.values()];
  const byGroup = new Map();
  for (const column of comparisonColumns) {
    if (!byGroup.has(column.group)) byGroup.set(column.group, []);
    byGroup.get(column.group).push(column.key);
  }
  const defaults = Array.from(byGroup.values());
  defaultColumns = new Set();
  for (let round = 0; defaultColumns.size < Math.min(8, comparisonColumns.length); round++) {
    for (const group of defaults) {
      if (group[round]) defaultColumns.add(group[round]);
      if (defaultColumns.size === 8) break;
    }
  }
  shownColumns = new Set(defaultColumns);
  comparedGroups = new Set();
  selectedGroupsOnly = false;
  comparisonSort = undefined;
  comparisonPage = 1;
  $('compare-search').value = '';
}

function updateComparedGroups() {
  if (!comparedGroups.size) selectedGroupsOnly = false;
  const button = $('compare-selected');
  button.disabled = !comparedGroups.size;
  button.setAttribute('aria-pressed', String(selectedGroupsOnly));
  button.lastElementChild.textContent = comparedGroups.size ? `仅看已选 (${comparedGroups.size})` : '仅看已选';
}

function comparisonRows() {
  const query = $('compare-search').value.trim().toLocaleLowerCase();
  const rows = formulations.filter(({ id, name }) =>
    (!selectedGroupsOnly || comparedGroups.has(id)) &&
    `${id} ${name}`.toLocaleLowerCase().includes(query));
  if (!comparisonSort) return rows;
  const { key, direction } = comparisonSort;
  const values = new Map(rows.map((formulation) => {
    const field = comparisonCells.get(formulation.id).get(key);
    const value = statusOf(field) === 'excluded' ? undefined : included(field) ? reviewFor(field) : field;
    return [formulation.id, value];
  }));
  const comparable = [...values.values()].filter(Boolean);
  const numeric = new Set(comparable.map((item) => item.unit)).size === 1 &&
    comparable.every((item) => item.value.trim() && Number.isFinite(Number(item.value)));
  return rows.sort((left, right) => {
    const a = values.get(left.id);
    const b = values.get(right.id);
    if (!a || !b) return Number(!a) - Number(!b);
    const result = numeric ? Number(a.value) - Number(b.value) :
      compareText.compare(a.unit, b.unit) || compareText.compare(a.value, b.value);
    return result * direction;
  });
}

function renderComparison({ resetTop = false } = {}) {
  const categories = new Map();
  for (const column of comparisonColumns) {
    if (!shownColumns.has(column.key)) continue;
    if (!categories.has(column.group)) categories.set(column.group, []);
    categories.get(column.group).push(column);
  }
  const columns = [...categories.values()].flat();
  const matches = comparisonRows();
  const pages = Math.max(1, Math.ceil(matches.length / groupsPerPage));
  comparisonPage = Math.min(comparisonPage, pages);
  const offset = (comparisonPage - 1) * groupsPerPage;
  const rows = matches.slice(offset, offset + groupsPerPage);
  const { frame, body } = makeTable(['电解液组', ...columns.map((column) => column.label), '核查进度']);
  frame.classList.add('compare-frame');
  frame.tabIndex = 0;
  frame.setAttribute('aria-label', '电解液组对比表，可横向滚动');
  frame.style.setProperty('--comparison-min-width', `${338 + columns.length * 104}px`);
  const head = frame.querySelector('thead');
  const fieldsRow = head.rows[0];
  const headings = [...fieldsRow.cells];
  headings[0].className = 'compare-formulation-column';
  headings.at(-1).className = 'compare-progress-column';
  if (columns.length) {
    const groupsRow = head.insertRow(0);
    groupsRow.className = 'compare-category-row';
    fieldsRow.className = 'compare-columns-row';
    headings[0].rowSpan = headings.at(-1).rowSpan = 2;
    groupsRow.append(headings[0]);
    for (const [name, members] of categories) {
      const heading = element('th', name, 'compare-category');
      heading.scope = 'colgroup';
      heading.title = name;
      heading.colSpan = members.length;
      groupsRow.append(heading);
    }
    groupsRow.append(headings.at(-1));
    const groupColumn = element('colgroup');
    groupColumn.append(element('col', undefined, 'compare-formulation-column'));
    head.before(groupColumn);
    for (const members of categories.values()) {
      const colgroup = element('colgroup');
      colgroup.span = members.length;
      head.before(colgroup);
    }
    const progressColumn = element('colgroup');
    progressColumn.append(element('col', undefined, 'compare-progress-column'));
    head.before(progressColumn);
  }
  const sortButtons = new Map();
  columns.forEach((column, index) => {
    const cell = headings[index + 1];
    const sorted = comparisonSort?.key === column.key ? comparisonSort.direction : 0;
    if (sorted) cell.setAttribute('aria-sort', sorted === 1 ? 'ascending' : 'descending');
    const button = element('button', undefined, 'compare-sort');
    button.type = 'button';
    button.setAttribute('aria-label', `按${column.label}排序`);
    button.append(
      element('span', column.label),
      element('span', sorted === 1 ? '↑' : sorted === -1 ? '↓' : '↕', 'sort-direction'),
    );
    button.lastElementChild.setAttribute('aria-hidden', 'true');
    button.onclick = () => {
      comparisonSort = { key: column.key, direction: sorted === -1 ? 1 : -1 };
      comparisonPage = 1;
      renderComparison({ resetTop: true });
    };
    sortButtons.set(column.key, button);
    cell.replaceChildren(button);
  });
  const range = pages > 1 ? `${offset + 1}–${offset + rows.length} / ${matches.length}` : `${matches.length} / ${formulations.length}`;
  $('compare-results').textContent = `显示 ${range} 组`;
  $('compare-pagination').hidden = pages <= 1;
  $('compare-page').textContent = `${comparisonPage} / ${pages} 页`;
  $('compare-prev').disabled = comparisonPage <= 1;
  $('compare-next').disabled = comparisonPage >= pages;
  $('compare-columns').lastElementChild.textContent = `选择列 (${columns.length})`;
  updateComparedGroups();

  for (const formulation of rows) {
    const row = body.insertRow();
    const heading = element('th', undefined, 'compare-formulation');
    heading.scope = 'row';
    const pick = element('input', undefined, 'compare-pick');
    pick.type = 'checkbox';
    pick.checked = comparedGroups.has(formulation.id);
    pick.setAttribute('aria-label', `选择 ${formulation.name}`);
    pick.onchange = () => {
      if (pick.checked) comparedGroups.add(formulation.id);
      else comparedGroups.delete(formulation.id);
      if (selectedGroupsOnly) {
        renderComparison();
        if (!comparedGroups.size) $('compare-search').focus();
        else $('compare-selected').focus();
      }
      else updateComparedGroups();
    };
    const open = element('button', formulation.name, 'compare-open');
    open.type = 'button';
    open.title = formulation.name;
    open.onclick = () => openFormulationDetail(formulation);
    const groupLabel = element('div', undefined, 'compare-group-label');
    groupLabel.append(pick, open);
    heading.append(groupLabel);
    row.append(heading);

    const cells = comparisonCells.get(formulation.id);
    for (const column of columns) {
      const cell = row.insertCell();
      const field = cells.get(column.key);
      if (field) cell.append(comparisonField(formulation, field));
      else {
        const empty = element('span', '—', 'compare-empty');
        empty.setAttribute('aria-label', '无抽取字段');
        cell.append(empty);
      }
    }

    const total = formulation.fields.length;
    const count = formulation.fields.filter((field) => statusOf(field) !== 'pending').length;
    const progress = element('div', undefined, 'compare-progress');
    progress.append(element('span', `${count} / ${total}`));
    const bar = element('progress');
    bar.max = total;
    bar.value = count;
    bar.setAttribute('aria-label', `${formulation.name} 核查进度`);
    progress.append(bar);
    row.insertCell().append(progress);
  }
  if (!rows.length) {
    const empty = body.insertRow().insertCell();
    empty.colSpan = columns.length + 2;
    empty.append(element('p', '没有符合条件的电解液组。', 'empty'));
  }

  const container = $('compare-table');
  const previous = container.querySelector('.compare-frame');
  const left = previous?.scrollLeft ?? 0;
  const top = resetTop ? 0 : previous?.scrollTop ?? 0;
  const focusedSort = previous?.contains(document.activeElement) && document.activeElement.matches('.compare-sort');
  container.replaceChildren(frame);
  frame.scrollTo(left, top);
  if (focusedSort) sortButtons.get(comparisonSort?.key)?.focus({ preventScroll: true });
}

function openColumnOptions() {
  const categories = new Map();
  for (const column of comparisonColumns) {
    if (!categories.has(column.group)) {
      const group = element('fieldset');
      group.append(element('legend', column.group));
      categories.set(column.group, group);
    }
    const choice = element('input');
    choice.type = 'checkbox';
    choice.value = column.key;
    choice.checked = shownColumns.has(column.key);
    choice.name = 'column';
    const label = element('label', undefined, 'column-choice');
    label.append(choice, element('span', column.label));
    categories.get(column.group).append(label);
  }
  $('column-options').replaceChildren(...categories.values());
  $('columns-dialog').showModal();
}

function renderGold() {
  const target = $('gold-table');
  const accepted = fields.filter(included);
  $('gold-context').textContent = `${accepted.length} 个字段`;
  target.replaceChildren();
  if (!accepted.length) {
    target.append(element('p', '在抽取核查中确认或修正字段后，人工标注会显示在这里。', 'empty'));
    return;
  }
  const originalLabel = activeDocument.data.extraction_method === 'manual' ? '录入值' : '原始值';
  const { frame, body } = makeTable(['电解液组', '字段', originalLabel, '人工值', '核查状态', '证据', '备注']);
  for (const field of accepted) {
    const review = reviewFor(field);
    const formulation = formulations.find((item) => item.id === field.formulationId);
    const row = body.insertRow();
    row.insertCell().textContent = formulation.name;
    row.insertCell().textContent = field.name;
    row.insertCell().textContent = displayValue(field.value, field.unit);
    row.insertCell().textContent = displayValue(review.value, review.unit);
    row.insertCell().append(statusBadge(field));
    row.insertCell().append(sourceButton(anchorOf(field), () => openFormulationDetail(formulation, field)));
    row.insertCell().textContent = review.note || '—';
  }
  target.append(frame);
}

function renderLibrary() {
  $('export-blind').hidden = !catalog.some(entry => entry.data.blind);
  const query = $('library-search').value.trim().toLocaleLowerCase();
  const entries = catalog.filter(({ data }) =>
    [data.title, data.label, data.doi, data.id, data.filename].some((value) => value?.toLocaleLowerCase().includes(query)));
  const { frame, body } = makeTable(['文献', '电解液组', '字段', '待核查', '已入集']);
  frame.classList.add('library-frame');
  for (const entry of entries) {
    const groups = prepareFormulations(entry.data);
    const allFields = groups.flatMap((group) => group.fields);
    const annotations = loadReviews(entry, groups);
    const completed = allFields.filter((field) => acceptedReview(annotations[field.reviewId])).length;
    const pending = allFields.filter((field) => !annotations[field.reviewId]?.status || annotations[field.reviewId].status === 'pending').length;
    const row = body.insertRow();
    const cell = row.insertCell();
    const button = element('button', entry.data.title, 'library-document');
    button.type = 'button';
    button.onclick = () => {
      if (entry === activeDocument) changeView('workspace');
      else void openDocument(entry);
    };
    const metadata = [entry.data.filename, entry.data.doi, entry.data.blind ? (entry.data.no_ce ? '盲标 · 零观测' : '盲标') : null, entry.data.demo ? '模拟数据' : null].filter(Boolean).join(' · ');
    cell.append(button, element('small', metadata, 'library-meta'));
    for (const value of [groups.length, allFields.length, pending, completed]) row.insertCell().textContent = value;
  }
  $('library-table').replaceChildren(entries.length ? frame : element('p', '没有符合条件的文献。', 'empty'));
}

function changeView(view) {
  clearTimeout(hoverTimer);
  hovered = undefined;
  $('connector').setAttribute('hidden', '');
  for (const section of ['workspace', 'gold', 'library']) {
    const active = view === section;
    $(section).hidden = !active;
    $(`${section}-tab`).classList.toggle('current', active);
    $(`${section}-tab`).setAttribute('aria-pressed', String(active));
  }
  const library = view === 'library';
  $('document-stats').hidden = library;
  $('export').disabled = library;
  $('view-title').textContent = library ? '文献库' : view === 'gold' ? '人工标准集' : '电解液文献核查';
  const subtitle = library ? `${catalog.length} 篇文献` : activeDocument?.data.title ?? '';
  $('view-description').textContent = subtitle;
  $('view-description').title = subtitle;
  if (library) renderLibrary();
  if (view === 'workspace' && workspaceMode === 'detail' && activeDocument) {
    renderSelection();
    void renderPage(anchorOf(selected)?.page ?? pageNumber, true);
  }
}

function loadPdf(source) {
  return getDocument({
    ...(typeof source === 'string' ? { url: source } : { data: source }),
    standardFontDataUrl: new URL('standard_fonts/', resources).href,
    cMapUrl: new URL('cmaps/', resources).href,
    cMapPacked: true,
    wasmUrl: new URL('wasm/', resources).href,
    isEvalSupported: false,
  }).promise;
}

function updateCatalog() {
  const select = $('context-name');
  select.replaceChildren();
  for (const entry of catalog) {
    const option = element('option', (entry.data.blind ? '盲标 · ' : '') + entry.data.label);
    option.value = entry.key;
    option.title = entry.data.title;
    select.append(option);
  }
  select.value = activeDocument.key;
  select.title = activeDocument.data.title;
}

function prepareFormulations(data) {
  const legacy = !data.formulations;
  const source = data.formulations ?? [{ id: data.id, name: data.label, groups: data.groups }];
  return source.map((formulation) => {
    const groups = formulation.groups.map((group) => ({
      ...group,
      fields: group.fields.map((field) => ({
        ...field,
        reviewId: legacy || formulation.legacyReviewIds ? field.id : JSON.stringify([formulation.id, field.id]),
        formulationId: formulation.id,
        groupName: group.name,
      })),
    }));
    return { ...formulation, groups, fields: groups.flatMap((group) => group.fields) };
  });
}

async function openDocument(entry, readyPdf) {
  const version = ++documentVersion;
  const previous = pdf;
  pdf = undefined;
  renderVersion++;
  renderer?.cancel();
  clearContinuousPages();
  renderedPage = 0;
  $('paper').hidden = true;
  $('pdf-message').textContent = '正在加载 PDF…';
  $('pdf-message').hidden = false;
  const previousUrl = url;
  url = entry.blob ? URL.createObjectURL(entry.blob) : entry.pdfUrl;
  const source = url;
  if (previousUrl?.startsWith('blob:')) URL.revokeObjectURL(previousUrl);
  void previous?.destroy();
  activeDocument = entry;
  try { localStorage.setItem('evidence-lab:active-document', entry.key); } catch {}
  formulations = prepareFormulations(entry.data);
  activeFormulation = formulations[0] ?? { id: '', fields: [], groups: [] };
  selectionByForm = new Map();
  fields = formulations.flatMap((formulation) => formulation.fields);
  prepareComparison();
  reviews = loadReviews();
  selected = entry.data.demo ? activeFormulation.fields.find((field) => field.id === 'concentration') : activeFormulation.fields[0];
  selectionByForm.set(activeFormulation.id, selected);
  hovered = undefined;
  zoom = 1;
  pageNumber = anchorOf(selected)?.page ?? 1;
  $('pdf-scroll').scrollTop = 0;
  $('fields').scrollTop = 0;
  $('status-filter').value = 'all';
  $('demo-label').hidden = !entry.data.demo && entry.data.extraction_method !== 'manual';
  $('demo-label').textContent = entry.data.demo ? '模拟数据' : entry.data.blind ? '独立盲标' : '人工转录';
  $('compare-tab').disabled = !formulations.length;
  $('file-name').textContent = entry.data.filename;
  $('file-name').title = entry.data.title;
  $('view-description').textContent = entry.data.title;
  $('view-description').title = entry.data.title;
  $('open-pdf').href = source;
  updateCatalog();
  $('formulation-select').replaceChildren(...formulations.map((formulation) => {
    const option = element('option', formulation.name);
    option.value = formulation.id;
    return option;
  }));
  $('formulation-select').value = activeFormulation.id;
  renderFields();
  setWorkspaceMode(formulations.length > 1 ? 'compare' : 'detail');
  renderComparison();
  renderGold();
  changeView('workspace');
  updateToolbar();
  try {
    const document = readyPdf ?? await loadPdf(source);
    if (version !== documentVersion) {
      await document.destroy();
      return;
    }
    pdf = document;
    entry.fingerprint ??= pdf.fingerprints[0];
    await renderPage(anchorOf(currentField())?.page ?? pageNumber, true);
  } catch {
    if (version === documentVersion) $('pdf-message').textContent = 'PDF 无法加载。请检查文件或重新导入。';
  }
}

function updateToolbar() {
  $('page-number').textContent = pdf ? pageNumber : '–';
  $('page-count').textContent = pdf?.numPages ?? '–';
  $('prev').disabled = !pdf || pageNumber <= 1 || drawing;
  $('next').disabled = !pdf || pageNumber >= pdf.numPages || drawing;
  $('zoom-out').disabled = !pdf || zoom <= .6 || drawing;
  $('zoom-in').disabled = !pdf || zoom >= 2.5 || drawing;
  $('fit').disabled = !pdf || drawing;
  $('pdf-view-mode').disabled = drawing;
  $('fit').textContent = `${Math.round(zoom * 100)}%`;
}

function clearContinuousPages() {
  $('paper').append($('pdf-highlight'));
  $('pdf-highlight').hidden = true;
  continuousPages?.dispose();
  continuousPages = undefined;
  continuousJump++;
  scrollTarget = undefined;
  $('pdf-pages').hidden = true;
  cancelAnimationFrame(pdfScrollFrame);
}

function pdfPageWidth(viewer) {
  const width = viewer.clientWidth;
  return Math.min(width - (width >= 550 ? 76 : 34), 750) * zoom;
}

async function scrollPdfTo(number, reveal) {
  const viewer = $('pdf-scroll');
  const width = pdfPageWidth(viewer);
  if (width <= 0) return;
  if (!continuousPages || Math.abs(continuousPages.width - width) > .5) {
    clearContinuousPages();
    continuousPages = new ContinuousPages(pdf, $('pdf-pages'), viewer, width);
  }
  const pages = continuousPages;
  const request = ++continuousJump;
  const anchor = anchorOf(currentField());
  reveal = reveal && anchor?.page === number && Boolean(anchor.bbox);
  scrollTarget = number;
  $('paper').hidden = true;
  $('pdf-pages').hidden = false;
  $('pdf-message').hidden = true;
  pageNumber = number;
  updateToolbar();
  if (!reveal || !pages.ready(number)) pages.align(number);
  pages.warm(number);
  await pages.render(number);
  if (request !== continuousJump || pages !== continuousPages) return;
  if (!reveal) pages.align(number);
  else positionHighlight(true);
  scrollTarget = undefined;
  queueConnector();
}

function updateScrolledPage() {
  cancelAnimationFrame(pdfScrollFrame);
  pdfScrollFrame = requestAnimationFrame(() => {
    if (!continuousPages || scrollTarget || drawing || $('split').hidden || $('workspace').hidden) return;
    const page = continuousPages.activePage();
    if (page !== pageNumber) {
      pageNumber = page;
      updateToolbar();
    }
    continuousPages.warm(page);
    positionHighlight(false);
  });
}

async function renderPage(requested, reveal = false) {
  if (!pdf || $('workspace').hidden || workspaceMode !== 'detail') return;
  const target = Math.min(pdf.numPages, Math.max(requested, 1));
  if (pdfMode === 'continuous') return scrollPdfTo(target, reveal);
  const previousPage = renderedPage;
  pageNumber = target;
  updateToolbar();
  const version = ++renderVersion;
  renderer?.cancel();
  if (previousPage !== pageNumber) positionHighlight(false);
  const viewer = $('pdf-scroll');
  const availableWidth = viewer.clientWidth;
  if (availableWidth < 60) return;
  try {
    const page = await pdf.getPage(pageNumber);
    if (version !== renderVersion) return;
    const { canvas, task } = preparePageCanvas(page, pdfPageWidth(viewer));
    canvas.id = 'pdf-canvas';
    renderer = task;
    await renderer.promise;
    if (version !== renderVersion) return;
    $('pdf-canvas').replaceWith(canvas);
    $('paper').hidden = false;
    $('pdf-message').hidden = true;
    if (previousPage !== pageNumber) {
      viewer.scrollTop = 0;
      viewer.scrollLeft = 0;
    }
    renderedPage = pageNumber;
    positionHighlight(reveal || Boolean(hovered));
  } catch (error) {
    if (version !== renderVersion || error?.name === 'RenderingCancelledException') return;
    renderedPage = 0;
    $('paper').hidden = true;
    $('pdf-message').textContent = '无法显示该 PDF 页面。';
    $('pdf-message').hidden = false;
    queueConnector();
  }
}

async function showEvidence() {
  renderSelection();
  if (drawing) return;
  const anchor = anchorOf(currentField());
  if (pdfMode === 'continuous') {
    if (anchor) await renderPage(anchor.page, true);
    else positionHighlight(false);
    return;
  }
  if (pdf && (renderedPage !== pageNumber || (anchor?.page && anchor.page !== pageNumber))) {
    await renderPage(anchor?.page ?? pageNumber, true);
  } else {
    positionHighlight(true);
  }
}

function paintBox(box) {
  const highlight = $('pdf-highlight');
  highlight.hidden = !box;
  if (!box) return;
  const [x, y, width, height] = box.map((value) => `${value * 100}%`);
  Object.assign(highlight.style, { left: x, top: y, width, height });
}

function positionHighlight(reveal) {
  const anchor = anchorOf(currentField());
  const paper = pdfMode === 'continuous'
    ? (continuousPages?.ready(anchor?.page) ? continuousPages.paper(anchor.page) : null)
    : (anchor?.page === renderedPage && renderedPage === pageNumber ? $('paper') : null);
  const box = paper ? anchor.bbox : null;
  if (!drawing) {
    if (paper) paper.append($('pdf-highlight'));
    paintBox(box);
  }
  if (box && reveal && !drawing && !$('workspace').hidden) {
    const viewer = $('pdf-scroll');
    const bounds = viewer.getBoundingClientRect();
    const mark = $('pdf-highlight').getBoundingClientRect();
    if (mark.top < bounds.top + 12 || mark.bottom > bounds.bottom - 12) {
      viewer.scrollTop += (mark.top + mark.bottom - bounds.top - bounds.bottom) / 2;
    }
    if (mark.left < bounds.left + 12 || mark.right > bounds.right - 12) {
      viewer.scrollLeft += (mark.left + mark.right - bounds.left - bounds.right) / 2;
    }
  }
  queueConnector();
}

function queueConnector() {
  cancelAnimationFrame(connectorFrame);
  connectorFrame = requestAnimationFrame(drawConnector);
}

function drawConnector() {
  const connector = $('connector');
  const highlight = $('pdf-highlight');
  const anchor = anchorOf(hovered);
  const source = rowButtons.get(hovered?.reviewId)?.source;
  const targetPage = pdfMode === 'continuous'
    ? Number(highlight.parentElement?.dataset.pdfPage)
    : (renderedPage === pageNumber ? renderedPage : 0);
  if (!source || !anchor?.bbox || anchor.page !== targetPage || highlight.hidden || drawing || $('workspace').hidden) {
    connector.setAttribute('hidden', '');
    return;
  }
  const base = $('split').getBoundingClientRect();
  const from = source.getBoundingClientRect();
  const to = highlight.getBoundingClientRect();
  const viewport = $('pdf-scroll').getBoundingClientRect();
  const table = $('fields').getBoundingClientRect();
  const sourceRow = rowButtons.get(hovered.reviewId).row.getBoundingClientRect();
  const targetLeft = Math.max(to.left, viewport.left);
  const targetRight = Math.min(to.right, viewport.right);
  const targetTop = Math.max(to.top, viewport.top);
  const targetBottom = Math.min(to.bottom, viewport.bottom);
  if (sourceRow.bottom <= table.top || sourceRow.top >= table.bottom || targetRight <= targetLeft || targetBottom <= targetTop) {
    connector.setAttribute('hidden', '');
    return;
  }
  const sourceY = Math.min(table.bottom - 2, Math.max(table.top + 2, (from.top + from.bottom) / 2));
  const targetY = (targetTop + targetBottom) / 2;
  const sx = from.right + 4 - base.left;
  const sy = sourceY - base.top;
  const tx = targetLeft - 3 - base.left;
  const ty = targetY - base.top;
  const desktop = tx > sx + 20;
  const dx = Math.max(25, (tx - sx) * .43);
  const path = desktop
    ? `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`
    : `M ${sx} ${sy} C ${sx + 20} ${sy + 35}, ${tx - 24} ${ty - 20}, ${tx} ${ty}`;
  for (const item of connector.querySelectorAll('.arrow-line, .arrow-under')) item.setAttribute('d', path);
  const origin = connector.querySelector('circle');
  origin.setAttribute('cx', sx);
  origin.setAttribute('cy', sy);
  connector.removeAttribute('hidden');
}

function updateEditForm() {
  const accepted = $('edit-status').value === 'accepted';
  $('value-inputs').hidden = !accepted;
  $('edit-value').required = accepted;
  $('edit-evidence').textContent = draftEvidence?.bbox
    ? `已定位第 ${draftEvidence.page} 页的证据区域。`
    : '入集需要一个证据区域。请在右侧 PDF 框选。';
}

function beginEdit(field) {
  const review = reviewFor(field);
  editField = field;
  draftEvidence = anchorOf(field);
  $('edit-heading').textContent = `${activeFormulation.name} · ${field.name}`;
  $('edit-original-label').textContent = field.manual || activeDocument.data.extraction_method === 'manual' ? '原始录入' : '模型抽取';
  $('edit-original').textContent = displayValue(field.value, field.unit);
  $('edit-status').value = statusOf(field) === 'excluded' ? 'excluded' : 'accepted';
  $('edit-value').value = review?.value ?? field.value;
  $('edit-unit').value = review?.unit ?? field.unit;
  $('edit-note').value = review?.note ?? '';
  $('edit-quote').value = draftEvidence?.quote ?? '';
  $('draw-evidence').disabled = !pdf || (pdfMode === 'continuous' ? !continuousPages?.ready(pageNumber) : !renderedPage);
  updateEditForm();
  $('edit-dialog').showModal();
}

function finishDrawing(box) {
  if (!drawing) return;
  drawing = false;
  dragOrigin = undefined;
  drawingPaper.classList.remove('drawing');
  if (box) {
    draftEvidence = { page: drawingPage, bbox: box, quote: '' };
    $('edit-quote').value = '';
  }
  $('toast').hidden = true;
  updateToolbar();
  renderSelection();
  positionHighlight(false);
  updateEditForm();
  $('edit-dialog').showModal();
}

function pdfPoint(event) {
  const rect = drawingPaper.getBoundingClientRect();
  const clamp = (value) => Math.min(1, Math.max(0, value));
  return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
}

function regionBetween(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
}

function documentAnnotations(entry, groups, annotations) {
  const records = groups.flatMap((formulation) => formulation.fields.filter((field) => acceptedReview(annotations[field.reviewId])).map((field) => {
    const review = annotations[field.reviewId];
    return {
      formulation_id: formulation.id,
      formulation_name: formulation.name,
      field_id: field.id,
      group: field.groupName,
      field: field.name,
      origin: field.manual || entry.data.extraction_method === 'manual' ? 'manual' : 'model',
      model: { value: field.value, unit: field.unit, evidence: field.evidence ?? null },
      human: { value: review.value, unit: review.unit, decision: review.status, note: review.note, reviewed_at: review.updatedAt },
      evidence: review.evidence ?? field.evidence,
    };
  }));
  const data = entry.data;
  return {
    document: {
      id: data.id, title: data.title, filename: data.filename,
      pdf_fingerprint: entry.fingerprint ?? null,
      demo: Boolean(data.demo),
      doi: data.doi,
      source_url: data.source_url,
      extraction_method: data.extraction_method,
      blind: Boolean(data.blind),
      no_eligible_ce: Boolean(data.no_ce),
      pending_fields: groups.flatMap(g => g.fields).filter(f => !annotations[f.reviewId]?.status || annotations[f.reviewId].status === 'pending').length,
    },
    records,
  };
}

const exportCoordinates = 'page: 1-based; bbox: [x, y, width, height] in rendered page proportions from top-left';

function downloadAnnotations(result, filename) {
  const download = element('a');
  download.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  download.download = filename;
  download.click();
  setTimeout(() => URL.revokeObjectURL(download.href), 3000);
}

function exportGold() {
  if (!activeDocument) return;
  const result = documentAnnotations(activeDocument, formulations, reviews);
  if (!result.records.length && !result.document.no_eligible_ce) return toast('当前文献还没有入集的字段。');
  downloadAnnotations(
    { schema_version: 2, coordinates: exportCoordinates, ...result },
    `${activeDocument.data.filename.replace(/\.pdf$/i, '')}-gold.json`,
  );
  toast(`已导出 ${result.records.length} 条人工标注。`);
}

function exportLibrary(blind = false) {
  const entries = catalog.filter(entry => Boolean(entry.data.blind) === blind);
  const documents = entries.map((entry) => {
    const groups = prepareFormulations(entry.data);
    return documentAnnotations(entry, groups, loadReviews(entry, groups));
  }).filter(({ records }) => blind || records.length);
  if (blind && documents.some(d => !d.document.no_eligible_ce && (!d.records.some(r => r.field_id === 'ce_pct') || d.document.pending_fields))) {
    if (!confirm('仍有文献未登记 CE 或存在待核查字段。继续导出阶段性结果？未完成文献将保留在清单中。')) return;
  }
  if (!documents.length) return toast('文献库还没有入集的字段。');
  downloadAnnotations({ schema_version: 1, coordinates: exportCoordinates, documents }, blind ? 'blind-gold.json' : 'literature-gold.json');
  toast(`已导出 ${documents.length} 篇文献的人工标注。`);
}

const nonemptyText = (value) => typeof value === 'string' && value.trim().length > 0;

function readGroups(groups, pageCount) {
  if (!Array.isArray(groups) || !groups.length) throw new Error('每个电解液组需要非空的 groups。');
  const ids = new Set();
  return groups.map((group) => {
    if (!nonemptyText(group?.name) || !Array.isArray(group.fields) || !group.fields.length) {
      throw new Error('每张表需要 name 和非空的 fields。');
    }
    const items = group.fields.map((field) => {
      if (!nonemptyText(field?.id) || !nonemptyText(field.name) || !(['string', 'number'].includes(typeof field.value)) || !nonemptyText(String(field.value))) {
        throw new Error('每个字段需要 id、name 和非空的 value。');
      }
      if (ids.has(field.id)) throw new Error(`同一电解液组内字段 ID 重复：${field.id}`);
      ids.add(field.id);
      const anchor = field.evidence;
      let evidence;
      if (anchor != null) {
        if (!Number.isInteger(anchor.page) || anchor.page < 1 || anchor.page > pageCount) {
          throw new Error(`${field.name} 的证据页码超出 PDF 范围。`);
        }
        const box = anchor.bbox;
        if (box != null && (!Array.isArray(box) || box.length !== 4 || box.some((n) => !Number.isFinite(n) || n < 0 || n > 1) ||
            box[2] <= 0 || box[3] <= 0 || box[0] + box[2] > 1.000001 || box[1] + box[3] > 1.000001)) {
          throw new Error(`${field.name} 的 bbox 需要 4 个归一化坐标，且区域应在页面内。`);
        }
        evidence = { page: anchor.page, bbox: box ?? null, quote: typeof anchor.quote === 'string' ? anchor.quote : '' };
      }
      return { id: field.id, name: field.name, value: String(field.value), unit: typeof field.unit === 'string' ? field.unit : '', evidence };
    });
    return { name: group.name, fields: items };
  });
}

function readImport(raw, filename, pageCount) {
  if (!nonemptyText(raw?.id) || !nonemptyText(raw.title)) throw new Error('JSON 需要包含 id 和 title。');
  const data = {
    id: raw.id, label: nonemptyText(raw.label) ? raw.label : filename, title: raw.title, filename,
    doi: nonemptyText(raw.doi) ? raw.doi : undefined,
    source_url: nonemptyText(raw.source_url) ? raw.source_url : undefined,
    extraction_method: raw.extraction_method === 'manual' ? 'manual' : undefined,
  };
  if (!Object.hasOwn(raw, 'formulations')) return { ...data, groups: readGroups(raw.groups, pageCount) };
  if (!Array.isArray(raw.formulations) || !raw.formulations.length) throw new Error('formulations 至少需要一组电解液。');
  const ids = new Set();
  const items = raw.formulations.map((formulation) => {
    if (!nonemptyText(formulation?.id) || !nonemptyText(formulation.name)) throw new Error('电解液组需要 id 和 name。');
    if (ids.has(formulation.id)) throw new Error(`电解液组 ID 重复：${formulation.id}`);
    ids.add(formulation.id);
    return { id: formulation.id, name: formulation.name, groups: readGroups(formulation.groups, pageCount) };
  });
  return { ...data, formulations: items };
}

$('library-tab').onclick = () => { if (!drawing) changeView('library'); };
$('library-search').oninput = renderLibrary;
$('export-library').onclick = () => exportLibrary();
$('export-blind').onclick = () => exportLibrary(true);
$('workspace-tab').onclick = () => { if (!drawing) changeView('workspace'); };
$('gold-tab').onclick = () => { if (!drawing) changeView('gold'); };
$('compare-tab').onclick = () => { if (!drawing) setWorkspaceMode('compare'); };
$('compare-search').oninput = () => {
  comparisonPage = 1;
  renderComparison({ resetTop: true });
};
$('compare-selected').onclick = () => {
  selectedGroupsOnly = !selectedGroupsOnly;
  comparisonPage = 1;
  renderComparison({ resetTop: true });
};
$('compare-prev').onclick = () => {
  comparisonPage--;
  renderComparison({ resetTop: true });
};
$('compare-next').onclick = () => {
  comparisonPage++;
  renderComparison({ resetTop: true });
};
$('compare-columns').onclick = openColumnOptions;
$('reset-columns').onclick = () => {
  for (const choice of $('column-options').querySelectorAll('input')) choice.checked = defaultColumns.has(choice.value);
};
$('columns-form').onsubmit = (event) => {
  event.preventDefault();
  shownColumns = new Set(new FormData(event.currentTarget).getAll('column'));
  if (!shownColumns.has(comparisonSort?.key)) comparisonSort = undefined;
  const previous = $('compare-table').querySelector('.compare-frame');
  if (previous) previous.scrollLeft = 0;
  renderComparison();
  $('columns-dialog').close();
};
$('detail-tab').onclick = () => {
  if (!drawing) {
    setWorkspaceMode('detail');
    void showEvidence();
  }
};
$('status-filter').onchange = () => { if (!activeDocument) return; renderFields(); void showEvidence(); };
$('formulation-select').onchange = () => {
  const formulation = formulations.find((item) => item.id === $('formulation-select').value);
  if (formulation && !drawing) activateFormulation(formulation);
};
$('pdf-view-mode').onchange = () => {
  if (drawing) return;
  pdfMode = $('pdf-view-mode').value;
  try { localStorage.setItem('evidence-lab:pdf-view', pdfMode); } catch {}
  renderVersion++;
  renderer?.cancel();
  clearContinuousPages();
  renderedPage = 0;
  $('paper').hidden = true;
  const reveal = anchorOf(currentField())?.page === pageNumber;
  if (pdf) void renderPage(pageNumber, reveal);
};
$('prev').onclick = () => void renderPage(pageNumber - 1);
$('next').onclick = () => void renderPage(pageNumber + 1);
$('zoom-out').onclick = () => { zoom = Math.max(.6, zoom - .2); void renderPage(pageNumber, true); };
$('zoom-in').onclick = () => { zoom = Math.min(2.5, zoom + .2); void renderPage(pageNumber, true); };
$('fit').onclick = () => { zoom = 1; void renderPage(pageNumber, true); };
$('locate').onclick = () => { if (selected) selectField(selected); };
$('export').onclick = exportGold;
$('context-name').onchange = () => {
  const entry = catalog.find((item) => item.key === $('context-name').value);
  if (entry && !drawing) void openDocument(entry);
};
$('confirm').onclick = () => {
  if (!selected) return;
  const evidence = anchorOf(selected);
  if (!evidence?.bbox) {
    beginEdit(selected);
    toast('请先为字段标记证据区域。');
    return;
  }
  try {
    saveReview(selected, { status: 'verified', value: selected.value, unit: selected.unit, note: reviewFor(selected)?.note ?? '', evidence });
    toast('已确认并加入人工标准集。');
  } catch {
    toast('浏览器无法保存标注。请检查本地存储设置。');
  }
};
$('edit').onclick = () => { if (selected) beginEdit(selected); };
$('edit-status').onchange = updateEditForm;
$('edit-form').onsubmit = (event) => {
  event.preventDefault();
  const decision = $('edit-status').value;
  const value = $('edit-value').value.trim();
  const unit = $('edit-unit').value.trim();
  const evidence = draftEvidence && { ...draftEvidence, quote: $('edit-quote').value.trim() };
  if (decision === 'accepted' && (!evidence?.bbox || !value)) {
    toast(!value ? '请填写人工值。' : '请先在 PDF 上框选证据。');
    return;
  }
  const status = decision === 'accepted'
    ? (value === editField.value && unit === editField.unit ? 'verified' : 'corrected')
    : decision;
  try {
    saveReview(editField, { status, value, unit, note: $('edit-note').value.trim(), evidence });
    $('edit-dialog').close();
    toast(status === 'excluded' ? '已排除该字段。' : status === 'pending' ? '已恢复待核查。' : '已保存人工标注。');
  } catch {
    toast('浏览器无法保存标注。请检查本地存储设置。');
  }
};

$('draw-evidence').onclick = () => {
  drawingPage = pdfMode === 'continuous' ? pageNumber : renderedPage;
  drawingPaper = pdfMode === 'continuous' && continuousPages?.ready(drawingPage)
    ? continuousPages.paper(drawingPage) : pdfMode === 'single' && renderedPage ? $('paper') : null;
  if (!drawingPaper) return;
  drawing = true;
  hovered = undefined;
  $('edit-dialog').close();
  drawingPaper.classList.add('drawing');
  drawingPaper.append($('pdf-highlight'));
  renderSelection();
  updateToolbar();
  paintBox(null);
  queueConnector();
  toast(`在第 ${drawingPage} 页拖动框选原文。按 Esc 取消。`, 0);
  revealStackedViewer();
};
$('pdf-scroll').onpointerdown = (event) => {
  if (!drawing || event.button !== 0 || !drawingPaper.contains(event.target)) return;
  event.preventDefault();
  $('pdf-scroll').setPointerCapture(event.pointerId);
  dragOrigin = pdfPoint(event);
};
$('pdf-scroll').onpointermove = (event) => {
  if (drawing && dragOrigin) paintBox(regionBetween(dragOrigin, pdfPoint(event)));
};
$('pdf-scroll').onpointerup = (event) => {
  if (!drawing || !dragOrigin) return;
  const box = regionBetween(dragOrigin, pdfPoint(event));
  dragOrigin = undefined;
  if (box[2] > .005 && box[3] > .005) finishDrawing(box.map((n) => Number(n.toFixed(6))));
  else paintBox(null);
};
$('pdf-scroll').onpointercancel = () => { dragOrigin = undefined; if (drawing) paintBox(null); };
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && drawing) { event.preventDefault(); finishDrawing(); }
});

$('import').onclick = () => {
  if (drawing) return;
  $('import-form').reset();
  if (activeDocument?.data.blind) $('import-mode').value = 'blind';
  syncImportMode();
  $('import-error').textContent = '';
  $('import-dialog').showModal();
};
for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => $(button.dataset.close).close();
}
$('import-dialog').addEventListener('cancel', (event) => {
  if ($('import-submit').disabled) event.preventDefault();
});
// Compare revisions inside a single IndexedDB transaction to avoid overwriting
// observations entered in another tab. Never replace the original PDF blob.
async function persistInputs(entry, next, targetId, first) {
  const db = await database;
  const tx = db.transaction('documents', 'readwrite');
  const store = tx.objectStore('documents');
  const revision = entry.revision ?? 0;
  const saved = await new Promise((resolve, reject) => {
    const request = store.get(entry.key);
    let updated;
    request.onsuccess = () => {
      const current = request.result;
      if (!current || (current.revision ?? 0) !== revision) return tx.abort();
      updated = { ...current, data: next, revision: revision + 1 };
      store.put(updated);
    };
    tx.oncomplete = () => resolve(updated);
    tx.onabort = () => reject(new Error('保存失败。请检查可用空间，若其他标签页已修改此文献请刷新。'));
  });
  Object.assign(entry, saved);
  if (activeDocument !== entry) return;
  formulations = prepareFormulations(next);
  fields = formulations.flatMap(f => f.fields);
  $('compare-tab').disabled = !formulations.length;
  prepareComparison();
  renderComparison();
  renderGold();
  if (!targetId) return renderFields();
  $('formulation-select').replaceChildren(...formulations.map(f => new Option(f.name, f.id)));
  const target = formulations.find(f => f.id === targetId);
  $('status-filter').value = 'all';
  activateFormulation(target, target.fields.find(f => f.id === first));
  rowButtons.get(selected.reviewId)?.row.scrollIntoView({ block: 'nearest' });
}

function startObservation(existing) {
  const entry = activeDocument;
  const dialog = $('observation-dialog');
  $('observation-title').textContent = existing ? '补录字段 · ' + existing.name : '新增实验';
  $('observation-error').textContent = '';
  const inputs = $('observation-inputs');
  setupInputs(inputs, existing, $('more-component'));
  $('observation-form').onsubmit = async event => {
    event.preventDefault();
    if ($('save-observation').disabled) return;
    $('save-observation').disabled = true;
    try {
      const { next, targetId, first } = appendInputs(entry.data, existing, inputs);
      await persistInputs(entry, next, targetId, first);
      dialog.close();
      toast('已保存。请核对字段并框选原文证据。');
    } catch (error) {
      $('observation-error').textContent = error.message;
    } finally {
      $('save-observation').disabled = false;
    }
  };
  dialog.showModal();
  dialog.scrollTop = 0;
  inputs.querySelector('input')?.focus();
}

$('new-observation').onclick = () => startObservation(null);
$('add-fields').onclick = () => startObservation(activeFormulation);
$('no-ce').onclick = async () => {
  const entry = activeDocument;
  if (entry.data.no_ce || confirm('确认已查完整篇文献且无符合范围的 CE？')) {
    try {
      await persistInputs(entry, { ...entry.data, no_ce: !entry.data.no_ce });
    } catch (error) {
      toast(error.message);
    }
  }
};

function syncImportMode() {
  const blind = $('import-mode').value === 'blind';
  $('review-inputs').hidden = blind;
  $('import-json').disabled = blind;
  $('metadata-label').hidden = !blind;
  $('blind-help').hidden = !blind;
  $('import-error').textContent = '';
}

$('import-mode').onchange = syncImportMode;

function sameFileName(name) {
  return name.normalize('NFC').toLocaleLowerCase();
}

async function importPair(file, raw, blind = false) {
  let importedPdf;
  try {
    try { importedPdf = await loadPdf(await file.arrayBuffer()); }
    catch { throw new Error('无法读取 PDF，请使用可打开且无需密码的文件。'); }
    const data = blind ? blindDocument(file.name, raw) : readImport(raw, file.name, importedPdf.numPages);
    const fingerprint = importedPdf.fingerprints[0];
    if (catalog.some(entry => blind
      ? entry.data.blind && (entry.fingerprint === fingerprint || entry.data.id === data.id)
      : !entry.data.blind && entry.data.id === data.id && entry.fingerprint === fingerprint)) {
      throw new Error('该文献已在文献库中。');
    }
    const entry = { key: crypto.randomUUID(), data, blob: file, fingerprint };
    try { await storeDocument(entry); }
    catch { throw new Error('浏览器无法保存该文献。请检查存储空间。'); }
    catalog.push(entry);
    return entry;
  } finally {
    await importedPdf?.destroy();
  }
}

$('import-form').onsubmit = async (event) => {
  event.preventDefault();
  if ($('import-submit').disabled) return;
  const files = [...$('import-pdf').files];
  const jsonFiles = [...$('import-json').files];
  const blind = $('import-mode').value === 'blind';
  if (!files.length || (!blind && !jsonFiles.length)) return;
  $('import-submit').disabled = true;
  $('import-mode').disabled = true;
  const closeButtons = $('import-dialog').querySelectorAll('[data-close]');
  for (const button of closeButtons) button.disabled = true;
  $('import-error').textContent = '';
  const matched = new Set();
  const imported = [];
  const issues = [];
  try {
    if (blind) {
      const index = $('metadata-file').files[0];
      const byFile = new Map();
      if (index) {
        try {
          const items = JSON.parse(await index.text());
          if (!Array.isArray(items)) throw new Error();
          for (const item of items) {
            const key = sameFileName(item.filename);
            if (!key || byFile.has(key) || Object.keys(item).some(k => !['filename','title','doi'].includes(k))) throw new Error();
            byFile.set(key, item);
          }
        } catch {
          $('import-error').textContent = '书目索引须为数组，仅含 filename、title、doi，文件名不可重复。';
          return;
        }
      }
      for (const file of files) {
        const meta = byFile.get(sameFileName(file.name));
        try {
          if (index && !meta) throw new Error('书目索引缺少该文件。');
          imported.push(await importPair(file, meta, true));
        } catch (error) {
          issues.push(file.name + '：' + error.message);
        }
      }
    }
    for (const json of blind ? [] : jsonFiles) {
      try {
        let raw;
        try { raw = JSON.parse(await json.text()); }
        catch { throw new Error('JSON 文件格式有误。'); }
        const expected = raw?.filename || json.name.replace(/\.json$/i, '.pdf');
        const candidates = files.filter((file) => sameFileName(file.name) === sameFileName(String(expected)));
        const file = files.length === 1 && jsonFiles.length === 1 ? files[0] : candidates.length === 1 ? candidates[0] : null;
        if (!file) throw new Error(`无法唯一匹配 PDF（${expected}）。`);
        if (matched.has(file)) throw new Error(`PDF 已与另一个 JSON 配对（${file.name}）。`);
        matched.add(file);
        imported.push(await importPair(file, raw));
      } catch (error) {
        issues.push(`${json.name}：${error.message}`);
      }
    }
    for (const file of files) {
      if (!blind && !matched.has(file)) issues.push(`${file.name}：没有对应的 JSON。`);
    }
    if (imported.length) {
      if (files.length === 1 && (blind || jsonFiles.length === 1)) await openDocument(imported[0]);
      else {
        updateCatalog();
        changeView('library');
      }
      toast(`已导入 ${imported.length} 篇文献。`);
    }
    if (issues.length) {
      $('import-error').textContent = [imported.length ? `已保存 ${imported.length} 篇，其余文件可修正后重新导入。` : '', ...issues].filter(Boolean).join('\n');
    } else {
      $('import-dialog').close();
    }
  } finally {
    $('import-submit').disabled = false;
    $('import-mode').disabled = false;
    for (const button of closeButtons) button.disabled = false;
  }
};

$('pdf-scroll').addEventListener('scroll', () => {
  queueConnector();
  if (pdfMode === 'continuous') updateScrolledPage();
}, { passive: true });
$('fields').addEventListener('scroll', queueConnector, { passive: true });
window.addEventListener('resize', queueConnector, { passive: true });
window.addEventListener('scroll', queueConnector, { passive: true });
let viewerWidth;
new ResizeObserver(([entry]) => {
  if (entry.contentRect.width < 20 || viewerWidth === entry.contentRect.width) return;
  viewerWidth = entry.contentRect.width;
  if (!drawing) void renderPage(pageNumber, anchorOf(currentField())?.page === pageNumber);
}).observe($('pdf-scroll'));
window.addEventListener('storage', (event) => {
  if (!$('library').hidden && event.key?.startsWith('evidence-lab:reviews:')) renderLibrary();
  if (activeDocument && event.key === reviewKey()) {
    reviews = loadReviews();
    renderFields();
    renderComparison();
    renderGold();
    void showEvidence();
  }
});

try {
  const bundled = [
    { key: 'demo', jsonUrl: './data/demo.json?v=2', pdfUrl: demoUrl },
    { key: 'liao', jsonUrl: './data/liao-2021-nano11030609.json', pdfUrl: './output/pdf/liao-2021-nano11030609.pdf' },
  ];
  const loaded = await Promise.allSettled(bundled.map(async ({ key, jsonUrl, pdfUrl }) => {
    const response = await fetch(jsonUrl, { cache: 'no-cache' });
    if (!response.ok) throw new Error('sample unavailable');
    return { key, pdfUrl, data: await response.json() };
  }));
  const samples = loaded.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  if (!samples.length) throw new Error('samples unavailable');
  const stored = await storedDocuments().catch(() => []);
  catalog = [...samples, ...stored];
  const sample = new URLSearchParams(location.search).get('sample');
  let last;
  try { last = localStorage.getItem('evidence-lab:active-document'); } catch {}
  await openDocument(catalog.find((entry) => entry.key === (sample ?? last)) ?? samples[0]);
} catch {
  $('pdf-message').textContent = '无法加载示例，请通过本地 HTTP 服务打开网页。';
  $('paper').hidden = true;
}
